/** Render the editor's portable images in full notes and static table cells only. */
import { createElement } from "react";
import {
  defaultRehypePlugins,
  type Components,
  type StreamdownProps,
} from "streamdown";
import { supportedImage } from "./image-captions.ts";

// Keep Streamdown's complete sanitizer and hardening pipeline. Its default
// protocol list strips local raster data before the image renderer sees it.
export const notePlugins: StreamdownProps["rehypePlugins"] = Object.values(
  defaultRehypePlugins,
).map((plugin) => {
  if (plugin !== defaultRehypePlugins.sanitize || !Array.isArray(plugin))
    return plugin;
  const [sanitize, schema] = plugin;
  return [
    sanitize,
    {
      ...schema,
      protocols: {
        ...schema.protocols,
        src: [...schema.protocols.src, "data"],
      },
    },
  ];
});

export const noteComponents: Components = {
  /** Forward only the supported image fields. Keep resized illustrations inside their column. */
  img: ({ src, alt, title, width, node }) => {
    if (typeof src !== "string" || !supportedImage(src)) return alt ?? "";
    const align = node?.properties.align;
    return createElement("img", {
      src,
      alt: alt ?? "",
      title,
      width:
        Number.isSafeInteger(Number(width)) && Number(width) > 0
          ? Number(width)
          : undefined,
      className:
        align === "center"
          ? "mx-auto"
          : align === "right"
            ? "ml-auto"
            : undefined,
      referrerPolicy: "no-referrer",
    });
  },
};
