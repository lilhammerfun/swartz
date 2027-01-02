/** Edit the account's transferable background without touching project or book settings. */
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Textarea } from "@/components/ui/textarea";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { api, errorText } from "@/lib/api";
import { SettingsActions } from "./SettingsLayout";

/** Leave a draft intact during background refreshes. Clearing takes effect only on save. */
export default function LearnerProfile() {
  const { t } = useTranslation();
  const client = useQueryClient();
  const key = ["learner-profile"];
  const [draft, setDraft] = useState<string>();
  const current = useQuery({
    queryKey: key,
    queryFn: ({ signal }) =>
      api<{ profile: string }>("/learner-profile", { signal }),
  });
  const save = useMutation({
    mutationFn: (profile: string) =>
      api<void>("/learner-profile", {
        method: "PUT",
        body: JSON.stringify({ profile }),
      }),
    async onSuccess(_, profile) {
      await client.cancelQueries({ queryKey: key });
      client.setQueryData(key, { profile });
      setDraft(undefined);
    },
  });
  const value = draft ?? current.data?.profile ?? "";

  /** Local edits supersede the previous save notice, including an explicit clear. */
  function edit(next: string) {
    setDraft(next);
    save.reset();
  }

  return (
    <section className="settings-block">
      <h2>
        <label htmlFor="personal-learner-profile">
          {t("Personal learning profile")}
        </label>
      </h2>
      <p className="muted" id="personal-profile-help">
        {t(
          "Swartz remembers your experience and lasting learning preferences across projects. Edit or clear them here. Project preferences take precedence.",
        )}
      </p>
      {current.error && <p role="alert">{errorText(current.error)}</p>}
      {current.isPending && (
        <div
          role="status"
          aria-label={t("Loading")}
          className="my-3 grid gap-3"
        >
          <Skeleton className="h-24 w-full" />
          <Skeleton className="h-9 w-32 justify-self-end" />
        </div>
      )}
      {current.data && (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            save.mutate(value.trim());
          }}
        >
          <Textarea
            id="personal-learner-profile"
            className="my-3"
            aria-describedby="personal-profile-help"
            rows={4}
            value={value}
            placeholder={t(
              "For example, I know Rust and learn best through worked examples.",
            )}
            disabled={save.isPending}
            onChange={(event) => edit(event.target.value)}
          />
          <SettingsActions
            busy={save.isPending}
            saved={save.isSuccess}
            disabled={value.trim() === current.data.profile}
            error={save.error ? errorText(save.error) : undefined}
          >
            <Button
              type="button"
              disabled={!value || save.isPending}
              onClick={() => edit("")}
            >
              {t("Clear profile")}
            </Button>
          </SettingsActions>
        </form>
      )}
    </section>
  );
}
