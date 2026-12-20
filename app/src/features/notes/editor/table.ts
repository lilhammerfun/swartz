/** GFM table edits retain original delimiter rows, escaped pipes and untouched cell spacing. */
import { markdownLanguage } from "@codemirror/lang-markdown";
import type { EditorState } from "@codemirror/state";
import type { SyntaxNode } from "@lezer/common";

/** Positions are relative to the table so edits above the widget do not invalidate them. */
export type Cell = {
  /** First non-padding character, or the insertion point of an empty cell. */
  from: number;
  /** Exclusive source offset before any trailing padding. */
  to: number;
  /** Editable Markdown with structural pipes and line breaks decoded. */
  text: string;
};
/** The first row is always the header, including after inserting above it. */
export type TableData = {
  /** Header and data rows in document order, excluding the delimiter row. */
  rows: Cell[][];
  /** Original alignment tokens, such as :--- and ---:. */
  dividers: string[];
  /** Column count defined by the header separator. */
  columns: number;
  /** Column widths as percentages of the available editor width, absent until resized. */
  widths?: number[];
  /** Characters occupied by the optional Local Markdown comment before the header. */
  offset: number;
};
export type TableAction =
  | "row-above"
  | "add-row"
  | "remove-row"
  | "column-left"
  | "add-column"
  | "remove-column";

/** Decode Local Markdown's optional layout comment. Leave unrelated or
 * incomplete metadata visible as source rather than deleting it on edit. */
export function tableWidths(comment: string, columns: number) {
  const match =
    /^<!--\s*local-markdown:table-widths\s*=\s*([\d., \t]+)(?:;\s*table-width\s*=\s*([\d.]+))?\s*-->$/i.exec(
      comment.trim(),
    );
  if (!match) return;
  const widths = match[1].split(",").map(Number);
  const total = widths.reduce((sum, width) => sum + width, 0);
  const size = Number(match[2] ?? 100);
  if (
    widths.length !== columns ||
    !widths.every((w) => w > 0) ||
    !Number.isFinite(total) ||
    !Number.isFinite(size) ||
    size <= 0
  )
    return;
  return widths.map((width) => (width / total) * size);
}

/** Persist one comment per resized table, keeping ordinary GFM portable. */
export function widthComment(widths?: number[]) {
  if (!widths) return "";
  const total = widths.reduce((sum, width) => sum + width, 0);
  const fractions = widths.map((width) =>
    Number(((width / total) * 100).toFixed(4)),
  );
  return `<!-- local-markdown:table-widths=${fractions.join(",")};table-width=${Number(total.toFixed(4))} -->\n`;
}

/** Apply the same GFM column alignment in the editor and exported document. */
export function columnAlignment(divider: string) {
  return !divider.endsWith(":")
    ? "left"
    : divider.startsWith(":")
      ? "center"
      : "right";
}

/** Use the Markdown parser's delimiter positions so empty and escaped cells stay distinct. */
export function readTable(
  source: string,
  table: SyntaxNode | null = markdownLanguage.parser.parse(source).topNode
    .firstChild,
): TableData | null {
  if (table?.name !== "Table" || table.to - table.from !== source.length)
    return null;
  const base = table.from;
  const rows: Cell[][] = [];
  const delimiter = table.getChild("TableDelimiter");
  if (!delimiter) return null;
  const dividers = source
    .slice(delimiter.from - base, delimiter.to - base)
    .trim()
    .replace(/^\||\|$/g, "")
    .split("|")
    .map((cell) => cell.trim());
  for (let row = table.firstChild; row; row = row.nextSibling) {
    if (row.name !== "TableHeader" && row.name !== "TableRow") continue;
    const boundaries = row
      .getChildren("TableDelimiter")
      .map((node) => node.from - base);
    const rowStart = row.from - base;
    const rowEnd = row.to - base;
    if (!boundaries.length || source.slice(rowStart, boundaries[0]).trim())
      boundaries.unshift(rowStart - 1);
    if (
      boundaries.length === 1 ||
      source.slice(boundaries.at(-1)! + 1, rowEnd).trim()
    )
      boundaries.push(rowEnd);
    const cells: Cell[] = [];
    for (let i = 1; i < boundaries.length; i++) {
      const start = boundaries[i - 1] + 1;
      const raw = source.slice(start, boundaries[i]);
      const value = raw.trim();
      const from =
        start +
        (value
          ? raw.length - raw.trimStart().length
          : Math.floor(raw.length / 2));
      cells.push({
        from,
        to: from + value.length,
        text: value
          .replace(
            /(\\+)\|/g,
            (_, slashes: string) =>
              "\\".repeat(Math.floor(slashes.length / 2)) + "|",
          )
          .replace(/<br\s*\/?>/gi, "\n"),
      });
    }
    rows.push(cells);
  }
  if (!rows.length || rows.some((row) => row.length > dividers.length))
    return null;
  return { rows, dividers, columns: dividers.length, offset: 0 };
}

/** Local Markdown allows blank lines between a width comment and its table.
 * Only pair them when there are no intervening blocks. */
export function readTableAt(state: EditorState, node: SyntaxNode) {
  const table = readTable(state.sliceDoc(node.from, node.to), node);
  const comment = node.prevSibling;
  if (table && comment?.name === "CommentBlock") {
    table.widths = tableWidths(
      state.sliceDoc(comment.from, node.from),
      table.columns,
    );
    if (table.widths) table.offset = node.from - comment.from;
  }
  return table;
}

/** Inside a GFM cell literal pipes and line breaks may not delimit columns or rows. */
export function cellSource(value: string) {
  return value
    .replace(/(\\*)\|/g, (_, slashes: string) => slashes + slashes + "\\|")
    .replace(/\r?\n/g, "<br>");
}

/** Only structural changes or filling a missing trailing cell require a full rewrite. */
export function changeTable(
  table: TableData,
  row: number,
  col: number,
  action: TableAction | { text: string },
) {
  const rows = table.rows.map((cells) =>
    Array.from({ length: table.columns }, (_, i) =>
      cellSource(cells[i]?.text ?? ""),
    ),
  );
  const dividers = table.dividers.slice();
  const widths = table.widths?.slice();
  if (typeof action === "object") rows[row][col] = cellSource(action.text);
  if (action === "add-row" || action === "row-above")
    rows.splice(
      row + Number(action === "add-row"),
      0,
      Array(table.columns).fill(""),
    );
  if (action === "remove-row" && rows.length > 1) rows.splice(row, 1);
  if (action === "add-column" || action === "column-left") {
    const next = col + Number(action === "add-column");
    rows.forEach((cells) => cells.splice(next, 0, ""));
    dividers.splice(next, 0, "---");
    widths?.splice(next, 0, widths[col]);
  }
  if (action === "remove-column" && table.columns > 1) {
    rows.forEach((cells) => cells.splice(col, 1));
    dividers.splice(col, 1);
    widths?.splice(col, 1);
  }
  rows.splice(1, 0, dividers);
  return (
    widthComment(widths) +
    rows.map((cells) => "| " + cells.join(" | ") + " |").join("\n")
  );
}
