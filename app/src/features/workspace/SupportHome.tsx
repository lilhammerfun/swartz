"use client";
/** One collection browser for the workspace popover and the persistent support pane. */
import {
  type ComponentProps,
  useContext,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { IconTextbook } from "@/components/IconTextbook";
import { IconArrowLeft } from "@tabler/icons-react";
import { Button } from "@/components/ui/button";
import { api, errorText } from "@/lib/api";
import { outline } from "@/features/learning/types";
import RelatedThreads from "@/features/chat/RelatedThreads";
import type { useTextbookStatus } from "@/features/textbook/useTextbookStatus";
import SupportList, { CompactSupport } from "./SupportList";
import SupportNotes from "./SupportNotes";

type Heading = {
  /** Stable identifier of a readable chapter or section. */
  id: string;
  /** Title in the current edition. */
  title: string;
  /** Zero-based indentation in manuscript order. */
  depth: number;
  /** Missing until the reader visits this heading. */
  lastOpenedAt: string | null;
};

/** Share the edition's outline and visits with the project home. Only the reader loads prose. */
export function useTextbookSections(
  projectId?: string,
  version?: number | null,
) {
  return useQuery({
    queryKey: ["textbook", projectId, "sections", version],
    enabled: !!projectId && !!version,
    queryFn: ({ signal }) =>
      api<Heading[]>("/projects/" + projectId + "/textbook/sections", {
        signal,
      }),
    select: outline<Heading>,
  });
}

/** Offer recently visited sections or the full outline in manuscript order. */
function SupportChapters({
  projectId,
  status,
  onOpen,
  onMore,
}: {
  projectId: string;
  status: ReturnType<typeof useTextbookStatus>;
  onOpen: (id: string | null) => void;
  onMore?: () => void;
}) {
  const { t: tr } = useTranslation();
  const version = status.data?.version;
  const compact = useContext(CompactSupport);
  const chapters = useTextbookSections(projectId, version);
  const error = status.error ?? chapters.error;
  return (
    <SupportList
      title={tr("Textbook")}
      action={
        status.data
          ? {
              label: tr("Open textbook"),
              icon: IconTextbook,
              onClick: () => onOpen(null),
              // The full pane shows first-edition progress in its empty card.
              status: version || compact ? status.label : undefined,
            }
          : undefined
      }
      items={chapters.data ?? []}
      loading={status.isPending || (!!version && chapters.isPending)}
      error={error ? errorText(error) : ""}
      onRetry={() => void (status.error ? status : chapters).refetch()}
      onMore={onMore}
      empty={{
        icon: <IconTextbook aria-hidden="true" />,
        title: status.label ?? tr("No textbook yet"),
        description:
          !status.label &&
          tr("Choose answers in chat or open the textbook to get started."),
      }}
    >
      {(section) => (
        <Button
          variant="ghost"
          onClick={() => onOpen(section.id)}
          title={section.title}
        >
          <span
            className="shrink-0 text-muted-foreground tabular-nums"
            style={{ marginInlineStart: onMore ? 0 : section.depth * 12 }}
          >
            {section.number}
          </span>
          <span className="truncate">{section.title}</span>
        </Button>
      )}
    </SupportList>
  );
}

type Collection = "notes" | "textbook" | "threads";

/** Keep drill-down navigation and scroll position local to the surface that initiated it. */
export default function SupportHome({
  notes,
  textbook,
  threads,
}: {
  notes?: ComponentProps<typeof SupportNotes>;
  textbook?: ComponentProps<typeof SupportChapters>;
  threads?: ComponentProps<typeof RelatedThreads>;
}) {
  const { t: tr } = useTranslation();
  const [collection, setCollection] = useState<Collection>();
  const viewport = useRef<HTMLDivElement>(null);
  const homeOffset = useRef(0);
  useLayoutEffect(() => {
    if (viewport.current)
      viewport.current.scrollTop = collection ? 0 : homeOffset.current;
  }, [collection]);
  /** Remember the clicked section before replacing the home with its full collection. */
  function more(name: Collection) {
    if (collection) return undefined;
    return () => {
      homeOffset.current = viewport.current?.scrollTop ?? 0;
      setCollection(name);
    };
  }
  return (
    <div ref={viewport} className="tab-content support-home">
      {collection && (
        <Button
          className="mt-2 ml-2"
          variant="ghost"
          size="sm"
          onClick={() => setCollection(undefined)}
        >
          <IconArrowLeft data-icon="inline-start" />
          {tr("Back to overview")}
        </Button>
      )}
      {threads && (!collection || collection === "threads") && (
        <RelatedThreads {...threads} onMore={more("threads")} />
      )}
      {notes && (!collection || collection === "notes") && (
        <SupportNotes {...notes} onMore={more("notes")} />
      )}
      {textbook && (!collection || collection === "textbook") && (
        <SupportChapters {...textbook} onMore={more("textbook")} />
      )}
    </div>
  );
}
