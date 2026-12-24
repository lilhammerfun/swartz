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
  /** No selection until an existing manual project opts into automatic editing. */
  review: boolean | null;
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
            "After each exchange, AI checks what to add to your textbook. This uses your API quota.",
          )}
          <span className="block mt-1">
            {review === null
              ? tr("Choose a mode and save to start automatic updates.")
              : review
                ? tr(
                    "Changes accumulate in one draft until you approve or decline it.",
                  )
                : creating
                  ? tr(
                      "Edits publish immediately, including the first edition.",
                    )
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
        value={review === null ? "" : review ? "review" : "direct"}
        onChange={(value) => onChange(value === "review")}
      />
    </SettingRow>
  );
}
