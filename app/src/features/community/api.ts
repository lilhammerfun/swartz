/** Community URLs and API projections. A byline ID is independent of private
 * account IDs and only community resources are addressable in shared URLs. */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { useViewerId } from "@/features/workspace/Workspace";

export type Byline = { id: string; name: string };
export type Profile = Byline & { bio: string };
export type Person = Profile & { groups: Byline[] };
export type GroupLink = Byline & { private: boolean; ownerId: string };
export type GroupCard = GroupLink & {
  description: string;
  memberCount: number;
};
export type Group = GroupLink & {
  description: string;
  members: (Byline & { invited: boolean })[];
};

/** Private subscriptions and group shortcuts belong to one signed-in reader. */
export type Mine = {
  /** Null until the user chooses their own community name. */
  profile: Profile | null;
  /** Subscriptions are never displayed on a public profile. */
  following: Byline[];
  /** Only joined groups can be opened from the sidebar or selected for a post. */
  groups: GroupLink[];
};

export type TopicLink = { id: string; title: string | null };
type Contribution = {
  id: string;
  author: Byline;
  createdAt: string;
  /** A withdrawn contribution leaves an address for its children. */
  markdown: string | null;
};
export type Reply = Contribution & {
  parentId: string | null;
  quote: string | null;
};
export type Revision = { version: number; author: Byline; createdAt: string };
/** A stable discussion address can also identify a specific published explanation. */
export type Topic = Contribution &
  TopicLink & {
    /** Personal posts outside groups are public. */
    group: GroupLink | null;
    /** A single earlier discussion can provide the starting point. */
    source: TopicLink | null;
    /** Later discussions visible to this reader. */
    links: (TopicLink & { private: boolean })[];
    /** Every reply keeps its immediate parent, including withdrawn placeholders. */
    replies: Reply[];
    /** Newest first, independent of the selected historical version. */
    history: Revision[];
    /** Null while the discussion has no explanation. */
    summary: { version: number; markdown: string } | null;
  };

/** The index uses excerpts only, leaving full trees to the detail route. */
export type TopicCard = {
  /** Stable address shared with the full reader. */
  id: string;
  /** The original question or publication title. */
  title: string;
  /** The original author in discussion lists, or the latest editor in explanation lists. */
  author: Byline;
  /** Only group posts have a parent destination. */
  group: (Byline & { private: boolean }) | null;
  /** Short extract from the latest explanation or original text. */
  preview: string;
  /** ISO timestamp of the displayed text's publication. */
  createdAt: string;
  /** Count of replies still available to read. */
  replies: number;
  /** Latest explanation revision, or null until one is published. */
  version: number | null;
};

export type Page<T> = { items: T[]; nextOffset: number | null };
export type Publication = {
  /** Initial editable heading, empty for a selection. */
  title?: string;
  /** Only the chosen Markdown, never the source resource ID or surrounding text. */
  markdown?: string;
  /** Preselect the group that opened the composer. */
  group?: GroupLink;
  /** A new discussion can cite an earlier one. Private references stay in their group. */
  source?: TopicLink;
};

/** Encode links using the same exported page for anonymous and signed-in readers. */
export function communityHref(params: Record<string, string> = {}) {
  const search = new URLSearchParams(params);
  return "/community/" + (search.size ? "?" + search : "");
}

/** Link to the cited revision or the precise reply when returning from a project. */
export function topicHref(id: string, version?: number, reply?: string) {
  return communityHref({
    topic: id,
    ...(version ? { version: String(version) } : {}),
    ...(reply ? { reply } : {}),
  });
}

/** Discard audience-dependent responses on exit and recheck membership on focus. */
export function useCommunityRead<T>(path: string, enabled = true) {
  const viewer = useViewerId();
  return useQuery({
    queryKey: ["community", viewer, path],
    queryFn: ({ signal }) => api<T>("/community" + path, { signal }),
    gcTime: 0,
    enabled,
    refetchOnWindowFocus: "always",
  });
}

/** Membership decisions and withdrawals can also change the active account's
 * inbox. Keep personal study queries intact when publishing community content. */
export function useCommunityWrite<T = void>() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({
      path,
      method,
      body,
    }: {
      path: string;
      method: "PUT" | "POST" | "DELETE";
      body?: unknown;
    }) => api<T>("/community" + path, { method, body: JSON.stringify(body) }),
    onSuccess: () => client.invalidateQueries({ queryKey: ["community"] }),
    onSettled: (_, __, { path, method }) => {
      if (path.startsWith("/invitations/") || method === "DELETE") {
        void client.invalidateQueries({ queryKey: ["inbox"] });
        void client.invalidateQueries({ queryKey: ["session"] });
      }
    },
  });
}
