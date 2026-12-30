/** Project Home reuses approved learning data. Suggestions only change the editable draft. */
import type { ReactNode } from "react";
import Link from "next/link";
import { queryOptions, useQuery } from "@tanstack/react-query";
import { Trans, useTranslation } from "react-i18next";
import { IconArrowUpRight } from "@tabler/icons-react";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/api";
import type { NoteSummary, Project } from "@/lib/types";
import type { PromptDraft } from "@/features/chat/api";
import type { ModelPickerProps } from "@/features/chat/ModelPicker";
import {
  chatsHref,
  noteHref,
  notesHref,
  recentlyOpened,
  settingsHref,
  textbookHref,
} from "./navigation";
import { returnMode, type Resume } from "./resume";
import type { useTextbookSections } from "./SupportHome";

/** Load the latest learning activity for the selected project. */
function resumeQuery(id: string) {
  return queryOptions({
    queryKey: ["learning", "resume", id],
    queryFn: ({ signal }) =>
      api<Resume>("/projects/" + id + "/resume", { signal }),
    staleTime: 15_000,
    refetchOnWindowFocus: true,
  });
}

/** Only an unedited, explicitly selected suggestion can request prior learning context. */
export type Suggestion = {
  label: string;
  prompt: string;
  request?: NonNullable<PromptDraft["options"]>["learningRequest"];
};

/** Keep the primary action available even while optional sources or the plan are loading. */
export default function SwartzGreeting({
  children,
  project,
  notes,
  version,
  sections,
  busy,
  model,
  onNavigate,
  onNote,
  onSection,
  onSuggest,
}: {
  children: ReactNode;
  project: Project;
  notes: NoteSummary[];
  version?: number | null;
  sections: ReturnType<typeof useTextbookSections>["data"];
  busy: boolean;
  model: ModelPickerProps;
  onNavigate: () => void;
  onNote: (note: NoteSummary) => void;
  onSection: (id: string) => void;
  onSuggest: (suggestion: Suggestion) => void;
}) {
  const { t } = useTranslation();
  const query = useQuery(resumeQuery(project.id));
  const data = query.data;
  const last = data?.last;
  const [section] = recentlyOpened(sections ?? []);
  const [note] = recentlyOpened(notes);
  const mode = returnMode([
    last?.finishedAt,
    section?.lastOpenedAt,
    note?.lastOpenedAt,
  ]);
  const topic = data?.next || data?.goal || section?.title || project.title;
  const review = mode === "review" || mode === "reorient";
  const finished = data?.hasPlan && !data.next;
  const practice: Suggestion = {
    label: last?.suggestion || t("Quiz me on this topic"),
    prompt:
      last?.suggestion ||
      t("Ask me one question about “{{topic}}” and wait for my answer.", {
        topic: data?.hasPlan ? topic : last?.question || topic,
      }),
    request: "continue",
  };
  const plan: Suggestion = {
    label: data?.hasPlan ? t("Revisit the plan") : t("Plan my next steps"),
    prompt: t(
      "Help me plan what to learn next in “{{topic}}”. Check my goal and show me a draft first.",
      { topic: project.title },
    ),
    request: "plan",
  };
  const lesson: Suggestion = {
    label: data?.next
      ? t("Continue the lesson")
      : last
        ? t("Try a different example")
        : t("Start with an example"),
    prompt:
      last && !data?.next
        ? t(
            "Take my question “{{question}}” and change one condition. How would the answer change?",
            { question: last.question },
          )
        : t(
            "Walk me through “{{topic}}” with a concrete example. Let me try the next step.",
            { topic },
          ),
    request: "continue",
  };
  const recap: Suggestion = {
    label: t("Review first"),
    prompt: t(
      "Help me recall what we covered in “{{project}}” and check what I remember before moving on.",
      { project: project.title },
    ),
    request: "continue",
  };
  const goal: Suggestion = {
    label: data?.goal ? t("Check my goal") : t("Set a learning goal and plan"),
    prompt: data?.goal
      ? t(
          "Review my goal against our chats in “{{project}}” and suggest any changes.",
          { project: project.title },
        )
      : t(
          "Based on our chats in “{{project}}”, help me clarify my learning goal and propose a plan alongside it.",
          { project: project.title },
        ),
    request: "goal",
  };
  // Real study history takes precedence even if the naming request never completed.
  const welcome =
    project.autoName &&
    data &&
    !last &&
    !data.goal &&
    !data.hasPlan &&
    !section &&
    !note;
  const suggestions: Suggestion[] = welcome
    ? [
        {
          label: t("Learn from a real problem"),
          prompt: t(
            "I want to learn SQL. How can I find the three best-selling products in a table of orders?",
          ),
        },
        {
          label: t("Make a study plan"),
          prompt: t(
            "I have 20 minutes a day to learn probability. Can we plan my first week?",
          ),
          request: "plan",
        },
      ]
    : finished && !data.total
      ? [plan, goal]
      : mode === "reorient"
        ? [goal, recap]
        : review
          ? [recap, practice]
          : finished
            ? [practice, plan]
            : [lesson, data?.next ? practice : data?.goal ? plan : goal];

  /** State one concrete next action even when no goal or teaching tool result exists. */
  function recommendation() {
    if (finished && !data.total)
      return t("All topics are skipped. Let’s revisit the plan.");
    if (mode === "reorient")
      return t("It’s been a while. Does this direction still fit?");
    if (review)
      return t("Let’s start with a quick recall question before moving on.");
    if (data?.next && !data.explained && last)
      return t("I’d suggest trying an example from “{{topic}}” next.", {
        topic: data.next,
      });
    if (data?.next)
      return t("Next, let’s work through “{{topic}}” with an example.", {
        topic: data.next,
      });
    if (finished)
      return t("Let’s try a problem to see what you can apply on your own.");
    if (data?.goal)
      return t("Let’s turn that goal into a plan, starting with one example.");
    if (last)
      return t(
        "Try changing one condition. Can you predict how the answer changes?",
      );
    if (section || note)
      return t(
        "Try explaining “{{topic}}” in your own words. Where do you get stuck?",
        { topic },
      );
    return t(
      "What would you like to be able to do after studying “{{topic}}”?",
      { topic },
    );
  }

  /** Match the composer's actual selection and avoid setup prompts during catalog loading. */
  function modelReminder() {
    if (model.connectionId && model.value)
      return welcome
        ? "By the way, you can switch models below. To add another provider, go to <connection>Models</connection>."
        : null;
    if (model.connectionsLoading || model.groups.some((group) => group.loading))
      return null;
    if (model.connectionsError)
      return "I couldn’t load your <connection>Models</connection>. Open the page to retry.";
    if (!model.groups.length)
      return "Oh, and before you ask, remember to choose a provider and save your API key in <connection>Models</connection>. Then come back here and we can get started.";
    return "Choose a model below before sending. If none are available, check <connection>Models</connection>.";
  }
  const reminder = modelReminder();
  return (
    <>
      {!query.isPending && (
        <aside className="swartz-greeting" aria-label="Swartz">
          <div className="swartz-voice">
            <img src="/logo.png" alt="" width={32} height={32} />
            Swartz
          </div>
          <div className="swartz-bubble" data-welcome={welcome || undefined}>
            {welcome ? (
              <>
                <p>{t("Hi, I’m Swartz.")}</p>
                <p>
                  {t(
                    "Have you ever asked an AI a dozen questions about the same subject? Each answer made sense, but when you tried to explain it to someone else, you found gaps between the pieces.",
                  )}
                </p>
                <p>
                  {t(
                    "That’s where I can help. We’ll start with one of your questions, trace how the ideas fit together, and make a study plan that covers what you might not have known to ask about.",
                  )}
                </p>
                <p>
                  <Trans
                    i18nKey="Use <notesLink>Notes</notesLink> to put ideas in your own words. In <bookLink>Textbook</bookLink>, you can organize this project’s conversations by topic. Today’s question and a follow-up a month later can end up in the same chapter."
                    components={{
                      notesLink: (
                        <Link
                          className="whitespace-nowrap"
                          href={notesHref()}
                          scroll={false}
                          onNavigate={onNavigate}
                        />
                      ),
                      bookLink: (
                        <Link
                          className="whitespace-nowrap"
                          href={textbookHref(project.id)}
                          scroll={false}
                          onNavigate={onNavigate}
                        />
                      ),
                    }}
                  />
                </p>
                <p>
                  {t(
                    "When you return, I’ll remind you where you left off and suggest what to study next.",
                  )}
                </p>
              </>
            ) : data ? (
              <>
                {data.goal && (
                  <p>
                    {t("Your learning goal was “{{goal}}”", {
                      goal: data.goal,
                    })}
                  </p>
                )}
                {mode === "reorient" && data.overview && data.total > 0 && (
                  <p>
                    {t("Your plan was “{{overview}}”", {
                      overview: data.overview,
                    })}
                  </p>
                )}
                {(data.total > 0 || last) && (
                  <p>
                    {data.explained > 0
                      ? t(
                          "We’ve covered {{explained}} of {{total}} topics in your plan.",
                          { explained: data.explained, total: data.total },
                        )
                      : data.total === 1
                        ? t("Your plan has one topic.")
                        : data.total > 1
                          ? t("Your plan has {{total}} topics.", {
                              total: data.total,
                            })
                          : null}{" "}
                    {last && (
                      <Trans
                        i18nKey="Last time you asked “<question/>”"
                        components={{
                          question: (
                            <Link
                              href={chatsHref(last.thread, project.id)}
                              scroll={false}
                              onNavigate={onNavigate}
                            >
                              {last.question || t("New chat")}
                            </Link>
                          ),
                        }}
                      />
                    )}
                  </p>
                )}
                <p>
                  {review &&
                    data.next &&
                    t("We could pick up with “{{topic}}”. ", {
                      topic: data.next,
                    })}
                  {recommendation()}
                </p>
              </>
            ) : (
              <p>
                {t("I couldn’t load your study progress.")}{" "}
                <Button
                  type="button"
                  variant="link"
                  onClick={() => void query.refetch()}
                >
                  {t("Retry")}
                </Button>
              </p>
            )}
            {(section || note) && (
              <p>
                {section && (
                  <Trans
                    i18nKey="Continue reading <chapter/>."
                    components={{
                      chapter: (
                        <Link
                          href={textbookHref(project.id, section.id, version)}
                          scroll={false}
                          onNavigate={(event) => {
                            event.preventDefault();
                            onSection(section.id);
                          }}
                        >
                          {section.number} {section.title}
                        </Link>
                      ),
                    }}
                  />
                )}
                {section && note && " "}
                {note && (
                  <Trans
                    i18nKey="Revisit your note <noteLink/>."
                    components={{
                      noteLink: (
                        <Link
                          href={noteHref(note.id)}
                          scroll={false}
                          onNavigate={(event) => {
                            event.preventDefault();
                            onNote(note);
                          }}
                        >
                          {note.title || t("Untitled note")}
                        </Link>
                      ),
                    }}
                  />
                )}
              </p>
            )}

            {reminder && (
              <p>
                <Trans
                  i18nKey={reminder}
                  components={{
                    connection: (
                      <Link
                        className="whitespace-nowrap"
                        href={settingsHref("connections")}
                        scroll={false}
                        onNavigate={onNavigate}
                      />
                    ),
                  }}
                />
              </p>
            )}
            {welcome && (
              <p>
                <strong>
                  {t("What would you like to understand from the ground up?")}
                </strong>
              </p>
            )}
          </div>
        </aside>
      )}
      {children}
      <div className="swartz-questions">
        {data &&
          suggestions.map((item) => (
            <Button
              key={item.label}
              type="button"
              variant="outline"
              disabled={busy}
              onClick={() => onSuggest(item)}
            >
              <span>{item.label}</span>
              <IconArrowUpRight aria-hidden="true" />
            </Button>
          ))}
      </div>
    </>
  );
}
