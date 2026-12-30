/** Build an exact Markdown excerpt and stable insertion choices from the editor's Markdown dialect. */
import { markdownLanguage } from "@codemirror/lang-markdown";
import { imageCaptions } from "./image-captions.ts";
import type { Message, Run } from "../../lib/types.ts";
import type { ModelChoice } from "../chat/model-options.ts";

/** Only project excerpts have a model for optional placement suggestions.
 * A community citation has no project or connection and is placed manually. */
export type Excerpt = (
  | (ModelChoice & {
      /** Frozen project scope of the source. */
      projectId: string;
    })
  | { projectId?: never; connectionId?: never; modelId?: never }
) & {
  /** Original Markdown for the full answer, a text range or the selected blocks. */
  text: string;
  /** Only complete answers can include their own question. */
  question?: string;
  /** Editable initial title when creating a note from a named source. */
  title?: string;
};

/** Follow the run's question rather than the previous message, including on a retry or branch. */
export function answerQuestion(
  answer: Pick<Message, "runId">,
  runs: Run[],
  items: Message[],
) {
  const questionId = runs.find((run) => run.id === answer.runId)?.userMessageId;
  return items.find((item) => item.id === questionId && item.kind === "user")
    ?.text;
}

/** Keep the answer source intact and distinguish the optional question with Markdown quotes. */
export function excerptText(text: string, question?: string) {
  return question
    ? "> " + question.replaceAll("\n", "\n> ") + "\n\n" + text
    : text;
}

/** A bounded label for a whole top-level block. Never split a list, table, quote or code fence. */
export type Block = {
  /** Insertion offset after this block in the draft used to generate the preview. */
  end: number;
  /** Compact source snippet for location suggestions and the manual picker. */
  snippet: string;
  /** Last words preceding the insertion, kept local to the confirmation preview. */
  tail: string;
  /** Section headings also identify the outline sent for unsaved drafts. */
  heading: boolean;
};

/** The number of preceding blocks is the same in the prompt, the picker and the preview. */
export function markdownBlocks(source: string): Block[] {
  const blocks: Block[] = [];
  const tree = markdownLanguage.parser.parse(source);
  for (let node = tree.topNode.firstChild; node; node = node.nextSibling) {
    const raw = imageCaptions(source.slice(node.from, node.to)).trim();
    const start = Array.from(raw.slice(0, 480)).slice(0, 240).join("");
    const end = Array.from(raw.slice(-240)).slice(-120).join("");
    blocks.push({
      end: node.nextSibling ? node.to : source.length,
      snippet: start.length < raw.length ? start + "…" : start,
      tail: end.length < raw.length ? "…" + end : end,
      heading:
        node.name.startsWith("ATXHeading") ||
        node.name.startsWith("SetextHeading"),
    });
  }
  return blocks;
}
