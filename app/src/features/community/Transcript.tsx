/** Use the same question order, follow-up anchor and text in the author
 * preview and public reader. Never mount an active model or tool panel. */
import { useTranslation } from "react-i18next";
import { IconCornerDownRight, IconMessagePlus } from "@tabler/icons-react";
import { Button } from "@/components/ui/button";
import DocumentBody from "@/features/chat/DocumentBody";
import type { CommunityAnchor } from "@/features/chat/prompt-context";
import type { Ask } from "./TakeToLearning";
import type { Conversation, Turn } from "./api";

/** Each whole-answer and text selection action uses the same public anchor. */
function Exchange({
  turn,
  anchor,
  ask,
  first,
}: {
  turn: Turn;
  anchor: CommunityAnchor;
  ask?: (request: Ask) => void;
  first?: boolean;
}) {
  const { t: tr } = useTranslation();
  const Heading = first && ask ? "h1" : "h3";
  return (
    <>
      <Heading>{turn.question || tr("Attachment omitted")}</Heading>
      {turn.answer && (
        <div className="share-answer">
          <strong>AI</strong>
          <DocumentBody
            markdown={turn.answer}
            busy={false}
            onFollowUp={
              ask
                ? (excerpt) => ask({ anchor, excerpt: excerpt.quote })
                : undefined
            }
          />
        </div>
      )}
      {ask && (
        <Button
          size="sm"
          variant="ghost"
          className="share-ask"
          onClick={() => ask({ anchor })}
        >
          <IconMessagePlus />
          {tr("Follow up")}
        </Button>
      )}
    </>
  );
}

/** A detached source has no matching message left in the main conversation.
 * Display the selected follow-up at the end without inventing a position. */
export function Transcript({
  session,
  ask,
}: {
  session: Conversation;
  ask?: (request: Ask) => void;
}) {
  const { t: tr } = useTranslation();
  const focus = session.focus;
  return (
    <ol className="share-transcript">
      {session.turns.map((turn, i) => (
        <li key={i}>
          <Exchange
            turn={turn}
            anchor={{ kind: "main", turn: i }}
            first={i === 0}
            ask={ask}
          />
          {focus && (focus.after ?? session.turns.length - 1) === i && (
            <div className="share-focus">
              <div className="community-meta">
                <IconCornerDownRight size={16} />
                {tr("Follow-up")}
              </div>
              {focus.quote && (
                <blockquote className="community-quote">
                  {focus.quote}
                </blockquote>
              )}
              {focus.turns.map((entry, j) => (
                <Exchange
                  key={j}
                  turn={entry}
                  anchor={{ kind: "followUp", turn: j }}
                  ask={ask}
                />
              ))}
            </div>
          )}
        </li>
      ))}
    </ol>
  );
}
