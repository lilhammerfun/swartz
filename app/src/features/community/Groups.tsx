/** Group creation, roster and invitations. Private groups are entered from the
 * signed-in reader's inbox and are never added to public discovery. */
import { useState } from "react";
import { useTranslation } from "react-i18next";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import DocumentHeading from "@/components/DocumentHeading";
import { IconPlus, IconUserPlus, IconUsersGroup } from "@tabler/icons-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { NativeSelect } from "@/components/ui/native-select";
import { Dialog, useConfirmation } from "@/components/ui/controls";
import { redirectToLogin } from "@/features/auth/session";
import { CopyText } from "@/features/chat/AnswerActions";
import { useShare } from "./ShareButton";
import {
  communityHref,
  type Group,
  type GroupLink,
  type Mine,
  type Profile,
  useCommunityRead,
  useCommunityWrite,
} from "./api";
import {
  Audience,
  BylineLink,
  Collection,
  Failure,
  Pending,
  ProfileDialog,
} from "./Shared";
import { TopicList } from "./TopicList";

/** Make visibility explicit before the founder opens the group to its first member. */
export function CreateGroup({
  mine,
  onClose,
}: {
  mine: Mine;
  onClose: () => void;
}) {
  const { t: tr } = useTranslation();
  const router = useRouter();
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [closed, setClosed] = useState(false);
  const create = useCommunityWrite<{ id: string }>();
  if (!mine.profile) return <ProfileDialog onClose={onClose} />;
  return (
    <Dialog
      title={tr("Create group")}
      onClose={onClose}
      busy={create.isPending}
    >
      <form
        className="dialog-form"
        onSubmit={(event) => {
          event.preventDefault();
          create.mutate(
            {
              path: "/groups",
              method: "POST",
              body: { name, description, private: closed },
            },
            {
              onSuccess: ({ id }) => {
                onClose();
                router.push(communityHref({ group: id }));
              },
            },
          );
        }}
      >
        <label>
          {tr("Group name")}
          <Input
            required
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        </label>
        <label>
          {tr("Description")}
          <Textarea
            value={description}
            placeholder={tr("What will you study together?")}
            onChange={(event) => setDescription(event.target.value)}
          />
        </label>
        <label>
          {tr("Visibility")}
          <NativeSelect
            value={closed ? "private" : "public"}
            onChange={(event) => setClosed(event.target.value === "private")}
          >
            <option value="public">{tr("Public")}</option>
            <option value="private">{tr("Private")}</option>
          </NativeSelect>
        </label>
        <p className="text-sm text-muted-foreground">
          {closed
            ? tr(
                "Only invited learners can join. Members can read and contribute.",
              )
            : tr(
                "Anyone can read discussions and see members. Join to contribute.",
              )}{" "}
          {tr("Visibility cannot be changed later.")}
        </p>
        <Failure error={create.error} />
        <footer className="dialog-actions">
          <Button type="button" onClick={onClose} disabled={create.isPending}>
            {tr("Cancel")}
          </Button>
          <Button
            type="submit"
            variant="default"
            disabled={create.isPending || !name.trim()}
          >
            {tr("Create group")}
          </Button>
        </footer>
      </form>
    </Dialog>
  );
}

/** Join from a public group or a directly linked discussion. Creating a
 * public profile is distinct from appearing in this group's roster. */
export function JoinGroup({ group, mine }: { group: GroupLink; mine?: Mine }) {
  const { t: tr } = useTranslation();
  const [profile, setProfile] = useState(false);
  const join = useCommunityWrite();
  return (
    <>
      <Button
        variant="default"
        disabled={join.isPending}
        onClick={() => {
          if (!mine) return redirectToLogin();
          if (!mine.profile) return setProfile(true);
          join.mutate({ path: "/groups/" + group.id + "/join", method: "PUT" });
        }}
      >
        {mine ? tr("Join group") : tr("Sign in to join")}
      </Button>
      {profile && !mine?.profile && (
        <ProfileDialog
          onClose={() => setProfile(false)}
          onSaved={() => setProfile(false)}
        />
      )}
      <Failure error={join.error} />
    </>
  );
}

/** Invite by public profile instead of disclosing email or provider identities. */
function Invite({ group, onClose }: { group: Group; onClose: () => void }) {
  const { t: tr } = useTranslation();
  const invite = useCommunityWrite();
  const [q, setQuery] = useState("");
  return (
    <Dialog
      title={tr("Invite learners")}
      description={group.name}
      onClose={onClose}
      busy={invite.isPending}
    >
      <Input
        type="search"
        value={q}
        placeholder={tr("Search names and interests")}
        aria-label={tr("Search names and interests")}
        onChange={(event) => setQuery(event.target.value)}
      />
      <Failure error={invite.error} />
      <Collection<Profile>
        path={"/people?" + new URLSearchParams({ q })}
        empty={tr("No matches. Try another search.")}
      >
        {(person) => {
          const member = group.members.find((m) => m.id === person.id);
          return (
            <div className="community-heading py-2">
              <div className="min-w-0 flex-1 wrap-anywhere">
                <strong>{person.name}</strong>
                <p className="line-clamp-2 text-sm text-muted-foreground">
                  {person.bio}
                </p>
              </div>
              {member ? (
                <span className="text-sm text-muted-foreground">
                  {member.invited ? tr("Invited") : tr("Member")}
                </span>
              ) : (
                <Button
                  size="sm"
                  disabled={invite.isPending}
                  onClick={() =>
                    invite.mutate({
                      path: "/groups/" + group.id + "/members/" + person.id,
                      method: "PUT",
                    })
                  }
                >
                  {tr("Invite")}
                </Button>
              )}
            </div>
          );
        }}
      </Collection>
    </Dialog>
  );
}

/** Keep membership controls and the roster alongside the group's questions and explanations. */
export function GroupPage({ id, mine }: { id: string; mine?: Mine }) {
  const { t: tr } = useTranslation();
  const router = useRouter();
  const share = useShare();
  const confirmation = useConfirmation();
  const remove = useCommunityWrite();
  const query = useCommunityRead<Group>("/groups/" + id);
  const [invite, setInvite] = useState(false);
  const view = useSearchParams().get("view");
  const tab = view === "members" || view === "explanations" ? view : "topics";
  if (query.isError)
    return <Failure error={query.error} retry={query.refetch} />;
  const group = query.data;
  if (!group) return <Pending />;
  const me = mine?.profile;
  const owner = me?.id === group.ownerId;
  const joined = group.members.some((m) => m.id === me?.id && !m.invited);
  const count = group.members.filter((m) => !m.invited).length;
  const tabs = [
    { id: "topics", name: tr("Discussions") },
    { id: "explanations", name: tr("Explanations") },
    { id: "members", name: tr("Members") },
  ] as const;
  /** Leaving also invalidates the open private page. Move back to discovery after success. */
  function removeMember(person: {
    id: string;
    name: string;
    invited?: boolean;
  }) {
    const leaving = person.id === me?.id;
    confirmation.confirm({
      title: leaving
        ? tr("Leave this group?")
        : tr("Remove {{name}}?", { name: person.name }),
      description: leaving
        ? tr("Your contributions will remain in the group.")
        : tr("This learner will lose access to the group."),
      label: leaving ? tr("Leave group") : tr("Remove"),
      action: async () => {
        await remove.mutateAsync({
          path: "/groups/" + id + "/members/" + person.id,
          method: "DELETE",
        });
        if (leaving) router.replace(communityHref());
      },
    });
  }
  return (
    <>
      <DocumentHeading
        icon={IconUsersGroup}
        title={group.name}
        ancestors={[
          { label: tr("Community"), href: communityHref() },
          {
            label: tr("Study groups"),
            href: communityHref({ view: "groups" }),
          },
        ]}
        actions={
          <div className="community-actions">
            <CopyText
              text={location.origin + communityHref({ group: id })}
              label={tr("Copy group link")}
            />
            {joined ? (
              <Button variant="default" onClick={() => share?.({ group })}>
                <IconPlus />
                {tr("Start a discussion")}
              </Button>
            ) : (
              <JoinGroup group={group} mine={mine} />
            )}
          </div>
        }
      >
        <Audience privateGroup={group.private} />
        {owner && group.private && (
          <Button size="sm" onClick={() => setInvite(true)}>
            <IconUserPlus />
            {tr("Invite learners")}
          </Button>
        )}
        {joined && !owner && me && (
          <Button variant="ghost" size="sm" onClick={() => removeMember(me)}>
            {tr("Leave group")}
          </Button>
        )}
      </DocumentHeading>
      {group.description && (
        <p className="community-intro">{group.description}</p>
      )}
      {!group.private && !joined && (
        <p className="community-meta mt-3">
          {tr(
            "Anyone can read discussions and see members. Join to contribute.",
          )}
        </p>
      )}
      <nav aria-label={tr("Group sections")} className="section-tabs">
        {tabs.map((entry) => (
          <Link
            key={entry.id}
            href={communityHref({
              group: id,
              ...(entry.id === "topics" ? {} : { view: entry.id }),
            })}
            scroll={false}
            aria-current={tab === entry.id ? "page" : undefined}
          >
            {entry.name}
            {entry.id === "members" && (
              <span className="library-count">{count}</span>
            )}
          </Link>
        ))}
      </nav>
      {tab === "members" ? (
        <ul className="community-list">
          {group.members.map((person) => (
            <li key={person.id} className="community-heading py-3">
              <BylineLink person={person} />
              <div className="community-actions">
                {person.id === group.ownerId ? (
                  <span className="community-meta">{tr("Group owner")}</span>
                ) : (
                  person.invited && (
                    <span className="community-meta">{tr("Invited")}</span>
                  )
                )}
                {owner && group.private && person.id !== group.ownerId && (
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => removeMember(person)}
                  >
                    {person.invited ? tr("Cancel invitation") : tr("Remove")}
                  </Button>
                )}
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <TopicList
          params={{
            group: id,
            ...(tab === "explanations" ? { explained: "true" } : {}),
          }}
          empty={
            tab === "topics"
              ? tr("No discussions in this group yet.")
              : tr(
                  "Explanations will appear here as learners summarize discussions.",
                )
          }
        />
      )}
      {invite && <Invite group={group} onClose={() => setInvite(false)} />}
      {confirmation.dialog}
    </>
  );
}
