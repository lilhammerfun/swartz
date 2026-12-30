"use client";
/** Prepare a standalone publication in memory. The preview uses the same
 * Markdown renderer and visibility as the destination, with no private file index. */
import { useState } from "react";
import { useRouter } from "next/navigation";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/controls";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { NativeSelect } from "@/components/ui/native-select";
import MessageText from "@/features/chat/MessageText";
import { communityMarkdown } from "@/features/notes/editor/images";
import {
  type Mine,
  type Publication,
  topicHref,
  useCommunityRead,
  useCommunityWrite,
} from "./api";
import { Audience, Failure, Pending, ProfileDialog } from "./Shared";

/** Never silently redirect a draft from a group to the open web, even if
 * the learner has since lost access to the original destination. */
export default function PublishDialog({
  draft,
  onClose,
}: {
  draft: Publication;
  onClose: () => void;
}) {
  const { t: tr } = useTranslation();
  const router = useRouter();
  const me = useCommunityRead<Mine>("/me");
  const [groupId, setGroupId] = useState(draft.group?.id ?? "");
  const [title, setTitle] = useState(draft.title ?? "");
  const [initial] = useState(() => communityMarkdown(draft.markdown ?? ""));
  const [markdown, setMarkdown] = useState(initial);
  const [preview, setPreview] = useState(false);
  const post = useCommunityWrite<{ id: string }>();
  const heading = draft.source
    ? tr("Continue this discussion")
    : draft.markdown
      ? tr("Share to community")
      : tr("Start a discussion");
  if (me.isError || !me.data)
    return (
      <Dialog title={heading} onClose={onClose}>
        {me.isError ? (
          <Failure error={me.error} retry={me.refetch} />
        ) : (
          <Pending />
        )}
      </Dialog>
    );
  if (!me.data.profile) return <ProfileDialog onClose={onClose} />;
  const { groups } = me.data;
  const selected = groups.find((group) => group.id === groupId);
  const unavailable = !!groupId && !selected;
  const restricted = !!draft.source && draft.group?.private;
  return (
    <Dialog
      className="community-dialog"
      title={preview ? tr("Preview publication") : heading}
      onClose={onClose}
      busy={post.isPending}
    >
      <form
        className="dialog-form min-w-0"
        onSubmit={(event) => {
          event.preventDefault();
          if (
            unavailable ||
            post.isPending ||
            !title.trim() ||
            !markdown.trim()
          )
            return;
          if (!preview) {
            setPreview(true);
            return;
          }
          post.mutate(
            {
              path: "/topics",
              method: "POST",
              body: {
                title,
                markdown,
                groupId: groupId || null,
                sourceId: draft.source?.id,
              },
            },
            {
              onSuccess: ({ id }) => {
                onClose();
                router.push(topicHref(id), { scroll: false });
              },
            },
          );
        }}
      >
        {draft.source && (
          <p className="community-quote">
            {tr("In response to {{title}}", { title: draft.source.title })}
          </p>
        )}
        {!preview && !restricted && (
          <label>
            {tr("Share with")}
            <NativeSelect
              value={groupId}
              onChange={(event) => setGroupId(event.target.value)}
            >
              <option value="">{tr("Everyone on my public profile")}</option>
              {groups.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.private
                    ? tr("{{name}} (private)", { name: g.name })
                    : g.name}
                </option>
              ))}
              {unavailable && (
                <option disabled value={groupId}>
                  {tr("Group unavailable")}
                </option>
              )}
            </NativeSelect>
          </label>
        )}
        {unavailable ? (
          <p role="alert">{tr("You no longer belong to this group.")}</p>
        ) : (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm wrap-anywhere">
            <strong>{me.data.profile.name}</strong>
            {selected && (preview || restricted) && (
              <span>{selected.name}</span>
            )}
            <Audience privateGroup={selected?.private} />
          </div>
        )}
        {preview ? (
          <article className="community-preview">
            <h3 className="mb-4 text-lg font-semibold wrap-anywhere">
              {title}
            </h3>
            <MessageText images={{}} reading>
              {markdown}
            </MessageText>
          </article>
        ) : (
          <>
            <label>
              {tr("Discussion title")}
              <Input
                required
                value={title}
                onChange={(event) => setTitle(event.target.value)}
                placeholder={tr("What would you like to explore?")}
              />
            </label>
            <label>
              {tr("Content")}
              <Textarea
                className="min-h-40 max-h-[36dvh]"
                required
                value={markdown}
                onChange={(event) => setMarkdown(event.target.value)}
                placeholder={tr(
                  "Ask a question or share an explanation. Markdown is supported.",
                )}
              />
            </label>
          </>
        )}
        {draft.markdown && initial !== draft.markdown && (
          <p className="dialog-description">
            {tr(
              "Private images were replaced with their captions. Check the text before publishing.",
            )}
          </p>
        )}
        <p className="text-sm text-muted-foreground">
          {selected?.private
            ? tr("Only members of this group can read this copy.")
            : tr("Anyone can read this copy without signing in.")}{" "}
          {tr(
            "Your original stays private. Changes to it won’t update this post.",
          )}
        </p>
        <Failure error={post.error} />
        <footer className="dialog-actions">
          <Button
            type="button"
            disabled={post.isPending}
            onClick={() => (preview ? setPreview(false) : onClose())}
          >
            {preview ? tr("Edit") : tr("Cancel")}
          </Button>
          <Button
            type="submit"
            variant="default"
            disabled={
              post.isPending || unavailable || !title.trim() || !markdown.trim()
            }
          >
            {preview
              ? selected?.private
                ? tr("Share with group")
                : tr("Publish publicly")
              : tr("Preview")}
          </Button>
        </footer>
      </form>
    </Dialog>
  );
}
