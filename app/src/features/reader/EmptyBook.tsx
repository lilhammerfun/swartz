/** Keep the project title when no chapters exist and guide users to the adjacent conversation. */
import { ScrollArea } from "@/components/ui/scroll-area";
import { EmptyState } from "@/components/ui/feedback";
import { BookOpen } from "@/components/ui/icons";
import type { LearningBook } from "@/types/book";

/** Describe missing textbook content as empty rather than failed or generating. */
export function EmptyBook({ book }: { book: LearningBook }) {
  return (
    <ScrollArea className="document-scroll" fillContent>
      <article
        className="reading-document document-empty"
        aria-label={book.title}
      >
        <header className="document-heading">
          <p className="document-chapter">Textbook</p>
          <h1>{book.title}</h1>
        </header>
        <EmptyState
          compact
          icon={<BookOpen />}
          title="Your textbook starts here"
        >
          No chapters yet. Keep exploring this project in the conversation
          alongside.
        </EmptyState>
      </article>
    </ScrollArea>
  );
}
