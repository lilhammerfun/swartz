"use client";
/** Answer feedback and shared clipboard controls for messages and selections. */
import { useTranslation } from "react-i18next";
import { useEffect, useState, type ReactNode } from "react";
import { RunDetails } from "./RunDetails";
import type { Message, Run } from "@/lib/types";
import { saveFeedback } from "./api";
import {
  IconCheck,
  IconCopy,
  IconThumbDown,
  IconThumbUp,
} from "@tabler/icons-react";
import { IconButton } from "@/components/ui/controls";
import { MessageFooter } from "@/components/ui/message";

/** Keep the previous vote visible until the server acknowledges a change or withdrawal. */
export function AnswerActions({
  threadId,
  message,
  run,
  providerId,
  onFeedback,
  children,
}: {
  threadId: string;
  /** Only the final segment owns run-wide usage, even after multiple clarifications. */
  run?: Run;
  /** The saved run's provider, when the connection still exists. */
  providerId?: string;
  message: Pick<Message, "id" | "text"> & Partial<Pick<Message, "helpful">>;
  /** Only saved answers with a message ID support a vote. */
  onFeedback?: (helpful: boolean | null) => void;
  children?: ReactNode;
}) {
  const { t: tr } = useTranslation();

  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  /** A second click clears the current choice. Changing sides replaces it in one request. */
  async function vote(choice: boolean) {
    if (saving || !onFeedback) return;
    const next = message.helpful === choice ? null : choice;
    setSaving(true);
    setFailed(false);
    try {
      await saveFeedback(threadId, message.id, next);
      onFeedback(next);
    } catch {
      setFailed(true);
    } finally {
      setSaving(false);
    }
  }
  return (
    <MessageFooter
      className="-ml-2 w-fit flex-wrap px-0"
      role="group"
      aria-label={tr("Answer actions")}
    >
      <CopyText
        text={message.text}
        label={tr("Copy full answer as Markdown")}
      />
      {children}
      {onFeedback &&
        [true, false].map((choice) => (
          <IconButton
            key={String(choice)}
            label={choice ? tr("Helpful") : tr("Not helpful")}
            aria-pressed={message.helpful === choice}
            className="aria-pressed:bg-accent aria-pressed:text-primary"
            disabled={saving}
            onClick={() => void vote(choice)}
          >
            {choice ? <IconThumbUp /> : <IconThumbDown />}
          </IconButton>
        ))}
      {run && <RunDetails run={run} providerId={providerId} />}
      {failed && (
        <span role="alert" className="text-xs text-destructive">
          {tr("Could not save feedback. Try again.")}
        </span>
      )}
    </MessageFooter>
  );
}

/** Copy the supplied question or Markdown source without changing the composer. */
export function CopyText({ text, label }: { text: string; label: string }) {
  const { t: tr } = useTranslation();

  const [status, setStatus] = useState<"idle" | "copied" | "failed">("idle");
  useEffect(() => setStatus("idle"), [text]);
  useEffect(() => {
    if (status !== "copied") return;
    const timer = window.setTimeout(() => setStatus("idle"), 2000);
    return () => window.clearTimeout(timer);
  }, [status]);

  /** Show success only after the browser has written the clipboard. */
  async function copy() {
    setStatus("idle");
    try {
      await navigator.clipboard.writeText(text);
      setStatus("copied");
    } catch {
      setStatus("failed");
    }
  }

  const icon = status === "copied" ? <IconCheck /> : <IconCopy />;
  return (
    <>
      <IconButton
        label={status === "copied" ? tr("Copied") : label}
        onClick={copy}
        disabled={!text}
      >
        {icon}
      </IconButton>
      <span
        role="status"
        className={
          status === "failed" ? "order-last text-destructive" : "sr-only"
        }
      >
        {status === "failed"
          ? tr("Couldn’t copy text")
          : status === "copied"
            ? tr("Copied")
            : ""}
      </span>
    </>
  );
}
