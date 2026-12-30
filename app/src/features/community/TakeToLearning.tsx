"use client";
/** Return a community citation to an account without transmitting it to a
 * model. The existing chat composer or note service owns subsequent edits. */
import { useState } from "react";
import { useTranslation } from "react-i18next";
import {
  IconFeather,
  IconMessagePlus,
  IconPlus,
  IconLink,
} from "@tabler/icons-react";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/controls";
import { NativeSelect } from "@/components/ui/native-select";
import MessageText from "@/features/chat/MessageText";
import { useWorkspace } from "@/features/workspace/Workspace";
import { useProjects } from "@/features/workspace/useWorkspaceData";
import { newChatHref, noteHref } from "@/features/workspace/navigation";
import ProjectForm from "@/features/projects/ProjectDialog";
import { appendQuote } from "@/features/chat/prompt-context";
import { drafts, projectDraftKey } from "@/features/chat/drafts";
import { SaveExcerpt } from "@/features/notes/NoteActions";
import { useNoteSearch } from "@/features/notes/useNoteSearch";
import { topicHref } from "./api";
import { Failure, Pending } from "./Shared";

/** A portable citation to the exact source the learner chose to take away. */
export type Citation = {
  /** Find citations to any version or reply on the same discussion. */
  topicId: string;
  /** Title of the original discussion, also used as the default note title. */
  title: string;
  /** Public author or revision editor, independent of login labels. */
  author: string;
  /** The selected contribution, without its siblings or surrounding discussion. */
  markdown: string;
  /** Relative address including a reply or version when appropriate. */
  href: string;
  /** Remind members that a model provider receives text only on explicit send. */
  privateGroup: boolean;
};

/** Search only on request, through the existing personal Library API.
 * The public discussion never receives a list of readers or their notes. */
function LinkedNotes({
  topicId,
  onOpen,
}: {
  topicId: string;
  onOpen: (id: string) => void;
}) {
  const { t: tr } = useTranslation();
  const { searching, searchResults, searchError, retry } = useNoteSearch(
    topicHref(topicId),
  );
  if (searching) return <Pending />;
  if (searchError)
    return (
      <div role="alert" className="error-bar">
        {searchError}
        <Button variant="ghost" onClick={retry}>
          {tr("Retry")}
        </Button>
      </div>
    );
  if (!searchResults.length)
    return (
      <p className="dialog-description">
        {tr("None of your notes link to this discussion yet.")}
      </p>
    );
  return (
    <ul className="community-list">
      {searchResults.map((note) => (
        <li key={note.id}>
          <Button
            variant="ghost"
            className="w-full justify-start"
            onClick={() => onOpen(note.id)}
          >
            <IconFeather />
            <span className="truncate">
              {note.title || tr("Untitled note")}
            </span>
          </Button>
        </li>
      ))}
    </ul>
  );
}

/** Ask for a destination before loading private projects or library notes.
 * Opening a citation alone must not initialize a new learning project. */
export default function TakeToLearning({
  source,
  onClose,
}: {
  source: Citation;
  onClose: () => void;
}) {
  const { t: tr } = useTranslation();
  const { router, lastProject, projectSaved, finishNavigation } =
    useWorkspace();
  const [mode, setMode] = useState<"choose" | "chat" | "note" | "links">(
    "choose",
  );
  const projects = useProjects(mode === "chat");
  const [chosen, setChosen] = useState("");
  const [creating, setCreating] = useState(false);
  const remembered = projects.data?.find(
    (project) => project.id === lastProject.current,
  );
  const projectId = chosen || remembered?.id || projects.data?.[0]?.id;
  const url = location.origin + source.href;
  const attribution = tr("{{title}} ({{author}})", {
    title: source.title,
    author: source.author,
  });
  const citation = attribution + "\n" + url + "\n\n" + source.markdown;
  const draftKey = projectId ? projectDraftKey(projectId, true) : null;
  const locked = !!(draftKey && drafts.get(draftKey)?.request);
  /** Preserve existing text and attachments. A pending request is immutable until acknowledged. */
  function stage() {
    if (!draftKey || !projectId) return;
    const draft = drafts.get(draftKey) ?? { text: "" };
    if (draft.request) return;
    drafts.set(draftKey, {
      ...draft,
      references: appendQuote(draft.references, citation),
    });
    finishNavigation();
    onClose();
    router.push(newChatHref(projectId), { scroll: false });
  }
  /** Use the same account-level editor for an existing link or a newly saved excerpt. */
  function openNote(id: string) {
    finishNavigation();
    onClose();
    router.push(noteHref(id), { scroll: false });
  }
  if (mode === "links")
    return (
      <Dialog
        title={tr("My notes linking to this discussion")}
        onClose={onClose}
      >
        <LinkedNotes topicId={source.topicId} onOpen={openNote} />
        <div className="dialog-actions">
          <Button onClick={() => setMode("choose")}>{tr("Back")}</Button>
        </div>
      </Dialog>
    );
  if (mode === "note") {
    const label = attribution.replace(/[\\[\]_*<>]/g, "\\$&");
    return (
      <SaveExcerpt
        excerpt={{
          text:
            source.markdown +
            "\n\n" +
            tr("Source") +
            " [" +
            label +
            "](" +
            url +
            ")",
          title: source.title,
        }}
        onClose={() => setMode("choose")}
        openNote={(note) => openNote(note.id)}
      />
    );
  }
  if (creating)
    return (
      <ProjectForm
        project={null}
        onClose={() => setCreating(false)}
        onSaved={(saved) => {
          projectSaved(saved);
          setChosen(saved.id);
          setCreating(false);
        }}
      />
    );
  return (
    <Dialog title={tr("Bring to learning")} onClose={onClose}>
      <div className="community-quote">
        <strong className="block text-foreground">{source.title}</strong>
        <span className="block mt-1 text-sm">{source.author}</span>
        <div className="mt-1 max-h-32 overflow-auto">
          <MessageText images={{}}>{source.markdown}</MessageText>
        </div>
      </div>
      {mode === "choose" ? (
        <>
          <p className="dialog-description">
            {tr(
              "Keep the passage, author and source link in your own workspace.",
            )}
          </p>
          <Button className="w-full" onClick={() => setMode("note")}>
            <IconFeather />
            {tr("Add to a private note")}
          </Button>
          <Button className="w-full" onClick={() => setMode("chat")}>
            <IconMessagePlus />
            {tr("Continue in a chat")}
          </Button>
          <Button
            className="w-full"
            variant="ghost"
            onClick={() => setMode("links")}
          >
            <IconLink />
            {tr("My notes linking to this discussion")}
          </Button>
        </>
      ) : (
        <>
          {projects.isError ? (
            <Failure error={projects.error} retry={projects.refetch} />
          ) : projects.isPending ? (
            <Pending />
          ) : (
            <label>
              {tr("Learning project")}
              <NativeSelect
                value={projectId}
                onChange={(event) => setChosen(event.target.value)}
              >
                {projects.data.map((project) => (
                  <option key={project.id} value={project.id}>
                    {project.title}
                  </option>
                ))}
              </NativeSelect>
            </label>
          )}
          <p className="dialog-description">
            {locked
              ? tr(
                  "This project has a pending message. Finish sending it before adding a quote.",
                )
              : tr(
                  "The text and source link will be added to a new chat draft. You decide when to send it.",
                )}{" "}
            {source.privateGroup &&
              tr("Sending shares this group text with your model provider.")}
          </p>
          <div className="dialog-actions">
            <Button onClick={() => setMode("choose")}>{tr("Back")}</Button>
            <Button
              disabled={projects.isPending}
              onClick={() => setCreating(true)}
            >
              <IconPlus />
              {tr("New project")}
            </Button>
            <Button
              variant="default"
              disabled={!projectId || locked || projects.isError}
              onClick={stage}
            >
              <IconMessagePlus />
              {tr("Add to chat draft")}
            </Button>
          </div>
        </>
      )}
    </Dialog>
  );
}
