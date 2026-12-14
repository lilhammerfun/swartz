"use client";
/** AI Elements Prompt Input composition, connected to the existing run lifecycle and per-thread draft. */
import { type Ref, useRef, useState } from "react";
import {
  IconAdjustmentsHorizontal,
  IconArrowUp,
  IconRefresh,
  IconChevronDown,
  IconPaperclip,
  IconPlayerStop,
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
import { Attachments, ContextUsage } from "./ChatElements";
import type { PromptDraft } from "./api";
import { attachTextFiles, modelEfforts } from "./prompt-options";
import ModelPicker, { type ModelPickerProps } from "./ModelPicker";

/** Compose the official input group pattern without owning model requests or clearing unaccepted drafts. */
export default function ChatComposer({
  inputRef,
  draft,
  onDraftChange,
  onSend,
  onStop,
  busy,
  loading,
  runStatus,
  recovering,
  isBranch,
  modelSelection,
  context,
}: {
  /** Let the owning thread focus its own prompt without querying other panes. */
  inputRef?: Ref<HTMLTextAreaElement>;
  /** The draft holds text, reasoning effort and attachments. The server supplies available tools. */
  draft: PromptDraft;
  onDraftChange: (draft: PromptDraft) => void;
  onSend: () => void;
  onStop?: () => void;
  busy: boolean;
  loading: boolean;
  runStatus?: string;
  recovering: boolean;
  isBranch: boolean;
  modelSelection: ModelPickerProps;
  /** Only display known usage and model limits. */
  context?: { used: number; limit: number };
}) {
  const form = useRef<HTMLFormElement>(null);
  const [reading, setReading] = useState(false);
  const [fileError, setFileError] = useState("");
  const { text: value, options = {}, attachments: files = [] } = draft;
  const levels = modelEfforts(
    modelSelection.groups,
    modelSelection.connectionId,
    modelSelection.value,
  );
  const titles = (level: string) =>
    level.charAt(0).toUpperCase() + level.slice(1);
  const efforts = ["Auto", ...levels.map(titles)];
  const effort = titles(options.effort ?? "auto");
  const locked = busy || recovering || reading;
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
        error instanceof Error ? error.message : "Unable to read this file.",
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
    !active &&
    !!value.trim() &&
    (recovering || (!!modelSelection.connectionId && !!modelSelection.value));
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
        aria-label="Ask a question"
      >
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
          ref={inputRef}
          aria-label="Ask a question"
          placeholder={isBranch ? "Ask about this passage" : "Ask a question"}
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
            aria-label="Attach files"
            title="Attach UTF-8 text files (up to 8 files, 256 KB total)"
            disabled={locked}
            onClick={() => fileInput.current?.click()}
          >
            <IconPaperclip />
          </InputGroupButton>
          {context && <ContextUsage {...context} />}
          <ModelPicker
            {...modelSelection}
            disabled={locked}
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
                title={"Effort: " + effort}
                aria-label={"Effort: " + effort}
                disabled={locked}
              >
                <IconAdjustmentsHorizontal className="effort-icon" />
                <span>{effort}</span>
                <IconChevronDown />
              </InputGroupButton>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" side="top">
              <DropdownMenuLabel>Reasoning effort</DropdownMenuLabel>
              <DropdownMenuRadioGroup
                value={effort}
                onValueChange={(level) =>
                  setOptions({
                    ...options,
                    effort: level === "Auto" ? undefined : level.toLowerCase(),
                  })
                }
              >
                {efforts.map((option) => (
                  <DropdownMenuRadioItem key={option} value={option}>
                    {option}
                  </DropdownMenuRadioItem>
                ))}
              </DropdownMenuRadioGroup>
              {efforts.length === 1 && (
                <DropdownMenuLabel className="max-w-52 whitespace-normal text-xs font-normal text-muted-foreground">
                  This model does not list adjustable effort levels.
                </DropdownMenuLabel>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
          {active ? (
            <InputGroupButton
              variant="outline"
              size="sm"
              className="composer-action"
              onClick={onStop}
              disabled={busy || stopping}
              aria-label={
                stopping ? "Stopping or saving response" : "Stop generating"
              }
            >
              {stopping ? <Spinner aria-hidden="true" /> : <IconPlayerStop />}
              <span>
                {runStatus === "saving"
                  ? "Saving"
                  : stopping
                    ? "Stopping"
                    : "Stop"}
              </span>
            </InputGroupButton>
          ) : (
            <InputGroupButton
              type="submit"
              variant="default"
              size={recovering ? "sm" : "icon-sm"}
              className="composer-action"
              title={recovering ? "Check message status" : undefined}
              disabled={!canSend}
              aria-label={
                busy
                  ? "Sending"
                  : recovering
                    ? "Check message status"
                    : "Send message"
              }
            >
              {busy ? (
                <Spinner aria-hidden="true" />
              ) : recovering ? (
                <>
                  <IconRefresh />
                  <span>Check message status</span>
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
