/** Browser-only table operations. Preview drag changes directly on the existing
 * table and export visible cell text without note markup or editor controls. */
import { tableDataToCSV } from "streamdown";
import { dragWidth } from "../../../lib/drag-width.ts";
import type { PointerEvent } from "react";

/** Keep the rendered text for rich cells. Replace images with their captions
 * on a detached copy, never with the embedded data or source markup. */
function spreadsheetText(cell: HTMLTableCellElement) {
  const content = cell.querySelector<HTMLElement>(".md-cell,.md-cell-input")!;
  if (!content.querySelector("img")) return content.innerText;
  const copy = content.cloneNode(true) as HTMLElement;
  for (const img of copy.querySelectorAll("img")) img.replaceWith(img.alt);
  for (const br of copy.querySelectorAll("br")) br.replaceWith("\n");
  return copy.textContent;
}

/** Preserve spreadsheet row and column boundaries in both rich and plain paste targets. */
export async function copyTable(element: HTMLTableElement) {
  const html = document.createElement("table");
  const rows = Array.from(element.rows, (row) => {
    const output = html.insertRow();
    return Array.from(row.cells, (cell) => {
      const text = spreadsheetText(cell);
      const dest = document.createElement(cell.tagName === "TH" ? "th" : "td");
      output.append(dest);
      for (const [index, line] of text.split("\n").entries()) {
        if (index) {
          const br = document.createElement("br");
          br.setAttribute("style", "mso-data-placement:same-cell");
          dest.append(br);
        }
        dest.append(line);
      }
      return text;
    });
  });
  // Streamdown's tab-delimited CSV preserves embedded newlines as quoted
  // values. Its TSV helper would write literal backslash-n sequences.
  const text = tableDataToCSV({ headers: rows[0], rows: rows.slice(1) }, "\t");
  if (!navigator.clipboard.write || typeof ClipboardItem === "undefined")
    return navigator.clipboard.writeText(text);
  await navigator.clipboard.write([
    new ClipboardItem({
      "text/plain": new Blob([text], { type: "text/plain" }),
      "text/html": new Blob([html.outerHTML], { type: "text/html" }),
    }),
  ]);
}

/** Resize the selected column while its neighbors keep their measured widths.
 * Persist percentages of the scroll container, so the layout scales across panes. */
export function resizeColumn(
  handle: HTMLElement,
  movement: PointerEvent<HTMLElement> | number,
  commit: (widths: number[]) => void,
) {
  const table = handle.closest("table")!;
  const index = handle.closest("th")!.cellIndex;
  const cols = Array.from(table.querySelectorAll("col"));
  const pixels = Array.from(
    table.rows[0].cells,
    (cell) => cell.getBoundingClientRect().width,
  );
  const basis = table.parentElement!.clientWidth;
  const previous = [table, ...cols].map((item) => item.style.width);
  const layout = table.style.tableLayout;
  /** Only this column changes. Capture the baseline once per gesture. */
  function widths(delta: number) {
    const next = pixels.slice();
    next[index] = Math.max(48, pixels[index] + delta);
    return next.map((value) => (value * 100) / basis);
  }
  if (typeof movement === "number") {
    commit(widths(movement));
    return;
  }
  dragWidth(
    handle,
    movement,
    (delta) => {
      const next = widths(delta);
      const total = next.reduce((sum, width) => sum + width, 0);
      table.style.tableLayout = "fixed";
      table.style.width = total + "%";
      cols.forEach((col, i) => {
        col.style.width = (next[i] * 100) / total + "%";
      });
    },
    (delta) => commit(widths(delta)),
    () => {
      table.style.tableLayout = layout;
      [table, ...cols].forEach((item, i) => {
        item.style.width = previous[i];
      });
    },
  );
}
