/** Public discovery starts with study groups and learners. Discussion lists
 * also appear on profiles and inside groups with their server-side scope. */
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useTranslation } from "react-i18next";
import { useState } from "react";
import {
  IconSearch,
  IconUsersGroup,
  IconPlus,
  IconPencil,
} from "@tabler/icons-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { LibraryHeading } from "@/features/workspace/LibrarySection";
import { redirectToLogin } from "@/features/auth/session";
import { communityHref, type GroupCard, type Mine, type Profile } from "./api";
import { BylineLink, Collection } from "./Shared";
import { TopicList } from "./TopicList";
import { CreateGroup } from "./Groups";
import { useShare } from "./ShareButton";

/** Persist the submitted query in history so returning from a post restores the directory. */
export default function Directory({ mine }: { mine?: Mine }) {
  const { t: tr } = useTranslation();
  const router = useRouter();
  const params = useSearchParams();
  const share = useShare();
  const [creating, setCreating] = useState(false);
  const tabs = [
    {
      key: "groups",
      name: tr("Study groups"),
      search: tr("Search public groups"),
    },
    {
      key: "people",
      name: tr("Learners"),
      search: tr("Search names and interests"),
    },
    {
      key: "topics",
      name: tr("Discussions"),
      search: tr("Search public discussions"),
    },
    {
      key: "explanations",
      name: tr("Explanations"),
      search: tr("Search shared explanations"),
    },
    ...(mine
      ? [
          {
            key: "following",
            name: tr("Following"),
            search: tr("Search posts from people you follow"),
          },
        ]
      : []),
  ];
  const view = tabs.find((tab) => tab.key === params.get("view")) ?? tabs[0];
  const q = params.get("q") ?? "";
  const [text, setText] = useState(q);
  const groups = view.key === "groups";
  const people = view.key === "people";
  const following = view.key === "following";
  const explained = view.key === "explanations";
  const empty = q
    ? tr("No matches. Try another search.")
    : groups
      ? tr("No public groups yet. Create one to start learning together.")
      : people
        ? tr("No public profiles yet.")
        : following
          ? tr("No posts from people you follow yet.")
          : explained
            ? tr(
                "Explanations will appear here as learners summarize discussions.",
              )
            : tr("No public discussions yet.");
  return (
    <>
      <LibraryHeading title={tr("Community")}>
        {mine && (
          <div className="community-actions">
            <Button onClick={() => setCreating(true)}>
              <IconPlus />
              {tr("Create group")}
            </Button>
            <Button variant="default" onClick={() => share?.({})}>
              <IconPencil />
              {tr("Start a discussion")}
            </Button>
          </div>
        )}
      </LibraryHeading>
      <nav className="section-tabs" aria-label={tr("Explore community")}>
        {tabs.map((tab) => (
          <Link
            key={tab.key}
            scroll={false}
            href={communityHref({ view: tab.key })}
            aria-current={view.key === tab.key ? "page" : undefined}
          >
            {tab.name}
          </Link>
        ))}
      </nav>
      <form
        role="search"
        className="community-search"
        onSubmit={(event) => {
          event.preventDefault();
          router.push(
            communityHref({
              view: view.key,
              ...(text.trim() ? { q: text.trim() } : {}),
            }),
            { scroll: false },
          );
        }}
      >
        <Input
          type="search"
          placeholder={view.search}
          aria-label={view.search}
          value={text}
          onChange={(event) => setText(event.target.value)}
        />
        <Button type="submit" aria-label={tr("Search")}>
          <IconSearch />
        </Button>
        {q && (
          <Button
            type="button"
            variant="ghost"
            onClick={() => router.push(communityHref({ view: view.key }))}
          >
            {tr("Clear")}
          </Button>
        )}
      </form>
      {groups ? (
        <Collection<GroupCard>
          path={"/groups?" + new URLSearchParams({ q })}
          empty={empty}
        >
          {(g) => (
            <Link
              className="community-group-row"
              href={communityHref({ group: g.id })}
            >
              <span className="community-symbol">
                <IconUsersGroup size={22} />
              </span>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                  <h3>{g.name}</h3>
                  <span className="library-count whitespace-nowrap">
                    {g.memberCount === 1
                      ? tr("1 member")
                      : tr("{{total}} members", { total: g.memberCount })}
                  </span>
                </div>
                {g.description && (
                  <p className="line-clamp-2">{g.description}</p>
                )}
              </div>
            </Link>
          )}
        </Collection>
      ) : people ? (
        <Collection<Profile>
          path={"/people?" + new URLSearchParams({ q })}
          empty={empty}
        >
          {(p) => (
            <div className="community-person-row">
              <BylineLink person={p} />
              {p.bio && <p className="line-clamp-2">{p.bio}</p>}
            </div>
          )}
        </Collection>
      ) : (
        <TopicList
          params={{
            q,
            ...(following ? { following: "true" } : {}),
            ...(explained ? { explained: "true" } : {}),
          }}
          empty={empty}
        />
      )}
      {!mine && !q && (
        <Button variant="ghost" className="mt-4" onClick={redirectToLogin}>
          {tr("Sign in to participate")}
        </Button>
      )}
      {creating && mine && (
        <CreateGroup mine={mine} onClose={() => setCreating(false)} />
      )}
    </>
  );
}
