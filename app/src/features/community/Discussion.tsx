/** Read a publication, its discussion tree and a separately versioned explanation.
 * Every citation has a durable URL, including links opened without a session. */
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  IconArrowBackUp,
  IconBook2,
  IconMessagePlus,
  IconRoute,
  IconLock,
  IconUsersGroup,
} from "@tabler/icons-react";
import { Button } from "@/components/ui/button";
import { NativeSelect } from "@/components/ui/native-select";
import { useConfirmation } from "@/components/ui/controls";
import { redirectToLogin } from "@/features/auth/session";
import DocumentHeading from "@/components/DocumentHeading";
import DocumentBody from "@/features/chat/DocumentBody";
import MessageText from "@/features/chat/MessageText";
import { CopyText } from "@/features/chat/AnswerActions";
import {
  type Mine,
  type Reply,
  type Topic,
  communityHref,
  topicHref,
  useCommunityRead,
  useCommunityWrite,
} from "./api";
import {
  Audience,
  BylineLink,
  Failure,
  Pending,
  ProfileDialog,
  Published,
} from "./Shared";
import { JoinGroup } from "./Groups";
import { useShare } from "./ShareButton";
import TakeToLearning, { type Citation } from "./TakeToLearning";
import DiscussionEditor, { type Edit } from "./DiscussionEditor";

/** Flatten the tree in reading order without nesting DOM nodes for every
 * generation. Indentation is bounded but the actual parent is always linked. */
function branches(replies: Reply[]) {
  const children = new Map<string | null, Reply[]>();
  const byId = new Map(replies.map((reply) => [reply.id, reply]));
  for (const reply of replies) {
    const siblings = children.get(reply.parentId) ?? [];
    siblings.push(reply);
    children.set(reply.parentId, siblings);
  }
  const rows: { item: Reply; depth: number; parent?: Reply }[] = [];
  const pending = (children.get(null) ?? [])
    .map((item) => ({ item, depth: 0 }))
    .reverse();
  while (pending.length) {
    const { item, depth } = pending.pop()!;
    rows.push({
      item,
      depth,
      parent: item.parentId ? byId.get(item.parentId) : undefined,
    });
    const nested = children.get(item.id) ?? [];
    for (let i = nested.length - 1; i >= 0; i--)
      pending.push({ item: nested[i], depth: depth + 1 });
  }
  return rows;
}

/** A reply link scrolls only once when the requested discussion loads.
 * Refetching after a write must not interrupt someone's reading position. */
export default function Discussion({
  id,
  mine,
  version,
  replyId,
}: {
  id: string;
  mine?: Mine;
  version?: number;
  replyId: string | null;
}) {
  const query = useCommunityRead<Topic>(
    "/topics/" + id + (version ? "?version=" + version : ""),
  );
  if (query.isError)
    return <Failure error={query.error} retry={query.refetch} />;
  if (!query.data) return <Pending />;
  return (
    <Reader
      topic={query.data}
      mine={mine}
      replyId={replyId}
      version={version}
    />
  );
}

/** Keep publishing, withdrawing and borrowing a citation independent of reading. */
function Reader({
  topic,
  mine,
  replyId,
  version,
}: {
  topic: Topic;
  mine?: Mine;
  replyId: string | null;
  version?: number;
}) {
  const { t: tr } = useTranslation();
  const router = useRouter();
  const share = useShare();
  const confirmation = useConfirmation();
  const withdraw = useCommunityWrite();
  const [edit, setEdit] = useState<Edit>();
  const [citation, setCitation] = useState<Citation>();
  const me = mine?.profile;
  const group = topic.group;
  const member = !group || mine?.groups.some((g) => g.id === group.id);
  const canEdit =
    !!me && member && (me.id === topic.author.id || me.id === group?.ownerId);
  const title = topic.title ?? tr("Withdrawn discussion");
  const revision = topic.history.find(
    (r) => r.version === topic.summary?.version,
  );
  const latest = topic.history[0];
  const rows = branches(topic.replies);
  useEffect(() => {
    if (replyId)
      document
        .getElementById("reply-" + replyId)
        ?.scrollIntoView({ block: "center" });
    else if (version)
      document
        .getElementById("explanation")
        ?.scrollIntoView({ block: "start" });
  }, [replyId, version]);
  /** Stage an attributed quote without opening an unrestricted publication dialog. */
  function respond(parent?: Reply, quote?: string) {
    if (!mine) return redirectToLogin();
    setEdit({ kind: "reply", parent, quote });
  }
  /** Only the user's chosen text and source link go into the destination dialog. */
  function bring(markdown: string, author: string, href: string) {
    if (!mine) return redirectToLogin();
    setCitation({
      topicId: topic.id,
      title,
      markdown,
      author,
      href,
      privateGroup: !!group?.private,
    });
  }
  /** Withdrawing a parent keeps its children and any independent publications. */
  function remove(reply?: Reply) {
    confirmation.confirm({
      title: reply
        ? tr("Withdraw this reply?")
        : tr("Withdraw this discussion?"),
      description: tr(
        "Your text and direct quotations will be removed. Other replies, published explanations and saved copies will remain.",
      ),
      label: tr("Withdraw"),
      action: () =>
        withdraw.mutateAsync({
          path: "/topics/" + topic.id + (reply ? "/replies/" + reply.id : ""),
          method: "DELETE",
        }),
    });
  }
  /** Apply identical attribution and reply controls to the root and every descendant. */
  function contribution(reply?: Reply) {
    const item = reply ?? topic;
    const href = topicHref(topic.id, undefined, reply?.id);
    const body = item.markdown;
    const mayReply = !!topic.markdown && member;
    return (
      <>
        <div className="community-meta">
          <BylineLink person={item.author} />
          <Published at={item.createdAt} />
          <CopyText
            text={location.origin + href}
            label={reply ? tr("Copy reply link") : tr("Copy discussion link")}
          />
        </div>
        {reply?.quote && (
          <blockquote className="community-quote">
            <MessageText images={{}}>{reply.quote}</MessageText>
          </blockquote>
        )}
        {body ? (
          <>
            <DocumentBody
              markdown={body}
              busy={false}
              onReply={mayReply ? (quote) => respond(reply, quote) : undefined}
              onBring={(quote) => bring(quote, item.author.name, href)}
            />
            <div className="community-actions mt-3">
              {mayReply && (
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => respond(reply)}
                >
                  <IconArrowBackUp />
                  {tr("Reply")}
                </Button>
              )}
              <Button
                size="sm"
                variant="ghost"
                onClick={() => bring(body, item.author.name, href)}
              >
                <IconMessagePlus />
                {tr("Bring to learning")}
              </Button>
              {me?.id === item.author.id && (
                <Button size="sm" variant="ghost" onClick={() => remove(reply)}>
                  {tr("Withdraw")}
                </Button>
              )}
            </div>
          </>
        ) : (
          <p className="my-2 text-sm text-muted-foreground">
            {tr("The author withdrew this contribution.")}
          </p>
        )}
      </>
    );
  }
  return (
    <>
      <article className="community-reader">
        <DocumentHeading
          icon={IconUsersGroup}
          title={title}
          ancestors={[
            { label: tr("Community"), href: communityHref() },
            group
              ? { label: group.name, href: communityHref({ group: group.id }) }
              : {
                  label: tr("Discussions"),
                  href: communityHref({ view: "topics" }),
                },
          ]}
          actions={group && !member && <JoinGroup group={group} mine={mine} />}
        >
          <Audience privateGroup={group?.private} />
        </DocumentHeading>
        {topic.source && (
          <div className="community-source">
            {tr("Continues")}{" "}
            <Link href={topicHref(topic.source.id)}>
              {topic.source.title ?? tr("Withdrawn discussion")}
            </Link>
          </div>
        )}
        {contribution()}
        {topic.markdown && (
          <div className="community-actions mt-3">
            {mine && member && (
              <Button
                onClick={() =>
                  share?.({
                    group: group ?? undefined,
                    source: { id: topic.id, title },
                  })
                }
              >
                <IconRoute />
                {tr("Start related discussion")}
              </Button>
            )}
            {canEdit && !topic.summary && (
              <Button
                onClick={() =>
                  setEdit({ kind: "summary", version: 0, markdown: "" })
                }
              >
                <IconBook2 />
                {tr("Write an explanation")}
              </Button>
            )}
          </div>
        )}
      </article>
      {topic.summary && revision && (
        <section
          id="explanation"
          className="community-section community-explanation"
        >
          <div className="community-heading">
            <h2 className="flex items-center gap-2">
              <IconBook2 size={19} />
              {tr("Shared explanation")}
            </h2>
            <div className="community-actions">
              <NativeSelect
                aria-label={tr("Explanation version")}
                value={revision.version}
                onChange={(event) =>
                  router.push(topicHref(topic.id, Number(event.target.value)), {
                    scroll: false,
                  })
                }
              >
                {topic.history.map((version) => (
                  <option key={version.version} value={version.version}>
                    {tr("Version {{version}}", { version: version.version })}
                  </option>
                ))}
              </NativeSelect>
              <CopyText
                text={location.origin + topicHref(topic.id, revision.version)}
                label={tr("Copy version link")}
              />
            </div>
          </div>
          <div className="community-meta my-3">
            <BylineLink person={revision.author} />
            <Published at={revision.createdAt} />
            {latest !== revision && (
              <Link href={topicHref(topic.id)}>
                {tr("Read latest version")}
              </Link>
            )}
          </div>
          <DocumentBody
            markdown={topic.summary.markdown}
            busy={false}
            onBring={(quote) =>
              bring(
                quote,
                revision.author.name,
                topicHref(topic.id, revision.version),
              )
            }
          />
          <div className="community-actions mt-4">
            <Button
              size="sm"
              onClick={() =>
                bring(
                  topic.summary!.markdown,
                  revision.author.name,
                  topicHref(topic.id, revision.version),
                )
              }
            >
              <IconMessagePlus />
              {tr("Bring to learning")}
            </Button>
            {canEdit && topic.markdown && latest === revision && (
              <Button
                size="sm"
                variant="ghost"
                onClick={() => setEdit({ kind: "summary", ...topic.summary! })}
              >
                {tr("Revise explanation")}
              </Button>
            )}
          </div>
        </section>
      )}
      {!!topic.links.length && (
        <section className="community-section">
          <h2>{tr("Related discussions")}</h2>
          <ul className="community-list">
            {topic.links.map((link) => (
              <li key={link.id}>
                <Link href={topicHref(link.id)} className="community-group-row">
                  {link.private ? (
                    <IconLock size={17} />
                  ) : (
                    <IconRoute size={18} />
                  )}
                  {link.title}
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}
      <section className="community-section">
        <h2 className="flex items-baseline gap-2">
          {tr("Replies")}
          <span className="library-count">
            {rows.filter((row) => row.item.markdown).length}
          </span>
        </h2>
        {!rows.length && (
          <p className="community-empty">{tr("No replies yet.")}</p>
        )}
        {replyId && !rows.some((row) => row.item.id === replyId) && (
          <p role="alert">{tr("This reply is unavailable.")}</p>
        )}
        {rows.map(({ item, parent, depth }) => (
          <article
            id={"reply-" + item.id}
            key={item.id}
            className="community-reply"
            data-highlight={item.id === replyId || undefined}
            style={{
              marginInlineStart:
                "min(" +
                Math.min(depth, 3) * 22 +
                "px, " +
                Math.min(depth, 3) * 4 +
                "cqi)",
            }}
          >
            {parent && (
              <Link
                className="community-parent"
                href={topicHref(topic.id, undefined, parent.id)}
              >
                {tr("Reply to {{name}}", { name: parent.author.name })}
              </Link>
            )}
            {contribution(item)}
          </article>
        ))}
      </section>
      {edit && !me && <ProfileDialog onClose={() => setEdit(undefined)} />}
      {edit && me && (
        <DiscussionEditor
          topic={topic}
          name={me.name}
          edit={edit}
          onClose={() => setEdit(undefined)}
          onReply={(id) =>
            router.push(topicHref(topic.id, undefined, id), { scroll: false })
          }
        />
      )}
      {citation && (
        <TakeToLearning
          source={citation}
          onClose={() => setCitation(undefined)}
        />
      )}
      {confirmation.dialog}
    </>
  );
}
