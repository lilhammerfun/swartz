"use client";
/** Connect the same reader to either the standalone URL or a learning support tab. */
import Textbook from "@/features/textbook/Textbook";
import { useState } from "react";
import { notesHref } from "@/features/workspace/navigation";
import { errorText } from "@/lib/api";
import type { Thread, Note, Tab, Project } from "@/lib/types";
import { type QuoteTarget } from "@/features/chat/ChatComposer";
import { useWorkspace } from "@/features/workspace/Workspace";
import { SaveExcerpt } from "@/features/notes/NoteActions";
import { useModelSelection } from "@/features/chat/useModelSelection";
import { useDiscussion } from "@/features/chat/useDiscussion";

/** A support tab keeps its own reading position and targets the adjacent conversation. */
export default function WorkspaceTextbook({
  project,
  tab,
  active = true,
  quoteInChat,
  openThread,
  openNote,
}: {
  project: Project;
  tab?: Extract<Tab, { kind: "textbook" }>;
  active?: boolean;
  quoteInChat?: QuoteTarget;
  openThread?: (thread: Thread) => void;
  openNote?: (note: Note) => void;
}) {
  const {
    locationState,
    readerScroll,
    setError,
    router,
    learning: { setTabs },
  } = useWorkspace();
  const { startingSession, startSession, discussDocument } = useDiscussion({
    openThread,
  });
  const [text, setText] = useState<string | null>(null);
  return (
    <>
      <Textbook
        key={project.id}
        project={project}
        route={tab?.bookRoute ?? locationState}
        active={active}
        onTabRoute={
          tab
            ? (position) =>
                setTabs((items) =>
                  items.map((item) =>
                    item.id === tab.id ? { ...tab, bookRoute: position } : item,
                  ),
                )
            : undefined
        }
        startingSession={startingSession}
        onFeedback={(selection) => void startSession(undefined, selection)}
        onVisitError={(error) => setError(errorText(error))}
        onQuote={tab ? quoteInChat : undefined}
        scrollRef={tab ? undefined : readerScroll}

        onAdd={setText}
        onAsk={discussDocument}
      />
      {text !== null && (
        <BookExcerpt
          text={text}
          projectId={project.id}
          onClose={() => setText(null)}
          openNote={
            openNote ??
            ((note) => router.push(notesHref("", note.id), { scroll: false }))
          }
        />
      )}
    </>
  );
}

/** Only opening the insertion dialog needs notes and a default model for suggestions. */
function BookExcerpt({
  text,
  projectId,
  onClose,
  openNote,
}: {
  text: string;
  projectId: string;
  onClose: () => void;
  openNote: (note: Note) => void;
}) {
  const { setError } = useWorkspace();
  const {
    connectionSettings: { defaultPicker, items },
  } = useModelSelection(setError);
  return (
    <SaveExcerpt
      excerpt={{
        text,
        projectId,
        connectionId: defaultPicker.connectionId,
        modelId: defaultPicker.value,
      }}
      providerId={
        items.find((item) => item.id === defaultPicker.connectionId)?.providerId
      }
      openNote={openNote}
      onClose={onClose}
    />
  );
}
