"use client";

/** Account-wide model budgets for future chat turns and textbook edits. */
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { SettingChoices, SettingRow, SettingsActions } from "./SettingsLayout";
import { Input } from "@/components/ui/input";
import { api, errorText } from "@/lib/api";

type Limits = {
  /** Maximum calls in one new learner turn. */
  chat: number;
  /** Maximum calls in one editing pass after extraction. */
  textbook: number;
};
const presets = [
  [10, "Low"],
  [30, "Medium"],
  [100, "High"],
] as const;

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
  const [custom, setCustom] = useState(!presets.some(([n]) => n === initial));
  return (
    <SettingRow
      label={label}
      hint={
        name === "chat" ? t("Per learner turn") : t("Per edit after extraction")
      }
    >
      <SettingChoices
        name={name + "-preset"}
        label={label}
        options={[
          ...presets.map(
            ([n, key]) =>
              [
                String(n),
                <>
                  {t(key)}{" "}
                  <small className="ms-0.5 text-xs font-normal tabular-nums">
                    {n}
                  </small>
                </>,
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
  if (limits.error) return <p role="alert">{errorText(limits.error)}</p>;
  if (!limits.data) return <p>{t("Loading…")}</p>;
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
      <p className="muted pb-2">
        {t(
          "Each round is one model call, including the first. Higher limits allow more tool use and may increase token costs. The default is 100 for both tasks.",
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
