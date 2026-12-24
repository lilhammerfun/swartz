/** Render the same Mermaid source in Streamdown and the note editor without changing the saved Markdown. */
import type { DiagramPlugin, MermaidConfig } from "@streamdown/mermaid";
import { parse, PeleError, render, supports } from "pele";
import { visit } from "unist-util-visit";
import type { Root } from "mdast";

// These diagrams use workspace colors. Data series keep their original palette.
const themedTypes = new Set(["flowchart", "sequence", "state", "class", "er"]);

/** A declaration alone is ambiguous in plain text. Use the full synchronous
 * parser for paste and preview, including charts drawn by Mermaid at display time. */
export function inferDiagram(source: string) {
  if (!/[\n;]/.test(source.trim()) || !supports(source)) return;
  try {
    const model = parse(source);
    if (model.type === "info") return;
    // The generic "graph" keyword also starts snippets in other languages.
    // An explicit direction or a connected graph disambiguates a bare declaration.
    if (
      model.type === "flowchart" &&
      (!model.nodes.size ||
        (!model.edges.length && /^\s*graph[ \t]*\r?\n/.test(source)))
    )
      return;
    return model;
  } catch (error) {
    if (!(error instanceof PeleError)) throw error;
  }
}

/** Markdown's first info word selects the language. Never guess over a declared language. */
export function fenceLanguage(info: string) {
  const language = info.trim().split(/\s+/, 1)[0].toLowerCase();
  return language === "mmd" ? "mermaid" : language;
}

/** Annotate the parsed Markdown only. Keep source offsets for copying, citations and follow-ups. */
export function remarkDiagrams() {
  return (tree: Root, file: { value: unknown }) => {
    const source = String(file.value);
    visit(tree, "code", (node) => {
      const language = fenceLanguage(node.lang ?? "");
      if (language) {
        if (language === "mermaid" || language === "math") node.lang = language;
        return;
      }
      const start = node.position?.start.offset;
      const end = node.position?.end.offset;
      if (start == null || end == null || !inferDiagram(node.value)) return;
      // Indented code and a still-streaming opening fence must remain literal.
      const block = source.slice(start, end).trimEnd();
      if (/^(?:`{3,}|~{3,})/.test(block) && /(?:`{3,}|~{3,})$/.test(block))
        node.lang = "mermaid";
    });
  };
}

// Note previews are isolated SVG images. Carry the same theme in the SVG so
// inline diagrams and images both follow the workspace color scheme.
const theme = `<style>
  svg.pele {
    --pele-bg: var(--surface, light-dark(#ffffff, #1b191a));
    --pele-fg: var(--ink, light-dark(#202020, #f2f2f2));
    --pele-muted: var(--muted, light-dark(#646464, #b3b3b3));
    --pele-line: var(--pele-muted);
    --pele-surface: var(--panel, light-dark(#f9f9f9, #232122));
    --pele-surface-alt: var(--control, light-dark(#f0f0f0, #302c2e));
    --pele-border: var(--disabled-ink, light-dark(#8d8d8d, #8f8f8f));
    --pele-accent: var(--pele-fg);
    --pele-fg-on-light: var(--pele-fg);
    --pele-fg-on-dark: var(--pele-fg);
    --pele-radius: 8px;
  }
  :root[data-diagram-color="theme"] svg.pele,
  svg.pele:root[data-diagram-color="theme"] {
    --pele-surface: var(--selected, light-dark(#f7eaf0, #3c2630));
    --pele-border: var(--action, light-dark(#9a1750, #d98aaa));
    --pele-fg: var(--accent-ink, light-dark(#9a1750, #e6a0ba));
  }
  svg.pele:root { color-scheme: light dark; background: var(--pele-bg); }
  /* Override diagram-specified paint only. Keep geometry, dashed edges and label formatting. */
  .pele [fill="var(--_s)"] { fill: var(--pele-surface) !important; }
  .pele [fill="var(--_a)"], .pele .pele-rect { fill: var(--pele-surface-alt) !important; }
  .pele [stroke="var(--_b)"] { stroke: var(--pele-border) !important; }
  .pele .pele-edge[style] { stroke: var(--pele-line) !important; }
  .pele .pele-marker:not([fill="none"]) { fill: var(--pele-line) !important; }
  .pele text[style], .pele tspan[style] { fill: inherit !important; }
  .pele .pele-node { stroke-width: 1.2; }
  .pele .pele-node .pele-label { font-weight: 500; }
  .pele .pele-edge { stroke-width: 1.45; }
  .pele .pele-edge-label { fill: var(--pele-muted); }
</style>`;

/** Use the same renderer for tagged and inferred diagrams. Never retry a resource limit. */
export async function renderDiagram(
  id: string,
  source: string,
  maxWidth: number,
  config: MermaidConfig = {},
  parsed?: ReturnType<typeof parse>,
) {
  try {
    const model = parsed ?? parse(source);
    if (themedTypes.has(model.type)) {
      const { svg } = render(model, {
        idPrefix: id,
        fontFamily:
          '-apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", sans-serif',
        fontSize: 16,
        padding: 10,
        maxWidth,
        // Streamdown and the editor's image element already scale the SVG to fit.
        responsive: false,
        links: false,
        images: false,
      });
      // Pele emits the root SVG first. Insert only trusted CSS after its opening tag.
      return { svg: svg.replace(">", ">" + theme) };
    }
  } catch (error) {
    if (!(error instanceof PeleError) || error.code === "limit") throw error;
  }
  const { mermaid } = await import("@streamdown/mermaid");
  return mermaid.getMermaid(config).render(id, source);
}

/** Leave streaming, copy, fit-to-view and fullscreen controls to Streamdown. */
export const mermaid: DiagramPlugin = {
  name: "mermaid",
  type: "diagram",
  language: "mermaid",
  /** Keep caller configuration local to the fallback for this diagram. */
  getMermaid(config) {
    return {
      /** Support Streamdown's explicit reconfiguration before a render. */
      initialize(next) {
        config = next;
      },
      /** Streamdown supplies no container. Target the reading column or a narrower phone viewport. */
      render(id, source) {
        return renderDiagram(
          id,
          source,
          Math.min(588, window.innerWidth - 60),
          config,
        );
      },
    };
  },
};
