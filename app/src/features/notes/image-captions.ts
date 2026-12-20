/** Use captions in compact note summaries, even when the API cuts off an embedded image at 240 characters. */

/** Decode only the entities emitted by the editor. No note markup is mounted in the page. */
import { translate } from "../../lib/i18n.ts";
export function imageAttributes(markup: string) {
  const attributes = new Map<string, string>();
  // Consume quoted attributes in order, including captions containing text like src='...'.
  for (const match of markup.matchAll(
    /\s([\w-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g,
  )) {
    const value = (match[2] ?? match[3])
      .replaceAll("&quot;", '"')
      .replaceAll("&lt;", "<")
      .replaceAll("&gt;", ">")
      .replaceAll("&amp;", "&");
    attributes.set(match[1].toLowerCase(), value);
  }
  return attributes;
}

/** Keep all offsets and saved Markdown in the original source, outside this display string. */
export function imageCaptions(source: string) {
  return source
    .replace(/^\s*<!--\s*local-markdown:table-widths\s*=[^>]*(?:-->|$)/gim, "")
    .replace(
      /!\[([^\]\n]*)\]\(data:image\/[^)\n]*(?:\)|$)/gi,
      (_, alt: string) => alt || translate("Image"),
    )
    .replace(
      /<img\s[^>\n]*(?:>|$)/gi,
      (markup) => imageAttributes(markup).get("alt") || translate("Image"),
    );
}
