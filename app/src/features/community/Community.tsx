"use client";
/** Coordinate anonymous reading and the signed-in workspace. All links carry
 * community identifiers only. Drafts and private project data stay in memory. */
import { useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import Link from "next/link";
import { FavoritesProvider } from "@/features/workspace/Favorites";
import { InitialAvatar } from "@/components/InitialAvatar";
import {
  CommunitySkeleton,
  NavigationSkeleton,
  ReadingSkeleton,
} from "@/components/LoadingViews";
import { PageEmpty } from "@/components/EmptyState";
import { useSearchParams } from "next/navigation";
import { validate as isUuid } from "uuid";
import { IconMenu2, IconUsersGroup } from "@tabler/icons-react";
import DocumentHeading from "@/components/DocumentHeading";
import { LanguagePicker } from "@/components/Language";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { SidebarMenuItem, SidebarMenuButton } from "@/components/ui/sidebar";
import { redirectToLogin } from "@/features/auth/session";
import { useViewerId, useWorkspace } from "@/features/workspace/Workspace";
import WorkspaceFrame from "@/features/workspace/WorkspaceFrame";
import { CopyText } from "@/features/chat/AnswerActions";
import {
  type Mine,
  type Profile,
  communityHref,
  useCommunityRead,
} from "./api";
import { BylineLink, Failure, ProfileDialog } from "./Shared";
import Directory, { directoryHref, useDirectory } from "./Directory";
import { FollowButton, ShareList, SharePage } from "./Post";

/** A public byline includes only a chosen name, interests and published shares. */
function ProfilePage({ id, mine }: { id: string; mine?: Mine }) {
  const { t: tr } = useTranslation();
  const profile = useCommunityRead<Profile>("/people/" + id);
  const [editing, setEditing] = useState(false);
  if (profile.isError)
    return <Failure error={profile.error} retry={profile.refetch} />;
  const person = profile.data;
  if (!person) return <ReadingSkeleton label={tr("Loading profile")} />;
  return (
    <>
      <DocumentHeading
        icon={IconUsersGroup}
        title={
          <span className="community-byline">
            <InitialAvatar name={person.name} className="size-9" />
            {person.name}
          </span>
        }
        ancestors={[{ label: tr("Community"), href: communityHref() }]}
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
              <FollowButton person={person} mine={mine} />
            )}
          </div>
        }
      />
      {person.bio && <p className="community-intro">{person.bio}</p>}
      <section className="community-section">
        <h2>{tr("Shared posts")}</h2>
        <ShareList
          mine={mine}
          params={{ person: id }}
          empty={
            <PageEmpty
              icon={<IconUsersGroup size={32} aria-hidden="true" />}
              title={tr("No public shares yet.")}
            />
          }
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
 * Subscriptions belong only to this signed-in reader. */
function MemberFrame({ mine }: { mine?: Mine }) {
  const { t: tr } = useTranslation();
  const { showPrimary, setError } = useWorkspace();
  const params = useSearchParams();
  const { views, active } = useDirectory(true);
  const menu = views.map(({ key, icon: Icon, name }) => (
    <SidebarMenuItem key={key}>
      <SidebarMenuButton asChild isActive={active === key} tooltip={name}>
        <Link
          href={directoryHref(key)}
          scroll={false}
          aria-current={active === key ? "page" : undefined}
          onNavigate={showPrimary}
        >
          <Icon aria-hidden="true" />
          <span>{name}</span>
        </Link>
      </SidebarMenuButton>
    </SidebarMenuItem>
  ));
  const navigation = !mine ? (
    <NavigationSkeleton />
  ) : mine.following.length ? (
    <>
      <h2 className="section-label chat-list-heading">
        {tr("People I follow")}
      </h2>
      <ul>
        {mine.following.map((person) => (
          <li
            key={person.id}
            className={
              params.get("person") === person.id
                ? "nav-row selected"
                : "nav-row"
            }
          >
            <BylineLink person={person} onNavigate={showPrimary} />
          </li>
        ))}
      </ul>
    </>
  ) : null;
  return (
    <FavoritesProvider onError={setError}>
      <WorkspaceFrame menu={menu} navigation={navigation}>
        {mine ? (
          <Content mine={mine} />
        ) : (
          <CommunitySkeleton
            layout={!active ? "detail" : active === "books" ? "books" : "posts"}
          />
        )}
      </WorkspaceFrame>
    </FavoritesProvider>
  );
}

/** Keep public sections visible beside the feed. Only narrow guest layouts need a menu. */
function GuestFrame({ children }: { children: ReactNode }) {
  const { t: tr } = useTranslation();
  const { views, active } = useDirectory(false);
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
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                variant="ghost"
                size="icon-sm"
                className="community-mobile-menu"
                aria-label={tr("Explore community")}
                title={tr("Explore community")}
              >
                <IconMenu2 />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              {views.map(({ key, icon: Icon, name }) => (
                <DropdownMenuItem asChild key={key}>
                  <Link
                    href={directoryHref(key)}
                    aria-current={active === key ? "page" : undefined}
                  >
                    <Icon aria-hidden="true" />
                    {name}
                  </Link>
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
          <LanguagePicker compact />
          <Button onClick={redirectToLogin}>{tr("Sign in")}</Button>
        </div>
      </header>
      <div className="community-guest-body">
        <nav
          className="community-directory"
          aria-label={tr("Explore community")}
        >
          <h2 className="section-label">{tr("Community")}</h2>
          <ul>
            {views.map(({ key, icon: Icon, name }) => (
              <li
                key={key}
                className={active === key ? "nav-row selected" : "nav-row"}
              >
                <Button variant="ghost" className="nav-label" asChild>
                  <Link
                    href={directoryHref(key)}
                    aria-current={active === key ? "page" : undefined}
                  >
                    <Icon aria-hidden="true" />
                    <span>{name}</span>
                  </Link>
                </Button>
              </li>
            ))}
          </ul>
        </nav>
        {children}
      </div>
    </main>
  );
}

/** Resolve a community address before using identifiers in API paths. */
function Content({ mine }: { mine?: Mine }) {
  const { t: tr } = useTranslation();
  const params = useSearchParams();
  const share = params.get("share"),
    person = params.get("person"),
    section = params.get("section"),
    comment = params.get("comment");
  const invalid =
    [share, person, comment].some((id) => id !== null && !isUuid(id)) ||
    (!!share && !!person) ||
    (section !== null &&
      (!share ||
        !/^\d+$/.test(section) ||
        Number(section) < 1 ||
        !Number.isSafeInteger(Number(section)))) ||
    (comment !== null && (!share || section !== null));
  return (
    <div
      className="community-scroll"
      data-selection-viewport=""
      key={params.toString()}
    >
      <div className="community-page">
        {invalid ? (
          <p role="alert">{tr("This link is invalid.")}</p>
        ) : share ? (
          <SharePage
            id={share}
            mine={mine}
            section={section === null ? undefined : Number(section) - 1}
            comment={comment}
          />
        ) : person ? (
          <ProfilePage id={person} mine={mine} />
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
      ) : (
        <MemberFrame mine={mine.data} />
      )}
    </>
  );
}
