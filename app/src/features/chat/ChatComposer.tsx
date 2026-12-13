"use client";
/** AI Elements Prompt Input composition, connected to the existing run lifecycle and per-thread draft. */
import { useRef, useState } from "react";
import {
  IconArrowUp,
  IconChevronDown,
  IconPaperclip,
  IconPlayerStop,
  IconPlus,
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
import ModelPicker, { type ModelPickerProps } from "./ModelPicker";

/** Compose the official input group pattern without owning model requests or clearing unaccepted drafts. */
export default function ChatComposer({
  value,
  onChange,
  onSend,
  onStop,
  busy,
  loading,
  runStatus,
  recovering,
  isBranch,
  modelSelection,
}: {
  value: string;
  onChange: (value: string) => void;
  onSend: () => void;
  onStop?: () => void;
  busy: boolean;
  loading: boolean;
  runStatus?: string;
  recovering: boolean;
  isBranch: boolean;
  modelSelection: ModelPickerProps;
}) {
  const form = useRef<HTMLFormElement>(null);
  // Preview state stays local until the run API supports reasoning effort.
  const [effort, setEffort] = useState("Auto");
  const active =
    !!runStatus && ["running", "cancelling", "saving"].includes(runStatus);
  const canSend =
    !busy &&
    !loading &&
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
      <InputGroup
        className="bg-background dark:bg-background"
        aria-label="Ask a question"
      >
        <InputGroupTextarea
          aria-label="Ask a question"
          placeholder={isBranch ? "Ask about this passage" : "Ask a question"}
          className="min-h-20 max-h-52 p-3"
          value={value}
          disabled={busy}
          readOnly={recovering}
          onChange={(event) => onChange(event.target.value)}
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
        <InputGroupAddon align="block-end" className="flex-wrap gap-1.5">
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <InputGroupButton
                variant="outline"
                size="icon-sm"
                aria-label="Add to prompt"
                disabled={busy || recovering}
              >
                <IconPlus />
              </InputGroupButton>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" side="top">
              <DropdownMenuItem disabled>
                <IconPaperclip />
                Attach files
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">
                Attachments are not available yet.
              </DropdownMenuLabel>
            </DropdownMenuContent>
          </DropdownMenu>
          <ModelPicker {...modelSelection} disabled={busy || recovering} />
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <InputGroupButton
                variant="outline"
                size="sm"
                aria-label={`Effort: ${effort} (preview only)`}
                title="Preview only; not applied to messages"
                disabled={busy || recovering}
              >
                Effort {effort}
                <IconChevronDown />
              </InputGroupButton>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" side="top">
              <DropdownMenuLabel>Reasoning effort</DropdownMenuLabel>
              <DropdownMenuRadioGroup value={effort} onValueChange={setEffort}>
                {["Auto", "Low", "Medium", "High"].map((option) => (
                  <DropdownMenuRadioItem key={option} value={option}>
                    {option}
                  </DropdownMenuRadioItem>
                ))}
              </DropdownMenuRadioGroup>
              <DropdownMenuSeparator />
              <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">
                Preview only; not applied to messages.
              </DropdownMenuLabel>
            </DropdownMenuContent>
          </DropdownMenu>
          {active ? (
            <InputGroupButton
              variant="outline"
              size="sm"
              onClick={onStop}
              disabled={busy || stopping}
              aria-label={
                stopping ? "Stopping or saving response" : "Stop generating"
              }
            >
              {stopping ? <Spinner aria-hidden="true" /> : <IconPlayerStop />}
              {runStatus === "saving"
                ? "Saving"
                : stopping
                  ? "Stopping"
                  : "Stop"}
            </InputGroupButton>
          ) : (
            <InputGroupButton
              type="submit"
              variant="default"
              size={recovering ? "sm" : "icon-sm"}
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
                "Check message status"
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
