"use client";
/** Search project conversations, textbook sections and account notes. Only selecting a result changes the workspace. */
import { type ReactNode, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useInfiniteQuery } from "@tanstack/react-query";
import { IconTextbook } from "@/components/IconTextbook";
import {
  IconGitBranch,
  IconMessageCircle,
  IconFeather,
} from "@tabler/icons-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import {
  Command,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import { Skeleton } from "@/components/ui/skeleton";
import { api, errorText } from "@/lib/api";
import type { Project } from "@/lib/types";

const icons = {
  chat: IconMessageCircle,
  annotation: IconGitBranch,
  textbook: IconTextbook,
  note: IconFeather,
};
const filters = ["all", "chat", "annotation", "textbook", "note"] as const;

/** A result links to a public workspace resource, with optional finer-grained navigation. */
export type SearchHit = {
  /** Determines which pane and route own the result. */
  kind: keyof typeof icons;
  /** Stable identifier of the matched resource. */
  id: string;
  /** Message to reveal in the chat or annotation, if the body matched. */
  messageId: string | null;
  /** Current textbook section, or null for the textbook home. */
  sectionId: string | null;
  /** Resource label from its normal listing. */
  title: string;
  /** Plain text around the match. Empty for recent visits. */
  snippet: string;
};

/** Different matching messages and chapters can share the same title and parent. */
function hitKey(item: SearchHit) {
  return [item.kind, item.id, item.sectionId, item.messageId].join(":");
}

/** Mark a literal hit without interpreting user content as markup or a regular expression. */
function match(text: string, term: string) {
  if (!term) return text;
  const index = text.toLowerCase().indexOf(term.toLowerCase());
  if (index < 0) return text;
  return (
    <>
      {text.slice(0, index)}
      <mark className="bg-primary/10 text-primary">
        {text.slice(index, index + term.length)}
      </mark>
      {text.slice(index + term.length)}
    </>
  );
}

/** Mount the query only while the dialog is visible. The server owns matching and ranking. */
function SearchList({
  project,
  select,
}: {
  project: Project;
  select: (item: SearchHit) => void;
}) {
  const { t: tr } = useTranslation();
  const [selection, setSelection] = useState("");
  const [text, setText] = useState("");
  const [term, setTerm] = useState("");
  const [composing, setComposing] = useState(false);
  const [kind, setKind] = useState<(typeof filters)[number]>("all");
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const labels = {
    all: tr("All"),
    chat: tr("Chats"),
    annotation: tr("Subthreads"),
    textbook: tr("Textbook"),
    note: tr("Notes"),
  };
  const pending = composing || text.trim() !== term;
  useEffect(() => {
    if (composing) return;
    const timer = setTimeout(() => setTerm(text.trim()), text.trim() ? 180 : 0);
    return () => clearTimeout(timer);
  }, [text, composing]);
  useEffect(() => {
    list.current?.scrollTo(0, 0);
  }, [kind, term]);
  const query = useInfiniteQuery({
    queryKey: ["project-search", project.id, term, kind],
    enabled: !pending,
    gcTime: 0,
    initialPageParam: 0,
    queryFn: ({ signal, pageParam }) => {
      const params = new URLSearchParams({ q: term });
      if (kind !== "all") params.set("kind", kind);
      if (pageParam) params.set("offset", String(pageParam));
      return api<{ items: SearchHit[]; nextOffset: number | null }>(
        `/projects/${project.id}/search?${params}`,
        { signal },
      );
    },
    getNextPageParam: (page) => page.nextOffset,
  });
  const hits = query.data?.pages.flatMap((page) => page.items) ?? [];
  const busy = pending || query.isPending;
  // A server-side filter can remove cmdk's selected option without changing its input.
  const active =
    hits.some((hit) => hitKey(hit) === selection) ||
    (selection === "more" && query.hasNextPage)
      ? selection
      : hits.length
        ? hitKey(hits[0])
        : "";
  return (
    <Command
      value={active}
      onValueChange={setSelection}
      shouldFilter={false}
      loop
      label={tr("Search project and notes")}
      className="min-h-0 [&_[data-slot=command-input-wrapper]]:h-12 [&_[data-slot=command-input-wrapper]]:pl-4 [&_[data-slot=command-input-wrapper]]:pr-12"
    >
      <CommandInput
        ref={input}
        value={text}
        onValueChange={(value) => {
          setText(value);
          setSelection("");
        }}
        onCompositionStart={() => setComposing(true)}
        onCompositionEnd={() => setComposing(false)}
        placeholder={tr("Search {{project}} and all notes", {
          project: project.title,
        })}
        className="min-w-0 text-base"
      />
      <div
        className="flex shrink-0 gap-1 overflow-x-auto border-b px-3 py-2"
        role="group"
        aria-label={tr("Content type")}
      >
        {filters.map((key) => (
          <Button
            key={key}
            size="sm"
            variant={kind === key ? "tonal" : "ghost"}
            aria-pressed={kind === key}
            onClick={() => {
              setSelection("");
              setKind(key);
              input.current?.focus();
            }}
          >
            {labels[key]}
          </Button>
        ))}
      </div>
      <CommandList
        ref={list}
        className="max-h-none min-h-0 flex-1 p-2"
        aria-busy={busy}
      >
        {busy ? (
          <div
            className="grid gap-5 p-3"
            role="status"
            aria-label={tr("Loading list")}
          >
            {["w-2/3", "w-1/2", "w-3/5"].map((width) => (
              <Skeleton key={width} className={`h-5 ${width}`} />
            ))}
          </div>
        ) : (
          <>
            {!term && hits.length > 0 && (
              <div className="px-2 py-1.5 text-xs text-muted-foreground">
                {tr("Recently opened")}
              </div>
            )}
            {hits.map((item) => {
              const Icon = icons[item.kind];
              const id = hitKey(item);
              return (
                <CommandItem
                  key={id}
                  value={id}
                  onSelect={() => select(item)}
                  className="cursor-pointer items-start gap-3 px-3 py-2.5"
                >
                  <Icon aria-hidden="true" className="mt-0.5 text-primary" />
                  <span className="sr-only">{labels[item.kind]}</span>
                  <span className="grid min-w-0 flex-1 gap-1">
                    <span className="truncate font-medium">
                      {match(item.title, term)}
                    </span>
                    {item.snippet && (
                      <span className="line-clamp-2 wrap-anywhere text-muted-foreground">
                        {match(item.snippet, term)}
                      </span>
                    )}
                  </span>
                </CommandItem>
              );
            })}
            {query.isError ? (
              <div
                role="alert"
                className="grid justify-items-center gap-2 p-5 text-sm"
              >
                {errorText(query.error)}
                <Button
                  onClick={() =>
                    void (query.isFetchNextPageError
                      ? query.fetchNextPage()
                      : query.refetch())
                  }
                >
                  {tr("Retry search")}
                </Button>
              </div>
            ) : hits.length === 0 ? (
              <div
                className="p-8 text-center text-sm text-muted-foreground"
                role="status"
              >
                {term
                  ? tr("No matching content")
                  : tr("No recently opened content")}
              </div>
            ) : (
              query.hasNextPage && (
                <CommandItem
                  value="more"
                  disabled={query.isFetchingNextPage}
                  className="justify-center text-primary"
                  onSelect={() => void query.fetchNextPage()}
                >
                  {query.isFetchingNextPage
                    ? tr("Loading")
                    : tr("Load more results")}
                </CommandItem>
              )
            )}
          </>
        )}
      </CommandList>
    </Command>
  );
}

/** Let CodeMirror keep Mod-K for inserting links. Never stack search over another modal. */
export default function ProjectSearch({
  project,
  pending,
  open,
  onOpenChange,
  onSelect,
}: {
  /** Scope chats and textbook sections to the active project. */
  project?: Project;
  /** While the dialog resolves the active project, allow a failed read to be retried. */
  pending: ReactNode;
  /** Shared by the navigation button and the workspace shortcut. */
  open: boolean;
  /** Close on dismissal or selection, even with the navigation drawer unmounted. */
  onOpenChange: (open: boolean) => void;
  /** Navigate only after the reader chooses a result. */
  onSelect: (item: SearchHit) => void;
}) {
  const { t: tr } = useTranslation();
  const navigating = useRef(false);
  const returnFocus = useRef<HTMLElement | null>(null);
  useEffect(() => {
    /** Preserve the editor's own shortcut and the focus of open dialogs. */
    function shortcut(event: KeyboardEvent) {
      if (
        event.defaultPrevented ||
        event.isComposing ||
        event.altKey ||
        event.shiftKey ||
        !(event.metaKey || event.ctrlKey) ||
        event.key.toLowerCase() !== "k"
      )
        return;
      if (event.target instanceof Element && event.target.closest(".cm-editor"))
        return;
      if (
        document.querySelector(
          '[role="dialog"][data-state="open"],[role="alertdialog"]',
        )
      )
        return;
      event.preventDefault();
      onOpenChange(true);
    }
    document.addEventListener("keydown", shortcut);
    return () => document.removeEventListener("keydown", shortcut);
  }, [onOpenChange]);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        aria-describedby={undefined}
        className="h-[min(32rem,85dvh)] grid-rows-[minmax(0,1fr)] gap-0 overflow-hidden p-0 sm:max-w-2xl"
        onOpenAutoFocus={() => {
          // Escape returns to the invoking control, including an unfinished composer.
          const from = document.activeElement;
          returnFocus.current = from instanceof HTMLElement ? from : null;
        }}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          if (!navigating.current)
            returnFocus.current?.focus({ preventScroll: true });
          returnFocus.current = null;
          navigating.current = false;
        }}
      >
        <DialogTitle className="sr-only">
          {tr("Search project and notes")}
        </DialogTitle>
        {project ? (
          <SearchList
            project={project}
            select={(item) => {
              navigating.current = true;
              onOpenChange(false);
              onSelect(item);
            }}
          />
        ) : (
          pending
        )}
      </DialogContent>
    </Dialog>
  );
}
