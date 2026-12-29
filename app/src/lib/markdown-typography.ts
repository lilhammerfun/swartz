/** Display choices for Markdown. The original source and selection offsets stay intact. */

/** Textbook authors also write inline variables as $n$ or $ n $. Use
 * Streamdown's single-dollar mode only on those pages. A dollar-prefixed
 * number can be a price, so such pages keep the usual $$ delimiters. */
export function textbookInlineMath(source: string) {
  return (
    !/(?<!\$)\$\d/.test(source) &&
    /(?<![\\$])\$[ \t]*[A-Za-z\\][^$\n]*\$(?!\$)/.test(source)
  );
}

/** Keep mixed Chinese and Latin text in one system stack, regardless of the UI locale.
 * Only opt into Allo when the document contains Latin letters and no other script's letters. */
export function markdownClass(
  surface: "markdown-reading" | "markdown-editor",
  source: string,
) {
  const latin =
    /\p{Script=Latin}/u.test(source) &&
    !/(?!\p{Script=Latin})\p{Letter}/u.test(source);
  return latin ? `${surface} markdown-latin` : surface;
}
