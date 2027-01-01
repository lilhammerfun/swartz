"use client";
/** Compose a project question from a blank draft or a home suggestion. */
import { useTranslation } from "react-i18next";
import type { useTextbookSections } from "@/features/workspace/SupportHome";
import SwartzGreeting, {
  type Suggestion,
} from "@/features/workspace/SwartzGreeting";
import StudyOverview from "@/features/workspace/StudyOverview";
import { useEffect, useState, type RefObject } from "react";
import { chatsHref } from "@/features/workspace/navigation";
import { api, errorText } from "@/lib/api";
import type { Thread, Mention, Project, NoteSummary } from "@/lib/types";
import { useChatDraft, projectDraftKey } from "./drafts";
import type { InitialMessage } from "@/features/chat/api";
import ChatComposer, { type QuoteTarget } from "@/features/chat/ChatComposer";
import { useWorkspace } from "@/features/workspace/Workspace";
import type { useModelSelection } from "@/features/chat/useModelSelection";

/** Keep home and blank drafts separate until the learner explicitly sends one. */
export default function NewConversation({
  project: selectedProject,
  model,
  mainComposer,
  mentionOptions,
  noteList,
  sections,
  version,
  openNote,
  openSupportBook,
}: {
  /** Project to receive the first message. */
  project: Project;
  /** Use the same available connections as active conversations in the workspace. */
  model: ReturnType<typeof useModelSelection>;
  /** Quotes in support tabs target this composer until a thread is created. */
  mainComposer: RefObject<QuoteTarget | null>;
  /** Mention targets and greeting suggestions share the same collection reads. */
  mentionOptions?: Mention[];
  /** Account notes shown on the project home. */
  noteList: NoteSummary[];
  /** Current edition outline, without chapter bodies. */
  sections: ReturnType<typeof useTextbookSections>["data"];
  /** Omitted until a book is published. */
  version?: number | null;
  /** Keep the draft open while inspecting a source. */
  openNote: (note: NoteSummary) => void;
  /** A null section opens the book overview in the support pane. */
  openSupportBook: (id: string | null) => void;
}) {
  const {
    learning,
    locationState,
    newChatInput,
    setError,
    refreshThreads,
    showPrimary,
    finishNavigation,
    router,
  } = useWorkspace();
  const { setInitialMessage, setRoot, setSupportMode } = learning;
  const { modelSelection, selectModel } = model;
  const projectId = selectedProject.id;
  const isHome = !locationState.compose;
  const { t: tr } = useTranslation();
  const [creatingThread, setCreatingThread] = useState(false);
  const draftKey = projectDraftKey(projectId, locationState.compose);
  const newChatModel = modelSelection(draftKey);
  const [newPrompt, setNewPrompt] = useChatDraft(draftKey);
  useEffect(() => {
    if (locationState.compose)
      newChatInput.current?.focus({ preventScroll: true });
  }, [locationState.compose, projectId]);
  /** Create a conversation and hand an explicitly submitted prompt to its existing send lifecycle. */
  async function createThread(message: InitialMessage) {
    if (creatingThread) return;
    setCreatingThread(true);
    setError("");
    try {
      // Only an explicit send creates a durable community continuation.
      // Removing the reference before sending removes the origin as well.
      const source = message.references?.find(
        (item) => item.kind === "community",
      );
      const origin = source
        ? { kind: "community", shareId: source.shareId, anchor: source.anchor }
        : undefined;
      const t = await api<Thread>("/threads", {
        method: "POST",
        body: JSON.stringify({ projectId: selectedProject.id, origin }),
      });
      selectModel(t.id, {
        connectionId: message.connectionId,
        modelId: message.modelId,
      });
      setInitialMessage(
        selectedProject.autoName ? { ...message, nameProject: true } : message,
      );
      if (message.options?.learningRequest) setSupportMode("hidden");
      setNewPrompt({ text: "" });
      selectModel(draftKey, undefined);
      setRoot(t);
      finishNavigation();
      refreshThreads();
      router.push(chatsHref(t.id, t.projectId), {
        scroll: false,
      });
    } catch (e) {
      setError(errorText(e));
    } finally {
      setCreatingThread(false);
    }
  }
  /** Keep existing text, attachments and quotes when adding a suggestion. Only submit sends it. */
  function suggestQuestion({ prompt: question, request }: Suggestion) {
    const input = newChatInput.current;
    if (!input || input.disabled || input.readOnly) return;
    const text = newPrompt.text;
    if (!text.endsWith(question)) {
      setNewPrompt({
        ...newPrompt,
        text: text ? text + "\n" + question : question,
        options: {
          ...newPrompt.options,
          learningRequest: text ? undefined : request,
        },
      });
    }
    input.focus();
  }

  // Both entry points share the same controls but keep separate drafts.
  const composer = (
    <ChatComposer
      mentionOptions={mentionOptions}
      inputRef={newChatInput}
      quoteRef={mainComposer}
      draft={newPrompt}
      onDraftChange={(draft) => {
        // An edited suggestion is an ordinary question, never a hidden request to revise a plan.
        if (draft.text !== newPrompt.text && draft.options?.learningRequest) {
          setNewPrompt({
            ...draft,
            options: { ...draft.options, learningRequest: undefined },
          });
        } else setNewPrompt(draft);
      }}
      onSend={() =>
        void createThread({
          ...newPrompt,
          connectionId: newChatModel.connectionId,
          modelId: newChatModel.value,
        })
      }
      busy={creatingThread}
      loading={false}
      recovering={false}
      modelSelection={newChatModel}
    />
  );

  return (
    <section
      className={isHome ? "new-conversation project-home" : "new-conversation"}
      aria-label={tr("New chat")}
    >
      {isHome ? (
        <SwartzGreeting
          project={selectedProject}
          model={newChatModel}
          notes={noteList}
          version={version}
          sections={sections}
          busy={creatingThread}
          onNavigate={showPrimary}
          onNote={openNote}
          onSection={openSupportBook}
          onSuggest={suggestQuestion}
        >
          {composer}
        </SwartzGreeting>
      ) : (
        composer
      )}
      {isHome && (
        <StudyOverview
          key={"activity:" + selectedProject.id}
          projectId={selectedProject.id}
        />
      )}
    </section>
  );
}
