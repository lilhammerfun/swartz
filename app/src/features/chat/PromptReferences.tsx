"use client";
/** Present draft references without putting previews or overflow controls in the editable question. */
import { useLayoutEffect, useRef, useState } from "react";
import { Dialog as RadixDialog } from "radix-ui";
import { useTranslation } from "react-i18next";
import { IconTextbook } from "@/components/IconTextbook";
import { IconFile, IconQuote, IconX } from "@tabler/icons-react";
import {
  Attachment,
  AttachmentAction,
  AttachmentActions,
  AttachmentContent,
  AttachmentGroup,
  AttachmentMedia,
  AttachmentTitle,
  AttachmentTrigger,
} from "@/components/ui/attachment";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { fileUrl } from "@/lib/files";
import { MentionIcon } from "./ChatElements";
import {
  isImage,
  referenceLayout,
  type PromptReference,
} from "./prompt-context";

/** Reuse the same preview and removal controls in the strip and its overflow list. */
function ReferenceItem({
  item,
  expanded,
  onRemove,
}: {
  item: PromptReference;
  expanded: boolean;
  onRemove?: () => void;
}) {
  const { t: tr } = useTranslation();
  const image =
    item.kind === "file" && isImage(item) ? fileUrl(item.file.id) : undefined;
  const thumbnail = !!image && !expanded;
  const label =
    item.kind === "quote" || item.kind === "community"
      ? item.text
      : item.kind === "textbook"
        ? item.selection.quote
        : item.kind === "mention"
          ? "@" + (item.mention.title || tr("Untitled note"))
          : image
            ? tr("Image")
            : item.file.name;
  const title = image
    ? tr("Image")
    : item.kind === "textbook"
      ? tr("Textbook quote")
      : tr("Quote");
  const excerpt =
    item.kind === "quote" ||
    item.kind === "textbook" ||
    item.kind === "community";
  return (
    <Attachment
      size="xs"
      className={cn(
        "w-full min-w-0 flex-nowrap gap-1",
        expanded ? "h-11" : "h-full",
        thumbnail ? "row-span-2 overflow-hidden p-0!" : "p-1!",
      )}
    >
      <AttachmentMedia
        variant={image ? "image" : "icon"}
        className={
          thumbnail
            ? "size-full! aspect-auto rounded-none"
            : image
              ? "size-[34px]!"
              : "text-primary"
        }
      >
        {image ? (
          <img
            src={image}
            alt=""
            className={
              thumbnail
                ? "size-full! aspect-auto!"
                : "size-full! object-contain!"
            }
          />
        ) : item.kind === "mention" ? (
          <MentionIcon kind={item.mention.kind} />
        ) : item.kind === "textbook" ? (
          <IconTextbook />
        ) : excerpt ? (
          <IconQuote />
        ) : (
          <IconFile />
        )}
      </AttachmentMedia>
      {!thumbnail && (
        <AttachmentContent>
          <AttachmentTitle
            className={
              expanded
                ? "line-clamp-2 whitespace-normal [overflow-wrap:anywhere]"
                : undefined
            }
          >
            {label}
          </AttachmentTitle>
        </AttachmentContent>
      )}
      {image || excerpt ? (
        <Dialog>
          <Tooltip delayDuration={350}>
            <TooltipTrigger asChild>
              <RadixDialog.Trigger asChild>
                <AttachmentTrigger
                  aria-label={
                    image ? tr("Open full-size image") : title + " " + label
                  }
                />
              </RadixDialog.Trigger>
            </TooltipTrigger>
            <TooltipContent
              sideOffset={6}
              collisionPadding={12}
              className="max-w-[min(22rem,85vw)] text-left"
            >
              <span className="line-clamp-4 whitespace-pre-wrap [overflow-wrap:anywhere]">
                {image ? tr("Open full-size image") : label}
              </span>
            </TooltipContent>
          </Tooltip>
          <DialogContent
            aria-describedby={undefined}
            className={image ? "sm:max-w-4xl" : "sm:max-w-xl"}
          >
            <DialogTitle className="pr-6">{title}</DialogTitle>
            {image ? (
              <img
                className="mx-auto max-h-[75dvh] max-w-full object-contain"
                src={image}
                alt={title}
              />
            ) : (
              <blockquote className="max-h-[65dvh] overflow-y-auto overscroll-contain border-l-2 border-primary pl-3 text-sm leading-relaxed whitespace-pre-wrap [overflow-wrap:anywhere]">
                {label}
              </blockquote>
            )}
          </DialogContent>
        </Dialog>
      ) : item.kind === "file" ? (
        <AttachmentTrigger asChild>
          <a
            href={fileUrl(item.file.id)}
            target="_blank"
            rel="noopener noreferrer"
            aria-label={label}
            title={label}
          />
        </AttachmentTrigger>
      ) : (
        <Tooltip delayDuration={350}>
          <TooltipTrigger asChild>
            <span
              tabIndex={0}
              className="absolute inset-0 outline-none"
              aria-label={label}
            />
          </TooltipTrigger>
          <TooltipContent className="max-w-[min(22rem,85vw)] [overflow-wrap:anywhere]">
            {label}
          </TooltipContent>
        </Tooltip>
      )}
      {onRemove && (
        <AttachmentActions
          className={
            thumbnail
              ? "absolute top-1 right-1 [@media(hover:hover)_and_(pointer:fine)]:opacity-0 group-hover/attachment:opacity-100 group-focus-within/attachment:opacity-100"
              : undefined
          }
        >
          <AttachmentAction
            type="button"
            variant={thumbnail ? "outline" : "ghost"}
            aria-label={tr("Remove {{name}}", {
              name: excerpt ? title : label,
            })}
            onClick={onRemove}
          >
            <IconX />
          </AttachmentAction>
        </AttachmentActions>
      )}
    </Attachment>
  );
}

/** Observe this pane, not the window. The most recent additions stay visible after resizing. */
export default function PromptReferences({
  items,
  locked,
  onRemove,
}: {
  items: PromptReference[];
  locked: boolean;
  onRemove: (remaining: PromptReference[], focusInput: boolean) => void;
}) {
  const { t: tr } = useTranslation();
  const strip = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const node = strip.current!;
    const observer = new ResizeObserver(([entry]) =>
      setWidth(entry.contentRect.width),
    );
    setWidth(node.clientWidth);
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  const { visible, hidden, paired, style } = referenceLayout(items, width);
  /** A single removal can free an entire column, including the popover trigger. */
  function remove(item: PromptReference, expanded: boolean) {
    const remaining = items.filter((entry) => entry !== item);
    const keepList =
      expanded && referenceLayout(remaining, width).hidden.length > 0;
    if (keepList) list.current?.focus({ preventScroll: true });
    onRemove(remaining, !keepList);
  }
  /** Bind the exact selection, including repeated excerpts with identical text. */
  function renderItem(item: PromptReference, index: number, expanded: boolean) {
    return (
      <ReferenceItem
        key={
          item.kind === "file"
            ? item.file.id
            : item.kind === "mention"
              ? item.mention.kind + item.mention.id
              : item.kind + index
        }
        item={item}
        expanded={expanded}
        onRemove={locked ? undefined : () => remove(item, expanded)}
      />
    );
  }
  return (
    <div ref={strip} className="w-full min-w-0">
      <AttachmentGroup
        className="grid grid-flow-col overflow-visible py-0"
        style={style}
      >
        {visible.map((item, index) => renderItem(item, index, false))}
        {hidden.length > 0 && (
          <Popover>
            <PopoverTrigger asChild>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className={cn(
                  "h-full w-full px-1 tabular-nums",
                  !paired && "row-span-full",
                )}
                aria-label={tr("Show {{count}} more", {
                  count: hidden.length,
                })}
              >
                +{hidden.length}
              </Button>
            </PopoverTrigger>
            <PopoverContent
              ref={list}
              side="top"
              align="end"
              onOpenAutoFocus={(event) => {
                // Focus the list itself so the first tooltip does not obscure its contents.
                event.preventDefault();
                list.current?.focus();
              }}
              collisionPadding={12}
              aria-label={tr("More references")}
              className="max-h-[min(22rem,var(--radix-popover-content-available-height))] w-[min(22rem,90vw)] overflow-y-auto overscroll-contain p-2"
            >
              <div className="flex flex-col gap-1.5">
                {hidden.map((item, index) => renderItem(item, index, true))}
              </div>
            </PopoverContent>
          </Popover>
        )}
      </AttachmentGroup>
    </div>
  );
}
