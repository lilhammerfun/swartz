/** Toolbar and keyboard commands edit the same Markdown document in single undo steps. */
import { translate } from "../../../lib/i18n.ts";
import { isolateHistory, redo, undo } from "@codemirror/commands";
import {
  type ChangeSpec,
  type EditorState,
  type StateCommand,
  type TransactionSpec,
} from "@codemirror/state";
import type { KeyBinding } from "@codemirror/view";

/** Keep a formatting operation separate from the surrounding typed text. */
export function edit(spec: TransactionSpec): StateCommand {
  return ({ state, dispatch }) => {
    dispatch(
      state.update({
        ...spec,
        annotations: isolateHistory.of("full"),
        userEvent: "input.format",
        scrollIntoView: spec.scrollIntoView ?? true,
      }),
    );
    return true;
  };
}

/** Choose a fence longer than every literal backtick sequence in the selected text. */
function codeFence(text: string, minimum: number) {
  let width = minimum;
  for (const match of text.matchAll(/`+/g))
    width = Math.max(width, match[0].length + 1);
  return "`".repeat(width);
}

/** Wrap or unwrap a selection, keeping the text selected for subsequent formatting. */
function inline(mark: string, fallback: string): StateCommand {
  return (target) => {
    const { state } = target;
    let { from, to } = state.selection.main;
    const selected = state.sliceDoc(from, to);
    let text = selected || translate(fallback);
    const code = mark === "`";
    const delimiter = code ? codeFence(text, 1) : mark;
    const pad = code && (text.startsWith("`") || text.endsWith("`")) ? " " : "";
    let left = delimiter + pad;
    let right = pad + delimiter;

    /** Italics toggle the single star in a triple run, leaving paired bold marks alone. */
    function isBoldOnly(before: string, after: string) {
      return (
        mark === "*" &&
        before.endsWith("**") &&
        after.startsWith("**") &&
        !(before.endsWith("***") && after.startsWith("***"))
      );
    }
    const width = Math.max(3, left.length);
    const before = state.sliceDoc(Math.max(0, from - width), from);
    const after = state.sliceDoc(to, to + width);
    const included = code ? /^`+/.exec(selected)?.[0] : mark;
    if (
      before.endsWith(left) &&
      after.startsWith(right) &&
      !isBoldOnly(before, after)
    ) {
      from -= left.length;
      to += right.length;
      left = right = "";
    } else if (
      included &&
      selected.length >= included.length * 2 &&
      selected.startsWith(included) &&
      selected.endsWith(included) &&
      !isBoldOnly(selected, selected)
    ) {
      text = selected.slice(included.length, -included.length);
      left = right = "";
    }
    const anchor = from + left.length;
    return edit({
      changes: { from, to, insert: left + text + right },
      selection: { anchor, head: anchor + text.length },
    })(target);
  };
}

/** Select complete touched lines, excluding a trailing line where the selection ends at column zero. */
function selectedLines(state: EditorState) {
  const { from, to } = state.selection.main;
  const first = state.doc.lineAt(from);
  const last = state.doc.lineAt(Math.max(from, to - 1));
  return Array.from({ length: last.number - first.number + 1 }, (_, i) =>
    state.doc.line(first.number + i),
  );
}

/** Map both selection endpoints through prefix edits instead of selecting whole rewritten lines. */
function prefixes(
  build: (lines: string[]) => { remove: number; insert: string }[],
): StateCommand {
  return (target) => {
    const { state } = target;
    const lines = selectedLines(state);
    const changes: ChangeSpec[] = build(lines.map((line) => line.text)).map(
      ({ remove, insert }, i) => {
        const { from } = lines[i];
        return { from, to: from + remove, insert };
      },
    );
    const set = state.changes(changes);
    const { anchor, head } = state.selection.main;
    return edit({
      changes: set,
      selection: { anchor: set.mapPos(anchor, 1), head: set.mapPos(head, 1) },
    })(target);
  };
}

/** Cycle ATX headings, set an explicit level, or adjust the size of an existing heading. */
function heading(level: number | "cycle" | "larger" | "smaller"): StateCommand {
  const command = prefixes((lines) =>
    lines.map((line) => {
      const match = /^( {0,3})(#{1,6})(?:[ \t]+|$)/.exec(line);
      const current = match?.[2].length ?? 0;
      const next =
        typeof level === "number"
          ? level
          : level === "cycle"
            ? (current + 1) % 7
            : current === 0
              ? 0
              : Math.max(
                  1,
                  Math.min(6, current + (level === "larger" ? -1 : 1)),
                );
      return {
        remove: match?.[0].length ?? 0,
        insert: (match?.[1] ?? "") + (next ? "#".repeat(next) + " " : ""),
      };
    }),
  );
  if (level !== "larger" && level !== "smaller") return command;
  // Preserve browser zoom shortcuts when the user is not editing a heading.
  return (target) =>
    selectedLines(target.state).some((line) =>
      /^ {0,3}#{1,6}(?:[ \t]+|$)/.test(line.text),
    ) && command(target);
}

const listPrefix =
  /^([ \t]*)(?:([-+*]|\d+[.)])[ \t]+(\[[ xX]\](?:[ \t]+|$))?)?/;

/** Switch list kind without stacking markers; counters restart when a nested list ends. */
function list(kind: "bullet" | "number" | "task"): StateCommand {
  return prefixes((lines) => {
    const rows = lines.map((line) => {
      const [prefix, indent, marker, task] = listPrefix.exec(line)!;
      return {
        prefix,
        indent,
        task,
        kind: task
          ? "task"
          : !marker
            ? null
            : /^\d/.test(marker)
              ? "number"
              : "bullet",
      };
    });
    const clear = rows.every((row) => row.kind === kind);
    const counts = new Map<number, number>();
    return rows.map(({ prefix, indent, task }) => {
      const depth = indent.replaceAll("\t", "    ").length;
      for (const d of counts.keys()) if (d > depth) counts.delete(d);
      const number = (counts.get(depth) ?? 0) + 1;
      counts.set(depth, number);
      const marker =
        kind === "number"
          ? number + ". "
          : kind === "task"
            ? "- " + (task ?? "[ ] ")
            : "- ";
      return { remove: prefix.length, insert: indent + (clear ? "" : marker) };
    });
  });
}

/** Toggle one task's check state without resetting its indentation or numbering. */
const toggleTask: StateCommand = (target) => {
  const { state } = target;
  const line = state.doc.lineAt(state.selection.main.head);
  const match = /^([ \t]*(?:[-+*]|\d+[.)])[ \t]+\[)([ xX])\](?=\s|$)/.exec(
    line.text,
  );
  if (!match) return list("task")(target);
  const from = line.from + match[1].length;
  return edit({
    changes: { from, to: from + 1, insert: match[2] === " " ? "x" : " " },
  })(target);
};

/** Replace selected text and put the selection inside the inserted Markdown. */
export function insertText(
  text: string,
  start = text.length,
  end = start,
): StateCommand {
  return (target) => {
    const { from, to } = target.state.selection.main;
    return edit({
      changes: { from, to, insert: text },
      selection: { anchor: from + start, head: from + end },
    })(target);
  };
}

/** Keep a block separate from surrounding paragraphs, including Setext heading syntax. */
function insertBlock(text: string): StateCommand {
  return (target) => {
    const { state } = target;
    const { from, to } = state.selection.main;
    const before = state.sliceDoc(Math.max(0, from - 2), from);
    const after = state.sliceDoc(to, to + 2);
    const prefix =
      !from || before === "\n\n" ? "" : before.endsWith("\n") ? "\n" : "\n\n";
    const suffix =
      after === "\n\n" ? "" : !after || after.startsWith("\n") ? "\n" : "\n\n";
    // Place the caret on the blank line below so the new block immediately renders.
    return edit({
      changes: { from, to, insert: prefix + text + suffix },
      selection: { anchor: from + prefix.length + text.length + 1 },
    })(target);
  };
}

/** Wrap a selection or the current line, choosing a fence longer than any contained run. */
const codeBlock: StateCommand = (target) => {
  const { state } = target;
  const range = state.selection.main;
  const { from, to } = range.empty ? state.doc.lineAt(range.from) : range;
  const source = state.sliceDoc(from, to);
  const fence = codeFence(source, 3);
  const start =
    (from === state.doc.lineAt(from).from ? "" : "\n") + fence + "\n";
  const end = "\n" + fence + (to === state.doc.lineAt(to).to ? "" : "\n");
  return edit({
    changes: { from, to, insert: start + source + end },
    selection: { anchor: from + start.length + source.length },
  })(target);
};

/** Insert a new line adjacent to the selection without replacing any selected content. */
function newLine(before: boolean): StateCommand {
  return (target) => {
    const { state } = target;
    const { from, to } = state.selection.main;
    const at = before ? state.doc.lineAt(from).from : state.doc.lineAt(to).to;
    return edit({
      changes: { from: at, insert: "\n" },
      selection: { anchor: before ? at : at + 1 },
    })(target);
  };
}

export const commands = {
  heading: heading("cycle"),
  bold: inline("**", "bold text"),
  italic: inline("*", "italic text"),
  strike: inline("~~", "struck text"),
  inlineCode: inline("`", "code"),
  link: (target) => {
    const { state } = target;
    const { from, to } = state.selection.main;
    const label = state.sliceDoc(from, to) || translate("link text");
    const text = "[" + label + "](https://)";
    return insertText(text, label.length + 3, text.length - 1)(target);
  },
  bullet: list("bullet"),
  ordered: list("number"),
  task: list("task"),
  indent: prefixes((lines) => lines.map(() => ({ remove: 0, insert: "    " }))),
  outdent: prefixes((lines) =>
    lines.map((line) => ({
      remove: /^(?:\t| {1,4})/.exec(line)?.[0].length ?? 0,
      insert: "",
    })),
  ),
  quote: prefixes((lines) => {
    const clear = lines.every((line) => /^> ?/.test(line));
    return lines.map((line) => ({
      remove: clear ? (line.startsWith("> ") ? 2 : 1) : 0,
      insert: clear ? "" : "> ",
    }));
  }),
  rule: insertBlock("---"),
  codeBlock,
  before: newLine(true),
  after: newLine(false),
  table: insertBlock("| Column 1 | Column 2 |\n| --- | --- |\n|  |  |"),
  undo,
  redo,
} satisfies Record<string, StateCommand>;

/** Keep Tab available to leave the editor except when indenting a list or a selection. */
function tabIndent(command: StateCommand): StateCommand {
  return (target) => {
    const { doc, selection } = target.state;
    if (
      selection.main.empty &&
      !listPrefix.exec(doc.lineAt(selection.main.head).text)?.[2]
    )
      return false;
    return command(target);
  };
}

export const formatKeys: KeyBinding[] = [
  { key: "Mod-b", run: commands.bold },
  { key: "Mod-i", run: commands.italic },
  { key: "Mod-e", run: commands.inlineCode },
  { key: "Mod-k", run: commands.link },
  { key: "Mod-Shift-x", run: commands.strike },
  { key: "Mod-Shift-j", run: toggleTask },
  { key: "Mod-Enter", run: toggleTask },
  { key: "Mod-=", run: heading("larger") },
  { key: "Mod--", run: heading("smaller") },
  { key: "Mod-Shift-z", run: redo },
  ...[1, 2, 3, 4, 5, 6].map((level) => ({
    key: "Mod-Alt-" + level,
    run: heading(level),
  })),
  {
    key: "Tab",
    run: tabIndent(commands.indent),
    shift: tabIndent(commands.outdent),
  },
];
