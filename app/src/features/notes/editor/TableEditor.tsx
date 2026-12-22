"use client";
/** A table is a projection of a single source range in the note. Both menus
 * and keyboard navigation operate on that range through the same commands. */
import { useTranslation } from "react-i18next";
import {
  useRef,
  useState,
  useLayoutEffect,
  useEffect,
  type KeyboardEvent,
} from "react";
import { createRoot, type Root } from "react-dom/client";
import {
  runScopeHandlers,
  WidgetType,
  type EditorView,
} from "@codemirror/view";
import { IconDots } from "@tabler/icons-react";
import { ContextMenu } from "radix-ui";
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
} from "@/components/ui/dropdown-menu";
import { Button } from "@/components/ui/button";
import { i18n } from "@/lib/i18n";
import { CellDisplay, CellInput, formatCell } from "./TableCell";
import { blockFrame, commands, edit } from "./commands";
import { copyTable, resizeColumn } from "./table-dom";
import {
  cellSource,
  changeTable,
  columnAlignment,
  widthComment,
  type TableAction,
  type TableData,
} from "./table";

/** Keep selection local to the visible table while forwarding every edit to the note. */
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
  // CodeMirror widgets mount in their own React root, outside LanguageProvider.
  const { t: tr } = useTranslation(undefined, { i18n });
  const element = useRef<HTMLTableElement>(null);
  const [selected, setSelected] = useState([0, 0]);
  const [editing, setEditing] = useState(false);
  const [copyStatus, setCopyStatus] = useState("");
  const { rows, columns, widths } = table;
  const row = Math.min(selected[0], rows.length - 1);
  const col = Math.min(selected[1], columns - 1);
  const total = widths?.reduce((sum, width) => sum + width, 0);
  useLayoutEffect(() => view.requestMeasure(), [table, editing, view]);
  useEffect(() => {
    if (!copyStatus) return;
    const timer = setTimeout(() => setCopyStatus(""), 2500);
    return () => clearTimeout(timer);
  }, [copyStatus]);
  /** Enter a cell, including the first cell of a row just added by Tab. */
  function select(r: number, c: number) {
    setSelected([r, c]);
    setEditing(true);
  }
  /** Structural commands are isolated undo steps. Tab alone continues typing. */
  function change(action: TableAction, advance = false) {
    const from = view.posAtDOM(host);
    edit({
      changes: {
        from,
        to: from + source.length,
        insert: changeTable(table, row, col, action),
      },
      scrollIntoView: false,
    })(view);
    if (advance) select(row + 1, 0);
    else setEditing(false);
  }
  /** Replace only the metadata line, leaving whitespace and cell markup intact. */
  function saveWidths(next: number[]) {
    if (!host.isConnected) return;
    const from = view.posAtDOM(host);
    edit({
      changes: { from, to: from + table.offset, insert: widthComment(next) },
      scrollIntoView: false,
    })(view);
  }
  /** Resolve the current source position after any earlier paragraph edits. */
  function commit(text: string, userEvent: string) {
    const cell = rows[row][col];
    const value = text.replace(/^[ \t]+|[ \t]+$/g, "");
    if (value === (cell?.text ?? "")) return;
    const start = view.posAtDOM(host);
    const header = start + table.offset;
    view.dispatch({
      changes: cell
        ? {
            from: header + cell.from,
            to: header + cell.to,
            insert: cellSource(value),
          }
        : {
            from: start,
            to: start + source.length,
            insert: changeTable(table, row, col, { text: value }),
          },
      userEvent,
    });
  }
  /** Enter stays in the cell. Tab and Shift+Tab traverse the rectangular grid. */
  function keydown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.nativeEvent.isComposing) return;
    const key = event.key.toLowerCase();
    if (event.metaKey || event.ctrlKey) {
      if (key === "s") {
        if (!runScopeHandlers(view, event.nativeEvent, "editor")) return;
      } else if (key === "z" || key === "y") {
        formatCell(
          view,
          key === "y" || event.shiftKey ? commands.redo : commands.undo,
        );
      } else return;
    } else if (key === "escape") {
      setEditing(false);
      host.querySelector<HTMLElement>(".md-table-actions")?.focus();
    } else if (key === "tab") {
      const index = row * columns + col + (event.shiftKey ? -1 : 1);
      if (index < 0) return;
      if (index === rows.length * columns) change("add-row", true);
      else select(Math.floor(index / columns), index % columns);
    } else return;
    event.preventDefault();
    event.stopPropagation();
  }
  /** Only the focused cell needs a live input. Missing trailing cells in GFM
   * behave like empty cells until their first edit. */
  function renderRow(r: number) {
    const Tag = r === 0 ? "th" : "td";
    return (
      <tr key={r}>
        {table.dividers.map((divider, c) => {
          const text = rows[r][c]?.text ?? "";
          const label = tr("Row {{row}}, column {{column}}", {
            row: r + 1,
            column: c + 1,
          });
          return (
            <Tag
              key={c}
              data-cell-offset={
                rows[r][c] ? table.offset + rows[r][c].from : undefined
              }
              style={{ textAlign: columnAlignment(divider) }}
              onContextMenu={() => setSelected([r, c])}
              onPointerDown={(event) => {
                if (event.pointerType === "touch") setSelected([r, c]);
              }}
            >
              {editing && row === r && col === c ? (
                <div onKeyDownCapture={keydown}>
                  <CellInput
                    text={text}
                    label={label}
                    onChange={commit}
                    onBlur={() => setEditing(false)}
                  />
                </div>
              ) : (
                <CellDisplay
                  text={text}
                  label={label}
                  onFocus={() => select(r, c)}
                />
              )}
              {r === 0 && (
                <button
                  type="button"
                  className="md-resize-column"
                  aria-label={tr("Resize column {{column}}", { column: c + 1 })}
                  title={tr("Resize column")}
                  onPointerDown={(event) =>
                    resizeColumn(event.currentTarget, event, saveWidths)
                  }
                  onKeyDown={(event) => {
                    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight")
                      return;
                    event.preventDefault();
                    resizeColumn(
                      event.currentTarget,
                      (event.key === "ArrowLeft" ? -1 : 1) *
                        (event.shiftKey ? 50 : 10),
                      saveWidths,
                    );
                  }}
                />
              )}
            </Tag>
          );
        })}
      </tr>
    );
  }
  /** Copy rendered values. Browser clipboard permissions must not affect the note. */
  async function copy() {
    try {
      await copyTable(element.current!);
      setCopyStatus(tr("Copied"));
    } catch {
      setCopyStatus(tr("Could not copy the table."));
    }
  }
  /** Touch, keyboard and context menus share all actions and constraints. */
  function items(Item: typeof ContextMenu.Item | typeof DropdownMenuItem) {
    return (
      <>
        <Item onSelect={() => change("row-above")}>
          {tr("Insert row above")}
        </Item>
        <Item onSelect={() => change("add-row")}>{tr("Insert row below")}</Item>
        <Item disabled={rows.length < 2} onSelect={() => change("remove-row")}>
          {tr("Delete row")}
        </Item>
        <Item onSelect={() => change("column-left")}>
          {tr("Insert column left")}
        </Item>
        <Item onSelect={() => change("add-column")}>
          {tr("Insert column right")}
        </Item>
        <Item disabled={columns < 2} onSelect={() => change("remove-column")}>
          {tr("Delete column")}
        </Item>
        <Item onSelect={() => void copy()}>{tr("Copy for Excel")}</Item>
        <Item
          onSelect={() => {
            view.dispatch({
              selection: { anchor: view.posAtDOM(host) + table.offset },
            });
            requestAnimationFrame(() => view.focus());
          }}
        >
          {tr("Edit Markdown")}
        </Item>
      </>
    );
  }
  return (
    <>
      <ContextMenu.Root
        onOpenChange={(open) => {
          if (open) setCopyStatus("");
        }}
      >
        <ContextMenu.Trigger asChild>
          <div className="md-table-scroll">
            <table
              ref={element}
              style={{
                width: total ? total + "%" : undefined,
                tableLayout: total ? "fixed" : undefined,
                minWidth: columns * 48,
              }}
            >
              <colgroup>
                {table.dividers.map((_, i) => (
                  <col
                    key={i}
                    style={{
                      width:
                        widths && total
                          ? (widths[i] * 100) / total + "%"
                          : undefined,
                    }}
                  />
                ))}
              </colgroup>
              <thead>{renderRow(0)}</thead>
              <tbody>{rows.slice(1).map((_, i) => renderRow(i + 1))}</tbody>
            </table>
          </div>
        </ContextMenu.Trigger>
        <ContextMenu.Portal>
          <ContextMenu.Content
            className="md-table-menu"
            aria-label={tr("Table actions")}
            collisionPadding={6}
          >
            {items(ContextMenu.Item)}
          </ContextMenu.Content>
        </ContextMenu.Portal>
      </ContextMenu.Root>
      <DropdownMenu
        onOpenChange={(open) => {
          if (open) setCopyStatus("");
        }}
      >
        <DropdownMenuTrigger asChild>
          <Button
            className="md-table-actions"
            aria-label={tr("Table actions")}
            title={copyStatus || tr("Table actions")}
            variant="ghost"
            size="icon-xs"
          >
            <IconDots />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          {items(DropdownMenuItem)}
        </DropdownMenuContent>
      </DropdownMenu>
      {copyStatus && (
        <span role="status" className="md-table-status">
          {copyStatus}
        </span>
      )}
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
  /** Keep the parsed table tied to the exact source span it replaces. */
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
    const frame = blockFrame(view, dom, this.source.length);
    const root = createRoot(dom);
    roots.set(frame, root);
    root.render(
      <TableEditor
        view={view}
        host={frame}
        source={this.source}
        table={this.table}
      />,
    );
    return frame;
  }
  /** Keep the active cell input mounted across edits and input method composition. */
  updateDOM(dom: HTMLElement, view: EditorView) {
    const root = roots.get(dom);
    if (!root) return false;
    dom.dataset.length = String(this.source.length);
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
