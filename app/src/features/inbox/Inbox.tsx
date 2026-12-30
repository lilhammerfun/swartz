"use client";
/** Display account messages and pending decisions in the shared workspace.
 * Each destination owns its normal permissions and the resulting business action. */
import { useEffect } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useTranslation } from "react-i18next";
import {
  useInfiniteQuery,
  useMutation,
  useQueryClient,
} from "@tanstack/react-query";
import {
  IconBook2,
  IconChecks,
  IconClock,
  IconInbox,
  IconMail,
  IconMessages,
  IconPointFilled,
  IconUserPlus,
} from "@tabler/icons-react";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/controls";
import { SidebarMenuItem, SidebarMenuButton } from "@/components/ui/sidebar";
import { api, errorText } from "@/lib/api";
import {
  communityHref,
  topicHref,
  useCommunityWrite,
} from "@/features/community/api";
import { Failure, Pending } from "@/features/community/Shared";
import { useWorkspace } from "@/features/workspace/Workspace";
import WorkspaceFrame from "@/features/workspace/WorkspaceFrame";
import { LibraryHeading } from "@/features/workspace/LibrarySection";
import { textbookComparisonHref } from "@/features/workspace/navigation";

/** The source record supplies the stable message ID and the exact destination.
 * Invitations expose the group name only, without a link into its private content. */
type Message = {
  /** A reply, explanation revision, invitation or proposed textbook job ID. */
  id: string;
  /** The current group, discussion or project name. */
  title: string;
  /** ISO timestamp of the event in the source system. */
  createdAt: string;
  /** Independent of any outstanding decision. */
  unread: boolean;
} & (
  | { kind: "invitation"; actor: string; groupId: string }
  | { kind: "reply"; actor: string; topicId: string; preview: string }
  | {
      kind: "explanation";
      actor: string;
      topicId: string;
      version: number;
      preview: string;
    }
  | { kind: "textbook"; projectId: string }
);

/** Keep filters in browser history and drop private previews when leaving the list. */
export default function Inbox() {
  const { t: tr, i18n } = useTranslation();
  const { user, showPrimary, router, setError } = useWorkspace();
  const params = useSearchParams();
  const client = useQueryClient();
  const filters = [
    {
      key: "all",
      label: tr("All messages"),
      title: tr("Inbox"),
      icon: IconInbox,
      empty: tr("No messages yet."),
    },
    {
      key: "unread",
      label: tr("Unread"),
      title: tr("Unread messages"),
      icon: IconMail,
      empty: tr("No unread messages."),
    },
    {
      key: "pending",
      label: tr("Needs action"),
      title: tr("Needs action"),
      icon: IconClock,
      empty: tr("Nothing needs your attention."),
    },
  ];
  const selected =
    filters.find((f) => f.key === params.get("filter")) ?? filters[0];
  const list = useInfiniteQuery({
    queryKey: ["inbox", user.id, selected.key],
    initialPageParam: 0,
    gcTime: 0,
    refetchOnWindowFocus: "always",
    queryFn: ({ pageParam, signal }) =>
      api<{ items: Message[]; nextOffset: number | null }>(
        "/inbox?filter=" + selected.key + "&offset=" + pageParam,
        { signal },
      ),
    getNextPageParam: (page) => page.nextOffset,
  });
  // Refresh the rail when the user first opens the inbox after reading elsewhere.
  useEffect(() => {
    void client.invalidateQueries({ queryKey: ["session"] });
  }, [client]);
  const read = useMutation({
    mutationFn: (id: string | null) =>
      api<void>(id ? "/inbox/" + id + "/read" : "/inbox/read", {
        method: "PUT",
      }),
    onSuccess: () =>
      Promise.all([
        client.invalidateQueries({ queryKey: ["inbox"] }),
        client.invalidateQueries({ queryKey: ["session"] }),
      ]),
    onError: (error) => setError(errorText(error)),
  });
  const decide = useCommunityWrite();
  const items = list.data?.pages.flatMap((page) => page.items) ?? [];
  const menu = filters.map(({ key, label, icon: Icon }) => {
    const active = selected.key === key;
    return (
      <SidebarMenuItem key={key}>
        <SidebarMenuButton
          asChild
          isActive={key !== "all" && active}
          className={key === "all" ? "navigation-header min-w-0" : undefined}
        >
          <Link
            href={key === "all" ? "/inbox/" : "/inbox/?filter=" + key}
            scroll={false}
            aria-current={active ? "page" : undefined}
            onNavigate={showPrimary}
          >
            <Icon aria-hidden="true" />
            <span>{label}</span>
          </Link>
        </SidebarMenuButton>
      </SidebarMenuItem>
    );
  });
  /** Open the original reply, exact explanation edition or pending textbook comparison. */
  function row(item: Message) {
    const Icon =
      item.kind === "invitation"
        ? IconUserPlus
        : item.kind === "reply"
          ? IconMessages
          : IconBook2;
    const activity =
      item.kind === "invitation"
        ? tr("{{name}} invited you to a private group", { name: item.actor })
        : item.kind === "reply"
          ? tr("{{name}} replied to you", { name: item.actor })
          : item.kind === "explanation"
            ? tr("{{name}} published explanation version {{version}}", {
                name: item.actor,
                version: item.version,
              })
            : tr("Textbook ready for review");
    const body = (
      <>
        <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 text-sm text-muted-foreground">
          <span>{activity}</span>
          <time className="whitespace-nowrap" dateTime={item.createdAt}>
            {new Date(item.createdAt).toLocaleString(i18n.language, {
              month: "short",
              day: "numeric",
              hour: "2-digit",
              minute: "2-digit",
            })}
          </time>
        </div>
        <h2
          className={
            item.unread
              ? "mt-1 text-base font-semibold"
              : "mt-1 text-base font-medium"
          }
        >
          {item.title}
        </h2>
        {"preview" in item && (
          <p className="mt-1 line-clamp-2 text-sm leading-relaxed text-muted-foreground">
            {item.preview}
          </p>
        )}
      </>
    );
    return (
      <li
        key={item.id}
        className="flex min-w-0 items-start gap-3 py-5 wrap-anywhere"
      >
        <Icon
          className="mt-0.5 size-5 shrink-0 text-muted-foreground"
          aria-hidden="true"
        />
        <div className="min-w-0 flex-1">
          {item.kind === "invitation" ? (
            <>
              {body}
              <div className="mt-3 flex flex-wrap gap-2">
                <Button
                  size="sm"
                  variant="default"
                  disabled={decide.isPending}
                  onClick={() =>
                    decide.mutate(
                      { path: "/invitations/" + item.id, method: "PUT" },
                      {
                        onSuccess: () =>
                          router.push(communityHref({ group: item.groupId })),
                      },
                    )
                  }
                >
                  {tr("Accept invitation")}
                </Button>
                <Button
                  size="sm"
                  disabled={decide.isPending}
                  onClick={() =>
                    decide.mutate({
                      path: "/invitations/" + item.id,
                      method: "DELETE",
                    })
                  }
                >
                  {tr("Decline")}
                </Button>
              </div>
            </>
          ) : (
            <Link
              className="block hover:[&>h2]:underline underline-offset-4"
              href={
                item.kind === "textbook"
                  ? textbookComparisonHref(item.projectId, item.id)
                  : item.kind === "reply"
                    ? topicHref(item.topicId, undefined, item.id)
                    : topicHref(item.topicId, item.version)
              }
              onNavigate={() => {
                if (item.unread) read.mutate(item.id);
              }}
            >
              {body}
            </Link>
          )}
        </div>
        <div className="-mt-1 flex w-6 shrink-0 justify-center">
          {item.unread && (
            <IconButton
              label={tr("Mark as read")}
              disabled={read.isPending}
              onClick={() => read.mutate(item.id)}
            >
              <IconPointFilled className="text-(--accent-ink)" />
            </IconButton>
          )}
        </div>
      </li>
    );
  }
  return (
    <WorkspaceFrame menu={menu} navigation={null}>
      <title>{tr("Inbox")}</title>
      <div className="library-home" key={selected.key}>
        <LibraryHeading title={selected.title}>
          {user.inboxUnread > 0 && selected.key !== "pending" && (
            <Button disabled={read.isPending} onClick={() => read.mutate(null)}>
              <IconChecks />
              {tr("Mark all as read")}
            </Button>
          )}
        </LibraryHeading>
        <section aria-label={selected.label}>
          <Failure error={decide.error} />
          {list.isPending ? (
            <Pending />
          ) : list.isError && !list.isFetchNextPageError ? (
            <Failure error={list.error} retry={list.refetch} />
          ) : !items.length ? (
            <p className="text-sm text-muted-foreground">{selected.empty}</p>
          ) : (
            <ul className="divide-y divide-(--line)">{items.map(row)}</ul>
          )}
          {list.isFetchNextPageError && <Failure error={list.error} />}
          {list.hasNextPage && (
            <Button
              className="mt-4"
              disabled={list.isFetching}
              onClick={() => void list.fetchNextPage()}
            >
              {tr("Show more")}
            </Button>
          )}
        </section>
      </div>
    </WorkspaceFrame>
  );
}
