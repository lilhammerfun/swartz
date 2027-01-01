/** One ordered selection per draft. Presentation limits never change the selected sources. */
import type { StoredFile } from "../../lib/files.ts";
import type { Mention, TextbookSelection } from "../../lib/types.ts";

/** A continuation identifies a position in a published snapshot, not a
 * private thread. The server resolves its visible context on first send. */
export type CommunityAnchor =
  | { kind: "conversation" }
  | { kind: "main" | "followUp"; turn: number }
  | { kind: "section"; index: number };

/** Keep original selections, including the edition and offsets of a linked passage. */
export type PromptReference =
  | { kind: "mention"; mention: Mention }
  | { kind: "quote"; text: string }
  | {
      kind: "community";
      text: string;
      shareId: string;
      anchor: CommunityAnchor;
    }
  | { kind: "textbook"; selection: TextbookSelection }
  | { kind: "file"; file: StoredFile };

/** Only the linked passage is singular in the run contract. Plain excerpts can accumulate. */
export function appendQuote(
  references: PromptReference[] = [],
  selection: TextbookSelection | string,
): PromptReference[] {
  return typeof selection === "string"
    ? [...references, { kind: "quote", text: selection }]
    : [
        ...references.filter((entry) => entry.kind !== "textbook"),
        { kind: "textbook", selection },
      ];
}

/** Plain excerpts become question text. Mentions and linked passages alone still need a question. */
export function hasQuestion({
  text,
  references,
}: {
  text: string;
  references?: PromptReference[];
}) {
  return (
    !!text.trim() ||
    !!references?.some(
      (item) =>
        item.kind === "file" || (item.kind === "quote" && item.text.trim()),
    )
  );
}

/** Expose uploaded originals to both file validation and the model capability check. */
export function promptFiles(references: PromptReference[] = []) {
  return references
    .filter((item) => item.kind === "file")
    .map((item) => item.file);
}

/** Use the authenticated original as a thumbnail, never the clipboard filename. */
export function isImage(item: PromptReference) {
  return item.kind === "file" && item.file.mime.startsWith("image/");
}

/** Fit the newest references in the pane, keeping a thumbnail whenever images exist.
 * A picture spans both rows. The counter uses a spare text cell before taking a column.
 * All measurements are CSS pixels, shared with the rendered grid. */
export function referenceLayout(items: PromptReference[], width: number) {
  const gap = 8;
  const row = 44;
  // A shared 4:3 tile spans both text rows. Use its exact width for overflow
  // and grid tracks so source dimensions never shift the other references.
  const imageWidth = ((row * 2 + gap) * 4) / 3;
  const labelMin = 124;
  const labelMax = 208;
  const counter = 48;
  const images = items.filter(isImage);
  const labels = items.filter((item) => !isImage(item));
  const rows = images.length ? 2 : 1;
  // Leave space for a text column in mixed drafts, even after a batch paste.
  const reserve = labels.length ? labelMin + gap : 0;
  let photos = Math.min(
    images.length,
    Math.max(1, Math.floor((width + gap - reserve) / (imageWidth + gap))),
  );
  if (
    photos < images.length &&
    !labels.length &&
    photos * (imageWidth + gap) + counter > width
  )
    photos = Math.max(1, photos - 1);

  const room = width - photos * (imageWidth + gap);
  const capacity = Math.max(0, Math.floor((room + gap) / (labelMin + gap)));
  let count = Math.min(labels.length, capacity * rows);
  // In text-only drafts the last label may shrink to fit the narrowest pane.
  if (!photos && labels.length) count = Math.max(1, count);
  const overflowing = photos + count < items.length;
  if (
    overflowing &&
    count % rows === 0 &&
    count > (photos ? 0 : 1) &&
    Math.ceil(count / rows) * (labelMin + gap) + counter > room
  )
    count--;
  const visible = [
    ...images.slice(images.length - photos),
    ...labels.slice(labels.length - count),
  ];
  // The strip groups pictures first. Keep the remaining selections in their original
  // order and compare by identity so identical excerpts are still independent.
  const hidden = items.filter((item) => !visible.includes(item));
  const paired = hidden.length > 0 && count % rows !== 0;
  const columns = Math.ceil(count / rows);
  const counterTrack = hidden.length && !paired ? counter + gap : 0;
  const minimum = Math.min(labelMin, Math.max(0, room - counterTrack));
  const tracks = [
    ...Array<string>(photos).fill(imageWidth + "px"),
    ...Array<string>(columns).fill(`minmax(${minimum}px, ${labelMax}px)`),
    ...(counterTrack ? [counter + "px"] : []),
  ];
  return {
    visible,
    hidden,
    style: {
      gap,
      gridTemplateRows: "repeat(" + rows + ", " + row + "px)",
      gridTemplateColumns: tracks.join(" "),
      justifyContent: "start",
    },
    paired,
  };
}
