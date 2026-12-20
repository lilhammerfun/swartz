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
import type { TextbookSelection, Thread } from "@/lib/types";
import {
  IconAdjustmentsHorizontal,
  IconArrowUp,
  IconRefresh,
  IconChevronDown,
  IconPaperclip,
  IconPlayerStop,
  IconPlayerPause,
  IconPlayerPlay,
} from "@tabler/icons-react";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupTextarea,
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
import { Attachments, ContextUsage, TextbookQuote } from "./ChatElements";
import type { PromptDraft } from "./api";
import { attachTextFiles, modelEfforts } from "./prompt-options";
import ModelPicker, { type ModelPickerProps } from "./ModelPicker";

/** Keep the main draft in its composer when the adjacent reader requests a quote. */
export type QuoteTarget = (selection: TextbookSelection) => boolean;

/** Compose the official input group pattern without owning model requests or clearing unaccepted drafts. */
export default function ChatComposer({
  inputRef,
  quoteRef,
  draft,
  onDraftChange,
  onSend,
  onStop,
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
  /** Let the owning thread focus its own prompt without querying other panes. */
  inputRef?: RefObject<HTMLTextAreaElement | null>;
  /** Only the main chat accepts quotes from the support pane. */
  quoteRef?: Ref<QuoteTarget>;
  /** The draft holds text, reasoning effort and attachments. The server supplies available tools. */
  draft: PromptDraft;
  onDraftChange: (draft: PromptDraft) => void;
  onSend: () => void;
  onStop?: () => void;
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

  const form = useRef<HTMLFormElement>(null);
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
    onDraftChange({ ...draft, textbook: selection });
    // On small screens the primary composer is revealed by this same click.
    requestAnimationFrame(() => input.current?.focus({ preventScroll: true }));
    return true;
  });
  /** Apply changes only to this question. A repeat admission retains the exact original options. */
  function setOptions(next: PromptDraft["options"]) {
    onDraftChange({ ...draft, options: next });
  }
  /** Read text locally and keep the existing draft intact if any new file fails to decode. */
  async function addFiles(files: File[]) {
    if (!files.length) return;
    setReading(true);
    setFileError("");
    try {
      const added = await attachTextFiles(draft.attachments ?? [], files);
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
  const canSend =
    !busy &&
    !loading &&
    !reading &&
    !!value.trim() &&
    (active
      ? runStatus === "running" &&
        !recovering &&
        !files.length &&
        !draft.textbook
      : recovering ||
        (!!modelSelection.connectionId && !!modelSelection.value));
  const sendLabel = active
    ? waitingForReply
      ? tr("Send answer")
      : tr("Guide the response")
    : tr("Send message");
  const pauseLabel = paused ? tr("Resume generating") : tr("Pause generating");
  const stopping = runStatus === "cancelling" || runStatus === "saving";
  return (
    <form
      className="composer"
      ref={form}
      onSubmit={(event) => {
        event.preventDefault();
        if (canSend) onSend();
      }}
    >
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
              names={files.map((file) => file.name)}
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
        <InputGroupTextarea
          ref={input}
          aria-label={tr("Ask a question")}
          placeholder={
            active
              ? sendLabel
              : annotation?.kind === "contents"
                ? tr("How would you like to change the contents?")
                : annotation
                  ? tr("Ask about this passage")
                  : tr("Ask a question")
          }
          className="min-h-20 max-h-52 p-3"
          value={value}
          disabled={busy || reading}
          readOnly={recovering}
          onChange={(event) =>
            onDraftChange({ ...draft, text: event.target.value })
          }
          onKeyDown={(event) => {
            if (
              event.key === "Enter" &&
              !event.shiftKey &&
              !event.nativeEvent.isComposing &&
              event.keyCode !== 229
            ) {
              event.preventDefault();
              form.current?.requestSubmit();
            }
          }}
        />
        <InputGroupAddon align="block-end" className="composer-toolbar gap-1.5">
          <InputGroupButton
            type="button"
            variant="outline"
            size="icon-sm"
            aria-label={tr("Attach files")}
            title={tr("Attach UTF-8 text files (up to 8 files, 256 KB total)")}
            disabled={locked || active}
            onClick={() => fileInput.current?.click()}
          >
            <IconPaperclip />
          </InputGroupButton>
          {context && <ContextUsage {...context} />}
          <ModelPicker
            {...modelSelection}
            disabled={locked || active}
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
          {active && !stopping && !waitingForReply && (
            <InputGroupButton
              type="button"
              variant="outline"
              size="icon-sm"
              onClick={onTogglePause}
              disabled={busy}
              aria-label={pauseLabel}
              title={pauseLabel}
            >
              {paused ? <IconPlayerPlay /> : <IconPlayerPause />}
            </InputGroupButton>
          )}
          {active && (
            <InputGroupButton
              type="button"
              variant="outline"
              size="sm"
              className="composer-action"
              onClick={onStop}
              disabled={busy || stopping}
              aria-label={
                stopping
                  ? tr("Stopping or saving response")
                  : tr("Stop generating")
              }
            >
              {stopping ? <Spinner aria-hidden="true" /> : <IconPlayerStop />}
              <span>
                {runStatus === "saving"
                  ? tr("Saving")
                  : stopping
                    ? tr("Stopping")
                    : tr("Stop")}
              </span>
            </InputGroupButton>
          )}
          {(!active || (!stopping && !!value.trim())) && (
            <InputGroupButton
              type="submit"
              variant="default"
              size={recovering ? "sm" : "icon-sm"}
              className="composer-action"
              title={recovering ? tr("Check message status") : sendLabel}
              disabled={!canSend}
              aria-label={
                busy
                  ? tr("Sending")
                  : recovering
                    ? tr("Check message status")
                    : sendLabel
              }
            >
              {busy ? (
                <Spinner aria-hidden="true" />
              ) : recovering ? (
                <>
                  <IconRefresh />
                  <span>{tr("Check message status")}</span>
                </>
              ) : (
                <IconArrowUp />
              )}
            </InputGroupButton>
          )}
        </InputGroupAddon>
      </InputGroup>
    </form>
  );
}
