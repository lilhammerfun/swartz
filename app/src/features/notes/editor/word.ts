/** Client-only Word export from the Markdown syntax tree, including off-screen blocks.
 * Remote image references stay local as captions; export never fetches their URLs. */
import { translate } from "../../../lib/i18n.ts";
import {
  Document,
  BorderStyle,
  HeadingLevel,
  TextRun,
  ExternalHyperlink,
  ImageRun,
  ImportedXmlComponent,
  Paragraph,
  Table,
  TableRow,
  TableCell,
  WidthType,
  Packer,
  type ParagraphChild,
  type IRunOptions,
} from "docx";
import { EditorState } from "@codemirror/state";
import { codeText, noteMarkdown, readPreview } from "./markdown.ts";
import { renderDiagram } from "../../../lib/diagrams.ts";
import { latexToOmml } from "@quirekit/math-omml";
import type { SyntaxNode } from "@lezer/common";
import { parseImage, type NoteImage } from "./images.ts";
import { linkTarget } from "./preview.ts";
import { columnAlignment, readTableAt, type TableData } from "./table.ts";

const headings = [
  HeadingLevel.HEADING_1,
  HeadingLevel.HEADING_2,
  HeadingLevel.HEADING_3,
  HeadingLevel.HEADING_4,
  HeadingLevel.HEADING_5,
  HeadingLevel.HEADING_6,
];

/** Convert embedded images to a Word-compatible raster, preserving the aspect ratio. */
async function picture(image: NoteImage, diagram = false) {
  if (image.src.startsWith("data:")) {
    try {
      const img = new Image();
      img.src = image.src;
      await img.decode();
      const scale = Math.min(
        600 / img.naturalWidth,
        800 / img.naturalHeight,
        (image.width || img.naturalWidth) / img.naturalWidth,
      );
      const width = Math.max(1, Math.round(img.naturalWidth * scale));
      const height = Math.max(1, Math.round(img.naturalHeight * scale));
      const canvas = document.createElement("canvas");
      canvas.width = diagram
        ? width * 2
        : Math.min(width * 2, img.naturalWidth);
      canvas.height = diagram
        ? height * 2
        : Math.min(height * 2, img.naturalHeight);
      const context = canvas.getContext("2d")!;
      if (diagram) {
        context.fillStyle = "white";
        context.fillRect(0, 0, canvas.width, canvas.height);
      }
      context.drawImage(img, 0, 0, canvas.width, canvas.height);
      return new ImageRun({
        data: canvas.toDataURL(),
        type: "png",
        transformation: { width, height },
      });
    } catch {
      /* An unreadable image still contributes its accessible caption. */
    }
  }
  return new TextRun("[" + (image.alt || translate("Image")) + "]");
}

/** Native equations stay editable in Word. Diagrams use a local PNG for readers
 * without SVG support. An unsupported expression or failed image keeps its source. */
async function wordPreview(
  state: EditorState,
  node: SyntaxNode,
): Promise<ParagraphChild | undefined> {
  const block = readPreview(state, node);
  if (!block) return;
  try {
    if (block.kind === "math") {
      const value = latexToOmml(block.source.trim(), {
        display: block.display,
      });
      // docx supports imported XML at runtime but excludes it from ParagraphChild.
      if (value.ok)
        return ImportedXmlComponent.fromXmlString(
          value.xml,
        ) as unknown as ParagraphChild;
    } else {
      const { svg } = await renderDiagram(
        "diagram-" + crypto.randomUUID(),
        block.source,
        600,
        { theme: "neutral", htmlLabels: false },
        block.model,
      );
      const root = new DOMParser().parseFromString(
        svg,
        "image/svg+xml",
      ).documentElement;
      if (root instanceof SVGSVGElement) {
        // Responsive SVGs otherwise decode at the browser default of 300px wide.
        const { width, height } = root.viewBox.baseVal;
        if (width && height) {
          root.setAttribute("width", String(width));
          root.setAttribute("height", String(height));
        }
        const src =
          "data:image/svg+xml;charset=utf-8," +
          encodeURIComponent(new XMLSerializer().serializeToString(root));
        const image = await picture({ src, alt: block.source }, true);
        if (image instanceof ImageRun) return image;
      }
    }
  } catch {
    // Preserve the source below even when one block cannot be exported.
  }
  return new TextRun(state.sliceDoc(node.from, node.to));
}

/** Emit ordinary text between syntax nodes and retain nested inline styles. */
async function runs(
  state: EditorState,
  node: SyntaxNode,
  style: IRunOptions = {},
): Promise<ParagraphChild[]> {
  const result: ParagraphChild[] = [];
  let start = node.from;
  /** Convert embedded newlines to Word breaks without leaking Markdown delimiters. */
  function text(end: number) {
    if (end <= start) return;
    const value = state.sliceDoc(start, end);
    value
      .split("\n")
      .forEach((part, index) =>
        result.push(
          new TextRun({ ...style, text: part, break: index ? 1 : undefined }),
        ),
      );
  }
  for (let child = node.firstChild; child; child = child.nextSibling) {
    const headerEnd = child.name === "HeaderMark" && child.from > node.from;
    text(headerEnd ? child.from - 1 : child.from);
    start = child.to;
    const kind = child.name;
    if (kind === "MathText" || kind === "FencedCode") {
      const preview = await wordPreview(state, child);
      if (preview) {
        result.push(preview);
        continue;
      }
    }
    if (kind === "HeaderMark" || kind === "QuoteMark") {
      if (state.sliceDoc(start, start + 1) === " ") start++;
      continue;
    }
    if (
      ["CodeMark", "EmphasisMark", "StrikethroughMark", "LinkMark"].includes(
        kind,
      )
    )
      continue;
    if (kind === "Image" || kind === "HTMLTag") {
      const image = parseImage(state, child);
      if (image) result.push(await picture(image));
      else if (/^<br\s*\/?>$/i.test(state.sliceDoc(child.from, child.to)))
        result.push(new TextRun({ break: 1 }));
      else if (kind === "Image")
        result.push(new TextRun(state.sliceDoc(child.from, child.to)));
      continue;
    }
    if (kind === "Escape") {
      result.push(
        new TextRun({
          ...style,
          text: state.sliceDoc(child.from + 1, child.to),
        }),
      );
      continue;
    }
    if (kind === "TaskMarker") {
      result.push(
        new TextRun(state.sliceDoc(child.from, child.to) === "[ ]" ? "☐" : "☑"),
      );
      continue;
    }
    if (kind === "Link" || kind === "Autolink") {
      const url = child.getChild("URL");
      const dest = url && linkTarget(state.sliceDoc(url.from, url.to));
      const [a, b] = child.getChildren("LinkMark");
      const label =
        a && b
          ? state.sliceDoc(a.to, b.from).replace(/\\([\\[\]])/g, "$1")
          : state.sliceDoc(child.from, child.to);
      result.push(
        dest
          ? new ExternalHyperlink({
              link: dest,
              children: [
                new TextRun({ ...style, text: label, style: "Hyperlink" }),
              ],
            })
          : new TextRun({ ...style, text: label }),
      );
      continue;
    }
    const extra =
      kind === "StrongEmphasis"
        ? { bold: true }
        : kind === "Emphasis"
          ? { italics: true }
          : kind === "Strikethrough"
            ? { strike: true }
            : kind === "InlineCode"
              ? { font: "Consolas" }
              : {};
    result.push(...(await runs(state, child, { ...style, ...extra })));
  }
  text(node.to);
  return result;
}

/** Empty GFM cells have no syntax node. Match the rest by position, never by array index. */
async function wordTable(
  state: EditorState,
  node: SyntaxNode,
  table: TableData,
) {
  const total = table.widths?.reduce((sum, width) => sum + width, 0);
  const nodes = new Map<number, SyntaxNode>();
  for (let row = node.firstChild; row; row = row.nextSibling)
    for (const cell of row.getChildren("TableCell"))
      nodes.set(cell.from - node.from, cell);
  const rows: TableRow[] = [];
  for (const [index, row] of table.rows.entries()) {
    const cells: TableCell[] = [];
    for (const [column, divider] of table.dividers.entries()) {
      const cell = nodes.get(row[column]?.from);
      cells.push(
        new TableCell({
          width:
            total && table.widths
              ? {
                  type: WidthType.PERCENTAGE,
                  size: (table.widths[column] * 100) / total,
                }
              : undefined,
          children: [
            new Paragraph({
              alignment: columnAlignment(divider),
              children: cell
                ? await runs(state, cell, { bold: index === 0 })
                : [],
            }),
          ],
        }),
      );
    }
    rows.push(new TableRow({ tableHeader: index === 0, children: cells }));
  }
  return new Table({
    rows,
    width: total
      ? { type: WidthType.PERCENTAGE, size: Math.min(100, total) }
      : undefined,
  });
}

/** Keep the note name in Word properties. Only Markdown headings appear in the document body. */
export async function wordDocument(source: string, title: string) {
  const state = EditorState.create({ doc: source });
  source = state.doc.toString();
  const children: (Paragraph | Table)[] = [];
  const tree = noteMarkdown.language.parser.parse(source);
  for (let node = tree.topNode.firstChild; node; node = node.nextSibling) {
    const value = source.slice(node.from, node.to);
    const candidate = node.name === "CommentBlock" ? node.nextSibling : node;
    if (candidate?.name === "Table") {
      const table = readTableAt(state, candidate);
      if (table && (node === candidate || table.offset)) {
        children.push(await wordTable(state, candidate, table));
        node = candidate;
        continue;
      }
    }
    if (node.name === "HorizontalRule") {
      children.push(
        new Paragraph({
          border: {
            bottom: { style: BorderStyle.SINGLE, color: "BFBFBF", size: 6 },
          },
        }),
      );
      continue;
    }
    if (node.name === "BulletList" || node.name === "OrderedList") {
      for (const item of node.getChildren("ListItem"))
        children.push(new Paragraph({ children: await runs(state, item) }));
      continue;
    }
    if (node.name === "FencedCode" || node.name === "CodeBlock") {
      const preview = await wordPreview(state, node);
      if (preview) {
        children.push(new Paragraph({ children: [preview] }));
        continue;
      }
      const content = codeText(state, node) || value;
      for (const line of content.split("\n"))
        children.push(
          new Paragraph({
            children: [new TextRun({ text: line, font: "Consolas" })],
          }),
        );
      continue;
    }
    if (node.name === "HTMLBlock") {
      const image = parseImage(state, node);
      if (image) {
        children.push(new Paragraph({ children: [await picture(image)] }));
        continue;
      }
    }
    const level = /^(?:ATX|Setext)Heading([1-6])$/.exec(node.name);
    children.push(
      new Paragraph({
        heading: level ? headings[Number(level[1]) - 1] : undefined,
        children: await runs(state, node),
        indent: node.name === "Blockquote" ? { left: 360 } : undefined,
      }),
    );
  }
  return Packer.toBlob(new Document({ title, sections: [{ children }] }));
}
