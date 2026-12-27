"use client";
/** Share the publication choice between the creation dialog and textbook preferences. */
import { useTranslation } from "react-i18next";
import { SettingChoices, SettingRow } from "../settings/SettingsLayout";

/** Both modes evaluate new exchanges. Only reviewed edits accumulate before publication. */
export function TextbookReviewChoice({
  review,
  creating = false,
  disabled,
  onChange,
}: {
  /** Only explicitly reviewed projects accumulate a draft. */
  review: boolean;
  /** New projects cannot already have outstanding approvals. */
  creating?: boolean;
  disabled: boolean;
  onChange: (review: boolean) => void;
}) {
  const { t: tr } = useTranslation();
  const label = tr("Automatic textbook updates");
  return (
    <SettingRow
      label={label}
      hint={
        <>
          {tr(
            "AI checks each discussion for useful textbook updates. This uses your API quota.",
          )}
          <span className="block mt-1">
            {review
              ? tr(
                  "Changes accumulate in one draft until you approve or decline it.",
                )
              : creating
                ? tr("Edits publish immediately, including the first edition.")
                : tr(
                    "Edits publish immediately unless a draft is awaiting review. New edits join that draft until you decide.",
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
          ["review", tr("Require approval")],
          ["direct", tr("No approval")],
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
        "Follow-ups extend the wait. Switching or closing the chat ends it. Explicit textbook edits start immediately.",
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
