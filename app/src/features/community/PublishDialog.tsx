"use client";
/** Pick a private resource and review the exact server-rendered snapshot.
 * No source body, model data or author identity is accepted from the form. */
import { useState } from "react";
import { useRouter } from "next/navigation";
import { useTranslation } from "react-i18next";
import { useQuery } from "@tanstack/react-query";
import { IconMessages, IconShare, IconChevronRight } from "@tabler/icons-react";
import { IconTextbook } from "@/components/IconTextbook";
import { InlineEmpty } from "@/components/EmptyState";
import { NavigationSkeleton, ReadingSkeleton } from "@/components/LoadingViews";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Dialog } from "@/components/ui/controls";
import { api, ApiError } from "@/lib/api";
import { useViewerId } from "@/features/workspace/Workspace";
import { Collection, Failure, ProfileDialog } from "./Shared";
import {
  shareHref,
  useCommunityRead,
  useCommunityWrite,
  type Choice,
  type Source,
  type SharePreview,
  type Mine,
} from "./api";
import { Transcript } from "./Transcript";
import { BookPreview } from "./PublicBook";

/** Show the reader's own source titles only after they open the picker. */
function SourcePicker({ choose }: { choose: (source: Source) => void }) {
  const { t: tr } = useTranslation();
  const [q, search] = useState("");
  return (
    <>
      <Input
        type="search"
        value={q}
        onChange={(e) => search(e.target.value)}
        placeholder={tr("Search your conversations and textbooks")}
        aria-label={tr("Search your conversations and textbooks")}
      />
      <div className="share-snapshot">
        <Collection<Choice>
          path={"/sources?" + new URLSearchParams({ q })}
          empty={
            <InlineEmpty>
              {q.trim()
                ? tr("No matches. Try another search.")
                : tr(
                    "Start a conversation or publish a textbook to share it here.",
                  )}
            </InlineEmpty>
          }
        >
          {(item) => (
            <Button
              type="button"
              variant="ghost"
              className="share-choice"
              onClick={() =>
                choose(
                  item.kind === "conversation"
                    ? { kind: item.kind, id: item.id }
                    : { kind: item.kind, id: item.id, version: item.version },
                )
              }
            >
              {item.kind === "textbook" ? <IconTextbook /> : <IconMessages />}
              <span>
                <span className="community-meta">
                  {item.kind === "textbook"
                    ? tr("Textbook")
                    : item.followUp
                      ? tr("Follow-up")
                      : tr("Conversation")}
                </span>
                {item.title}
              </span>
              <IconChevronRight />
            </Button>
          )}
        </Collection>
      </div>
    </>
  );
}

/** Keep the preview fixed until a deliberate refresh. Publishing rechecks the
 * selected sequences and the owner, preventing a newly appended turn from leaking. */
export default function PublishDialog({
  initial,
  onClose,
}: {
  initial: Source | null;
  onClose: () => void;
}) {
  const { t: tr } = useTranslation();
  const viewer = useViewerId();
  const router = useRouter();
  const [source, select] = useState(initial);
  const [thought, edit] = useState("");
  const me = useCommunityRead<Mine>("/me");
  const preview = useQuery({
    queryKey: ["share-preview", viewer, source],
    queryFn: ({ signal }) =>
      api<SharePreview>("/community/preview", {
        method: "POST",
        body: JSON.stringify(source),
        signal,
      }),
    enabled: !!source && !!me.data?.profile,
    gcTime: 0,
    staleTime: Infinity,
  });
  const post = useCommunityWrite<{ id: string }>();
  if (me.data && !me.data.profile) return <ProfileDialog onClose={onClose} />;
  const data = preview.data;
  const conflict =
    post.error instanceof ApiError && post.error.code === "share_changed";
  return (
    <Dialog
      title={tr("Share to community")}
      className="community-dialog"
      onClose={onClose}
      busy={post.isPending}
      description={
        source
          ? tr(
              "Anyone can read this snapshot. Check messages, links and images before sharing.",
            )
          : tr("Choose a conversation or a complete textbook.")
      }
    >
      {me.isError ? (
        <Failure error={me.error} retry={me.refetch} />
      ) : !me.data ? (
        <NavigationSkeleton />
      ) : !source ? (
        <SourcePicker choose={select} />
      ) : (
        <>
          {!initial && (
            <Button
              className="justify-self-start"
              size="sm"
              onClick={() => {
                post.reset();
                select(null);
                edit("");
              }}
              disabled={post.isPending}
            >
              {tr("Change selection")}
            </Button>
          )}
          {preview.isError ? (
            <Failure error={preview.error} retry={preview.refetch} />
          ) : !data ? (
            <ReadingSkeleton label={tr("Loading preview")} />
          ) : (
            <form
              className="dialog-form share-compose"
              onSubmit={(e) => {
                e.preventDefault();
                post.mutate(
                  {
                    path: "/shares",
                    method: "POST",
                    body: { source, revision: data.revision, thought },
                  },
                  {
                    onSuccess: ({ id }) => {
                      onClose();
                      router.push(shareHref(id));
                    },
                  },
                );
              }}
            >
              <label>
                {tr("Why are you sharing this?")}
                <Textarea
                  rows={2}
                  value={thought}
                  onChange={(e) => edit(e.target.value)}
                  placeholder={tr("What made this worth sharing?")}
                />
              </label>
              <div className="community-meta">
                {data.content.kind === "textbook"
                  ? tr(
                      "Readers can copy the entire edition into a private project. Your chats stay private.",
                    )
                  : data.content.focus
                    ? tr(
                        "All {{count}} main turns and this follow-up. Later messages stay private.",
                        { count: data.content.turns.length },
                      )
                    : tr(
                        "All {{count}} turns. Later messages and other branches stay private.",
                        { count: data.content.turns.length },
                      )}
                {data.sourceId && (
                  <span>{tr("Includes a link to the original share.")}</span>
                )}
              </div>
              <div className="share-snapshot">
                {data.content.kind === "conversation" ? (
                  <Transcript session={data.content} />
                ) : (
                  <BookPreview book={data.content} />
                )}
              </div>
              <Failure
                error={post.error}
                retry={
                  conflict
                    ? () => {
                        post.reset();
                        void preview.refetch();
                      }
                    : undefined
                }
              />
              <footer className="dialog-actions">
                <Button
                  type="button"
                  onClick={onClose}
                  disabled={post.isPending}
                >
                  {tr("Cancel")}
                </Button>
                <Button
                  type="submit"
                  variant="default"
                  disabled={post.isPending || conflict || preview.isFetching}
                >
                  <IconShare />
                  {tr("Share")}
                </Button>
              </footer>
            </form>
          )}
        </>
      )}
    </Dialog>
  );
}
