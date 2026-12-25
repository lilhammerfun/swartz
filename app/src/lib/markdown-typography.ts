/** Shared type selection for Streamdown documents and editable CodeMirror notes. */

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
