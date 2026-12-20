/** Images remain portable Markdown. A resized image uses a small HTML subset;
 * never mount the note's HTML, styles or event handlers into the editor. */
import { translate } from "../../../lib/i18n.ts";
import { Facet, type EditorState, type Text } from "@codemirror/state";
import { WidgetType, type EditorView } from "@codemirror/view";
import type { SyntaxNode } from "@lezer/common";
import type { Note } from "../../../lib/types.ts";
import { notePayload } from "../note-store.ts";
import { imageAttributes } from "../image-captions.ts";
import { blockFrame, edit } from "./commands.ts";
import { dragWidth } from "../../../lib/drag-width.ts";

/** Portable image data. The PNG title identifies scenes that can be reopened for drawing. */
export type NoteImage = {
  /** Explicit HTTP(S) address or an embedded raster image. */
  src: string;
  /** Fallback text for inaccessible images and note summaries. */
  alt: string;
  /** Optional Markdown image title, preserved on resize. */
  title?: string;
  /** Preferred display width in CSS pixels, limited by the available column. */
  width?: number;
  /** Optional horizontal alignment in the note. */
  align?: "left" | "center" | "right";
};
/** A modal must never reuse stale offsets after an external draft replacement. */
export type SelectedImage = NoteImage & {
  /** Immutable document in which the user selected the preview. */
  doc: Text;
  /** Start of the image source. */
  from: number;
  /** Exclusive end of the image source. */
  to: number;
};

export const imageEditor =
  Facet.define<
    (
      image: SelectedImage,
      change?: Partial<Pick<NoteImage, "width" | "align">>,
    ) => void
  >();
// The note API limits the entire JSON request, including the base64 payload.
const maxNoteBytes = 4 * 1024 * 1024;
const oversizedImage =
  "This image would exceed the note size limit. Choose a smaller image.";

/** Do not navigate to local files or invoke executable URLs from a note. */
export function supportedImage(source: string) {
  return /^(?:https?:\/\/|data:image\/(?:png|jpeg|webp|gif);base64,)/i.test(
    source,
  );
}

/** Parse ordinary inline images and isolated image tags without consuming nearby prose. */
export function parseImage(
  state: EditorState,
  node: SyntaxNode,
): NoteImage | undefined {
  if (node.name === "Image") {
    const url = node.getChild("URL");
    if (!url) return;
    const src = state.sliceDoc(url.from, url.to).replace(/^<(.+)>$/, "$1");
    if (!supportedImage(src)) return;
    const [first, last] = node.getChildren("LinkMark");
    const title = node.getChild("LinkTitle");
    return {
      src,
      alt: state.sliceDoc(first.to, last.from),
      title: title ? state.sliceDoc(title.from + 1, title.to - 1) : undefined,
    };
  }
  const markup = state.sliceDoc(node.from, node.to);
  if (!/^<img\s[^>]+>$/i.test(markup)) return;
  const attributes = imageAttributes(markup);
  const src = attributes.get("src");
  if (!src || !supportedImage(src)) return;
  const width = Number(attributes.get("width"));
  const align = attributes.get("align");
  return {
    src,
    alt: attributes.get("alt") ?? "",
    title: attributes.get("title"),
    width: Number.isSafeInteger(width) && width > 0 ? width : undefined,
    align:
      align === "right" || align === "center" || align === "left"
        ? align
        : undefined,
  };
}

/** Preserve unmodified Markdown syntax where size and alignment do not need HTML. */
export function imageMarkup(image: NoteImage) {
  const { src, alt, width, align, title } = image;
  /** Quote attribute values so captions cannot create additional attributes. */
  const escape = (text: string) =>
    text
      .replaceAll("&", "&amp;")
      .replaceAll('"', "&quot;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;");
  if (
    !width &&
    !align &&
    !/[\[\]\\]/.test(alt) &&
    !/[()\s]/.test(src) &&
    !title?.includes('"')
  ) {
    return "![" + alt + "](" + src + (title ? ' "' + title + '"' : "") + ")";
  }
  return (
    '<img alt="' +
    escape(alt) +
    '" src="' +
    escape(src) +
    '"' +
    (title ? ' title="' + escape(title) + '"' : "") +
    (width ? ' width="' + width + '"' : "") +
    (align ? ' align="' + align + '"' : "") +
    " />"
  );
}

/** Preview using an image element only, with controls outside the editable source. */
export class ImagePreview extends WidgetType {
  /** Original source and portable display settings. */
  readonly image: NoteImage;
  /** Length of the replacement span in the current document. */
  readonly length: number;
  /** Only standalone images provide paragraph insertion at their edges. */
  readonly standalone: boolean;
  /** Store relative offsets so moving the image does not require reloading it. */
  constructor(image: NoteImage, length: number, standalone: boolean) {
    super();
    this.image = image;
    this.length = length;
    this.standalone = standalone;
  }
  /** Reuse a loaded image until its data or display options change. */
  eq(other: ImagePreview) {
    const { src, alt, width, title, align } = this.image;
    return (
      other.length === this.length &&
      other.standalone === this.standalone &&
      other.image.src === src &&
      other.image.alt === alt &&
      other.image.width === width &&
      other.image.title === title &&
      other.image.align === align
    );
  }
  /** Create a real button so image editing is available without a pointer. */
  toDOM(view: EditorView) {
    const img = document.createElement("img");
    img.alt = this.image.alt || translate("Image");
    img.referrerPolicy = "no-referrer";
    if (this.image.width) img.width = this.image.width;
    img.onload = () => view.requestMeasure();
    img.onerror = () => {
      img.alt = translate("Image unavailable: {{label}}", { label: img.alt });
    };
    img.src = this.image.src;
    const update = view.state.facet(imageEditor)[0];
    // A table cell displays the same image but has no block-layout controls.
    if (!update) return img;
    const panel = document.createElement("span");
    panel.className = "md-image";
    panel.dataset.align = this.image.align ?? "left";
    const frame = this.standalone
      ? blockFrame(view, panel, this.length)
      : panel;
    const button = document.createElement("button");
    button.type = "button";
    button.className = "md-image-open";
    button.setAttribute(
      "aria-label",
      translate("Edit image: {{label}}", { label: img.alt }),
    );
    button.append(img);
    /** Re-read the position at activation after any preceding edits. */
    const apply = (change?: Partial<Pick<NoteImage, "width" | "align">>) => {
      if (!frame.isConnected) return;
      const from = view.posAtDOM(frame);
      update(
        {
          ...this.image,
          doc: view.state.doc,
          from,
          to: from + this.length,
        },
        change,
      );
    };
    button.onclick = () => apply();
    const controls = document.createElement("span");
    controls.className = "md-image-align";
    for (const [align, label] of [
      ["left", "Left"],
      ["center", "Center"],
      ["right", "Right"],
    ] as const) {
      const action = document.createElement("button");
      action.type = "button";
      action.textContent = translate(label);
      action.setAttribute(
        "aria-pressed",
        String(panel.dataset.align === align),
      );
      action.onclick = () => apply({ align });
      controls.append(action);
    }
    const handle = document.createElement("button");
    handle.type = "button";
    handle.className = "md-resize-image";
    handle.title = translate("Resize image");
    handle.setAttribute("aria-label", handle.title);
    handle.onpointerdown = (event) => {
      handle.focus({ preventScroll: true });
      const start = img.getBoundingClientRect().width;
      const previous = img.style.width;
      const max = frame.parentElement!.clientWidth;
      const factor =
        this.image.align === "center"
          ? 2
          : this.image.align === "right"
            ? -1
            : 1;
      /** Move the free edge and scale a centered image around its midpoint. */
      const width = (delta: number) =>
        Math.max(1, Math.min(max, Math.round(start + delta * factor)));
      dragWidth(
        handle,
        event,
        (delta) => {
          img.style.width = width(delta) + "px";
        },
        (delta) => apply({ width: width(delta) }),
        () => {
          img.style.width = previous;
        },
      );
    };
    handle.onkeydown = (event) => {
      if (
        !["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(event.key)
      )
        return;
      event.preventDefault();
      const step = event.shiftKey ? 50 : 10;
      const delta =
        event.key === "ArrowLeft" || event.key === "ArrowUp" ? -step : step;
      const from = view.posAtDOM(frame);
      apply({
        width: Math.max(
          1,
          Math.min(frame.parentElement!.clientWidth, img.width + delta),
        ),
      });
      // Resizing replaces the Markdown span and its controls. Return focus to
      // the new handle at that same source position for consecutive key presses.
      for (const next of view.contentDOM.querySelectorAll<HTMLButtonElement>(
        ".md-resize-image",
      )) {
        const widget = next.closest(
          this.standalone ? ".md-block" : ".md-image",
        );
        if (widget && view.posAtDOM(widget) === from) {
          next.focus({ preventScroll: true });
          break;
        }
      }
    };
    panel.append(button, controls, handle);
    return frame;
  }
}

/** Keep binary data in a portable image URL; PNG drawings include their editable scene. */
export async function imageData(file: Blob) {
  if (!/^image\/(png|jpeg|gif|webp)$/.test(file.type))
    throw new Error(translate("Choose a PNG, JPEG, GIF or WebP image."));
  if (Math.ceil(file.size / 3) * 4 >= maxNoteBytes)
    throw new Error(translate(oversizedImage));
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () =>
      reject(new Error(translate("Unable to read this image.")));
    reader.readAsDataURL(file);
  });
}

/** Include UTF-8 text and JSON escaping in the existing 4 MiB API limit. */
export function checkImageSize(note: Note, markdown: string) {
  if (new Blob([notePayload({ ...note, markdown })]).size > maxNoteBytes)
    throw new Error(translate(oversizedImage));
}

/** Avoid inserting a binary payload that the note JSON endpoint cannot accept. */
export function placeImage(
  view: EditorView,
  validateImage: (markdown: string) => void,
  image: NoteImage,
  range: { from: number; to: number },
  replacing = false,
) {
  const { from, to } = range;
  const markup = imageMarkup(image);
  const state = view.state;
  const insert = replacing
    ? markup
    : (state.doc.lineAt(from).from === from ? "" : "\n") +
      markup +
      (state.doc.lineAt(to).to === to ? "" : "\n");
  const changes = state.changes({ from, to, insert });
  validateImage(changes.apply(state.doc).toString());
  edit({
    changes,
    selection: { anchor: from + insert.length },
    scrollIntoView: !replacing,
  })(view);
}
