"use client";

/** Confirm desktop access from the authenticated browser profile after sign-in. */
import { useTranslation } from "react-i18next";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Alert } from "@/components/ui/alert";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import type { Account } from "@/features/auth/session";
import { api, errorText } from "@/lib/api";

/** Opening a link never authorizes a desktop. Show the current account and
 * matching code first, then send one explicit decision for that account. */
export default function DesktopApproval({
  id,
  account,
  onClose,
}: {
  id: string;
  account: Account;
  onClose: () => void;
}) {
  const { t: tr } = useTranslation();
  const path = "/auth/desktop/" + id;
  const preview = useQuery({
    queryKey: ["desktop-login", id],
    queryFn: ({ signal }) => api<{ code: string }>(path, { signal }),
    retry: false,
  });
  const decision = useMutation({
    mutationFn: (approve: boolean) =>
      api<void>(path, {
        method: "POST",
        body: JSON.stringify({ accountId: account.id, approve }),
        signal: AbortSignal.timeout(10_000),
      }),
    onSuccess: (_, approved) => {
      if (!approved) onClose();
    },
  });
  const error = decision.error ?? preview.error;
  const approved = decision.isSuccess && decision.variables;

  /** Cancel closes the request on both screens. Closing a result sends no second decision. */
  function dismiss() {
    if (decision.isPending) return;
    if (error || approved) onClose();
    else decision.mutate(false);
  }

  return (
    <AlertDialog
      open
      onOpenChange={(open) => {
        if (!open) dismiss();
      }}
    >
      <AlertDialogContent className="dialog-content confirm-dialog">
        <AlertDialogTitle>
          {approved
            ? tr("Desktop access approved")
            : tr("Sign in to OpenSwartz desktop?")}
        </AlertDialogTitle>
        <AlertDialogDescription className="dialog-description">
          {approved
            ? tr("Return to the desktop app. You can close this tab.")
            : tr(
                "Approve only if you started this request and the code matches the one in your desktop app.",
              )}
        </AlertDialogDescription>
        {error ? (
          <Alert variant="destructive" className="error-bar">
            {errorText(error)}
          </Alert>
        ) : (
          !approved && (
            <div className="grid gap-2">
              <span className="text-sm font-medium wrap-anywhere">
                {tr("Current account")} · <bdi>{account.login}</bdi>
              </span>
              <strong
                role="status"
                className="text-center font-mono text-2xl tracking-widest"
              >
                {preview.data?.code ?? tr("Loading")}
              </strong>
            </div>
          )
        )}
        <AlertDialogFooter className="dialog-actions flex-row">
          <AlertDialogCancel disabled={decision.isPending}>
            {error || approved ? tr("Close") : tr("Cancel")}
          </AlertDialogCancel>
          {!error && !approved && (
            <Button
              disabled={!preview.data || decision.isPending}
              onClick={() => decision.mutate(true)}
            >
              {tr("Approve sign-in")}
            </Button>
          )}
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
