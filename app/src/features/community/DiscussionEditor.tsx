/** Compose an attributed reply or edit a maintained explanation without
 * replacing the original conversation. Stale writes leave the editor intact. */
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/controls";
import { Textarea } from "@/components/ui/textarea";
import { NativeSelect } from "@/components/ui/native-select";
import MessageText from "@/features/chat/MessageText";
import { type Topic, type Reply, topicHref, useCommunityWrite } from "./api";
import { Audience, Failure } from "./Shared";

/** Keep the exact revision open when editing began even if focus refreshes the reader. */
export type Edit =
  | { kind: "reply"; parent?: Reply; quote?: string }
  | { kind: "summary"; version: number; markdown: string };

/** Read drafts as Markdown, then submit one write against the selected parent or version. */
export default function DiscussionEditor({
  topic,
  edit,
  name,
  onClose,
  onReply,
}: {
  topic: Topic;
  edit: Edit;
  name: string;
  onClose: () => void;
  onReply: (id: string) => void;
}) {
  const { t: tr } = useTranslation();
  const [markdown, setMarkdown] = useState(
    edit.kind === "summary" ? edit.markdown : "",
  );
  const [preview, setPreview] = useState(false);
  const write = useCommunityWrite<{ id: string } | undefined>();
  const parent = edit.kind === "reply" ? (edit.parent ?? topic) : undefined;
  const title = parent
    ? tr("Reply to {{name}}", { name: parent.author.name })
    : tr("Shared explanation");
  const sources = [topic, ...topic.replies].filter((item) => item.markdown);
  /** Explicitly selected excerpts keep the published byline and a link to the original. */
  function cite(id: string) {
    const item = sources.find((source) => source.id === id);
    if (!item?.markdown) return;
    const url =
      location.origin +
      topicHref(topic.id, undefined, id === topic.id ? undefined : id);
    const quoted = item.markdown
      .split("\n")
      .map((line) => "> " + line)
      .join("\n");
    const author = item.author.name.replace(/[\\[\]_*<>]/g, "\\$&");
    setMarkdown(
      (current) =>
        current +
        (current ? "\n\n" : "") +
        quoted +
        "\n\n— [" +
        author +
        "](" +
        url +
        ")\n\n",
    );
  }
  return (
    <Dialog
      title={title}
      className="community-dialog"
      onClose={onClose}
      busy={write.isPending}
    >
      <div className="community-meta">
        <strong>{name}</strong>
        <Audience privateGroup={topic.group?.private} />
        {topic.group && <span>{topic.group.name}</span>}
      </div>
      {parent && (
        <blockquote className="community-quote max-h-32 overflow-auto">
          <MessageText images={{}}>
            {(edit.kind === "reply" && edit.quote) || parent.markdown || ""}
          </MessageText>
        </blockquote>
      )}
      <form
        className="dialog-form min-w-0"
        onSubmit={(event) => {
          event.preventDefault();
          if (!markdown.trim() || write.isPending) return;
          const path = "/topics/" + topic.id;
          const request =
            edit.kind === "reply"
              ? {
                  path: path + "/replies",
                  method: "POST" as const,
                  body: {
                    markdown,
                    parentId: edit.parent?.id,
                    quote: edit.quote,
                  },
                }
              : {
                  path: path + "/summary",
                  method: "PUT" as const,
                  body: { version: edit.version, markdown },
                };
          write.mutate(request, {
            onSuccess: (result) => {
              onClose();
              if (result) onReply(result.id);
            },
          });
        }}
      >
        {preview ? (
          <article className="community-preview">
            <MessageText reading images={{}}>
              {markdown}
            </MessageText>
          </article>
        ) : (
          <>
            {edit.kind === "summary" && (
              <label>
                {tr("Quote a contribution")}
                <NativeSelect
                  value=""
                  onChange={(event) => cite(event.target.value)}
                >
                  <option value="">{tr("Choose a passage to insert")}</option>
                  {sources.map((item) => (
                    <option value={item.id} key={item.id}>
                      {item.author.name} — {item.markdown?.slice(0, 60)}
                    </option>
                  ))}
                </NativeSelect>
              </label>
            )}
            <label>
              {edit.kind === "reply" ? tr("Your reply") : tr("Explanation")}
              <Textarea
                className="min-h-36 max-h-[38dvh]"
                value={markdown}
                onChange={(event) => setMarkdown(event.target.value)}
                required
              />
            </label>
          </>
        )}
        {edit.kind === "summary" && (
          <p className="dialog-description">
            {tr(
              "Existing versions stay available. Include only contributions you may quote.",
            )}
          </p>
        )}
        <Failure error={write.error} />
        <footer className="dialog-actions">
          <Button
            type="button"
            disabled={write.isPending || !markdown.trim()}
            onClick={() => setPreview(!preview)}
          >
            {preview ? tr("Edit") : tr("Preview")}
          </Button>
          <Button
            type="submit"
            disabled={write.isPending || !markdown.trim()}
            variant="default"
          >
            {edit.kind === "reply"
              ? tr("Post reply")
              : tr("Publish explanation")}
          </Button>
        </footer>
      </form>
    </Dialog>
  );
}
