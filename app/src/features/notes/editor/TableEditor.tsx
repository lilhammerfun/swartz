"use client";
/** Cells edit source ranges in the parent CodeMirror history. The table view
 * owns transient focus only, never an independent note or save timer. */
import { useTranslation } from "react-i18next";
import { useState, useLayoutEffect, type KeyboardEvent } from "react";
import { createRoot, type Root } from "react-dom/client";
import { EditorState, type StateCommand } from "@codemirror/state";
import {
  runScopeHandlers,
  WidgetType,
  type EditorView,
} from "@codemirror/view";
import { IconDots } from "@tabler/icons-react";
import { Streamdown } from "streamdown";
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
} from "@/components/ui/dropdown-menu";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { commands, edit } from "./commands";
import {
  cellSource,
  changeTable,
  columnAlignment,
  type TableAction,
  type TableData,
} from "./table";

/** Block operations would edit a stale caret outside the active cell. */
export const cellCommands = new Set<StateCommand>([
  commands.bold,
  commands.italic,
  commands.strike,
  commands.inlineCode,
  commands.link,
  commands.undo,
  commands.redo,
]);

/** Apply inline commands to the native selection in a table cell. */
export function formatCell(view: EditorView, command: StateCommand) {
  const input = view.dom.ownerDocument.activeElement;
  if (!(input instanceof HTMLTextAreaElement) || !view.dom.contains(input))
    return false;
  if (!cellCommands.has(command)) return true;
  if (command === commands.undo || command === commands.redo) {
    input.blur();
    command(view);
    return true;
  }
  const state = EditorState.create({
    doc: input.value,
    selection: { anchor: input.selectionStart, head: input.selectionEnd },
  });
  return command({
    state,
    dispatch: (transaction) => {
      input.value = transaction.newDoc.toString();
      input.setSelectionRange(
        transaction.newSelection.main.from,
        transaction.newSelection.main.to,
      );
      input.dispatchEvent(new Event("input", { bubbles: true }));
    },
  });
}

/** Keep an active native text control for IME composition. Other cells render inline Markdown. */
function TableEditor({
  view,
  host,
  table,
  source,
}: {
  view: EditorView;
  host: HTMLElement;
  table: TableData;
  source: string;
}) {
  const { t: tr } = useTranslation();

  const [selected, setSelected] = useState([0, 0]);
  const [row, col] = selected;
  const [editing, setEditing] = useState(false);
  const { rows, columns } = table;
  useLayoutEffect(() => view.requestMeasure(), [table, editing, view]);
  /** Only rewrite the whole block for explicit structural operations. */
  function change(action: TableAction) {
    const from = view.posAtDOM(host);
    edit({
      changes: {
        from,
        to: from + source.length,
        insert: changeTable(table, row, col, action),
      },
      // The document caret can be far away while the user works inside a widget.
      scrollIntoView: false,
    })(view);
    setSelected([0, 0]);
    setEditing(false);
  }
  /** Source offsets are relative to the table; the user can edit preceding text at any time. */
  function commit(input: HTMLTextAreaElement) {
    const cell = rows[row]?.[col];
    const value = input.value.replace(/^[ \t]+|[ \t]+$/g, "");
    if (!cell || value === cell.text) return;
    const start = view.posAtDOM(host);
    view.dispatch({
      changes: {
        from: start + cell.from,
        to: start + cell.to,
        insert: cellSource(value),
      },
      userEvent: "input.type",
    });
  }
  /** Use the note history for edits and retain native tab order through the other cells. */
  function keydown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      event.currentTarget.blur();
      return;
    }
    if (!event.metaKey && !event.ctrlKey) return;
    const key = event.key.toLowerCase();
    if (key === "s" && !event.shiftKey) {
      if (runScopeHandlers(view, event.nativeEvent, "editor")) {
        event.preventDefault();
        event.stopPropagation();
      }
      return;
    }
    const keys: Record<string, StateCommand> = {
      z: event.shiftKey ? commands.redo : commands.undo,
      y: commands.redo,
      b: commands.bold,
      i: commands.italic,
      e: commands.inlineCode,
      k: commands.link,
      ...(event.shiftKey && { x: commands.strike }),
    };
    const command = keys[key];
    if (!command) return;
    event.preventDefault();
    event.stopPropagation();
    formatCell(view, command);
  }
  /** A table header stays in place when rows are added or removed. */
  function renderRow(r: number) {
    const Tag = r === 0 ? "th" : "td";
    return (
      <tr key={r}>
        {rows[r].map((cell, c) => {
          const active = editing && row === r && col === c;
          const label = tr("Row {{row}}, column {{column}}", {
            row: r + 1,
            column: c + 1,
          });
          return (
            <Tag
              key={c}
              style={{ textAlign: columnAlignment(table.dividers[c]) }}
            >
              {active ? (
                <Textarea
                  autoFocus
                  aria-label={label}
                  rows={1}
                  defaultValue={cell.text}
                  onKeyDown={keydown}
                  onInput={(event) => {
                    if (!(event.nativeEvent as InputEvent).isComposing)
                      commit(event.currentTarget);
                  }}
                  onCompositionEnd={(event) => commit(event.currentTarget)}
                  onBlur={() => setEditing(false)}
                />
              ) : (
                <div
                  className="md-cell"
                  tabIndex={0}
                  role="button"
                  aria-label={label + ": " + cell.text}
                  onFocus={() => {
                    setSelected([r, c]);
                    setEditing(true);
                  }}
                >
                  {/[*_~`\[]/.test(cell.text) ? (
                    <Streamdown
                      mode="static"
                      controls={false}
                      allowedElements={[
                        "p",
                        "em",
                        "strong",
                        "del",
                        "code",
                        "br",
                      ]}
                      unwrapDisallowed
                    >
                      {cell.text}
                    </Streamdown>
                  ) : (
                    cell.text
                  )}
                </div>
              )}
            </Tag>
          );
        })}
      </tr>
    );
  }
  return (
    <>
      <div className="md-table-scroll">
        <table>
          <thead>{renderRow(0)}</thead>
          <tbody>{rows.slice(1).map((_, i) => renderRow(i + 1))}</tbody>
        </table>
      </div>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            aria-label={tr("Table actions")}
            title={tr("Table actions")}
            variant="ghost"
            size="icon-xs"
          >
            <IconDots />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem onSelect={() => change("add-row")}>
            {tr("Insert row below")}
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => change("add-column")}>
            {tr("Insert column right")}
          </DropdownMenuItem>
          <DropdownMenuItem
            disabled={!row}
            onSelect={() => change("remove-row")}
          >
            {tr("Delete row")}
          </DropdownMenuItem>
          <DropdownMenuItem
            disabled={columns < 2}
            onSelect={() => change("remove-column")}
          >
            {tr("Delete column")}
          </DropdownMenuItem>
          <DropdownMenuItem
            onSelect={() => {
              view.dispatch({ selection: { anchor: view.posAtDOM(host) } });
              requestAnimationFrame(() => view.focus());
            }}
          >
            {tr("Edit Markdown")}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </>
  );
}

const roots = new WeakMap<HTMLElement, Root>();

/** Reuse the widget root through source updates so the active cell keeps its native selection. */
export class TableWidget extends WidgetType {
  /** Parsed cells and alignment for the current source. */
  readonly table: TableData;
  /** Original text, including spacing not present in the rendered cells. */
  readonly source: string;
  constructor(table: TableData, source: string) {
    super();
    this.table = table;
    this.source = source;
  }
  /** Position changes alone do not change a table. */
  eq(other: TableWidget) {
    return other.source === this.source;
  }
  /** Mount a cell editor only for visible tables. */
  toDOM(view: EditorView) {
    const dom = document.createElement("div");
    dom.className = "md-table";
    const root = createRoot(dom);
    roots.set(dom, root);
    root.render(
      <TableEditor
        view={view}
        host={dom}
        source={this.source}
        table={this.table}
      />,
    );
    return dom;
  }
  /** Keep the active textarea mounted across edits and input method composition. */
  updateDOM(dom: HTMLElement, view: EditorView) {
    const root = roots.get(dom);
    if (!root) return false;
    root.render(
      <TableEditor
        view={view}
        host={dom}
        source={this.source}
        table={this.table}
      />,
    );
    return true;
  }
  /** Let the outer React commit finish before unmounting this nested root. */
  destroy(dom: HTMLElement) {
    const root = roots.get(dom);
    roots.delete(dom);
    queueMicrotask(() => root?.unmount());
  }
}
