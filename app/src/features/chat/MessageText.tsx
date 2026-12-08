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
  close: "关闭",
  copied: "已复制",
  copyCode: "复制代码",
  copyLink: "复制链接",
  imageNotAvailable: "图片无法显示",
  externalLinkWarning: "即将打开外部链接",
  openExternalLink: "打开外部链接",
  openLink: "打开链接",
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
