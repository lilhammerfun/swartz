"use client";
/** Render complete and partial Markdown through the renderer used by the official Message pattern. */
import { createContext, useContext, useMemo } from "react";
import {
  defaultComponents,
  defaultRehypePlugins,
  Streamdown,
  type Components,
} from "streamdown";
import type { Source } from "@/lib/types";
import { InlineCitation } from "./ChatElements";
import { CodeSnippet } from "./ExecutionElements";
import { AnswerBody } from "./AnswerBody";
import { wrapAnswer } from "./answer-markdown";
import { sourceIndex, sourceUrl } from "./sources";
import {
  IconCheck,
  IconCopy,
  IconExternalLink,
  IconX,
} from "@tabler/icons-react";

// Streamdown can memoize completed blocks while a later tool result adds their citations.
const Sources = createContext(sourceIndex());

const components: Components = {
  "answer-body": AnswerBody,
  /** Number only links actually retrieved for this answer. Keep Streamdown's normal link handling elsewhere. */
  a: function SourceLink(props) {
    const links = useContext(Sources);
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
  /** Use the original text of a Markdown code fence without changing inline code or other blocks. */
  pre({ node, children }) {
    const code = node?.children[0];
    if (
      code?.type === "element" &&
      code.tagName === "code" &&
      code.children.length === 1
    ) {
      const content = code.children[0];
      if (content.type === "text") {
        const classes = code.properties.className;
        const language = Array.isArray(classes)
          ? classes.find((name) => String(name).startsWith("language-"))
          : undefined;
        return (
          <CodeSnippet
            title={language ? String(language).slice(9) : "Code"}
            text={content.value.replace(/\n$/, "")}
          />
        );
      }
    }
    return <pre>{children}</pre>;
  },
};

// Run only after Streamdown's normal sanitization and link handling. Keep the
// streaming parser and the non-interactive tool transcript unchanged.
const selectablePlugins = [...Object.values(defaultRehypePlugins), wrapAnswer];

const icons = {
  CheckIcon: IconCheck,
  CopyIcon: IconCopy,
  ExternalLinkIcon: IconExternalLink,
  XIcon: IconX,
};
const translations = {
  close: "Close",
  copied: "Copied",
  copyCode: "Copy code",
  copyLink: "Copy link",
  imageNotAvailable: "Image unavailable",
  externalLinkWarning: "You are opening an external link",
  openExternalLink: "Open external link",
  openLink: "Open link",
};

/** Stream partial syntax while keeping complete answers static and existing theme roles in charge. */
export default function MessageText({
  children,
  streaming = false,
  sources,
  selectable = false,
}: {
  children: string;
  streaming?: boolean;
  sources?: Source[];
  selectable?: boolean;
}) {
  const links = useMemo(() => sourceIndex(sources), [sources]);
  return (
    <Sources value={links}>
      <Streamdown
        className="prose"
        components={components}
        rehypePlugins={selectable ? selectablePlugins : undefined}
        mode={streaming ? "streaming" : "static"}
        isAnimating={streaming}
        controls={{
          code: { copy: true, download: false },
          table: false,
          image: false,
          mermaid: false,
        }}
        translations={translations}
        icons={icons}
      >
        {children}
      </Streamdown>
    </Sources>
  );
}
