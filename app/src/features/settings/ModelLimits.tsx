"use client";

/** Account-wide model budgets for future chat turns and textbook edits. */
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { SettingChoices, SettingRow, SettingsActions } from "./SettingsLayout";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { api, errorText } from "@/lib/api";

type Limits = {
  /** Maximum calls in one new learner turn. */
  chat: number;
  /** Maximum calls in one editing pass after extraction. */
  textbook: number;
};

/** The middle choice is the new-account default. Editors may read several sections before submitting. */
const presets = {
  chat: [5, 50, 200],
  textbook: [20, 100, 500],
} as const;

/** Keep the exact number visible when switching between presets and custom input. */
function Budget({
  label,
  initial,
  name,
}: {
  label: string;
  initial: number;
  name: keyof Limits;
}) {
  const { t } = useTranslation();
  const [value, setValue] = useState(String(initial));
  const choices = presets[name];
  const [custom, setCustom] = useState(!choices.some((n) => n === initial));
  return (
    <SettingRow
      label={label}
      hint={
        name === "chat"
          ? t("Per question")
          : t("Per edit, excluding source extraction")
      }
    >
      <SettingChoices
        name={name + "-preset"}
        label={label}
        options={[
          ...choices.map(
            (n) =>
              [
                String(n),
                n === choices[1]
                  ? t("{{limit}} (default)", { limit: n })
                  : String(n),
              ] as const,
          ),
          ["custom", t("Custom")],
        ]}
        value={custom ? "custom" : value}
        onChange={(next) => {
          setCustom(next === "custom");
          if (next !== "custom") setValue(next);
        }}
      />
      {custom ? (
        <label className="flex items-center gap-3 text-sm">
          {t("Maximum model calls")}
          <Input
            className="w-28"
            type="number"
            name={name}
            value={value}
            onChange={(e) => setValue(e.target.value)}
            required
            min={1}
            max={2147483647}
            step={1}
          />
        </label>
      ) : (
        <input type="hidden" name={name} value={value} />
      )}
    </SettingRow>
  );
}

/** A successful write updates the settings cache without changing running jobs. */
export default function ModelLimits() {
  const { t } = useTranslation();
  const client = useQueryClient();
  const key = ["model-limits"];
  const limits = useQuery({
    queryKey: key,
    queryFn: ({ signal }) => api<Limits>("/model-limits", { signal }),
  });
  const save = useMutation({
    mutationFn: (values: Limits) =>
      api<void>("/model-limits", {
        method: "PUT",
        body: JSON.stringify(values),
      }),
    async onSuccess(_, values) {
      await client.cancelQueries({ queryKey: key });
      client.setQueryData(key, values);
    },
  });
  const error = limits.error && <p role="alert">{errorText(limits.error)}</p>;
  if (!limits.data)
    return (
      error ?? (
        <div role="status" aria-label={t("Loading")} className="grid gap-4">
          <Skeleton className="h-10 w-full" />
          <Skeleton className="h-14 w-full" />
          <Skeleton className="h-14 w-full" />
          <Skeleton className="h-9 w-32 justify-self-end" />
        </div>
      )
    );
  return (
    <form
      onChange={() => save.reset()}
      onSubmit={(e) => {
        e.preventDefault();
        const data = new FormData(e.currentTarget);
        save.mutate({
          chat: Number(data.get("chat")),
          textbook: Number(data.get("textbook")),
        });
      }}
    >
      {error}
      <p className="muted pb-2">
        {t(
          "The first model call and each follow-up after tool use count toward the limit. If the agent reaches the limit, it stops even if the task is unfinished.",
        )}
      </p>
      <fieldset className="min-w-0" disabled={save.isPending}>
        <Budget label={t("Chat")} name="chat" initial={limits.data.chat} />
        <Budget
          label={t("Textbook")}
          name="textbook"
          initial={limits.data.textbook}
        />
      </fieldset>
      <p className="muted mt-2 mb-5">
        {t("Changes apply to new turns and edits on all devices.")}
      </p>
      <SettingsActions
        busy={save.isPending}
        saved={save.isSuccess}
        error={save.error ? errorText(save.error) : undefined}
      />
    </form>
  );
}
