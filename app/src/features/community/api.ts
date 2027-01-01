/** Public share contracts. A snapshot never carries private source IDs,
 * original session credentials or the model's native message history. */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { useViewerId } from "@/features/workspace/Workspace";
import type { ImageSources } from "@/features/chat/MessageText";
import type { Section } from "@/features/textbook/book";

export type Byline = { id: string; name: string };
export type Profile = Byline & { bio: string };
/** Public identity and subscriptions available only to the signed-in viewer. */
export type Mine = {
  /** Null until the reader opts in to public attribution. */
  profile: Profile | null;
  /** Only the subscriber can see the list. */
  following: Byline[];
};
export type Page<T> = { items: T[]; nextOffset: number | null };

/** A private source can only be resolved by its owner. */
export type Source =
  | { kind: "conversation"; id: string }
  | { kind: "textbook"; id: string; version: number };
export type Choice = Source & { title: string; followUp: boolean };
export type Turn = { question: string; answer: string };
/** The full conversation read from the published snapshot. */
export type Conversation = {
  kind: "conversation";
  /** The first question in the main thread. */
  title: string;
  /** The entire main session at publication time. */
  turns: Turn[];
  /** A follow-up selected for this share, at its original position when available. */
  focus: { after: number | null; quote: string | null; turns: Turn[] } | null;
};
/** An edition independent of the author’s current private book. */
export type Book = {
  kind: "textbook";
  title: string;
  /** Public edition label, independent of the private revision number. */
  edition: string;
  /** Public positions replace private project and chapter IDs. */
  sections: (Omit<Section, "id"> & { seeAlso: number[] })[];
  /** Only originals referenced by this edition. */
  images: ImageSources;
};
export type Snapshot = Book | Conversation;

/** A snapshot can be opened as a whole, but feed results are bounded summaries. */
export type BookCard = Pick<Book, "kind" | "title" | "edition"> & {
  chapters: number;
  preview: string | null;
};
export type Summary =
  | BookCard
  | { kind: "conversation"; title: string; count: number; questions: string[] };
/** Common social metadata around either a list summary or the full share. */
export type Share<T = Summary> = {
  /** Public URL identity, unrelated to the private document or thread. */
  id: string;
  /** Public upstream share, when the reader published their continuation. */
  sourceId: string | null;
  /** Public profile, never the login identity. */
  author: Byline;
  /** Author's own introduction, independent of the original dialogue. */
  thought: string;
  /** Publication instant, not the most recent interaction. */
  date: string;
  /** Active likes, excluding withdrawn reactions. */
  likes: number;
  /** Only the current viewer’s state. */
  liked: boolean;
  /** Number of visible comments. */
  comments: number;
  /** Public shares linked to this one, excluding private learning activity. */
  continuations: number;
  /** The reader payload or its list summary. */
  content: T;
};
export type Comment = {
  id: string;
  author: Byline;
  body: string;
  date: string;
};
/** Owner-only preview produced from the same data as publication. */
export type SharePreview = {
  /** Opaque source positions sent back to detect changes during review. */
  revision: { main: number; branch: number | null };
  /** The same content a visitor would see. */
  content: Snapshot;
  /** Visible origin, if the material came from another public share. */
  sourceId: string | null;
};

/** Encode links using the same exported page for anonymous and signed-in readers. */
export function communityHref(params: Record<string, string> = {}) {
  const search = new URLSearchParams(params);
  return "/community/" + (search.size ? "?" + search : "");
}

/** A book section is a position within an immutable share, never a separate publication. */
export function shareHref(share: string, section?: number) {
  return communityHref({
    share,
    ...(section === undefined ? {} : { section: String(section + 1) }),
  });
}

/** Scope personalized state to the viewer, including the transition to public reading. */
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

/** Invalidate the same feed, reader and inbox after a successful write. */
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
    }) =>
      api<T>("/community" + path, {
        method,
        body: body === undefined ? undefined : JSON.stringify(body),
      }),
    onSuccess: (_, input) =>
      Promise.all([
        // A deleted detail is about to unmount. Refresh its lists without
        // re-requesting the URL we just withdrew.
        client.invalidateQueries({
          queryKey: ["community"],
          predicate: (query) =>
            input.method !== "DELETE" || query.queryKey[2] !== input.path,
        }),
        ...(input.method === "DELETE"
          ? ["favorites", "inbox", "session"].map((key) =>
              client.invalidateQueries({ queryKey: [key] }),
            )
          : []),
      ]),
  });
}
