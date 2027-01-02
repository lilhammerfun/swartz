/** The guest directory and member navigation share one set of public views.
 * Conversations open from posts. Only complete textbooks have a catalog. */
import { useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import {
  IconCompass,
  IconUsers,
  IconBookmark,
  IconShare,
  IconSearch,
} from "@tabler/icons-react";
import { IconTextbook } from "@/components/IconTextbook";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { PageEmpty } from "@/components/EmptyState";
import { LibraryHeading } from "@/features/workspace/LibrarySection";
import { redirectToLogin } from "@/features/auth/session";
import { communityHref, type Mine } from "./api";
import { ShareList } from "./Post";
import { useShare } from "./ShareButton";

/** Use the canonical discovery URL when returning from a search. */
export function directoryHref(key: string, q = "") {
  return communityHref({
    ...(key === "discover" ? {} : { view: key }),
    ...(q ? { q } : {}),
  });
}

/** Resolve directory membership independently of which post happens to be open. */
export function useDirectory(member: boolean) {
  const { t: tr } = useTranslation();
  const params = useSearchParams();
  const views = [
    {
      key: "discover",
      name: tr("Discover"),
      icon: IconCompass,
      search: tr("Search community"),
      empty: tr("No public shares yet."),
      description: tr(
        "When someone shares a conversation or textbook, you can read it here and continue learning in your own project.",
      ),
    },
    ...(member
      ? [
          {
            key: "following",
            name: tr("Following"),
            icon: IconUsers,
            search: tr("Search posts from people you follow"),
            empty: tr("No posts from people you follow yet."),
            description: tr(
              "Follow people in Discover to see their new posts here.",
            ),
          },
        ]
      : []),
    {
      key: "books",
      name: tr("Textbooks"),
      icon: IconTextbook,
      search: tr("Search textbooks"),
      empty: tr("No public textbooks yet."),
      description: tr(
        "Complete textbooks shared by the community will appear here, with their original chapters and illustrations.",
      ),
    },
    ...(member
      ? [
          {
            key: "saved",
            name: tr("Saved posts"),
            icon: IconBookmark,
            search: tr("Search saved posts"),
            empty: tr("No saved posts yet."),
            description: tr("Use the bookmark on a post to save it here."),
          },
          {
            key: "mine",
            name: tr("My shares"),
            icon: IconShare,
            search: tr("Search my shares"),
            empty: tr("You haven’t shared anything yet."),
            description: tr(
              "Choose a conversation or a complete textbook to share with the community.",
            ),
          },
        ]
      : []),
  ];
  const view =
    views.find((item) => item.key === params.get("view")) ?? views[0];
  return {
    views,
    view,
    active: params.has("person") || params.has("share") ? undefined : view.key,
  };
}

/** Keep entered text local until search is submitted. Back restores the URL and term. */
export default function Directory({ mine }: { mine?: Mine }) {
  const { t: tr } = useTranslation();
  const params = useSearchParams();
  const router = useRouter();
  const { view } = useDirectory(!!mine);
  const q = params.get("q") ?? "";
  const [text, setText] = useState(q);
  const share = useShare();
  if (
    !mine &&
    ["following", "saved", "mine"].includes(params.get("view") ?? "")
  )
    return <Button onClick={redirectToLogin}>{tr("Sign in")}</Button>;
  const Icon = q ? IconSearch : view.icon;
  const title = q
    ? view.key === "books"
      ? tr("No matching textbooks")
      : tr("No matching content")
    : view.key === "following" && !mine?.following.length
      ? tr("You aren’t following anyone yet.")
      : view.empty;
  return (
    <>
      <LibraryHeading title={view.name}>
        {share && (view.key === "discover" || view.key === "mine") ? (
          <Button variant="default" onClick={() => share()}>
            <IconShare />
            {tr("Share")}
          </Button>
        ) : null}
      </LibraryHeading>
      <form
        role="search"
        className="community-search"
        onSubmit={(e) => {
          e.preventDefault();
          router.push(directoryHref(view.key, text.trim()), { scroll: false });
        }}
      >
        <Input
          type="search"
          placeholder={view.search}
          aria-label={view.search}
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
        <Button type="submit" aria-label={tr("Search")}>
          <IconSearch />
        </Button>
        {q && (
          <Button
            type="button"
            variant="ghost"
            onClick={() => router.push(directoryHref(view.key))}
          >
            {tr("Clear")}
          </Button>
        )}
      </form>
      <ShareList
        mine={mine}
        params={{ view: view.key, q }}
        empty={
          <PageEmpty
            className="mt-8"
            icon={<Icon size={q ? 28 : 32} aria-hidden="true" />}
            title={title}
            description={
              q
                ? tr("Try another keyword or clear the search.")
                : view.description
            }
          />
        }
      />
    </>
  );
}
