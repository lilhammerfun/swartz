"use client";
/** Render complete and partial Markdown through the renderer used by the official Message pattern. */
import { useTranslation } from "react-i18next";
import { createContext, useContext, useMemo } from "react";
import type { ElementContent, Root, Element } from "hast";
import {
  defaultComponents,
  defaultRehypePlugins,
  defaultRemarkPlugins,
  Streamdown,
  type Components,
} from "streamdown";
import type { Source, SourceRange } from "@/lib/types";
import { markdownClass, textbookInlineMath } from "@/lib/markdown-typography";
import { noteComponents, notePlugins } from "@/features/notes/note-markdown";
import { InlineCitation } from "./ChatElements";
import { code } from "@streamdown/code";
import { mermaid, remarkDiagrams } from "@/lib/diagrams";
import { createMathPlugin, math } from "@streamdown/math";
import "katex/dist/katex.min.css";
import { AnswerBody } from "./AnswerBody";
import { wrapAnswer } from "./answer-markdown";
import { sourceIndex, sourceUrl } from "./sources";
import {
  IconCheck,
  IconCopy,
  IconExternalLink,
  IconDownload,
  IconX,
} from "@tabler/icons-react";

// Streamdown can memoize completed blocks while a later tool result adds their citations.
const Sources = createContext(sourceIndex());

/** Public Markdown URLs map to private, immutable originals for this edition only. */
export type ImageSources = Record<
  string,
  {
    /** Opaque identity of the original illustration. */
    id: string;
    /** Publication page for attribution. */
    page: string;
    /** Only public readers resolve the image through a share-scoped route. */
    shareId?: string;
  }
>;
const Images = createContext<ImageSources | undefined>(undefined);

/** Linked thumbnails may also be wrapped in emphasis. Their full-size and
 * download actions must not be nested inside another interactive link. */
function containsImage(node: ElementContent): boolean {
  return (
    node.type === "element" &&
    (node.tagName === "img" || node.children.some(containsImage))
  );
}

const components: Components = {
  /** Keep portable Markdown for notes. Only a verified original is served inline in a book. */
  img: function Illustration(props) {
    const { t: tr } = useTranslation();

    const images = useContext(Images);
    if (!images) return <defaultComponents.img {...props} />;
    const url =
      typeof props.src === "string" ? sourceUrl(props.src) : undefined;
    const image = url && images[url.href];
    if (!url || !image) {
      if (!url)
        return (
          <span className="select-none">
            {props.alt || tr("Image unavailable")}
          </span>
        );
      return (
        <defaultComponents.a className="select-none" href={url.href}>
          {props.alt || tr("View original image")}
        </defaultComponents.a>
      );
    }
    const original = image.shareId
      ? "/api/v1/community/shares/" + image.shareId + "/images/" + image.id
      : "/api/v1/textbook/images/" + image.id;
    return (
      <span className="my-3 block">
        <a
          href={original}
          target="_blank"
          rel="noreferrer"
          title={tr("Open full-size image")}
        >
          <img
            className="mx-auto block max-w-full"
            loading="lazy"
            src={original}
            alt={props.alt || tr("Textbook illustration")}
          />
        </a>
        <span className="mt-2 flex select-none flex-wrap items-center justify-end gap-x-4 gap-y-1 text-sm">
          <a
            className="inline-flex items-center gap-1"
            href={image.page}
            rel="noreferrer"
            target="_blank"
          >
            {tr("View source")} <IconExternalLink size={14} />
          </a>
          <a
            className="inline-flex items-center gap-1"
            href={original}
            download={url.pathname.split("/").pop() || "illustration"}
          >
            <IconDownload size={14} /> {tr("Download image")}
          </a>
        </span>
      </span>
    );
  },
  "answer-body": AnswerBody,
  /** Number only links actually retrieved for this answer. Keep Streamdown's normal link handling elsewhere. */
  a: function SourceLink(props) {
    const links = useContext(Sources);
    const images = useContext(Images);
    if (images && props.node?.children.some(containsImage))
      return <>{props.children}</>;
    const url = links.size && props.href ? sourceUrl(props.href) : undefined;
    const source = url && links.get(url.href);
    if (!source) return <defaultComponents.a {...props} />;
    const label = props.children;
    const numbered = label === String(source.index);
    return (
      <>
        {numbered ? null : label}
        <InlineCitation
          generated={!numbered}
          href={source.url}
          title={source.title}
          description={source.description || source.host}
          index={source.index}
        />
      </>
    );
  },
};

// Run only after Streamdown's normal sanitization and link handling. Keep the
// streaming parser and the non-interactive tool transcript unchanged.
const selectablePlugins = [...Object.values(defaultRehypePlugins), wrapAnswer];

const selectableNotePlugins = [...(notePlugins ?? []), wrapAnswer];
const noteRenderers = { ...components, ...noteComponents };

const remarkPlugins = [...Object.values(defaultRemarkPlugins), remarkDiagrams];
const plugins = { code, mermaid, math };
const textbookPlugins = {
  ...plugins,
  math: createMathPlugin({ singleDollarTextMath: true }),
};

/** Mark only source-aligned text after sanitization. Leave code, formulas and
 * escaped entities intact when their rendered offsets differ from Markdown. */
function highlightText(ranges: SourceRange[]) {
  return () => {
    /** Preserve existing Markdown elements and never parse a changed substring as HTML. */
    function visit(parent: Root | Element) {
      parent.children = parent.children.flatMap((node): Root["children"] => {
        if (
          node.type === "element" &&
          !["code", "pre", "math", "svg"].includes(node.tagName)
        )
          visit(node);
        if (node.type !== "text") return [node];
        const start = node.position?.start.offset,
          end = node.position?.end.offset;
        if (start == null || end == null || end - start !== node.value.length)
          return [node];
        const result: ElementContent[] = [];
        let pos = 0;
        for (const range of ranges) {
          if (range.start >= end) break;
          if (range.end <= start) continue;
          const from = Math.max(0, range.start - start);
          const to = Math.min(end, range.end) - start;
          if (pos < from)
            result.push({ type: "text", value: node.value.slice(pos, from) });
          result.push({
            type: "element",
            tagName: "mark",
            properties: {},
            children: [{ type: "text", value: node.value.slice(from, to) }],
          });
          pos = to;
        }
        if (!pos) return [node];
        if (pos < node.value.length)
          result.push({ type: "text", value: node.value.slice(pos) });
        return result;
      }) as typeof parent.children;
    }
    return (tree: Root) => visit(tree);
  };
}

const icons = {
  CheckIcon: IconCheck,
  CopyIcon: IconCopy,
  ExternalLinkIcon: IconExternalLink,
  XIcon: IconX,
};
/** Stream partial syntax while keeping complete answers static and existing theme roles in charge. */
export default function MessageText({
  children,
  streaming = false,
  sources,
  images,
  note = false,
  reading = false,
  selectable = false,
  highlights,
}: {
  children: string;
  streaming?: boolean;
  sources?: Source[];
  /** Providing an image index opts into private textbook rendering. */
  images?: ImageSources;
  /** Only saved note Markdown can contain images embedded by the editor. */
  note?: boolean;
  /** Use the shared Markdown theme for authored content, leaving auxiliary UI compact. */
  reading?: boolean;
  selectable?: boolean;
  /** Sorted source ranges for one static comparison fragment, outside selection mode. */
  highlights?: SourceRange[];
}) {
  const { t: tr } = useTranslation();
  const translations = useMemo(
    () => ({
      close: tr("Close"),
      copied: tr("Copied"),
      copyCode: tr("Copy code"),
      copyLink: tr("Copy link"),
      imageNotAvailable: tr("Image unavailable"),
      externalLinkWarning: tr("You are opening an external link"),
      openExternalLink: tr("Open external link"),
      openLink: tr("Open link"),
      errorMermaid: tr("Unable to display diagram"),
      mermaidAriaLabel: tr("Mermaid diagram"),
      viewFullscreen: tr("Full screen"),
      exitFullscreen: tr("Exit full screen"),
      resetView: tr("Reset view"),
      zoomIn: tr("Zoom in"),
      zoomOut: tr("Zoom out"),
    }),
    [tr],
  );

  const links = useMemo(() => sourceIndex(sources), [sources]);
  const marked = useMemo(
    () =>
      highlights?.length
        ? [...Object.values(defaultRehypePlugins), highlightText(highlights)]
        : undefined,
    [highlights],
  );
  return (
    <Sources value={links}>
      <Images value={images}>
        <Streamdown
          className={
            reading ? markdownClass("markdown-reading", children) : "prose"
          }
          components={note ? noteRenderers : components}
          plugins={
            images && textbookInlineMath(children) ? textbookPlugins : plugins
          }
          remarkPlugins={remarkPlugins}
          lineNumbers={false}
          codeBlockMaxHeight={0}
          tableMaxHeight={0}
          rehypePlugins={
            note
              ? selectable
                ? selectableNotePlugins
                : notePlugins
              : selectable
                ? selectablePlugins
                : marked
          }
          mode={streaming ? "streaming" : "static"}
          isAnimating={streaming}
          controls={{
            code: { copy: true, download: false },
            table: false,
            image: false,
            mermaid: {
              copy: true,
              download: false,
              fullscreen: true,
              panZoom: false,
            },
          }}
          translations={translations}
          icons={icons}
        >
          {children}
        </Streamdown>
      </Images>
    </Sources>
  );
}
