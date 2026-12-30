/** Common community bylines, audience labels, paging and failure states.
 * Only names selected for publication are rendered here. */
import Link from "next/link";
import { type ReactNode, useState } from "react";
import { useTranslation } from "react-i18next";
import { useInfiniteQuery } from "@tanstack/react-query";
import { IconLock, IconWorld } from "@tabler/icons-react";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/controls";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Alert } from "@/components/ui/alert";
import { Spinner } from "@/components/ui/spinner";
import { api, ApiError, errorText } from "@/lib/api";
import { useViewerId } from "@/features/workspace/Workspace";
import {
  communityHref,
  useCommunityWrite,
  type Byline,
  type Page,
  type Profile,
} from "./api";

/** Offer the same recovery for a missing link and one outside the reader's audience. */
export function Failure({
  error,
  retry,
}: {
  error: unknown;
  retry?: () => void;
}) {
  const { t: tr } = useTranslation();
  if (!error) return null;
  return (
    <Alert role="alert" variant="destructive" className="error-bar">
      <span>
        {error instanceof ApiError && error.status === 404
          ? tr("This content is unavailable or you don't have access.")
          : errorText(error)}
      </span>
      {retry && (
        <Button variant="ghost" onClick={retry}>
          {tr("Retry")}
        </Button>
      )}
    </Alert>
  );
}

/** Keep a loading view distinct from an empty directory or discussion. */
export function Pending() {
  const { t: tr } = useTranslation();
  return (
    <div
      role="status"
      className="flex items-center justify-center gap-2 py-8 text-sm text-muted-foreground"
    >
      <Spinner />
      {tr("Loading…")}
    </div>
  );
}

/** A profile link never uses an email address or an identity-provider photo. */
export function BylineLink({ person }: { person: Byline }) {
  return (
    <Link
      href={communityHref({ person: person.id })}
      className="community-byline"
    >
      <span className="community-initial" aria-hidden="true">
        {Array.from(person.name)[0]}
      </span>
      <bdi>{person.name}</bdi>
    </Link>
  );
}

/** Name the audience wherever a reader might share or reply. */
export function Audience({ privateGroup }: { privateGroup?: boolean }) {
  const { t: tr } = useTranslation();
  return (
    <span className="inline-flex items-center gap-1 text-sm text-muted-foreground">
      {privateGroup ? (
        <IconLock aria-hidden="true" size={15} />
      ) : (
        <IconWorld aria-hidden="true" size={15} />
      )}
      {privateGroup ? tr("Group members only") : tr("Public")}
    </span>
  );
}

/** Localize publication dates using the selected interface language. */
export function Published({ at }: { at: string }) {
  const { i18n } = useTranslation();
  return (
    <time className="text-sm text-muted-foreground" dateTime={at}>
      {new Date(at).toLocaleDateString(i18n.language, {
        year: "numeric",
        month: "short",
        day: "numeric",
      })}
    </time>
  );
}

/** A collection owns its next page, so switching groups or changing the
 * search cannot append old results to a new directory. */
export function Collection<T extends { id: string }>({
  path,
  empty,
  children,
}: {
  path: string;
  empty: ReactNode;
  children: (item: T) => ReactNode;
}) {
  const { t: tr } = useTranslation();
  const viewer = useViewerId();
  const list = useInfiniteQuery({
    queryKey: ["community", viewer, "list", path],
    initialPageParam: 0,
    gcTime: 0,
    refetchOnWindowFocus: "always",
    queryFn: ({ pageParam, signal }) =>
      api<Page<T>>(
        "/community" +
          path +
          (path.includes("?") ? "&" : "?") +
          "offset=" +
          pageParam,
        { signal },
      ),
    getNextPageParam: (page) => page.nextOffset,
  });
  if (list.isPending) return <Pending />;
  if (list.isError && !list.isFetchNextPageError)
    return <Failure error={list.error} retry={list.refetch} />;
  const items = list.data?.pages.flatMap((page) => page.items) ?? [];
  if (!items.length) return <div className="community-empty">{empty}</div>;
  return (
    <>
      <ul className="community-list">
        {items.map((item) => (
          <li key={item.id}>{children(item)}</li>
        ))}
      </ul>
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
    </>
  );
}

/** The learner writes a public name explicitly. Nothing is copied from account
 * settings, including when a private group prompted profile creation. */
export function ProfileDialog({
  profile,
  onClose,
  onSaved,
}: {
  profile?: Profile | null;
  onClose: () => void;
  onSaved?: (id: string) => void;
}) {
  const { t: tr } = useTranslation();
  const [name, setName] = useState(profile?.name ?? "");
  const [bio, setBio] = useState(profile?.bio ?? "");
  const write = useCommunityWrite<{ id: string }>();
  return (
    <Dialog
      title={profile ? tr("Edit public profile") : tr("Create public profile")}
      description={tr(
        "Anyone can see this name and introduction. Your personal learning profile stays private.",
      )}
      onClose={onClose}
      busy={write.isPending}
    >
      <form
        className="dialog-form"
        onSubmit={(event) => {
          event.preventDefault();
          write.mutate(
            { path: "/me", method: "PUT", body: { name, bio } },
            { onSuccess: (data) => onSaved?.(data.id) },
          );
        }}
      >
        <label>
          {tr("Public name")}
          <Input
            value={name}
            onChange={(event) => setName(event.target.value)}
            required
          />
        </label>
        <label>
          {tr("Introduction")}
          <Textarea
            value={bio}
            onChange={(event) => setBio(event.target.value)}
            placeholder={tr("What would you like to learn with others?")}
          />
        </label>
        <Failure error={write.error} />
        <footer className="dialog-actions">
          <Button type="button" disabled={write.isPending} onClick={onClose}>
            {tr("Cancel")}
          </Button>
          <Button
            variant="default"
            type="submit"
            disabled={write.isPending || !name.trim()}
          >
            {profile ? tr("Save changes") : tr("Create public profile")}
          </Button>
        </footer>
      </form>
    </Dialog>
  );
}
