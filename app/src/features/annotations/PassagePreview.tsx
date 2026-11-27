/** Reuse numbered message citations for draft passages and retain the removal action. */
import { CloseButton } from "@/components/ui/close-button";
import { PassageQuote } from "./PassageQuote";

/** Keep the draft citation and removal action within one surface, revealing actions on hover or focus. */
export function PassagePreview({
  quote,
  number,
  disabled,
  onSelect,
  onRemove,
}: {
  /** Selected source text; preview truncation does not alter the submitted content. */
  quote: string;
  /** Number of the next citation in the current conversation. */
  number: number;
  /** Disable removal during submission while allowing source inspection. */
  disabled: boolean;
  /** Locate the selected text in the reading panel; omit when the source is unavailable. */
  onSelect?: () => void;
  /** Remove the draft citation; the composer restores editing focus. */
  onRemove?: () => void;
}) {
  return (
    <div className="passage-reference-preview" aria-label="Quoted passage">
      <PassageQuote quote={quote} number={number} onSelect={onSelect} />
      {onRemove && (
        <CloseButton
          size="icon-xs"
          label="Remove quoted passage"
          disabled={disabled}
          onClick={onRemove}
        />
      )}
    </div>
  );
}
