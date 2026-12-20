/** Convert a single pasted web address into portable Markdown. A usable link
 * is inserted immediately, even when the destination does not allow CORS. */
import { syntaxTree } from "@codemirror/language";
import type { EditorState } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import type { SyntaxNode } from "@lezer/common";

/** Collapse whitespace in browser titles, without interpreting it as Markdown. */
function titleText(value: string | null | undefined) {
  return (value ?? "").replace(/\s+/g, " ").trim().slice(0, 300);
}

/** Preserve file names. For an ordinary page prefer a readable path over a raw URL. */
export function linkLabel(url: URL) {
  let name = url.pathname.split("/").filter(Boolean).at(-1) ?? "";
  try {
    name = decodeURIComponent(name);
  } catch {
    // Unescaped percent signs are legal in path segments.
  }
  const extension = /\.([a-z0-9]{1,12})$/i.exec(name)?.[1];
  const file =
    !!extension && !/^(?:aspx?|cfm|html?|jsp|php|xhtml)$/i.test(extension);
  const page = titleText(
    name.replace(/\.(?:html?|xhtml)$/i, "").replace(/[-_]+/g, " "),
  );
  return {
    file,
    label: file
      ? titleText(name)
      : page && !/^index$/i.test(page)
        ? page
        : url.hostname.replace(/^www\./i, ""),
  };
}

/** Bracketed destinations keep literal parentheses and query strings intact. */
export function markdownLink(label: string, url: URL) {
  return "[" + label.replace(/[\\\[\]]/g, "\\$&") + "](<" + url.href + ">)";
}

/** Read link captions from inert clipboard markup only when the address matches. */
function copiedCaption(html: string, url: URL) {
  if (!html) return "";
  const template = document.createElement("template");
  template.innerHTML = html;
  for (const anchor of template.content.querySelectorAll("a[href]")) {
    const href = anchor.getAttribute("href")!;
    if (!URL.canParse(href, url) || new URL(href, url).href !== url.href)
      continue;
    const label = titleText(anchor.textContent);
    if (label && !(URL.canParse(label) && new URL(label).href === url.href))
      return label;
  }
  return "";
}

/** Request metadata only from the linked site or its own oEmbed endpoint. */
function metadataAddress(url: URL) {
  const host = url.hostname.replace(/^(?:www|m)\./, "");
  const providers: Record<string, string> = {
    "youtube.com": "https://www.youtube.com/oembed",
    "youtu.be": "https://www.youtube.com/oembed",
    "vimeo.com": "https://vimeo.com/api/oembed.json",
    "open.spotify.com": "https://open.spotify.com/oembed",
    "soundcloud.com": "https://soundcloud.com/oembed",
    "tiktok.com": "https://www.tiktok.com/oembed",
    "twitter.com": "https://publish.twitter.com/oembed",
    "x.com": "https://publish.twitter.com/oembed",
    "reddit.com": "https://www.reddit.com/oembed",
    "figma.com": "https://www.figma.com/api/oembed",
    "codepen.io": "https://codepen.io/api/oembed",
    "dailymotion.com": "https://www.dailymotion.com/services/oembed",
    "dai.ly": "https://www.dailymotion.com/services/oembed",
    "flickr.com": "https://www.flickr.com/services/oembed/",
    "flic.kr": "https://www.flickr.com/services/oembed/",
    "giphy.com": "https://giphy.com/services/oembed",
  };
  if (!Object.hasOwn(providers, host)) return url;
  const endpoint = new URL(providers[host]);
  // A fragment is local to the browser and need not be sent to oEmbed.
  endpoint.searchParams.set("url", url.href.split("#")[0]);
  endpoint.searchParams.set("format", "json");
  return endpoint;
}

/** Inspect at most the first 128 KiB, with no cookies, referrer or server proxy. */
async function pageTitle(url: URL) {
  const endpoint = metadataAddress(url);
  try {
    const response = await fetch(endpoint, {
      credentials: "omit",
      referrerPolicy: "no-referrer",
      signal: AbortSignal.timeout(1500),
    });
    const type = response.headers.get("content-type") ?? "";
    if (
      !response.ok ||
      !response.body ||
      !/text\/html|application\/(?:xhtml\+xml|json)/i.test(type)
    ) {
      await response.body?.cancel();
      return "";
    }
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let remaining = 128 * 1024;
    let content = "";
    try {
      while (remaining > 0) {
        const next = await reader.read();
        if (next.done) break;
        const data = next.value.subarray(0, remaining);
        remaining -= data.byteLength;
        content += decoder.decode(data, { stream: true });
        if (endpoint === url && /<\/title\s*>/i.test(content)) break;
      }
      content += decoder.decode();
    } finally {
      void reader.cancel().catch(() => {});
    }
    if (endpoint !== url) {
      const title = JSON.parse(content)?.title;
      return typeof title === "string" ? titleText(title) : "";
    }
    const template = document.createElement("template");
    template.innerHTML = content;
    return titleText(template.content.querySelector("title")?.textContent);
  } catch {
    return "";
  }
}

/** Keep literal pastes in code, link destinations and raw table source. */
export function linkForPaste(state: EditorState, text: string) {
  text = text.trim();
  if (!/^https?:\/\/\S+$/i.test(text) || !URL.canParse(text)) return;
  const url = new URL(text);
  if (url.username || url.password) return;
  const { from } = state.selection.main;
  for (
    let node: SyntaxNode | null = syntaxTree(state).resolveInner(from, -1);
    node;
    node = node.parent
  ) {
    if (["CodeBlock", "FencedCode", "Table", "URL"].includes(node.name)) return;
    if (
      ["InlineCode", "Image", "Link", "Autolink"].includes(node.name) &&
      from < node.to
    )
      return;
  }
  return url;
}

/** An intervening edit, tab close or undo invalidates any pending title lookup. */
export function pasteLink(view: EditorView, data: DataTransfer) {
  const { state } = view;
  const url = linkForPaste(state, data.getData("text/plain"));
  if (!url) return false;
  const { from, to } = state.selection.main;
  const selected = state.sliceDoc(from, to);
  const caption =
    (!selected.includes("\n") && titleText(selected)) ||
    copiedCaption(data.getData("text/html"), url);
  const { file, label } = linkLabel(url);
  const insert = markdownLink(caption || label, url);
  view.dispatch({
    changes: { from, to, insert },
    selection: { anchor: from + insert.length },
    userEvent: "input.paste",
    scrollIntoView: true,
  });
  if (!caption && !file) {
    const { doc, selection } = view.state;
    const start = selection.main.head - insert.length;
    void pageTitle(url).then((title) => {
      if (
        !title ||
        title === label ||
        !view.dom.isConnected ||
        view.state.doc !== doc ||
        !view.state.selection.eq(selection)
      )
        return;
      const next = markdownLink(title, url);
      view.dispatch({
        changes: { from: start, to: start + insert.length, insert: next },
        userEvent: "input.type",
      });
    });
  }
  return true;
}
