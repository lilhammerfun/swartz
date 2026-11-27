/** Keep existing conversations readable; show linked textbook failures inline rather than as missing conversations. */
import { useOutletContext, useRevalidator } from "react-router";
import { RuntimeErrorNotice } from "@/components/ui/feedback";
import { Button } from "@/components/ui/button";
import type { AppRouteContext } from "@/app/app-route-context";
import type { Route } from "./+types/route";
import { loadConversations } from "@/features/chat/tutor-service";
import { loadConversationWorkspace } from "@/app/workspace-loader";
export { RouteError as ErrorBoundary } from "@/app/RouteFeedback";
export const handle = {
  readerLocation: (params: Record<string, string>) => ({
    scale: "chat" as const,
    conversationId: params.conversationId,
  }),
};
/** Find the saved conversation before loading its project; missing conversations still return 404. */
export async function clientLoader({ params }: Route.ClientLoaderArgs) {
  const session = (await loadConversations()).find(
    (session) => session.id === params.conversationId,
  );
  if (!session) throw new Response("Conversation not found", { status: 404 });
  return loadConversationWorkspace(session.bookId);
}
/** Keep failure notices compact; retrying textbook loading neither resends questions nor replaces the conversation. */
export default function ConversationRoute({
  loaderData,
}: Route.ComponentProps) {
  const { conversation } = useOutletContext<AppRouteContext>();
  const revalidator = useRevalidator();
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      {loaderData.bookError && (
        <RuntimeErrorNotice
          title="Linked project unavailable"
          className="conversation-project-error"
          action={
            <Button
              variant="outline"
              size="sm"
              loading={revalidator.state !== "idle"}
              onClick={() => void revalidator.revalidate()}
            >
              Retry project
            </Button>
          }
        >
          <p>{loaderData.bookError}</p>
          <p>Sending is paused. Your saved messages and draft are kept.</p>
        </RuntimeErrorNotice>
      )}
      {conversation}
    </div>
  );
}
