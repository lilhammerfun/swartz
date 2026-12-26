"use client";

/** Filter project note names and textbook headings at the caret without moving focus out of the composer. */
import {
  Fragment,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type RefObject,
} from "react";
import { useTranslation } from "react-i18next";
import { Popover as RadixPopover } from "radix-ui";
import { InputGroupTextarea } from "@/components/ui/input-group";
import { Popover, PopoverContent } from "@/components/ui/popover";
import type { Mention } from "@/lib/types";
import type { PromptDraft } from "./api";
import { MentionIcon } from "./ChatElements";
import { mentionAtCaret } from "./prompt-options";

/** Keep the pending token local. Only an explicit choice changes the draft's references.
 * Active-run feedback accepts plain text, so its caller supplies no choices. */
export default function MentionInput({
  input,
  draft,
  onDraftChange,
  options,
  disabled,
  readOnly,
  placeholder,
}: {
  input: RefObject<HTMLTextAreaElement | null>;
  draft: PromptDraft;
  onDraftChange: (draft: PromptDraft) => void;
  options?: Mention[];
  disabled: boolean;
  readOnly: boolean;
  placeholder: string;
}) {
  const { t: tr } = useTranslation();
  const list = useId();
  const [token, setToken] = useState<ReturnType<typeof mentionAtCaret>>(null);
  const [index, setIndex] = useState(0);
  const restoreCaret = useRef<number | null>(null);
  // Move the caret in the same commit as the chip. Waiting for a frame can
  // move it back over a second @ typed immediately after Enter.
  useLayoutEffect(() => {
    if (restoreCaret.current === null) return;
    input.current?.focus({ preventScroll: true });
    input.current?.setSelectionRange(
      restoreCaret.current,
      restoreCaret.current,
    );
    restoreCaret.current = null;
  }, [draft.references, input]);
  const open = !!options && !!token && !disabled && !readOnly;
  const query = token?.query.toLowerCase() ?? "";
  const untitled = tr("Untitled note");
  const choices = open
    ? options.filter(
        (item) =>
          (item.title || untitled).toLowerCase().includes(query) &&
          !draft.references?.some(
            (selected) =>
              selected.kind === "mention" &&
              selected.mention.kind === item.kind &&
              selected.mention.id === item.id,
          ),
      )
    : [];
  const current = choices[index] ?? choices[0];

  /** Remove just the query, preserving any following text and the original caret. */
  function choose(item: Mention) {
    if (!token) return;
    const text = draft.text.slice(0, token.start) + draft.text.slice(token.end);
    restoreCaret.current = token.start;
    onDraftChange({
      ...draft,
      text,
      references: [
        ...(draft.references ?? []),
        { kind: "mention", mention: item },
      ],
    });
    setToken(null);
  }

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        if (!next) setToken(null);
      }}
    >
      <RadixPopover.Anchor asChild>
        <InputGroupTextarea
          ref={input}
          aria-label={tr("Ask a question")}
          aria-description={
            options
              ? tr("Type @ to reference notes or textbook sections")
              : undefined
          }
          aria-autocomplete="list"
          aria-controls={open ? list : undefined}
          aria-activedescendant={
            current ? list + current.kind + current.id : undefined
          }
          placeholder={placeholder}
          className="min-h-20 max-h-52 p-3"
          value={draft.text}
          disabled={disabled}
          readOnly={readOnly}
          onChange={({ currentTarget }) => {
            const { value, selectionStart } = currentTarget;
            setToken(options ? mentionAtCaret(value, selectionStart) : null);
            setIndex(0);
            onDraftChange({ ...draft, text: value });
          }}
          onSelect={({ currentTarget }) => {
            if (
              token &&
              (currentTarget.selectionStart !== token.end ||
                currentTarget.selectionEnd !== token.end)
            )
              setToken(null);
          }}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing || event.keyCode === 229) return;
            if (
              open &&
              (event.key === "ArrowUp" || event.key === "ArrowDown") &&
              choices.length
            ) {
              event.preventDefault();
              const next =
                (index + (event.key === "ArrowUp" ? -1 : 1) + choices.length) %
                choices.length;
              setIndex(next);
              document
                .getElementById(list + choices[next].kind + choices[next].id)
                ?.scrollIntoView({ block: "nearest" });
            } else if (event.key === "Enter" && !event.shiftKey) {
              event.preventDefault();
              if (!open) event.currentTarget.form?.requestSubmit();
              else if (current) choose(current);
            }
          }}
        />
      </RadixPopover.Anchor>
      <PopoverContent
        id={list}
        role="listbox"
        aria-label={tr("Mention a note or textbook section")}
        side="top"
        align="start"
        collisionPadding={8}
        className="max-h-[min(18rem,var(--radix-popover-content-available-height))] w-[min(24rem,var(--radix-popover-trigger-width))] overflow-y-auto p-1"
        onOpenAutoFocus={(event) => event.preventDefault()}
        onCloseAutoFocus={(event) => event.preventDefault()}
        onMouseDown={(event) => event.preventDefault()}
      >
        <div className="px-2 py-1.5 text-xs font-medium text-muted-foreground">
          {tr("Search by note name, section number or title")}
        </div>
        {!choices.length ? (
          <div role="status" className="p-2 text-sm text-muted-foreground">
            {tr("No matching content")}
          </div>
        ) : (
          choices.map((item, i) => (
            <Fragment key={item.kind + item.id}>
              {choices[i - 1]?.kind !== item.kind && (
                <div
                  role="presentation"
                  className="px-2 pt-2 pb-1 text-xs font-medium text-muted-foreground"
                >
                  {item.kind === "note" ? tr("Notes") : tr("Textbook")}
                </div>
              )}
              <div
                id={list + item.kind + item.id}
                role="option"
                aria-selected={current === item}
                title={item.title || untitled}
                className="flex cursor-pointer items-center gap-2 rounded-sm px-2 py-1.5 text-sm aria-selected:bg-accent aria-selected:text-accent-foreground"
                onPointerMove={() => setIndex(i)}
                onClick={() => choose(item)}
              >
                <MentionIcon kind={item.kind} />
                <span className="truncate">{item.title || untitled}</span>
              </div>
            </Fragment>
          ))
        )}
      </PopoverContent>
    </Popover>
  );
}
