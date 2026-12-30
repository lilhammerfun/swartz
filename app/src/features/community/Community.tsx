"use client";
/** Coordinate anonymous reading and the signed-in workspace. All links carry
 * community identifiers only. Drafts and private project data stay in memory. */
import { useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import Link from "next/link";
import { useSearchParams, useRouter } from "next/navigation";
import { validate as isUuid } from "uuid";
import {
  IconCompass,
  IconUserCircle,
  IconUsers,
  IconUsersGroup,
  IconLock,
  IconChevronRight,
} from "@tabler/icons-react";
import DocumentHeading from "@/components/DocumentHeading";
import { LanguagePicker } from "@/components/Language";
import { Button } from "@/components/ui/button";
import { SidebarMenuItem, SidebarMenuButton } from "@/components/ui/sidebar";
import { redirectToLogin } from "@/features/auth/session";
import { useViewerId, useWorkspace } from "@/features/workspace/Workspace";
import WorkspaceFrame from "@/features/workspace/WorkspaceFrame";
import { CopyText } from "@/features/chat/AnswerActions";
import {
  type Mine,
  type Person,
  communityHref,
  useCommunityRead,
  useCommunityWrite,
} from "./api";
import { Failure, Pending, ProfileDialog } from "./Shared";
import { GroupPage } from "./Groups";
import Directory from "./Directory";
import Discussion from "./Discussion";
import { TopicList } from "./TopicList";

/** A public byline shows chosen interests, open groups and publications, never private activity. */
function ProfilePage({ id, mine }: { id: string; mine?: Mine }) {
  const { t: tr } = useTranslation();
  const profile = useCommunityRead<Person>("/people/" + id);
  const follow = useCommunityWrite();
  const [editing, setEditing] = useState(false);
  const following = mine?.following.some((p) => p.id === id);
  if (profile.isError)
    return <Failure error={profile.error} retry={profile.refetch} />;
  const person = profile.data;
  if (!person) return <Pending />;
  return (
    <>
      <DocumentHeading
        icon={IconUsersGroup}
        title={person.name}
        ancestors={[
          { label: tr("Community"), href: communityHref() },
          { label: tr("Learners"), href: communityHref({ view: "people" }) },
        ]}
        actions={
          <div className="community-actions">
            <CopyText
              text={location.origin + communityHref({ person: id })}
              label={tr("Copy profile link")}
            />
            {mine?.profile?.id === id ? (
              <Button onClick={() => setEditing(true)}>
                {tr("Edit public profile")}
              </Button>
            ) : (
              <Button
                variant={following ? "outline" : "default"}
                disabled={follow.isPending}
                onClick={() => {
                  if (!mine) return redirectToLogin();
                  follow.mutate({
                    path: "/people/" + id + "/follow",
                    method: following ? "DELETE" : "PUT",
                  });
                }}
              >
                {following ? tr("Unfollow") : tr("Follow")}
              </Button>
            )}
          </div>
        }
      />
      <Failure error={follow.error} />
      {person.bio && <p className="community-intro">{person.bio}</p>}
      {!!person.groups.length && (
        <section className="community-section">
          <h2>{tr("Public groups")}</h2>
          <ul className="community-list">
            {person.groups.map((g) => (
              <li key={g.id}>
                <Link
                  className="community-group-row"
                  href={communityHref({ group: g.id })}
                >
                  <IconUsers size={18} />
                  <span className="flex-1">{g.name}</span>
                  <IconChevronRight size={16} />
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}
      <section className="community-section">
        <h2>{tr("Public discussions")}</h2>
        <TopicList
          params={{ person: id }}
          empty={tr("No public discussions yet.")}
        />
      </section>
      {editing && (
        <ProfileDialog
          profile={person}
          onClose={() => setEditing(false)}
          onSaved={() => setEditing(false)}
        />
      )}
    </>
  );
}

/** Reuse the existing project and library rail, drawer and focus behavior.
 * Subscriptions and joined groups are local to this signed-in sidebar. */
function MemberFrame({ mine, children }: { mine: Mine; children: ReactNode }) {
  const { t: tr } = useTranslation();
  const { showPrimary } = useWorkspace();
  const router = useRouter();
  const params = useSearchParams();
  const [creating, setCreating] = useState(false);
  const { groups } = mine;
  const ownProfile = params.get("person") === mine.profile?.id;
  const following = params.get("view") === "following";
  const discover =
    !following &&
    !params.has("group") &&
    !params.has("topic") &&
    !params.has("person");
  const menu = (
    <>
      <SidebarMenuItem>
        <SidebarMenuButton asChild className="navigation-header min-w-0">
          <Link
            href={communityHref()}
            scroll={false}
            aria-current={discover ? "page" : undefined}
            onNavigate={showPrimary}
          >
            <IconCompass />
            <span>{tr("Discover")}</span>
          </Link>
        </SidebarMenuButton>
      </SidebarMenuItem>
      <SidebarMenuItem>
        <SidebarMenuButton
          asChild
          isActive={following}
          tooltip={tr("Following")}
        >
          <Link
            href={communityHref({ view: "following" })}
            scroll={false}
            aria-current={following ? "page" : undefined}
            onNavigate={showPrimary}
          >
            <IconUsers />
            <span>{tr("Following")}</span>
          </Link>
        </SidebarMenuButton>
      </SidebarMenuItem>
      <SidebarMenuItem>
        {mine.profile ? (
          <SidebarMenuButton
            asChild
            isActive={ownProfile}
            tooltip={tr("My public profile")}
          >
            <Link
              href={communityHref({ person: mine.profile.id })}
              scroll={false}
              aria-current={ownProfile ? "page" : undefined}
              onNavigate={showPrimary}
            >
              <IconUserCircle />
              <span>{tr("My public profile")}</span>
            </Link>
          </SidebarMenuButton>
        ) : (
          <SidebarMenuButton
            onClick={() => {
              showPrimary();
              setCreating(true);
            }}
          >
            <IconUserCircle />
            <span>{tr("Create public profile")}</span>
          </SidebarMenuButton>
        )}
      </SidebarMenuItem>
    </>
  );
  /** Use the same rows as the library, including keyboard and current-page feedback. */
  function shortcut(
    href: string,
    name: string,
    icon: ReactNode,
    selected = false,
  ) {
    return (
      <li key={href} className={selected ? "nav-row selected" : "nav-row"}>
        <Button variant="ghost" className="nav-label" asChild>
          <Link
            href={href}
            scroll={false}
            title={name}
            onNavigate={showPrimary}
            aria-current={selected ? "page" : undefined}
          >
            {icon}
            <span>{name}</span>
          </Link>
        </Button>
      </li>
    );
  }
  const navigation = (
    <>
      <h2 className="section-label chat-list-heading">{tr("My groups")}</h2>
      <ul>
        {groups.map((group) =>
          shortcut(
            communityHref({ group: group.id }),
            group.name,
            group.private ? (
              <IconLock aria-label={tr("Private")} />
            ) : (
              <IconUsers />
            ),
            params.get("group") === group.id,
          ),
        )}
        {!groups.length &&
          shortcut(
            communityHref({ view: "groups" }),
            tr("Find a study group"),
            <IconCompass />,
          )}
      </ul>
      {!!mine.following.length && (
        <>
          <h2 className="section-label chat-list-heading">
            {tr("People I follow")}
          </h2>
          <ul>
            {mine.following.map((person) =>
              shortcut(
                communityHref({ person: person.id }),
                person.name,
                <IconUserCircle />,
                params.get("person") === person.id,
              ),
            )}
          </ul>
        </>
      )}
    </>
  );
  return (
    <WorkspaceFrame menu={menu} navigation={navigation}>
      {children}
      {creating && (
        <ProfileDialog
          onClose={() => setCreating(false)}
          onSaved={(id) => {
            setCreating(false);
            router.push(communityHref({ person: id }));
          }}
        />
      )}
    </WorkspaceFrame>
  );
}

/** Use a public header on anonymous visits; a later sign-in restores this exact link. */
function GuestFrame({ children }: { children: ReactNode }) {
  const { t: tr } = useTranslation();
  return (
    <main className="community-guest">
      <header>
        <Link
          href={communityHref()}
          className="flex items-center gap-2 font-semibold"
        >
          <img src="/logo.png" width="28" height="28" alt="" />
          OpenSwartz
        </Link>
        <div className="community-actions">
          <LanguagePicker compact />
          <Button onClick={redirectToLogin}>{tr("Sign in")}</Button>
        </div>
      </header>
      {children}
    </main>
  );
}

/** Resolve a community address before using identifiers in API paths. */
function Content({ mine }: { mine?: Mine }) {
  const { t: tr } = useTranslation();
  const params = useSearchParams();
  const group = params.get("group"),
    person = params.get("person"),
    topic = params.get("topic"),
    reply = params.get("reply");
  const version = params.get("version");
  const invalid =
    [group, person, topic, reply].some((id) => id !== null && !isUuid(id)) ||
    [group, person, topic].filter(Boolean).length > 1 ||
    (version !== null &&
      (!topic ||
        !/^\d+$/.test(version) ||
        Number(version) < 1 ||
        Number(version) > 2147483647)) ||
    (reply !== null && !topic);
  return (
    <div
      className="community-scroll"
      data-selection-viewport=""
      key={params.toString()}
    >
      <div className="community-page">
        {invalid ? (
          <p role="alert">{tr("This link is invalid.")}</p>
        ) : group ? (
          <GroupPage id={group} mine={mine} />
        ) : person ? (
          <ProfilePage id={person} mine={mine} />
        ) : topic ? (
          <Discussion
            id={topic}
            mine={mine}
            version={version ? Number(version) : undefined}
            replyId={reply}
          />
        ) : (
          <Directory mine={mine} />
        )}
      </div>
    </div>
  );
}

/** Only a session can load sidebar memberships. A failed session lookup is
 * handled by the workspace layout, not downgraded to an anonymous account. */
export default function Community() {
  const { t: tr } = useTranslation();
  const signedIn = useViewerId() !== null;
  const mine = useCommunityRead<Mine>("/me", signedIn);
  return (
    <>
      <title>{tr("Community")}</title>
      {!signedIn ? (
        <GuestFrame>
          <Content />
        </GuestFrame>
      ) : mine.isError ? (
        <main className="page-state">
          <Failure error={mine.error} retry={mine.refetch} />
          <Link href="/chat/">{tr("Learning")}</Link>
        </main>
      ) : mine.data ? (
        <MemberFrame mine={mine.data}>
          <Content mine={mine.data} />
        </MemberFrame>
      ) : (
        <Pending />
      )}
    </>
  );
}
