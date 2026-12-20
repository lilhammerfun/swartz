"use client";

/** Open subthreads, project notes and the textbook without leaving the primary workspace. */
import { useTranslation } from "react-i18next";
import { type ReactNode, useState, useRef } from "react";
import { createReactComponent } from "@tabler/icons-react";
import { Button } from "@/components/ui/button";
import {
  Popover,
  PopoverTrigger,
  PopoverContent,
} from "@/components/ui/popover";
import { CompactSupport } from "./SupportList";

/** Use the same sizing, stroke and color as the other Tabler toolbar icons. */
export const SummaryIcon = createReactComponent(
  "outline",
  "summary",
  "SummaryIcon",
  [
    ["circle", { cx: "6", cy: "7", r: "3", key: "first-bullet" }],
    ["circle", { cx: "6", cy: "17", r: "3", key: "second-bullet" }],
    ["path", { d: "M14 7h7M14 17h7", key: "lines" }],
  ],
);

/** Present the support home without changing the workspace split or the current tab. */
export default function ChatOverview({
  hasChat,
  children,
}: {
  hasChat: boolean;
  children: (dismiss: () => void) => ReactNode;
}) {
  const { t: tr } = useTranslation();
  const [open, setOpen] = useState(false);
  const openingTab = useRef(false);
  const label = hasChat
    ? tr("Subthreads, notes and textbook")
    : tr("Notes and textbook");
  /** Keep focus in the newly opened editor. Escape still focuses the toolbar trigger. */
  function dismiss() {
    openingTab.current = true;
    setOpen(false);
  }
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          variant={open ? "default" : "ghost"}
          size="icon-sm"
          aria-label={label}
          title={label}
          className="icon-button"
        >
          <SummaryIcon aria-hidden="true" />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="end"
        collisionPadding={8}
        aria-label={label}
        className="support-summary max-w-[var(--radix-popover-content-available-width)] p-0"
        onOpenAutoFocus={(event) => {
          // Focus the summary without opening its first action's tooltip.
          if (event.currentTarget instanceof HTMLElement) {
            event.preventDefault();
            event.currentTarget.focus();
          }
        }}
        onCloseAutoFocus={(event) => {
          if (openingTab.current) event.preventDefault();
          openingTab.current = false;
        }}
      >
        <CompactSupport value={true}>{children(dismiss)}</CompactSupport>
      </PopoverContent>
    </Popover>
  );
}
