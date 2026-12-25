"use client";
/** Presentation for prompt context and citations. No provider or transport assumptions. */
import { fileUrl, type StoredFile } from "@/lib/files";
import type { MentionLabel } from "@/lib/types";
import { useTranslation } from "react-i18next";
import {
  IconBook2,
  IconCircleDashed,
  IconFile,
  IconBrandWikipedia,
  IconX,
} from "@tabler/icons-react";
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
import { Progress } from "@/components/ui/progress";

/** Render the learner's own selection, without inserting the surrounding lesson in the UI. */
export function TextbookQuote({
  quote,
  onRemove,
}: {
  quote: string;
  onRemove?: () => void;
}) {
  const { t: tr } = useTranslation();

  return (
    <div
      className="flex w-full min-w-0 items-start gap-2 border-l-2 border-primary bg-muted px-3 py-2 text-left text-sm text-muted-foreground"
      aria-label={tr("Textbook quote")}
      role="group"
    >
      <IconBook2
        className="mt-0.5 size-4 shrink-0 text-primary"
        aria-hidden="true"
      />
      <span
        className="min-w-0 flex-1 line-clamp-2 whitespace-pre-wrap [overflow-wrap:anywhere]"
        title={quote}
      >
        {quote}
      </span>
      {onRemove && (
        <Button
          type="button"
          size="icon-xs"
          variant="ghost"
          aria-label={tr("Remove textbook quote")}
          onClick={onRemove}
        >
          <IconX />
        </Button>
      )}
    </div>
  );
}

/** Use the same source icon in the picker, draft and sent message. */
export function MentionIcon({ kind }: Pick<MentionLabel, "kind">) {
  const Icon = kind === "section" ? IconBook2 : IconBrandWikipedia;
  return <Icon aria-hidden="true" className="size-4 shrink-0" />;
}

/** Share a private original with a note without copying the image bytes. */
export function Attachments({
  names,
  onAdd,
  onRemove,
}: {
  /** File names or the ordered note and section labels of a question. */
  names: string[] | MentionLabel[] | StoredFile[];
  onAdd?: (markdown: string) => void;
  onRemove?: (index: number) => void;
}) {
  const { t: tr } = useTranslation();

  return (
    <AttachmentGroup className="max-h-28 max-w-full overflow-y-auto">
      {names.map((item, index) => {
        const file =
          typeof item !== "string" && "mime" in item ? item : undefined;
        const image = file?.mime.startsWith("image/")
          ? fileUrl(file.id)
          : undefined;
        const name =
          typeof item === "string"
            ? item
            : "mime" in item
              ? item.name
              : "@" + (item.title || tr("Untitled note"));
        return (
          <Attachment size="sm" key={index} className="max-w-full">
            <AttachmentMedia>
              {image ? (
                <img src={image} alt="" className="size-5 object-cover" />
              ) : typeof item === "string" || "mime" in item ? (
                <IconFile />
              ) : (
                <MentionIcon kind={item.kind} />
              )}
            </AttachmentMedia>
            <AttachmentContent>
              <AttachmentTitle title={name}>
                {file ? (
                  <a
                    href={fileUrl(file.id)}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    {name}
                  </a>
                ) : (
                  name
                )}
              </AttachmentTitle>
            </AttachmentContent>
            {image && onAdd && (
              <AttachmentActions>
                <AttachmentAction
                  type="button"
                  aria-label={tr("Add to note")}
                  title={tr("Add to note")}
                  onClick={() =>
                    onAdd(
                      "![" + name.replace(/[\[\]\\]/g, "") + "](" + image + ")",
                    )
                  }
                >
                  <IconBrandWikipedia />
                </AttachmentAction>
              </AttachmentActions>
            )}
            {onRemove && (
              <AttachmentActions>
                <AttachmentAction
                  type="button"
                  aria-label={tr("Remove {{name}}", { name })}
                  onClick={() => onRemove(index)}
                >
                  <IconX />
                </AttachmentAction>
              </AttachmentActions>
            )}
          </Attachment>
        );
      })}
    </AttachmentGroup>
  );
}

/** Report supplied token counts without inferring cost or estimating usage from text length. */
export function ContextUsage({ used, limit }: { used: number; limit: number }) {
  const { t: tr, i18n } = useTranslation();

  if (limit <= 0) return null;
  const percent = Math.round((100 * used) / limit);
  const label = tr("{{used}} of {{limit}} tokens", {
    used: used.toLocaleString(i18n.language),
    limit: limit.toLocaleString(i18n.language),
  });
  return (
    <HoverCard openDelay={150}>
      <HoverCardTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="composer-context text-muted-foreground"
          aria-label={tr("Context: {{label}}", { label })}
        >
          <IconCircleDashed />
          {used > 0 && used < limit / 100 ? "<1" : percent}%
        </Button>
      </HoverCardTrigger>
      <HoverCardContent side="top" align="start" className="grid gap-2 text-sm">
        <strong>{tr("Last model input")}</strong>
        <Progress
          value={Math.min(percent, 100)}
          aria-label={tr("Context used")}
        />
        {label}
      </HoverCardContent>
    </HoverCard>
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
  const { t: tr } = useTranslation();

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
            aria-label={tr("Source {{number}}, {{title}}", {
              number: index,
              title,
            })}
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
