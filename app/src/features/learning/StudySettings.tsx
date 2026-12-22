"use client";
/** Project time preferences and the current estimate share the study API. */
import { useTranslation } from "react-i18next";
import { useQueryClient, useMutation } from "@tanstack/react-query";
import { SettingsActions, SettingRow } from "../settings/SettingsLayout";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useRead } from "./useRead";
import { api, errorText } from "@/lib/api";
import { studyDuration, type Study } from "./types";

/** Invalidate project reads after a user action, without rewriting any snapshot locally. */
function useChange() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ path, body }: { path: string; body?: unknown }) =>
      api(path, {
        method: body === undefined ? "POST" : "PUT",
        body: JSON.stringify(body),
      }),
    onSuccess: () => client.invalidateQueries({ queryKey: ["learning"] }),
  });
}

/** Keep the estimation rules beside the settings they explain. Only a new message resumes a paused estimate. */
export function StudySettings({ base }: { base: string }) {
  const { t: tr } = useTranslation();

  const change = useChange();
  const query = useRead<Study>(base + "/study");
  if (query.isPending) return <Skeleton className="h-48 w-full" />;
  if (query.error)
    return (
      <div role="alert">
        {errorText(query.error)}{" "}
        <Button onClick={() => void query.refetch()}>{tr("Retry")}</Button>
      </div>
    );
  const study = query.data;
  return (
    <section className="grid min-w-0 gap-5 text-sm">
      <div className="grid gap-1.5 border-b pb-5">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <span className="font-medium">{tr("Estimated study time")}</span>
          <span className="inline-flex items-baseline gap-2">
            <strong className="text-base font-medium tabular-nums">
              {studyDuration(study.minutes)}
            </strong>
            <span className="text-xs text-muted-foreground">
              {study.active ? tr("Active") : tr("Paused")}
            </span>
          </span>
        </div>
        <p className="leading-relaxed text-muted-foreground">
          {tr(
            "This estimate doesn’t measure time online or how much you’ve learned.",
          )}
        </p>
      </div>
      <form
        className="min-w-0"
        key={JSON.stringify(study.settings)}
        onChange={() => {
          if (!change.isPending) change.reset();
        }}
        onSubmit={(event) => {
          event.preventDefault();
          const values = new FormData(event.currentTarget);
          change.mutate({
            path: base + "/study",
            body: {
              dailyMinutes: Number(values.get("minutes")),
              pauseDays: Number(values.get("days")),
            },
          });
        }}
      >
        <SettingRow
          label={
            <Label htmlFor="study-minutes">
              {tr("Daily study time (minutes)")}
            </Label>
          }
          hint={
            <span id="study-minutes-help">
              {tr("Daily study time is estimated in UTC.")}
            </span>
          }
        >
          <Input
            id="study-minutes"
            className="w-24"
            aria-describedby="study-minutes-help"
            name="minutes"
            type="number"
            min={1}
            required
            defaultValue={study.settings.dailyMinutes}
          />
        </SettingRow>
        <SettingRow
          label={<Label htmlFor="study-days">{tr("Pause after (days)")}</Label>}
          hint={
            <span id="study-days-help">
              {tr(
                "After more than this many days without a message, the estimate only counts through the day of your last message. Your next message resumes it.",
              )}
            </span>
          }
        >
          <Input
            id="study-days"
            className="w-24"
            aria-describedby="study-days-help"
            name="days"
            type="number"
            min={1}
            required
            defaultValue={study.settings.pauseDays}
          />
        </SettingRow>
        <SettingsActions
          busy={change.isPending}
          saved={change.isSuccess}
          error={change.error ? errorText(change.error) : undefined}
        >
          {study.active && (
            <Button
              variant="ghost"
              type="button"
              disabled={change.isPending}
              onClick={() => change.mutate({ path: base + "/study/pause" })}
            >
              {tr("Pause until next message")}
            </Button>
          )}
        </SettingsActions>
      </form>
    </section>
  );
}
