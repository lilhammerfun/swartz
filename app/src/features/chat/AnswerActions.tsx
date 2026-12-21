"use client";
/** Shared answer controls. Callers supply only actions supported by the current conversation. */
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
import { Button } from "@/components/ui/button";
import { MessageFooter } from "@/components/ui/message";

/** Keep the previous vote visible until the server acknowledges a change or withdrawal. */
export function AnswerActions({
  threadId,
  message,
  run,
  onFeedback,
  children,
}: {
  threadId: string;
  /** Only the final segment owns run-wide usage, even after multiple clarifications. */
  run?: Run;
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
      <CopyMarkdown text={message.text} />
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
      {run && <RunDetails run={run} />}
      {failed && (
        <span role="alert" className="text-xs text-destructive">
          {tr("Could not save feedback. Try again.")}
        </span>
      )}
    </MessageFooter>
  );
}

/** Copy the exact source for both the complete answer and the current selection. */
export function CopyMarkdown({
  text,
  selection = false,
}: {
  text: string;
  selection?: boolean;
}) {
  const { t: tr } = useTranslation();

  const [status, setStatus] = useState<"idle" | "copied" | "failed">("idle");
  useEffect(() => setStatus("idle"), [text]);
  useEffect(() => {
    if (status !== "copied") return;
    const timer = window.setTimeout(() => setStatus("idle"), 2000);
    return () => window.clearTimeout(timer);
  }, [status]);

  /** Copy the original Markdown so the pasted answer retains its formatting. */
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
      {selection ? (
        <Button
          variant="ghost"
          onClick={copy}
          disabled={!text}
          aria-label={status === "copied" ? tr("Copied") : tr("Copy Markdown")}
          title={tr("Copy Markdown")}
        >
          {icon}
          <span className="copy-label">
            {status === "copied" ? tr("Copied") : tr("Copy Markdown")}
          </span>
        </Button>
      ) : (
        <IconButton
          label={
            status === "copied"
              ? tr("Copied")
              : tr("Copy full answer as Markdown")
          }
          onClick={copy}
          disabled={!text}
        >
          {icon}
        </IconButton>
      )}
      <span
        role="status"
        className={
          status === "failed" ? "order-last text-destructive" : "sr-only"
        }
      >
        {status === "failed"
          ? tr("Couldn’t copy Markdown")
          : status === "copied"
            ? tr("Copied")
            : ""}
      </span>
    </>
  );
}
