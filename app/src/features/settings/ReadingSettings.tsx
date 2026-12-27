"use client";

/** Manage reading preferences on the account, independently of the browser's UI theme. */
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { TextbookTiming } from "../textbook/TextbookReviewChoice";
import type { Account } from "@/features/auth/session";
import { SettingRow, SettingChoices } from "./SettingsLayout";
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
    <section className="settings-block">
      <h2>{tr("Reading")}</h2>
      <p className="muted">
        {tr(
          "Applies to diagrams in chats, textbooks and notes on all your devices.",
        )}
      </p>
      <SettingRow label={tr("Diagram color")}>
        <SettingChoices
          name="diagram-color"
          label={tr("Diagram color")}
          options={[
            ["gray", tr("Fixed gray")],
            ["theme", tr("Theme color (burgundy)")],
          ]}
          value={reading.themedDiagrams ? "theme" : "gray"}
          disabled={save.isPending}
          onChange={(v) =>
            save.mutate({ ...reading, themedDiagrams: v === "theme" })
          }
        />
      </SettingRow>
      <TextbookTiming
        minutes={reading.textbookIdleMinutes}
        disabled={save.isPending}
        onChange={(value) => {
          if (value !== null)
            save.mutate({ ...reading, textbookIdleMinutes: value });
        }}
      />
      {save.error && <p role="alert">{errorText(save.error)}</p>}
    </section>
  );
}
