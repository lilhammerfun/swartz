"use client";
/** AI Elements Prompt Input composition, connected to the existing run lifecycle and per-thread draft. */
import { useRef, useState } from "react";
import Link from "next/link";
import { settingsHref } from "@/features/workspace/navigation";
import { providerName } from "./model-options";
import {
  IconAdjustmentsHorizontal,
  IconArrowUp,
  IconRefresh,
  IconChevronDown,
  IconPaperclip,
  IconPlayerStop,
  IconPlus,
  IconBook,
  IconWorld,
  IconRobot,
  IconTerminal2,
  IconCheck,
  IconX,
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
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Attachments, ContextUsage } from "./ChatElements";
import type { PromptDraft } from "./api";
import { attachTextFiles, promptCapabilities } from "./prompt-options";
import ModelPicker, { type ModelPickerProps } from "./ModelPicker";

/** Compose the official input group pattern without owning model requests or clearing unaccepted drafts. */
export default function ChatComposer({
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
  /** The question owns its text, tool permissions, reasoning level and attachments. */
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
  const caps = promptCapabilities(
    modelSelection.groups,
    modelSelection.connectionId,
    modelSelection.value,
  );
  const titles = (level: string) =>
    level.charAt(0).toUpperCase() + level.slice(1);
  const efforts = ["Auto", ...caps.efforts.map(titles)];
  const effort = titles(options.effort ?? "auto");
  const locked = busy || recovering || reading;
  const web = options.webConnection ?? caps.webConnection;
  const tools = [
    {
      id: "notebook",
      title: "Notebook",
      icon: IconBook,
      detail: "Search this project’s notes and propose a draft.",
    },
    {
      id: "web",
      title: "Web",
      icon: IconWorld,
      detail: web
        ? "Send public queries and URLs to " +
          providerName(web.provider) +
          " using your account."
        : "Choose a provider in Settings → Web search.",
    },
    {
      id: "subagent",
      title: "Subagent",
      icon: IconRobot,
      detail: "Delegate a task to a separate, billable call on this model.",
    },
    {
      id: "terminal",
      title: "Terminal",
      icon: IconTerminal2,
      detail: caps.terminalConfigured
        ? "Run Bash in a fresh offline container. No access to local files."
        : "Requires a configured Bash sandbox.",
    },
  ] as const;
  const selected = tools.filter((t) => options[t.id]);
  /** Pin consent to the provider shown here, including when the draft survives a settings change. */
  function toggleTool(id: (typeof tools)[number]["id"]) {
    const enabled = !options[id];
    setOptions({
      ...options,
      [id]: enabled,
      ...(id === "web"
        ? { webConnection: enabled ? caps.webConnection : undefined }
        : {}),
    });
  }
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
        {selected.length > 0 && (
          <InputGroupAddon align="block-start" className="flex-wrap gap-1.5">
            {selected.map(({ id, title, icon: Icon }) => (
              <InputGroupButton
                type="button"
                key={id}
                variant="secondary"
                size="sm"
                aria-label={"Remove " + title}
                disabled={locked}
                onClick={() => toggleTool(id)}
              >
                <Icon />
                {id === "web" && web
                  ? title + " · " + providerName(web.provider)
                  : title}
                <IconX />
              </InputGroupButton>
            ))}
          </InputGroupAddon>
        )}
        <InputGroupTextarea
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
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <InputGroupButton
                variant="outline"
                size="icon-sm"
                aria-label="Add to prompt"
                disabled={locked}
              >
                <IconPlus />
              </InputGroupButton>
            </DropdownMenuTrigger>
            <DropdownMenuContent
              align="start"
              side="top"
              className="w-72 max-w-[calc(100vw-2rem)]"
            >
              <DropdownMenuItem onSelect={() => fileInput.current?.click()}>
                <IconPaperclip />
                <span className="grid gap-0.5">
                  Attach files
                  <span className="text-xs text-muted-foreground">
                    UTF-8 text · 8 files · 256 KB total
                  </span>
                </span>
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuLabel>Tools for this question</DropdownMenuLabel>
              {!caps.supportsTools && (
                <DropdownMenuLabel className="whitespace-normal text-xs font-normal text-muted-foreground">
                  Select a model with tool support.
                </DropdownMenuLabel>
              )}
              {tools.map(({ id, title, icon: Icon, detail }) => (
                <DropdownMenuItem
                  key={id}
                  aria-label={
                    options[id]
                      ? title + ", selected. Remove for this question"
                      : title
                  }
                  disabled={!caps[id] && !options[id]}
                  onSelect={(event) => {
                    event.preventDefault();
                    toggleTool(id);
                  }}
                >
                  <Icon />
                  <span className="grid flex-1 gap-0.5 whitespace-normal">
                    {title}
                    <span className="text-xs text-muted-foreground">
                      {detail}
                    </span>
                  </span>
                  {options[id] && <IconCheck className="ml-auto" />}
                </DropdownMenuItem>
              ))}
              {caps.supportsTools && !caps.webConnection && (
                <DropdownMenuItem asChild>
                  <Link href={settingsHref("web")} scroll={false}>
                    <IconWorld /> Set up web search
                  </Link>
                </DropdownMenuItem>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
          {context && <ContextUsage {...context} />}
          <ModelPicker
            {...modelSelection}
            disabled={locked}
            onSelect={(choice) => {
              const next = promptCapabilities(
                modelSelection.groups,
                choice.connectionId,
                choice.modelId,
              );
              const keepWeb =
                options.web &&
                next.web &&
                options.webConnection?.connectionId ===
                  next.webConnection?.connectionId;
              setOptions({
                notebook: options.notebook && next.notebook,
                web: keepWeb,
                webConnection: keepWeb ? next.webConnection : undefined,
                subagent: options.subagent && next.subagent,
                terminal: options.terminal && next.terminal,
                effort:
                  options.effort && next.efforts.includes(options.effort)
                    ? options.effort
                    : undefined,
              });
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
                <span>
                  <span className="effort-label">Effort </span>
                  {effort}
                </span>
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
