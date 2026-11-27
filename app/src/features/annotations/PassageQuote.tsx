/** Show textbook citations as numbered labels; preview on hover and delegate source navigation to the workspace. */
import { useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  HoverCard,
  HoverCardContent,
  HoverCardTrigger,
} from "@/components/ui/hover-card";

/** Render a citation using its conversation-order number without persisting that number. */
export function PassageQuote({
  quote,
  number,
  onSelect,
}: {
  /** Source excerpt, limited to four preview lines; the reading panel shows the full passage. */
  quote: string;
  /** One-based citation number within the current conversation. */
  number: number;
  /** Open the source in the reading panel; omit when unavailable while retaining the excerpt preview. */
  onSelect?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const previewDismissed = useRef(false);
  return (
    <HoverCard
      open={open}
      onOpenChange={(nextOpen) =>
        setOpen(nextOpen && !previewDismissed.current)
      }
      openDelay={300}
      closeDelay={100}
    >
      <HoverCardTrigger asChild>
        <Button
          variant="ghost"
          shape="default"
          className="passage-reference"
          aria-label={
            onSelect
              ? `Open cited passage ${number} in textbook`
              : `Cited passage ${number}, textbook unavailable`
          }
          aria-controls={onSelect ? "textbook-panel" : undefined}
          aria-disabled={!onSelect || undefined}
          onPointerEnter={() => {
            previewDismissed.current = false;
          }}
          onFocus={() => {
            previewDismissed.current = false;
          }}
          onClick={() => {
            // After source navigation, suppress pending hover previews until re-entry or focus.
            previewDismissed.current = true;
            setOpen(false);
            onSelect?.();
          }}
        >
          # {number}
        </Button>
      </HoverCardTrigger>
      <HoverCardContent
        side="top"
        align="start"
        sideOffset={8}
        collisionPadding={12}
        className="w-80 max-w-[calc(100vw-24px)] space-y-2 p-4"
        role="note"
        aria-label={`Cited passage ${number} preview`}
      >
        <p className="text-xs font-medium">Quoted passage {number}</p>
        <p className="line-clamp-4 text-sm leading-6 whitespace-pre-wrap text-muted-foreground">
          {quote}
        </p>
        {!onSelect && (
          <p className="text-xs text-muted-foreground">Textbook unavailable</p>
        )}
      </HoverCardContent>
    </HoverCard>
  );
}
