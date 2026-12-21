"use client";

/** Manage reading preferences on the account, independently of the browser's UI theme. */
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import type { Account } from "@/features/auth/session";
import { api, errorText } from "@/lib/api";

/** Show only the last acknowledged preference, including after a failed write. */
export default function ReadingSettings({
  reading,
}: {
  reading: Account["reading"];
}) {
  const { t: tr } = useTranslation();
  const client = useQueryClient();
  const save = useMutation({
    mutationFn: (next: Account["reading"]) =>
      api<void>("/reading-settings", {
        method: "PUT",
        body: JSON.stringify(next),
      }),
    /** Discard a stale session read that could otherwise undo the saved selection. */
    async onSuccess(_, next) {
      await client.cancelQueries({ queryKey: ["session"] });
      client.setQueryData<Account>(
        ["session"],
        (account) => account && { ...account, reading: next },
      );
    },
  });

  return (
    <>
      <div className="settings-row">
        <h2 id="diagram-color-label">{tr("Diagram color")}</h2>
        <div
          role="radiogroup"
          aria-labelledby="diagram-color-label"
          aria-describedby="reading-scope"
          aria-busy={save.isPending}
          className="flex flex-wrap gap-x-5"
        >
          {[
            { label: tr("Fixed gray"), themedDiagrams: false },
            { label: tr("Theme color (burgundy)"), themedDiagrams: true },
          ].map(({ label, themedDiagrams }) => (
            <label
              key={label}
              className="flex cursor-pointer items-center gap-2 py-2"
            >
              <input
                type="radio"
                name="diagram-color"
                className="accent-primary"
                disabled={save.isPending}
                checked={reading.themedDiagrams === themedDiagrams}
                onChange={() => save.mutate({ themedDiagrams })}
              />
              {label}
            </label>
          ))}
        </div>
      </div>
      <p id="reading-scope" className="muted">
        {tr(
          "Applies to diagrams in chats, textbooks and notes on all your devices.",
        )}
      </p>
      {save.error && <p role="alert">{errorText(save.error)}</p>}
    </>
  );
}
