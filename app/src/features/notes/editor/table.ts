/** GFM table edits retain original delimiter rows, escaped pipes and untouched cell spacing. */
import { markdownLanguage } from "@codemirror/lang-markdown";
import type { SyntaxNode } from "@lezer/common";

/** Positions are relative to the table so edits above the widget do not invalidate them. */
export type Cell = {
  /** First non-padding character, or the insertion point of an empty cell. */
  from: number;
  /** Exclusive source offset before any trailing padding. */
  to: number;
  /** Editable Markdown with structural pipes and line breaks decoded. */
  text: string;
};
/** The first row is the header. Keep column alignment independent of cell contents. */
export type TableData = {
  /** Header and data rows in document order, excluding the delimiter row. */
  rows: Cell[][];
  /** Original alignment tokens, such as :--- and ---:. */
  dividers: string[];
  /** Column count defined by the header separator. */
  columns: number;
};
export type TableAction =
  "add-row" | "remove-row" | "add-column" | "remove-column";

/** Apply the same GFM column alignment in the editor and exported document. */
export function columnAlignment(divider: string) {
  return !divider.endsWith(":")
    ? "left"
    : divider.startsWith(":")
      ? "center"
      : "right";
}

/** Use the Markdown parser's delimiter positions so empty and escaped cells stay distinct. */
export function readTable(
  source: string,
  table: SyntaxNode | null = markdownLanguage.parser.parse(source).topNode
    .firstChild,
): TableData | null {
  if (table?.name !== "Table" || table.to - table.from !== source.length)
    return null;
  const base = table.from;
  const rows: Cell[][] = [];
  const delimiter = table.getChild("TableDelimiter");
  if (!delimiter) return null;
  const dividers = source
    .slice(delimiter.from - base, delimiter.to - base)
    .trim()
    .replace(/^\||\|$/g, "")
    .split("|")
    .map((cell) => cell.trim());
  for (let row = table.firstChild; row; row = row.nextSibling) {
    if (row.name !== "TableHeader" && row.name !== "TableRow") continue;
    const boundaries = row
      .getChildren("TableDelimiter")
      .map((node) => node.from - base);
    const rowStart = row.from - base;
    const rowEnd = row.to - base;
    if (!boundaries.length || source.slice(rowStart, boundaries[0]).trim())
      boundaries.unshift(rowStart - 1);
    if (
      boundaries.length === 1 ||
      source.slice(boundaries.at(-1)! + 1, rowEnd).trim()
    )
      boundaries.push(rowEnd);
    const cells: Cell[] = [];
    for (let i = 1; i < boundaries.length; i++) {
      const start = boundaries[i - 1] + 1;
      const raw = source.slice(start, boundaries[i]);
      const value = raw.trim();
      const from =
        start +
        (value
          ? raw.length - raw.trimStart().length
          : Math.floor(raw.length / 2));
      cells.push({
        from,
        to: from + value.length,
        text: value
          .replace(
            /(\\+)\|/g,
            (_, slashes: string) =>
              "\\".repeat(Math.floor(slashes.length / 2)) + "|",
          )
          .replace(/<br\s*\/?>/gi, "\n"),
      });
    }
    rows.push(cells);
  }
  if (!rows.length || rows.some((row) => row.length > dividers.length))
    return null;
  return { rows, dividers, columns: dividers.length };
}

/** Inside a GFM cell literal pipes and line breaks may not delimit columns or rows. */
export function cellSource(value: string) {
  return value
    .replace(/(\\*)\|/g, (_, slashes: string) => slashes + slashes + "\\|")
    .replace(/\r?\n/g, "<br>");
}

/** Serialize a structural change only. Typing in a cell edits its own span instead. */
export function changeTable(
  table: TableData,
  row: number,
  col: number,
  action: TableAction,
) {
  const rows = table.rows.map((cells) =>
    Array.from({ length: table.columns }, (_, i) =>
      cellSource(cells[i]?.text ?? ""),
    ),
  );
  const dividers = table.dividers.slice();
  if (action === "add-row")
    rows.splice(row + 1, 0, Array(table.columns).fill(""));
  if (action === "remove-row" && row > 0) rows.splice(row, 1);
  if (action === "add-column") {
    rows.forEach((cells) => cells.splice(col + 1, 0, ""));
    dividers.splice(col + 1, 0, "---");
  }
  if (action === "remove-column" && table.columns > 1) {
    rows.forEach((cells) => cells.splice(col, 1));
    dividers.splice(col, 1);
  }
  rows.splice(1, 0, dividers);
  return rows.map((cells) => "| " + cells.join(" | ") + " |").join("\n");
}
