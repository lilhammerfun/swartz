"use client";
/** Render complete and partial Markdown through the renderer used by the official Message pattern. */
import { Streamdown } from "streamdown";
import {
  IconCheck,
  IconCopy,
  IconExternalLink,
  IconX,
} from "@tabler/icons-react";

const icons = {
  CheckIcon: IconCheck,
  CopyIcon: IconCopy,
  ExternalLinkIcon: IconExternalLink,
  XIcon: IconX,
};
const translations = {
  close: "Close",
  copied: "Copied",
  copyCode: "Copy code",
  copyLink: "Copy link",
  imageNotAvailable: "Image unavailable",
  externalLinkWarning: "You are opening an external link",
  openExternalLink: "Open external link",
  openLink: "Open link",
};

/** Stream partial syntax while keeping complete answers static and existing theme roles in charge. */
export default function MessageText({
  children,
  streaming = false,
}: {
  children: string;
  streaming?: boolean;
}) {
  return (
    <Streamdown
      className="prose"
      mode={streaming ? "streaming" : "static"}
      isAnimating={streaming}
      controls={{
        code: { copy: true, download: false },
        table: false,
        image: false,
        mermaid: false,
      }}
      translations={translations}
      icons={icons}
    >
      {children}
    </Streamdown>
  );
}
