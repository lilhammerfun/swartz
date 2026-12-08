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
  onStop: () => void;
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
        aria-label="提问"
      >
        <InputGroupTextarea
          aria-label="输入问题"
          placeholder={isBranch ? "追问这个片段" : "输入问题"}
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
              aria-label={stopping ? "正在停止或保存回答" : "停止生成"}
            >
              {stopping ? <Spinner aria-hidden="true" /> : <IconPlayerStop />}
              {runStatus === "saving" ? "保存中" : stopping ? "停止中" : "停止"}
            </InputGroupButton>
          ) : (
            <InputGroupButton
              type="submit"
              variant="default"
              size={recovering ? "sm" : "icon-sm"}
              className="ml-auto rounded-full"
              disabled={!canSend}
              aria-label={
                busy ? "发送中" : recovering ? "查询发送结果" : "发送问题"
              }
            >
              {busy ? (
                <Spinner aria-hidden="true" />
              ) : recovering ? (
                "查询发送结果"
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
