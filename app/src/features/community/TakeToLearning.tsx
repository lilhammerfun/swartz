"use client";
/** Hand a public anchor to the normal private composer. No model runs until
 * the learner sends the prompt. Neither the author nor the feed sees a draft. */
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { IconMessagePlus, IconPlus } from "@tabler/icons-react";
import { Button } from "@/components/ui/button";
import { InlineEmpty } from "@/components/EmptyState";
import { Skeleton } from "@/components/ui/skeleton";
import { Dialog } from "@/components/ui/controls";
import { NativeSelect } from "@/components/ui/native-select";
import { useWorkspace } from "@/features/workspace/Workspace";
import { useProjects } from "@/features/workspace/useWorkspaceData";
import { newChatHref, textbookHref } from "@/features/workspace/navigation";
import ProjectForm from "@/features/projects/ProjectDialog";
import { drafts, projectDraftKey } from "@/features/chat/drafts";
import type { CommunityAnchor } from "@/features/chat/prompt-context";
import type { Project } from "@/lib/types";
import { useCommunityWrite, type Share, type Snapshot } from "./api";
import { Failure } from "./Shared";

/** Display the same scope the server will resolve. An optional selection
 * narrows the learner's question without changing which passage it refers to. */
export type Ask = { anchor: CommunityAnchor; excerpt?: string };

/** Resolve a position against the open share or a detail fetched from the feed. */
function reference(post: Share<Snapshot>, anchor: CommunityAnchor) {
  const c = post.content;
  if (c.kind === "textbook") {
    if (anchor.kind !== "section") return "";
    const section = c.sections[anchor.index];
    return [c.title, section.title, section.markdown].join("\n\n");
  }
  if (anchor.kind === "section") return "";
  // The feed action continues the whole post. Only a particular answer
  // narrows the context to what was visible at that point in the dialogue.
  let main = c.turns;
  let branch = c.focus?.turns ?? [];
  if (anchor.kind === "main") {
    main = main.slice(0, anchor.turn + 1);
    branch = [];
  } else if (anchor.kind === "followUp") {
    if (c.focus?.after != null) main = main.slice(0, c.focus.after + 1);
    branch = branch.slice(0, anchor.turn + 1);
  }
  const lines = main.flatMap((turn) => [turn.question, turn.answer]);
  if (branch.length && c.focus?.quote) lines.push(c.focus.quote);
  for (const turn of branch) lines.push(turn.question, turn.answer);
  return lines.join("\n\n");
}

/** A saved private draft retains existing text and attachments. Only the
 * current public anchor can be the new session's origin. */
export function FollowUpDialog({
  post,
  ask,
  close,
}: {
  post: Share<Snapshot>;
  ask: Ask;
  close: () => void;
}) {
  const { t: tr } = useTranslation();
  const { router, lastProject, projectSaved, finishNavigation } =
    useWorkspace();
  const projects = useProjects(true);
  const [chosen, setChosen] = useState("");
  const [creating, setCreating] = useState(false);
  const project =
    chosen ||
    projects.data?.find((p) => p.id === lastProject.current)?.id ||
    projects.data?.[0]?.id;
  const key = project ? projectDraftKey(project, true) : null;
  const draft = key ? drafts.get(key) : undefined;
  const context = reference(post, ask.anchor);
  const replacing = draft?.references?.some(
    (item) => item.kind === "community",
  );
  /** Hand over an editable draft. The public link is resolved once during thread creation. */
  function stage() {
    if (!key || !project || draft?.request) return;
    const refs = (draft?.references ?? []).filter(
      (item) => item.kind !== "community",
    );
    drafts.set(key, {
      ...draft,
      text: draft?.text ?? "",
      references: [
        ...refs,
        {
          kind: "community",
          shareId: post.id,
          anchor: ask.anchor,
          text: context,
        },
        ...(ask.excerpt ? [{ kind: "quote" as const, text: ask.excerpt }] : []),
      ],
    });
    finishNavigation();
    close();
    router.push(newChatHref(project), { scroll: false });
  }
  if (creating)
    return (
      <ProjectForm
        project={null}
        onClose={() => setCreating(false)}
        onSaved={(p) => {
          projectSaved(p);
          setChosen(p.id);
          setCreating(false);
        }}
      />
    );
  return (
    <Dialog
      title={tr("Follow up")}
      onClose={close}
      description={tr(
        "Continue in a private chat. The reference is sent to your model only when you send a question.",
      )}
    >
      <h3>{post.content.title}</h3>
      {ask.excerpt && (
        <blockquote className="community-quote">{ask.excerpt}</blockquote>
      )}
      <details>
        <summary>{tr("Included context")}</summary>
        <div className="share-snapshot whitespace-pre-wrap wrap-anywhere">
          {context}
        </div>
      </details>
      {projects.isError ? (
        <Failure error={projects.error} retry={projects.refetch} />
      ) : projects.isPending ? (
        <Skeleton
          className="h-(--control-height) w-full"
          role="status"
          aria-label={tr("Loading projects")}
        />
      ) : !projects.data.length ? (
        <InlineEmpty>
          {tr("Create a project to continue this conversation.")}
        </InlineEmpty>
      ) : (
        <label>
          {tr("Learning project")}
          <NativeSelect
            value={project}
            onChange={(e) => setChosen(e.target.value)}
          >
            {projects.data.map((p) => (
              <option key={p.id} value={p.id}>
                {p.title}
              </option>
            ))}
          </NativeSelect>
        </label>
      )}
      {draft?.request ? (
        <p role="alert">
          {tr(
            "This project has a pending message. Finish sending it before adding a quote.",
          )}
        </p>
      ) : (
        replacing && (
          <p>
            {tr(
              "This will replace the community reference in the current draft.",
            )}
          </p>
        )
      )}
      <footer className="dialog-actions">
        <Button onClick={() => setCreating(true)} disabled={!projects.data}>
          <IconPlus />
          {tr("New project")}
        </Button>
        <Button
          variant="default"
          disabled={!project || !!draft?.request || !projects.data}
          onClick={stage}
        >
          <IconMessagePlus />
          {tr("Add to chat draft")}
        </Button>
      </footer>
    </Dialog>
  );
}

/** A whole-book import creates one private project and does not commission any writing. */
export function StudyDialog({
  id,
  title,
  close,
}: {
  id: string;
  title: string;
  close: () => void;
}) {
  const { t: tr } = useTranslation();
  const { router, projectSaved, finishNavigation } = useWorkspace();
  const copy = useCommunityWrite<Project>();
  return (
    <Dialog
      title={tr("Study this book")}
      description={tr(
        "Create a private project with this entire edition. Your progress and future changes are separate from the original.",
      )}
      busy={copy.isPending}
      onClose={close}
    >
      <h3>{title}</h3>
      <Failure error={copy.error} />
      <footer className="dialog-actions">
        <Button disabled={copy.isPending} onClick={close}>
          {tr("Cancel")}
        </Button>
        <Button
          disabled={copy.isPending}
          variant="default"
          onClick={() =>
            copy.mutate(
              { method: "POST", path: "/shares/" + id + "/study" },
              {
                onSuccess: (p) => {
                  projectSaved(p);
                  finishNavigation();
                  close();
                  router.push(textbookHref(p.id));
                },
              },
            )
          }
        >
          {tr("Create learning project")}
        </Button>
      </footer>
    </Dialog>
  );
}
