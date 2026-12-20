"use client";
/** Use a single temporary CodeMirror input for the active cell. The parent
 * note owns undo, autosave and structural edits. Other cells render static text. */
import { useLayoutEffect, useRef } from "react";
import { EditorState, Transaction, type StateCommand } from "@codemirror/state";
import { EditorView, keymap } from "@codemirror/view";
import { defaultKeymap, insertNewline } from "@codemirror/commands";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import {
  Streamdown,
  defaultRehypePlugins,
  type StreamdownProps,
} from "streamdown";
import { commands, focusBeside, formatKeys } from "./commands";
import { liveMarkdown } from "./preview";
import { imageCaptions } from "../image-captions";
import { supportedImage } from "./images";

// Keep Streamdown's complete sanitizer and hardening pipeline. Its default
// protocol list strips local raster data before the image renderer sees it.
const cellPlugins: StreamdownProps["rehypePlugins"] = Object.values(
  defaultRehypePlugins,
).map((plugin) => {
  if (plugin !== defaultRehypePlugins.sanitize || !Array.isArray(plugin))
    return plugin;
  const [sanitize, schema] = plugin;
  return [
    sanitize,
    {
      ...schema,
      protocols: {
        ...schema.protocols,
        src: [...schema.protocols.src, "data"],
      },
    },
  ];
});

export const cellCommands = new Set<StateCommand>([
  commands.before,
  commands.after,
  commands.bold,
  commands.italic,
  commands.strike,
  commands.inlineCode,
  commands.link,
  commands.undo,
  commands.redo,
]);

/** Resolve the actual focused cell. Its parent selection may be in another paragraph. */
export function formatCell(view: EditorView, command: StateCommand) {
  const input = view.dom.ownerDocument.activeElement;
  if (
    !(input instanceof HTMLElement) ||
    !view.dom.contains(input) ||
    !input.closest(".md-cell-input")
  )
    return false;
  if (command === commands.before || command === commands.after) {
    const frame = input.closest<HTMLElement>(".md-block");
    if (frame) focusBeside(view, frame, command === commands.before);
  } else if (command === commands.undo || command === commands.redo) {
    command(view);
  } else if (cellCommands.has(command)) {
    const cell = EditorView.findFromDOM(input);
    if (cell && cell !== view) command(cell);
  }
  return true;
}

/** Inline shortcuts work on the cell's selection. Parent history handles undo and redo. */
const cellKeys = formatKeys.filter(
  ({ run }) =>
    run && run !== commands.redo && cellCommands.has(run as StateCommand),
);

/** Only mount an editor for a focused cell. Native composition and image
 * decorations keep the caret out of base64 data without encoding a second draft. */
export function CellInput({
  label,
  text,
  onChange,
  onBlur,
}: {
  label: string;
  text: string;
  onChange: (text: string, event: string) => void;
  onBlur: () => void;
}) {
  const parent = useRef<HTMLDivElement>(null);
  const input = useRef<EditorView | null>(null);
  const change = useRef(onChange);
  change.current = onChange;
  useLayoutEffect(() => {
    const view = new EditorView({
      parent: parent.current!,
      state: EditorState.create({
        doc: text,
        selection: { anchor: text.length },
        extensions: [
          markdown({ base: markdownLanguage, addKeymap: false }),
          EditorView.lineWrapping,
          EditorView.contentAttributes.of({ "aria-label": label }),
          keymap.of([
            ...cellKeys,
            { key: "Enter", run: insertNewline },
            ...defaultKeymap,
          ]),
          liveMarkdown,
          EditorView.updateListener.of((update) => {
            if (
              update.docChanged &&
              update.transactions.every(
                (t) => t.annotation(Transaction.addToHistory) !== false,
              )
            )
              change.current(
                update.state.doc.toString(),
                update.transactions[0].annotation(Transaction.userEvent) ??
                  "input.type",
              );
          }),
        ],
      }),
    });
    input.current = view;
    view.focus();
    view.dom.scrollIntoView({ block: "nearest", inline: "nearest" });
    return () => {
      input.current = null;
      view.destroy();
    };
  }, []);
  // Parent undo or an external replacement can change a mounted cell. Do
  // not echo the replacement or erase trailing spaces during normal typing.
  useLayoutEffect(() => {
    const view = input.current!;
    const current = view.state.doc.toString();
    if (current.replace(/^[ \t]+|[ \t]+$/g, "") === text) return;
    view.dispatch({
      changes: { from: 0, to: current.length, insert: text },
      selection: {
        anchor: Math.min(text.length, view.state.selection.main.head),
      },
      annotations: Transaction.addToHistory.of(false),
    });
  }, [text]);
  return <div className="md-cell-input" ref={parent} onBlur={onBlur} />;
}

/** Keep Markdown formatting and images visible when leaving a cell. Never
 * include embedded payloads in its accessible label or render arbitrary HTML. */
export function CellDisplay({
  text,
  label,
  onFocus,
}: {
  text: string;
  label: string;
  onFocus: () => void;
}) {
  return (
    <div
      className="md-cell"
      tabIndex={0}
      role="button"
      aria-label={label + " " + imageCaptions(text)}
      onFocus={onFocus}
    >
      {/[\*_~`\[]|<img\s/i.test(text) ? (
        <Streamdown
          mode="static"
          controls={false}
          rehypePlugins={cellPlugins}
          allowedElements={[
            "p",
            "em",
            "strong",
            "del",
            "code",
            "br",
            "a",
            "img",
          ]}
          unwrapDisallowed
          components={{
            img: ({ src, alt }) =>
              typeof src === "string" && supportedImage(src) ? (
                <img src={src} alt={alt ?? ""} referrerPolicy="no-referrer" />
              ) : (
                <>{alt}</>
              ),
          }}
        >
          {text}
        </Streamdown>
      ) : (
        text
      )}
    </div>
  );
}
