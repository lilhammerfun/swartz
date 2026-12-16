/** Keep note searches independent of incomplete IME input and asynchronous navigation. */
"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { Input } from "@/components/ui/input";

/** Echo edits immediately and publish only committed queries to the library or picker. */
export function NoteSearchInput({
  query,
  onSearch,
  onSubmitSearch,
  ...props
}: {
  query: string;
  onSearch: (query: string) => void;
  onSubmitSearch?: () => void;
  id?: string;
  type?: "search";
  placeholder: string;
  "aria-label"?: string;
  disabled?: boolean;
}) {
  const [draft, setDraft] = useState(query);
  const composing = useRef(false);
  const [pending, startTransition] = useTransition();

  // Follow back/forward and external clears without replacing a newer edit with a stale URL.
  useEffect(() => {
    if (!pending && !composing.current) setDraft(query);
  }, [query, pending]);

  /** A canceled composition may return to the original query without needing navigation. */
  function publish(value: string) {
    if (pending || value !== query) startTransition(() => onSearch(value));
  }

  return (
    <Input
      {...props}
      value={draft}
      onCompositionStart={() => {
        composing.current = true;
      }}
      onCompositionEnd={(event) => {
        composing.current = false;
        setDraft(event.currentTarget.value);
        publish(event.currentTarget.value);
      }}
      onChange={(event) => {
        const value = event.currentTarget.value;
        setDraft(value);
        if (
          !composing.current &&
          !(event.nativeEvent as InputEvent).isComposing
        )
          publish(value);
      }}
      onKeyDown={(event) => {
        if (
          event.key === "Enter" &&
          !composing.current &&
          !event.nativeEvent.isComposing &&
          event.nativeEvent.keyCode !== 229
        )
          onSubmitSearch?.();
      }}
    />
  );
}
