"use client";
/** Presentation for prompt context, citations and decisions. No provider or transport assumptions. */
import { IconCircleDashed, IconFile, IconX } from "@tabler/icons-react";
import {
  Attachment,
  AttachmentGroup,
  AttachmentContent,
  AttachmentTitle,
  AttachmentAction,
  AttachmentActions,
  AttachmentMedia,
} from "@/components/ui/attachment";
import { Button } from "@/components/ui/button";
import {
  HoverCard,
  HoverCardTrigger,
  HoverCardContent,
} from "@/components/ui/hover-card";
import {
  Item,
  ItemTitle,
  ItemDescription,
  ItemContent,
  ItemActions,
} from "@/components/ui/item";
import { Progress } from "@/components/ui/progress";

/** Only show metadata. Reading and transferring files belong to the caller. */
export function Attachments({
  names,
  onRemove,
}: {
  names: string[];
  onRemove?: (index: number) => void;
}) {
  return (
    <AttachmentGroup className="max-h-28 max-w-full overflow-y-auto">
      {names.map((name, index) => (
        <Attachment size="sm" key={index} className="max-w-full">
          <AttachmentMedia>
            <IconFile />
          </AttachmentMedia>
          <AttachmentContent>
            <AttachmentTitle title={name}>{name}</AttachmentTitle>
          </AttachmentContent>
          {onRemove && (
            <AttachmentActions>
              <AttachmentAction
                type="button"
                aria-label={"Remove " + name}
                onClick={() => onRemove(index)}
              >
                <IconX />
              </AttachmentAction>
            </AttachmentActions>
          )}
        </Attachment>
      ))}
    </AttachmentGroup>
  );
}

/** Report supplied token counts without inferring cost or estimating usage from text length. */
export function ContextUsage({ used, limit }: { used: number; limit: number }) {
  if (limit <= 0) return null;
  const percent = Math.round((100 * used) / limit);
  const label =
    used.toLocaleString("en-US") +
    " of " +
    limit.toLocaleString("en-US") +
    " tokens";
  return (
    <HoverCard openDelay={150}>
      <HoverCardTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="composer-context text-muted-foreground"
          aria-label={"Context: " + label}
        >
          <IconCircleDashed />
          {used > 0 && used < limit / 100 ? "<1" : percent}%
        </Button>
      </HoverCardTrigger>
      <HoverCardContent side="top" align="start" className="grid gap-2 text-sm">
        <strong>Last model input</strong>
        <Progress value={Math.min(percent, 100)} aria-label="Context used" />
        {label}
      </HoverCardContent>
    </HoverCard>
  );
}

/** Offer short prompts without submitting on the user's behalf. */
export function Suggestions({
  items,
  onPick,
}: {
  items: string[];
  onPick: (prompt: string) => void;
}) {
  return (
    <div
      className="flex flex-wrap gap-2"
      role="group"
      aria-label="Suggested questions"
    >
      {items.map((item) => (
        <Button
          key={item}
          type="button"
          variant="outline"
          size="sm"
          className="h-auto max-w-full py-1.5 text-left whitespace-normal"
          onClick={() => onPick(item)}
        >
          {item}
        </Button>
      ))}
    </div>
  );
}

/** Keep the underlying reference keyboard-accessible even when the preview is closed. */
export function InlineCitation({
  title,
  href,
  description,
  index,
  generated,
}: {
  title: string;
  href: string;
  description: string;
  index: number;
  /** Only an index already present in the Markdown belongs to a quoted passage. */
  generated: boolean;
}) {
  return (
    <HoverCard openDelay={150}>
      <HoverCardTrigger asChild>
        <Button
          asChild
          variant="secondary"
          size="xs"
          className="mx-1 h-5 align-middle"
        >
          <a
            className={generated ? "select-none" : undefined}
            href={href}
            target="_blank"
            rel="noreferrer"
            aria-label={"Source " + index + " · " + title}
          >
            {index}
          </a>
        </Button>
      </HoverCardTrigger>
      <HoverCardContent className="grid max-w-[calc(100vw-2rem)] gap-1 text-sm wrap-anywhere">
        <strong className="line-clamp-3">{title}</strong>
        <span className="line-clamp-5 text-muted-foreground">
          {description}
        </span>
      </HoverCardContent>
    </HoverCard>
  );
}

/** Let the parent decide when to replace an approval prompt with its outcome. */
export function Confirmation({
  title,
  description,
  onDecide,
  disabled = false,
}: {
  title: string;
  description: string;
  onDecide: (approve: boolean) => void;
  disabled?: boolean;
}) {
  return (
    <Item variant="outline" size="sm">
      <ItemContent>
        <ItemTitle>{title}</ItemTitle>
        <ItemDescription>{description}</ItemDescription>
      </ItemContent>
      <ItemActions>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={disabled}
          onClick={() => onDecide(false)}
        >
          Deny
        </Button>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={disabled}
          onClick={() => onDecide(true)}
        >
          Approve
        </Button>
      </ItemActions>
    </Item>
  );
}
