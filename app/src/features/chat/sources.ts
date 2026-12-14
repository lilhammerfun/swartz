/** Shared numbering for retrieved web sources and Markdown references in one answer. */
import type { Source } from "../../lib/types.ts";

/** Accept absolute web addresses without credentials. Preserve the complete path and query. */
export function sourceUrl(href: string): URL | undefined {
  try {
    const url = new URL(href);
    if (
      (url.protocol === "https:" || url.protocol === "http:") &&
      !url.username &&
      !url.password
    )
      return url;
  } catch {
    // A malformed result must not hide the other references or the answer.
  }
}

/** Use the first appearance of a link so fetching a search hit keeps its citation number. */
export function sourceIndex(sources?: Source[]) {
  const links = new Map<string, Source & { index: number; host: string }>();
  for (const source of sources ?? []) {
    const url = sourceUrl(source.url);
    if (!url || links.has(url.href)) continue;
    links.set(url.href, {
      url: url.href,
      host: url.host,
      title: source.title || url.host,
      description: source.description,
      index: links.size + 1,
    });
  }
  return links;
}
