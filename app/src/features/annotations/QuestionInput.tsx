import { useId, useRef, useState, type Ref } from "react";
import {
  ArrowUp,
  ChevronDown,
  FileText,
  LoaderCircle,
  Plus,
  Settings2,
  Square,
  X,
} from "@/components/ui/icons";
import { RuntimeErrorNotice } from "@/components/ui/feedback";
import { FieldError } from "@/components/ui/field";
import {
  Attachment,
  AttachmentAction,
  AttachmentActions,
  AttachmentContent,
  AttachmentMedia,
  AttachmentTitle,
} from "@/components/ui/attachment";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupTextarea,
} from "@/components/ui/input-group";
import {
  modelIsConfigured,
  type ModelSettings,
} from "@/features/model/model-api";
import type { PromptAttachment } from "@/types/book";
import { promptChoices, type PromptSubmission } from "./prompt-options";
import { readPromptAttachments } from "./prompt-attachments";
import { PassagePreview } from "./PassagePreview";

/** Compose questions, attachments, and draft citations; the workspace owns requests and drafts. */
export function QuestionInput({
  value,
  onChange,
  inputRef,
  followUp = false,
  settings,
  pending,
  busy,
  error,
  onSettings,
  onSend,
  onCancel,
  placeholder,
  label,
  attachments,
  onAttachmentsChange,
  onConfigure,
  quotedPassage,
  quotedPassageNumber = 1,
  onLocateQuotedPassage,
  onRemovePassage,
}: {
  value: string;
  onChange: (value: string) => void;
  inputRef?: Ref<HTMLTextAreaElement>;
  followUp?: boolean;
  placeholder?: string;
  label?: string;
  attachments?: PromptAttachment[];
  onAttachmentsChange?: (attachments: PromptAttachment[]) => void;
  onConfigure?: () => void;
  quotedPassage?: string;
  /** Conversation citation number for the draft passage, defaulting to one. */
  quotedPassageNumber?: number;
  /** Locate the draft citation in the existing reading panel without submitting the draft. */
  onLocateQuotedPassage?: () => void;
  onRemovePassage?: () => void;
  settings: ModelSettings;
  pending: boolean;
  busy: boolean;
  error?: string;
  onSettings: () => void;
  onSend: (submission: PromptSubmission) => Promise<boolean>;
  onCancel?: () => void;
}) {
  const availabilityId = useId();
  const form = useRef<HTMLFormElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const readingFiles = useRef(false);
  const [localFiles, setLocalFiles] = useState<PromptAttachment[]>([]);
  const files = attachments ?? localFiles;
  const setFiles = (next: PromptAttachment[]) => {
    if (attachments === undefined) setLocalFiles(next);
    onAttachmentsChange?.(next);
  };
  const [fileError, setFileError] = useState("");
  const [reading, setReading] = useState(false);
  const [selection, setSelection] = useState({
    endpoint: settings.baseUrl,
    model: settings.model,
  });
  const choices = promptChoices(settings);
  const [effort, setEffort] = useState(choices.defaultEffort as string);
  const model =
    choices.models.find(
      (item) =>
        selection.endpoint === settings.baseUrl && item.id === selection.model,
    ) ?? choices.models.find((item) => item.id === settings.model);
  const currentEffort =
    choices.efforts.find((item) => item.id === effort) ??
    choices.efforts.find((item) => item.id === choices.defaultEffort)!;
  const configured = modelIsConfigured(settings);
  const canSend =
    (configured || !!onConfigure) && !busy && !reading && !!value.trim();
  return (
    <div className="space-y-3">
      <form
        ref={form}
        onSubmit={(event) => {
          event.preventDefault();
          if (!canSend) return;
          if (!configured) {
            onConfigure?.();
            return;
          }
          setFileError("");
          void onSend({
            model: model?.id === settings.model ? undefined : model?.id,
            reasoningEffort:
              currentEffort.id === "default" ? undefined : currentEffort.id,
            attachments: files,
          }).then((sent) => {
            if (sent) setFiles([]);
          });
        }}
      >
        <input
          ref={fileInput}
          type="file"
          multiple
          accept=".txt,.md,.markdown,text/plain,text/markdown"
          className="sr-only"
          tabIndex={-1}
          aria-label="Choose attachments"
          disabled={busy || reading}
          onChange={async (event) => {
            const selected = Array.from(event.currentTarget.files ?? []);
            event.currentTarget.value = "";
            if (!selected.length || readingFiles.current) return;
            readingFiles.current = true;
            setReading(true);
            setFileError("");
            try {
              const additions = await readPromptAttachments(selected, files);
              setFiles([...files, ...additions]);
            } catch (cause) {
              setFileError(
                cause instanceof Error
                  ? cause.message
                  : "Could not read the attached file.",
              );
            } finally {
              readingFiles.current = false;
              setReading(false);
            }
          }}
        />
        <div className="composer-frame">
          <InputGroup aria-busy={pending} className="prompt-composer">
            {quotedPassage && (
              <InputGroupAddon align="block-start" className="px-3 pt-3 pb-0">
                <PassagePreview
                  quote={quotedPassage}
                  number={quotedPassageNumber}
                  onSelect={onLocateQuotedPassage}
                  disabled={pending}
                  onRemove={
                    onRemovePassage
                      ? () => {
                          onRemovePassage();
                          form.current?.querySelector("textarea")?.focus();
                        }
                      : undefined
                  }
                />
              </InputGroupAddon>
            )}
            {files.length > 0 && (
              <InputGroupAddon align="block-start" className="flex-wrap">
                {files.map((file) => (
                  <Attachment key={file.id} size="sm" className="min-w-0">
                    <AttachmentMedia>
                      <FileText />
                    </AttachmentMedia>
                    <AttachmentContent>
                      <AttachmentTitle title={file.name}>
                        {file.name}
                      </AttachmentTitle>
                    </AttachmentContent>
                    <AttachmentActions>
                      <AttachmentAction
                        type="button"
                        aria-label={`Remove ${file.name}`}
                        disabled={busy || reading}
                        onClick={() =>
                          setFiles(files.filter((item) => item.id !== file.id))
                        }
                      >
                        <X />
                      </AttachmentAction>
                    </AttachmentActions>
                  </Attachment>
                ))}
              </InputGroupAddon>
            )}
            <InputGroupTextarea
              aria-label={
                label ?? (followUp ? "Follow-up question" : "Question for AI")
              }
              aria-describedby={availabilityId}
              ref={inputRef}
              value={value}
              onChange={(event) => onChange(event.currentTarget.value)}
              placeholder={
                placeholder ??
                (followUp ? "Ask a follow-up…" : "Ask about this passage…")
              }
              className="composer-textarea"
              disabled={pending}
              onKeyDown={(event) => {
                if (
                  event.key === "Enter" &&
                  !event.shiftKey &&
                  !event.nativeEvent.isComposing &&
                  event.nativeEvent.keyCode !== 229
                ) {
                  event.preventDefault();
                  form.current?.requestSubmit();
                }
              }}
            />
            <InputGroupAddon align="block-end" className="chat-input-toolbar">
              <InputGroupButton
                size="icon-sm"
                variant="ghost"
                className="rounded-full border-transparent"
                aria-label="Attach files"
                title="Attach text or Markdown files"
                disabled={busy || reading}
                onClick={() => fileInput.current?.click()}
              >
                {reading ? <LoaderCircle className="animate-spin" /> : <Plus />}
              </InputGroupButton>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <InputGroupButton
                    size="sm"
                    variant="ghost"
                    aria-label={`Model: ${model?.name ?? "Select model"}`}
                    className="composer-model ml-auto min-w-0 max-w-36 gap-1 px-2"
                    disabled={busy}
                  >
                    <span className="truncate">
                      {model?.name ?? "Select model"}
                    </span>
                    <ChevronDown className="size-3" />
                  </InputGroupButton>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" side="top" className="w-52">
                  <DropdownMenuLabel>
                    {choices.models.some((item) => item.id === "deepseek-flash")
                      ? "DeepSeek"
                      : "Model"}
                  </DropdownMenuLabel>
                  {!configured && (
                    <p className="px-1.5 py-2 text-sm text-muted-foreground">
                      Connect a model to continue.
                    </p>
                  )}
                  <DropdownMenuRadioGroup
                    value={model?.id ?? ""}
                    onValueChange={(id) =>
                      setSelection({ endpoint: settings.baseUrl, model: id })
                    }
                  >
                    {choices.models.map((item) => (
                      <DropdownMenuRadioItem key={item.id} value={item.id}>
                        {item.name}
                      </DropdownMenuRadioItem>
                    ))}
                  </DropdownMenuRadioGroup>
                  {choices.models.length > 0 && <DropdownMenuSeparator />}
                  <DropdownMenuItem
                    onSelect={
                      !configured ? (onConfigure ?? onSettings) : onSettings
                    }
                  >
                    <Settings2 />
                    Model settings
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <InputGroupButton
                    size="sm"
                    variant="ghost"
                    aria-label={`Effort: ${currentEffort.name}`}
                    className="gap-1 px-2"
                    disabled={busy}
                  >
                    <span className="text-muted-foreground">Effort</span>
                    {currentEffort.name}
                    <ChevronDown className="size-3" />
                  </InputGroupButton>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" side="top" className="w-36">
                  <DropdownMenuLabel>Effort</DropdownMenuLabel>
                  <DropdownMenuRadioGroup
                    value={currentEffort.id}
                    onValueChange={setEffort}
                  >
                    {choices.efforts.map((item) => (
                      <DropdownMenuRadioItem key={item.id} value={item.id}>
                        {item.name}
                      </DropdownMenuRadioItem>
                    ))}
                  </DropdownMenuRadioGroup>
                </DropdownMenuContent>
              </DropdownMenu>
              <InputGroupButton
                type={pending && onCancel ? "button" : "submit"}
                size="icon-sm"
                variant="default"
                className="composer-send"
                aria-label={
                  pending && onCancel
                    ? "Stop response"
                    : pending
                      ? "Sending question"
                      : "Send"
                }
                disabled={pending && onCancel ? false : !canSend}
                onClick={pending && onCancel ? onCancel : undefined}
              >
                {pending && onCancel ? (
                  <Square />
                ) : pending ? (
                  <LoaderCircle className="animate-spin" />
                ) : (
                  <ArrowUp />
                )}
              </InputGroupButton>
            </InputGroupAddon>
          </InputGroup>
        </div>
        <span id={availabilityId} className="sr-only">
          {configured
            ? `Model: ${model?.name}. Enter to send. Shift+Enter for a new line.`
            : "Configure a model in Settings before sending."}
        </span>
        <span role="status" className="sr-only">
          {pending ? "Thinking…" : reading ? "Reading attachments…" : ""}
        </span>
      </form>
      {fileError ? (
        <FieldError role="alert">{fileError}</FieldError>
      ) : error ? (
        <RuntimeErrorNotice title="Could not complete the response">
          {error}
        </RuntimeErrorNotice>
      ) : null}
    </div>
  );
}
