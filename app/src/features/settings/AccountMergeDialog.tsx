"use client";

/** Review two verified workspaces before granting every linked login access to both. */
import { useTranslation } from "react-i18next";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Alert } from "@/components/ui/alert";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import type { Account } from "@/features/auth/session";
import { api, ApiError, errorText } from "@/lib/api";

/** Only public sign-in labels and counts are needed for a decision. */
type Summary = Pick<Account, "identities"> & {
  /** Public byline used for contributions, absent until the learner opts in. */
  communityName: string | null;
  projects: number;
  chats: number;
  notes: number;
  textbooks: number;
  connections: number;
  hasTavily: boolean;
};

/** The ID identifies a single review in the initiating session, never a user. */
type Review = { id: string; current: Summary; other: Summary };

/** Show all methods that gain access, including other logins on the verified account. */
function Logins({ account }: { account: Summary }) {
  const { t: tr } = useTranslation();
  const providers = {
    local: tr("Personal workspace"),
    github: "GitHub",
    google: "Google",
    email: tr("Email"),
  };
  return (
    <ul className="grid gap-1 text-sm">
      {account.identities.map(({ provider, label }, index) => (
        <li key={index} className="wrap-anywhere">
          <span className="text-muted-foreground">{providers[provider]} </span>
          <bdi>
            {provider === "github" ? "@" : ""}
            {label}
          </bdi>
        </li>
      ))}
    </ul>
  );
}

/** Explain which settings survive, including the single search-key slot when relevant. */
function Comparison({ current, other }: Review) {
  const { t: tr } = useTranslation();
  const rows = [
    ["projects", tr("Projects")],
    ["chats", tr("Chats")],
    ["notes", tr("Notes")],
    ["textbooks", tr("Textbooks")],
    ["connections", tr("Model connections")],
  ] as const;
  return (
    <>
      <dl className="grid gap-3 text-sm">
        <div className="grid gap-1 sm:grid-cols-[8rem_1fr]">
          <dt className="font-medium">{tr("Current account")}</dt>
          <dd>
            <Logins account={current} />
          </dd>
        </div>
        <div className="grid gap-1 sm:grid-cols-[8rem_1fr]">
          <dt className="font-medium">{tr("Other account")}</dt>
          <dd>
            <Logins account={other} />
          </dd>
        </div>
      </dl>
      <table className="w-full table-fixed text-right text-sm tabular-nums">
        <thead className="text-muted-foreground">
          <tr>
            <th scope="col" className="w-2/5 pb-2 text-left font-normal">
              {tr("Content")}
            </th>
            <th scope="col" className="pb-2 font-normal">
              {tr("Current account")}
            </th>
            <th scope="col" className="pb-2 font-normal">
              {tr("Other account")}
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map(([key, label]) => (
            <tr key={key} className="border-t">
              <th scope="row" className="py-1.5 text-left font-normal">
                {label}
              </th>
              <td>{current[key]}</td>
              <td>{other[key]}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="grid gap-2 text-sm leading-relaxed">
        {other.communityName && (
          <p className="wrap-anywhere">
            {tr(
              "Shared conversations, textbooks and comments from {{from}} will use the profile {{to}}.",
              {
                from: other.communityName,
                to: current.communityName ?? other.communityName,
              },
            )}
          </p>
        )}
        <p>
          {tr(
            "Your current profile and preferences will stay in place. All other sessions will be signed out.",
          )}
        </p>
        {other.hasTavily && !current.hasTavily && (
          <p>
            {tr(
              "The other account’s Tavily key will be saved but will stay inactive.",
            )}
          </p>
        )}
      </div>
    </>
  );
}

/** Keep the exact preview on screen until the user decides. Never replace it on refocus. */
export default function AccountMergeDialog({
  onFinish,
}: {
  onFinish: (merged: boolean, warning?: string) => void;
}) {
  const { t: tr } = useTranslation();
  const review = useQuery({
    queryKey: ["account-merge"],
    queryFn: ({ signal }) => api<Review>("/auth/merge", { signal }),
    networkMode: "always",
    staleTime: Infinity,
    gcTime: 0,
  });
  const decision = useMutation({
    networkMode: "always",
    mutationFn: ({ id, merge }: { id: string; merge: boolean }) =>
      api("/auth/merge", {
        method: merge ? "POST" : "DELETE",
        body: JSON.stringify({ id }),
        signal: merge ? undefined : AbortSignal.timeout(10_000),
      }),
    onSuccess: (_, { merge }) => onFinish(merge),
    onError: (error, { merge }) => {
      // A lost response must not imply success or prompt a second irreversible action.
      if (!merge)
        onFinish(
          false,
          tr(
            "Couldn’t confirm cancellation. The request expires five minutes after verification.",
          ),
        );
      else if (!(error instanceof ApiError) || error.code === "request_failed")
        onFinish(
          false,
          tr(
            "Couldn’t confirm the merge. Refresh your profile to check your sign-in methods.",
          ),
        );
    },
  });
  const busy = decision.isPending;
  const error = decision.error ?? review.error;
  const invalid =
    error instanceof ApiError &&
    [
      "merge_expired",
      "merge_changed",
      "sign_in_again",
      "unauthenticated",
    ].includes(error.code);

  /** Escape and Cancel discard the same server review. Only the primary button commits it. */
  function dismiss() {
    if (busy) return;
    if (!review.data) onFinish(false);
    else decision.mutate({ id: review.data.id, merge: false });
  }

  return (
    <AlertDialog
      open
      onOpenChange={(open) => {
        if (!open) dismiss();
      }}
    >
      <AlertDialogContent
        className="dialog-content confirm-dialog merge-dialog"
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          document.getElementById("sign-in-methods")?.focus();
        }}
        onEscapeKeyDown={(event) => {
          if (busy) event.preventDefault();
        }}
      >
        <AlertDialogTitle>{tr("Merge accounts?")}</AlertDialogTitle>
        <div className="grid min-h-0 min-w-0 gap-4 overflow-y-auto overscroll-contain">
          <AlertDialogDescription className="dialog-description">
            {review.data
              ? tr(
                  "This sign-in method belongs to another OpenSwartz account. After merging, every login below can access both accounts’ learning history and model connections.",
                )
              : tr("Review both accounts before merging.")}
          </AlertDialogDescription>
          {review.isPending && (
            <Skeleton
              role="status"
              aria-label={tr("Loading")}
              className="h-60 w-full"
            />
          )}
          {review.data && <Comparison {...review.data} />}
        </div>
        <div className="grid gap-3">
          {error && (
            <Alert variant="destructive" className="error-bar">
              {errorText(error)}
            </Alert>
          )}
          {review.data && !invalid && (
            <div className="grid gap-1 text-sm font-medium">
              {review.data.current.hasTavily && review.data.other.hasTavily && (
                <p>
                  {tr(
                    "Both accounts have a Tavily key. Only the current account’s key will be kept.",
                  )}
                </p>
              )}
              <p>{tr("This merge can’t be undone.")}</p>
            </div>
          )}
          <AlertDialogFooter className="dialog-actions flex-row">
            <AlertDialogCancel disabled={busy}>
              {invalid ? tr("Close") : tr("Cancel")}
            </AlertDialogCancel>
            {review.error && !invalid && (
              <Button
                disabled={review.isFetching}
                onClick={() => void review.refetch()}
              >
                {tr("Retry")}
              </Button>
            )}
            {review.data && !invalid && (
              <AlertDialogAction
                variant="destructive"
                disabled={busy}
                onClick={(event) => {
                  event.preventDefault();
                  if (review.data && !busy)
                    decision.mutate({ id: review.data.id, merge: true });
                }}
              >
                {busy && decision.variables.merge
                  ? tr("Processing…")
                  : tr("Merge accounts")}
              </AlertDialogAction>
            )}
          </AlertDialogFooter>
        </div>
      </AlertDialogContent>
    </AlertDialog>
  );
}
