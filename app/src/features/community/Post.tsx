/** The publication owns social actions. Reading never mutates a share or
 * creates a chat. Guests use the same links with sign-in at the point of action. */
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useRef, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import {
  IconBookmark,
  IconHeart,
  IconHeartFilled,
  IconMessageCircle,
  IconMessages,
  IconCornerDownRight,
  IconMessagePlus,
  IconBook2,
} from "@tabler/icons-react";
import { Button } from "@/components/ui/button";
import { InlineEmpty } from "@/components/EmptyState";
import { ListSkeleton, ReadingSkeleton } from "@/components/LoadingViews";
import { Dialog, useConfirmation } from "@/components/ui/controls";
import { Textarea } from "@/components/ui/textarea";
import { CopyText } from "@/features/chat/AnswerActions";
import { FavoriteAction } from "@/features/workspace/Favorites";
import { redirectToLogin } from "@/features/auth/session";
import {
  communityHref,
  shareHref,
  useCommunityRead,
  useCommunityWrite,
  type Byline,
  type Comment,
  type Mine,
  type Share,
  type Snapshot,
  type Summary,
} from "./api";
import {
  BylineLink,
  Collection,
  Failure,
  ProfileDialog,
  Published,
} from "./Shared";
import { BookRow, PublicBook } from "./PublicBook";
import { Transcript } from "./Transcript";
import { FollowUpDialog, StudyDialog, type Ask } from "./TakeToLearning";

/** Subscribe privately. Public attribution is needed only when contributing. */
export function FollowButton({
  person,
  mine,
}: {
  person: Byline;
  mine?: Mine;
}) {
  const { t: tr } = useTranslation();
  const follow = useCommunityWrite();
  const active = mine?.following.some((p) => p.id === person.id) ?? false;
  return (
    <>
      <Button
        size="sm"
        variant="ghost"
        className="share-follow"
        aria-pressed={active}
        disabled={follow.isPending}
        onClick={() => {
          if (!mine) return redirectToLogin();
          follow.mutate({
            method: active ? "DELETE" : "PUT",
            path: "/people/" + person.id + "/follow",
          });
        }}
      >
        {active ? tr("Unfollow") : tr("Follow")}
      </Button>
      <Failure error={follow.error} />
    </>
  );
}

/** The comments belong to this share only. They never become conversation context. */
function Comments({
  id,
  mine,
  focus,
}: {
  id: string;
  mine?: Mine;
  focus?: string | null;
}) {
  const { t: tr } = useTranslation();
  const [text, edit] = useState("");
  const [profile, create] = useState(false);
  const write = useCommunityWrite();
  const path = "/shares/" + id + "/comments";
  const revealed = useRef(false);
  /** Scroll once after the requested comment loads, never after an unrelated reaction. */
  function reveal(element: HTMLDivElement | null) {
    if (!element || revealed.current) return;
    element.scrollIntoView({ block: "center" });
    revealed.current = true;
  }
  return (
    <section className="share-comments" aria-label={tr("Comments")}>
      <Collection<Comment>
        path={path + (focus ? "?focus=" + focus : "")}
        empty={<InlineEmpty>{tr("No comments yet.")}</InlineEmpty>}
      >
        {(comment) => (
          <div
            className="share-comment"
            data-focus={comment.id === focus || undefined}
            ref={comment.id === focus ? reveal : undefined}
          >
            <div className="community-heading">
              <div className="community-meta">
                <BylineLink person={comment.author} />
                <Published at={comment.date} />
              </div>
              {mine?.profile?.id === comment.author.id && (
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={write.isPending}
                  onClick={() =>
                    write.mutate({
                      path: path + "/" + comment.id,
                      method: "DELETE",
                    })
                  }
                >
                  {tr("Withdraw")}
                </Button>
              )}
            </div>
            <p>{comment.body}</p>
          </div>
        )}
      </Collection>
      <Failure error={write.error} />
      {mine ? (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!text.trim() || write.isPending) return;
            if (!mine.profile) {
              create(true);
              return;
            }
            write.mutate(
              { path, method: "POST", body: { body: text.trim() } },
              { onSuccess: () => edit("") },
            );
          }}
        >
          <Textarea
            value={text}
            onChange={(e) => edit(e.target.value)}
            rows={2}
            aria-label={tr("Add a comment")}
            placeholder={tr("Add a comment")}
            disabled={write.isPending}
          />
          <Button
            type="submit"
            size="sm"
            variant="default"
            disabled={write.isPending || !text.trim()}
          >
            {tr("Comment")}
          </Button>
        </form>
      ) : (
        <Button size="sm" className="mt-3" onClick={redirectToLogin}>
          {tr("Sign in to comment")}
        </Button>
      )}
      {profile && !mine?.profile && (
        <ProfileDialog onClose={() => create(false)} />
      )}
    </section>
  );
}

/** A conversation card foregrounds actual learner questions. The catalog
 * reuses the same book component with its own visible author attribution. */
function Attachment({ id, content }: { id: string; content: Summary }) {
  const { t: tr } = useTranslation();
  if (content.kind === "textbook") return <BookRow id={id} book={content} />;
  return (
    <Link className="share-dialogue community-result" href={shareHref(id)}>
      <span className="community-meta">
        <IconMessages size={16} />
        {tr("Conversation")}
        <span>
          {content.count === 1
            ? tr("1 turn")
            : tr("{{count}} turns", { count: content.count })}
        </span>
      </span>
      <h3>{content.title || tr("Conversation")}</h3>
      {content.questions.map((question, i) => (
        <span key={i} className="share-trace">
          <IconCornerDownRight size={15} />
          {question}
        </span>
      ))}
    </Link>
  );
}

/** Open the full snapshot only when an action on a feed card needs it. */
function StartChat({
  id,
  ask,
  close,
}: {
  id: string;
  ask: Ask;
  close: () => void;
}) {
  const { t: tr } = useTranslation();
  const detail = useCommunityRead<Share<Snapshot>>("/shares/" + id);
  if (detail.data)
    return <FollowUpDialog post={detail.data} ask={ask} close={close} />;
  return (
    <Dialog title={tr("Follow up")} onClose={close}>
      {detail.isError ? (
        <Failure error={detail.error} retry={detail.refetch} />
      ) : (
        <ReadingSkeleton label={tr("Loading shared content")} />
      )}
      <footer className="dialog-actions">
        <Button onClick={close}>{tr("Cancel")}</Button>
      </footer>
    </Dialog>
  );
}

/** A public reader never loads private favorites, projects or account information. */
function Post({
  post,
  mine,
  comment,
}: {
  post: Share<Summary | Snapshot>;
  mine?: Mine;
  comment?: string | null;
}) {
  const { t: tr } = useTranslation();
  const router = useRouter();
  const { id, author, thought, date, content } = post;
  const [open, toggle] = useState(!!comment);
  const [ask, choose] = useState<Ask>();
  const [study, copy] = useState(false);
  const write = useCommunityWrite();
  const confirmation = useConfirmation();
  const owner = mine?.profile?.id === author.id;
  const path = "/shares/" + id;
  const detail = "turns" in content || "sections" in content;
  /** Guest sign-in preserves the exact public URL. */
  function followUp(request: Ask) {
    if (!mine) return redirectToLogin();
    choose(request);
  }
  /** Withdrawing removes the visible copy and its social activity, not a private original. */
  function withdraw() {
    confirmation.confirm({
      title: tr("Withdraw this share?"),
      description: tr(
        "The public link, comments, likes and bookmarks will be removed. Private copies stay with their readers.",
      ),
      label: tr("Withdraw"),
      action: async () => {
        await write.mutateAsync({ path, method: "DELETE" });
        if (detail) router.replace(communityHref({ view: "mine" }));
      },
    });
  }
  return (
    <article className="social-post">
      <div className="community-heading">
        <div className="community-meta">
          <BylineLink person={author} />
          <Published at={date} />
        </div>
        {owner ? (
          <Button
            size="sm"
            variant="ghost"
            onClick={withdraw}
            disabled={write.isPending}
          >
            {tr("Withdraw")}
          </Button>
        ) : (
          <FollowButton person={author} mine={mine} />
        )}
      </div>
      {thought && <p className="share-thought">{thought}</p>}
      {post.sourceId && (
        <Link className="community-byline mb-3" href={shareHref(post.sourceId)}>
          <IconCornerDownRight size={15} />
          {tr("View original share")}
        </Link>
      )}
      {"sections" in content ? (
        <PublicBook id={id} book={content} ask={followUp} />
      ) : "turns" in content ? (
        <Transcript session={content} ask={followUp} />
      ) : (
        <div className="share-attachment">
          <Attachment id={id} content={content} />
        </div>
      )}
      <div className="share-reactions">
        <Button
          size="sm"
          variant="ghost"
          aria-label={tr("Like")}
          aria-pressed={post.liked}
          title={tr("Like")}
          disabled={write.isPending}
          onClick={() => {
            if (!mine) return redirectToLogin();
            write.mutate({
              path: path + "/like",
              method: post.liked ? "DELETE" : "PUT",
            });
          }}
        >
          {post.liked ? <IconHeartFilled /> : <IconHeart />}
          {post.likes}
        </Button>
        <Button
          size="sm"
          variant="ghost"
          aria-label={tr("Comments")}
          aria-expanded={open}
          title={tr("Comments")}
          onClick={() => toggle(!open)}
        >
          <IconMessageCircle />
          {post.comments}
        </Button>
        {mine ? (
          <FavoriteAction target={{ shareId: id }} title={content.title} />
        ) : (
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={tr("Add to favorites")}
            onClick={redirectToLogin}
          >
            <IconBookmark />
          </Button>
        )}
        <CopyText
          text={location.origin + shareHref(id)}
          label={tr("Copy link")}
        />
        {content.kind === "textbook" ? (
          <Button
            size="sm"
            variant="ghost"
            className="share-ask"
            onClick={() => (mine ? copy(true) : redirectToLogin())}
          >
            <IconBook2 />
            {tr("Study this book")}
          </Button>
        ) : (
          "count" in content && (
            <Button
              size="sm"
              variant="ghost"
              className="share-ask"
              onClick={() => followUp({ anchor: { kind: "conversation" } })}
            >
              <IconMessagePlus />
              {tr("Follow up")}
            </Button>
          )
        )}
      </div>
      <Failure error={write.error} />
      {open && <Comments id={id} mine={mine} focus={comment} />}
      {post.continuations > 0 &&
        (detail ? (
          <section className="community-section">
            <h2>{tr("Shared from here")}</h2>
            <Collection<Share> path={"/shares?source=" + id} empty={null}>
              {(child) => (
                <Link
                  className="community-heading-row"
                  href={shareHref(child.id)}
                >
                  <bdi>{child.author.name}</bdi>
                  <span>{child.content.title}</span>
                </Link>
              )}
            </Collection>
          </section>
        ) : (
          <Link className="community-byline mt-2" href={shareHref(id)}>
            {tr("Shared from here")} ({post.continuations})
          </Link>
        ))}
      {mine && ask && (
        <StartChat id={id} ask={ask} close={() => choose(undefined)} />
      )}
      {mine && study && (
        <StudyDialog id={id} title={content.title} close={() => copy(false)} />
      )}
      {confirmation.dialog}
    </article>
  );
}

/** The catalog lists complete editions, independently of feed introductions. */
export function ShareList({
  params,
  mine,
  empty,
}: {
  params: Record<string, string>;
  mine?: Mine;
  empty: ReactNode;
}) {
  return (
    <Collection<Share>
      path={"/shares?" + new URLSearchParams(params)}
      empty={empty}
      loading={
        <ListSkeleton layout={params.view === "books" ? "books" : "posts"} />
      }
    >
      {(post) =>
        params.view === "books" && post.content.kind === "textbook" ? (
          <BookRow book={post.content} id={post.id} author={post.author} />
        ) : (
          <Post post={post} mine={mine} />
        )
      }
    </Collection>
  );
}

/** Load one public snapshot. Opening a chapter must never expose private reader data. */
export function SharePage({
  id,
  mine,
  section,
  comment,
}: {
  id: string;
  mine?: Mine;
  section?: number;
  comment: string | null;
}) {
  const { t: tr } = useTranslation();
  const query = useCommunityRead<Share<Snapshot>>("/shares/" + id);
  const [ask, choose] = useState<Ask>();
  if (query.isError)
    return <Failure error={query.error} retry={query.refetch} />;
  const post = query.data;
  if (!post) return <ReadingSkeleton label={tr("Loading shared content")} />;
  if (section !== undefined)
    return post.content.kind === "textbook" ? (
      <>
        <PublicBook
          id={id}
          book={post.content}
          index={section}
          ask={(request) => (mine ? choose(request) : redirectToLogin())}
        />
        {ask && (
          <FollowUpDialog
            post={post}
            ask={ask}
            close={() => choose(undefined)}
          />
        )}
      </>
    ) : (
      <p role="alert">{tr("This link is invalid.")}</p>
    );
  return (
    <>
      <Link className="community-byline mb-3" href={communityHref()}>
        {tr("Community")}
      </Link>
      <Post post={post} mine={mine} comment={comment} />
    </>
  );
}
