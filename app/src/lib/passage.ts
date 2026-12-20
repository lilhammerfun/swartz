/** Map visible quotations back to native ranges without modifying rendered Markdown. */
/** Match the server's whitespace normalization while retaining the exact DOM
 * offset of each word. Native selections insert separators between paragraphs,
 * table cells and highlighted code lines that Range.toString() omits. */
export function passageIndex(root: Node, compact = false) {
  const walker = document.createTreeWalker(
    root,
    NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT,
  );
  const spans: { node: Node; start: number; offset: number }[] = [];
  let text = "";
  let previous: Element | null | undefined;
  let gap = false;
  while (walker.nextNode()) {
    const node = walker.currentNode;
    if (node.nodeType !== Node.TEXT_NODE) {
      if (node.nodeName === "BR") gap = true;
      continue;
    }
    const parent = node.parentElement;
    if (
      parent?.closest(
        'button,[aria-hidden=true],.select-none,[data-streamdown="code-block-header"],[data-streamdown="code-block-actions"]',
      )
    )
      continue;
    const block = parent?.closest(
      "p,li,td,th,h1,h2,h3,h4,h5,h6,pre,pre code > .block",
    );
    const content = node.nodeValue ?? "";
    for (const word of content.matchAll(/\S+/g)) {
      if (!compact && text && (gap || previous !== block || word.index > 0))
        text += " ";
      spans.push({ node, start: text.length, offset: word.index });
      text += word[0];
      previous = block;
      gap = false;
    }
    if (/\s$/.test(content)) gap = true;
  }
  return { text, spans };
}

/** Resolve an edition's saved occurrence or a saved offset within a chat block. */
export function locate(
  root: Element,
  passage:
    { quote: string; occurrence: number } | { quote: string; start: number },
) {
  const positioned = "start" in passage;
  const { text, spans } = passageIndex(root, positioned);
  const needle = passage.quote.trim().replace(/\s+/g, positioned ? "" : " ");
  if (!needle) return null;
  let index = -1;
  if (positioned) {
    index = passage.start;
    if (!text.startsWith(needle, index)) return null;
  } else {
    for (let i = 0; i <= passage.occurrence; i++) {
      index = text.indexOf(needle, index < 0 ? 0 : index + needle.length);
      if (index < 0) return null;
    }
  }
  const end = index + needle.length;
  const first = spans.findLast((n) => n.start <= index);
  const last = spans.findLast((n) => n.start < end);
  if (!first || !last) return null;
  const range = document.createRange();
  range.setStart(first.node, first.offset + index - first.start);
  range.setEnd(last.node, last.offset + end - last.start);
  return range;
}
