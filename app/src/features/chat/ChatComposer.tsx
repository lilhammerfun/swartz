"use client";
/** AI Elements Prompt Input composition, connected to the existing run lifecycle and per-thread draft. */
import { useRef } from "react";
import { IconArrowUp, IconPlayerStop } from "@tabler/icons-react";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupTextarea,
} from "@/components/ui/input-group";
import { Spinner } from "@/components/ui/spinner";
import ModelPicker, {
  type ModelPickerProps,
} from "@/features/workspace/ModelPicker";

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
  const active =
    !!runStatus && ["running", "cancelling", "saving"].includes(runStatus);
  const canSend =
    !busy &&
    !loading &&
    !active &&
    !!value.trim() &&
    !!modelSelection.connectionId &&
    !!modelSelection.value;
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
        className="rounded-xl bg-background dark:bg-background"
        aria-label="Ask a question"
      >
        <InputGroupTextarea
          aria-label="Ask a question"
          placeholder={isBranch ? "Ask about this passage" : "Ask a question"}
          className="min-h-20 max-h-52 px-4 py-3"
          value={value}
          disabled={busy}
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
          <ModelPicker {...modelSelection} disabled={busy || recovering} />
          {active ? (
            <InputGroupButton
              className="ml-auto"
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
              variant="outline"
              size={recovering ? "sm" : "icon-sm"}
              className="ml-auto"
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
