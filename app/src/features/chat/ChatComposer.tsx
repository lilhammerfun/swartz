"use client";
/** AI Elements Prompt Input composition, connected to the existing run lifecycle and per-thread draft. */
import { useTranslation } from "react-i18next";
import {
  type Ref,
  type RefObject,
  useImperativeHandle,
  useRef,
  useState,
} from "react";
import type { Mention, TextbookSelection, Thread } from "@/lib/types";
import {
  IconAdjustmentsHorizontal,
  IconArrowUp,
  IconRefresh,
  IconChevronDown,
  IconPaperclip,
  IconPlayerPause,
  IconPlayerPlay,
} from "@tabler/icons-react";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
} from "@/components/ui/input-group";
import { Spinner } from "@/components/ui/spinner";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import MentionInput from "./MentionInput";
import { Attachments, ContextUsage, TextbookQuote } from "./ChatElements";
import type { PromptDraft } from "./api";
import { uploadFile } from "@/lib/files";
import { validateFiles, modelEfforts } from "./prompt-options";
import ModelPicker, { type ModelPickerProps } from "./ModelPicker";

/** Let any answer or adjacent reader append a quote to the main draft without submitting it. */
export type QuoteTarget = (selection: TextbookSelection | string) => boolean;

/** Compose the official input group pattern without owning model requests or clearing unaccepted drafts. */
export default function ChatComposer({
  mentionOptions,
  inputRef,
  quoteRef,
  draft,
  onDraftChange,
  onSend,
  paused,
  waitingForReply,
  onTogglePause,
  busy,
  loading,
  runStatus,
  recovering,
  annotation,
  modelSelection,
  context,
}: {
  /** Scope mentions to the same project as this chat. */
  mentionOptions?: Mention[];
  /** Let the owning thread focus its own prompt without querying other panes. */
  inputRef?: RefObject<HTMLTextAreaElement | null>;
  /** Only the main chat receives quotes, including selections from nested threads. */
  quoteRef?: Ref<QuoteTarget>;
  /** The draft holds text, reasoning effort and attachments. The server supplies available tools. */
  draft: PromptDraft;
  onDraftChange: (draft: PromptDraft) => void;
  onSend: () => void;
  /** A paused run accepts either a continuation or new guidance. */
  paused?: boolean;
  /** The composer submits feedback while a decision is on screen. */
  waitingForReply?: boolean;
  /** Only an active attempt has a resumable checkpoint. */
  onTogglePause?: () => void;
  busy: boolean;
  loading: boolean;
  runStatus?: string;
  recovering: boolean;
  /** Use the reference target to prompt for the right kind of follow-up. */
  annotation?: Thread["annotation"];
  modelSelection: ModelPickerProps;
  /** Only display known usage and model limits. */
  context?: { used: number; limit: number };
}) {
  const { t: tr } = useTranslation();

  const ownInput = useRef<HTMLTextAreaElement>(null);
  const input = inputRef ?? ownInput;
  const [reading, setReading] = useState(false);
  const [fileError, setFileError] = useState("");
  const { text: value, options = {}, attachments: files = [] } = draft;
  const levels = modelEfforts(
    modelSelection.groups,
    modelSelection.connectionId,
    modelSelection.value,
  );
  /** Localize labels only. The composer and API always exchange the original provider IDs. */
  const effortTitle = (level: string) =>
    tr(level.charAt(0).toUpperCase() + level.slice(1));
  const efforts = ["auto", ...levels];
  const effort = options.effort ?? "auto";
  const locked = busy || recovering || reading;
  // The current draft may already have a frozen request for retry. Do not
  // change its payload or race a pending local file read.
  useImperativeHandle(quoteRef, () => (selection) => {
    if (locked || active) return false;
    // Answers and notes use Markdown quotations. Published sections retain their versioned link.
    if (typeof selection === "string") {
      const quote = selection
        .split("\n")
        .map((line) => "> " + line)
        .join("\n");
      onDraftChange({
        ...draft,
        text: [draft.text, quote].filter(Boolean).join("\n\n") + "\n\n",
      });
    } else onDraftChange({ ...draft, textbook: selection });
    // On small screens the primary composer is revealed by this same click.
    requestAnimationFrame(() => input.current?.focus({ preventScroll: true }));
    return true;
  });
  /** Apply changes only to this question. A repeat admission retains the exact original options. */
  function setOptions(next: PromptDraft["options"]) {
    onDraftChange({ ...draft, options: next });
  }
  /** Upload once for paste, drop and picker and keep the existing draft intact if any new file fails to decode. */
  async function addFiles(files: File[]) {
    if (!files.length || locked || active) return;
    setReading(true);
    setFileError("");
    try {
      await validateFiles(draft.attachments ?? [], files);
      const added = [
        ...(draft.attachments ?? []),
        ...(await Promise.all(
          files.map((file) => uploadFile(file, file.name)),
        )),
      ];
      onDraftChange({ ...draft, attachments: added });
    } catch (error) {
      setFileError(
        error instanceof Error
          ? error.message
          : tr("Unable to read this file."),
      );
    } finally {
      setReading(false);
    }
  }
  const fileInput = useRef<HTMLInputElement>(null);
  const active =
    !!runStatus && ["running", "cancelling", "saving"].includes(runStatus);
  const imageUnsupported =
    !recovering &&
    files.some((f) => f.mime.startsWith("image/")) &&
    !!modelSelection.value &&
    !modelSelection.groups
      .find((g) => g.connection.id === modelSelection.connectionId)
      ?.models.find((m) => m.id === modelSelection.value)?.image;
  const canSend =
    !busy &&
    !loading &&
    !reading &&
    !imageUnsupported &&
    (!!value.trim() || !!files.length) &&
    (active
      ? runStatus === "running" &&
        !recovering &&
        !files.length &&
        !draft.mentions?.length &&
        !draft.textbook
      : recovering ||
        (!!modelSelection.connectionId && !!modelSelection.value));
  const sendLabel = active
    ? waitingForReply
      ? tr("Send answer")
      : tr("Guide the response")
    : tr("Send message");
  const pauseLabel = paused ? tr("Resume generating") : tr("Pause generating");
  // A typed intervention takes the place of playback in the same action slot.
  const playback = runStatus === "running" && !waitingForReply && !value.trim();
  const settling = runStatus === "cancelling" || runStatus === "saving";
  const actionLabel = settling
    ? runStatus === "saving"
      ? tr("Saving")
      : tr("Cancelling")
    : playback
      ? pauseLabel
      : busy
        ? tr("Sending")
        : recovering
          ? tr("Check message status")
          : sendLabel;
  return (
    <form
      className="composer"
      onPaste={(event) => {
        const images = Array.from(event.clipboardData.files).filter((f) =>
          f.type.startsWith("image/"),
        );
        if (images.length) {
          event.preventDefault();
          void addFiles(images);
        }
      }}
      onDragOver={(event) => {
        if (event.dataTransfer.types.includes("Files")) event.preventDefault();
      }}
      onDrop={(event) => {
        if (event.dataTransfer.files.length) {
          event.preventDefault();
          void addFiles(Array.from(event.dataTransfer.files));
        }
      }}
      onSubmit={(event) => {
        event.preventDefault();
        if (canSend) onSend();
      }}
    >
      {imageUnsupported && (
        <div className="mb-2 text-sm text-destructive" role="alert">
          {tr("Choose a model that supports images.")}
        </div>
      )}
      {fileError && (
        <div className="mb-2 text-sm text-destructive" role="alert">
          {fileError}
        </div>
      )}
      <input
        type="file"
        hidden
        multiple
        ref={fileInput}
        onChange={(event) => {
          const files = Array.from(event.currentTarget.files ?? []);
          void addFiles(files);
          event.currentTarget.value = "";
        }}
      />
      <InputGroup
        className="bg-background dark:bg-background"
        aria-label={tr("Ask a question")}
      >
        {draft.textbook && (
          <InputGroupAddon align="block-start">
            <TextbookQuote
              quote={draft.textbook.quote}
              onRemove={
                locked
                  ? undefined
                  : () => {
                      onDraftChange({ ...draft, textbook: undefined });
                      input.current?.focus({ preventScroll: true });
                    }
              }
            />
          </InputGroupAddon>
        )}
        {files.length > 0 && (
          <InputGroupAddon align="block-start">
            <Attachments
              names={files}
              onRemove={
                locked
                  ? undefined
                  : (index) => {
                      onDraftChange({
                        ...draft,
                        attachments: files.filter((_, i) => i !== index),
                      });
                    }
              }
            />
          </InputGroupAddon>
        )}
        {!!draft.mentions?.length && (
          <InputGroupAddon align="block-start">
            <Attachments
              names={draft.mentions}
              onRemove={
                locked
                  ? undefined
                  : (index) =>
                      onDraftChange({
                        ...draft,
                        mentions: draft.mentions?.filter((_, i) => i !== index),
                      })
              }
            />
          </InputGroupAddon>
        )}
        <MentionInput
          input={input}
          draft={draft}
          onDraftChange={onDraftChange}
          options={active ? undefined : mentionOptions}
          disabled={busy || reading}
          readOnly={recovering}
          placeholder={
            active
              ? sendLabel
              : annotation?.kind === "contents"
                ? tr("How would you like to change the contents?")
                : annotation
                  ? tr("Ask about this passage")
                  : tr(
                      "Ask a question. Type @ to reference notes or textbook sections.",
                    )
          }
        />
        <InputGroupAddon align="block-end" className="composer-toolbar gap-1.5">
          <InputGroupButton
            type="button"
            variant="outline"
            size="icon-sm"
            aria-label={tr("Attach files")}
            title={tr("Attach images or text files")}
            disabled={locked || active}
            onClick={() => fileInput.current?.click()}
          >
            {reading ? <Spinner /> : <IconPaperclip />}
          </InputGroupButton>
          {context && <ContextUsage {...context} />}
          <ModelPicker
            {...modelSelection}
            disabled={locked || active || modelSelection.disabled}
            onSelect={(choice) => {
              const next = modelEfforts(
                modelSelection.groups,
                choice.connectionId,
                choice.modelId,
              );
              if (options.effort && !next.includes(options.effort)) {
                setOptions(undefined);
              }
              modelSelection.onSelect(choice);
            }}
          />
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <InputGroupButton
                variant="outline"
                size="sm"
                className="composer-effort"
                title={tr("Effort: {{effort}}", {
                  effort: effortTitle(effort),
                })}
                aria-label={tr("Effort: {{effort}}", {
                  effort: effortTitle(effort),
                })}
                disabled={locked || active}
              >
                <IconAdjustmentsHorizontal className="effort-icon" />
                <span>{effortTitle(effort)}</span>
                <IconChevronDown />
              </InputGroupButton>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" side="top">
              <DropdownMenuLabel>{tr("Reasoning effort")}</DropdownMenuLabel>
              <DropdownMenuRadioGroup
                value={effort}
                onValueChange={(level) =>
                  setOptions({
                    ...options,
                    effort: level === "auto" ? undefined : level,
                  })
                }
              >
                {efforts.map((option) => (
                  <DropdownMenuRadioItem key={option} value={option}>
                    {effortTitle(option)}
                  </DropdownMenuRadioItem>
                ))}
              </DropdownMenuRadioGroup>
              {efforts.length === 1 && (
                <DropdownMenuLabel className="max-w-52 whitespace-normal text-xs font-normal text-muted-foreground">
                  {tr("This model does not list adjustable effort levels.")}
                </DropdownMenuLabel>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
          <InputGroupButton
            type={playback || settling ? "button" : "submit"}
            variant="default"
            size={recovering ? "sm" : "icon-sm"}
            className="composer-action"
            title={actionLabel}
            aria-label={actionLabel}
            disabled={settling || (playback ? busy : !canSend)}
            onClick={playback ? onTogglePause : undefined}
          >
            {busy || settling ? (
              <Spinner aria-hidden="true" />
            ) : playback ? (
              paused ? (
                <IconPlayerPlay />
              ) : (
                <IconPlayerPause />
              )
            ) : recovering ? (
              <>
                <IconRefresh />
                <span>{tr("Check message status")}</span>
              </>
            ) : (
              <IconArrowUp />
            )}
          </InputGroupButton>
        </InputGroupAddon>
      </InputGroup>
    </form>
  );
}
