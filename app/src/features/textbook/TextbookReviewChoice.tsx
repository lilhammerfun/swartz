"use client";
/** Share the publication choice between the creation dialog and textbook preferences. */
import { useTranslation } from "react-i18next";
import { SettingChoices, SettingRow } from "../settings/SettingsLayout";

/** Writing consent precedes this choice of how completed work is published. */
export function TextbookReviewChoice({
  review,
  disabled,
  onChange,
}: {
  /** Require approval for each new candidate. */
  review: boolean;
  disabled: boolean;
  onChange: (review: boolean) => void;
}) {
  const { t: tr } = useTranslation();
  const label = tr("Textbook publication");
  return (
    <SettingRow
      label={label}
      hint={
        <>
          {tr(
            "You confirm initial writing, rewrites and requested edits before work starts. Once published, the textbook can be updated in the background from new lessons using your API quota.",
          )}
          <span className="block mt-1">
            {review
              ? tr(
                  "Review drafts in Background tasks before publication. Declined lesson updates can be reconsidered with later discussions.",
                )
              : tr(
                  "Completed drafts publish directly to your private textbook.",
                )}
          </span>
        </>
      }
    >
      <SettingChoices
        name="reviewTextbook"
        label={label}
        disabled={disabled}
        options={[
          ["review", tr("Review before publishing")],
          ["direct", tr("Publish automatically")],
        ]}
        value={review ? "review" : "direct"}
        onChange={(value) => onChange(value === "review")}
      />
    </SettingRow>
  );
}

/** Share the inactivity options across the account and per-book override. */
export function TextbookTiming({
  minutes,
  inherit = false,
  disabled,
  onChange,
}: {
  minutes?: number | null;
  inherit?: boolean;
  disabled: boolean;
  onChange: (value: number | null) => void;
}) {
  const { t: tr } = useTranslation();
  const label = tr("Wait before updating the textbook");
  return (
    <SettingRow
      label={label}
      hint={tr(
        "Follow-ups extend the wait. Switching or closing the chat ends it. Approved revision requests skip the wait.",
      )}
    >
      <SettingChoices
        name="textbookIdleMinutes"
        label={label}
        disabled={disabled}
        options={[
          ...(inherit ? [["inherit", tr("Account default")] as const] : []),
          ["15", tr("15 min")],
          ["30", tr("30 min")],
          ["60", tr("1 hour")],
        ]}
        value={String(minutes ?? (inherit ? "inherit" : 30))}
        onChange={(v) => onChange(v === "inherit" ? null : Number(v))}
      />
    </SettingRow>
  );
}
