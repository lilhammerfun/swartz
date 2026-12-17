"use client";
/** Inspect approved learning documents, select a topic, or start a new project conversation. */
import { translate } from "@/lib/i18n";
import { useTranslation } from "react-i18next";
import WorkspaceToolbar from "@/features/workspace/WorkspaceToolbar";
import { useState } from "react";
import Link from "next/link";
import { learningHref } from "@/features/workspace/navigation";
import { useQuery, useQueryClient, useMutation } from "@tanstack/react-query";
import {
  IconRoute,
  IconCheck,
  IconArrowLeft,
  IconMessageCircle,
  IconHistory,
} from "@tabler/icons-react";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/controls";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
} from "@/components/ui/empty";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { Input } from "@/components/ui/input";
import { RevisionStamp, savedAt } from "@/components/RevisionStamp";
import { useRead } from "./useRead";
import { api, errorText } from "@/lib/api";
import type { Project } from "@/lib/types";
import ModelPicker, {
  type ModelPickerProps,
} from "@/features/chat/ModelPicker";
import MessageText from "@/features/chat/MessageText";
import {
  outline,
  type Goal,
  type Learning,
  type Plan,
  type Revision,
  type Study,
} from "./types";

/** Projects share their model selection and conversation lifecycle with the workspace. */
type Props = {
  /** Current workspace project, never the ungrouped notebook. */
  project: Project;
  /** Use the same account and model as the project's new-chat composer. */
  model: ModelPickerProps;
  /** Return to the same project's chat or textbook without leaving the workspace. */
  back: { href: string; label: string };
  /** Prevent a second learning request while the first chat is being created. */
  creating: boolean;
  /** Submit an explicit learning request as a normal new chat. */
  onStart: (
    text: string,
    request: "goal" | "plan" | "continue",
    restoreVersion?: number,
  ) => void;
  /** Reveal an answer or its follow-up in the existing workspace. */
  onOpen: (thread: string, message?: string) => void;
};
/** An answer linked to a plan item and the follow-ups that grew from it. */
type Discussion = {
  /** Source conversation. */
  threadId: string;
  /** Answer to reveal in the source conversation. */
  messageId: string;
  /** Source chat title. */
  title: string;
  /** Direct follow-ups to the answer. */
  branches: { id: string; title: string }[];
};

/** Present estimates in rounded minutes without implying measured online time. */
function duration(minutes: number) {
  const total = Math.round(minutes);
  return total >= 60
    ? translate("{{hours}}h {{minutes}}m", {
        hours: Math.floor(total / 60),
        minutes: total % 60,
      })
    : translate("{{minutes}}m", { minutes: total });
}

/** Invalidate project reads after a user action, without rewriting any snapshot locally. */
function useChange() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ path, body }: { path: string; body?: unknown }) =>
      api(path, {
        method: body === undefined ? "POST" : "PUT",
        body: JSON.stringify(body),
      }),
    onSuccess: () => client.invalidateQueries({ queryKey: ["learning"] }),
  });
}

/** Open real answer anchors and child conversations, including other roots in this project. */
function Discussions({
  path,
  onOpen,
}: {
  path: string;
  onOpen: Props["onOpen"];
}) {
  const { t: tr } = useTranslation();

  const { data, error } = useRead<Discussion[]>(path);
  if (error) return <p role="alert">{errorText(error)}</p>;
  if (!data)
    return (
      <div
        role="status"
        aria-label={tr("Loading discussions…")}
        className="grid gap-2"
      >
        <Skeleton className="h-5 w-5/6" />
        <Skeleton className="h-5 w-2/3" />
      </div>
    );
  if (!data.length)
    return (
      <p className="text-muted-foreground">
        {tr("No linked discussions yet.")}
      </p>
    );
  return (
    <ul className="grid gap-2">
      {data.map((link, i) => (
        <li key={link.messageId}>
          <button
            className="text-left text-primary hover:underline"
            onClick={() => onOpen(link.threadId, link.messageId)}
          >
            {link.title}{" "}
            <span className="ml-1 text-xs text-muted-foreground">
              {tr("Answer")} {data.length - i}
            </span>
          </button>
          {link.branches.map((branch) => (
            <button
              key={branch.id}
              className="block pl-4 text-left text-primary hover:underline"
              onClick={() => onOpen(branch.id)}
            >
              ↳ {branch.title}
            </button>
          ))}
        </li>
      ))}
    </ul>
  );
}

/** Reuse the same outline for historical plans without attributing today's progress to old versions. */
function Tree({
  plan,
  current,
  base,
  study,
  onOpen,
}: {
  plan: Plan;
  current?: Learning;
  base: string;
  study?: Study;
  onOpen: Props["onOpen"];
}) {
  const { t: tr } = useTranslation();

  const [linked, setLinked] = useState("");
  const change = useChange();
  return (
    <div className="grid min-w-0 gap-3">
      {plan.overview && <MessageText>{plan.overview}</MessageText>}
      {outline(plan.nodes).map((node) => {
        const state = current?.states[node.id],
          focused = current?.focus === node.id;
        const stage =
          state &&
          {
            not_started: tr("Not started"),
            explaining: tr("Explaining"),
            explained: tr("Explained"),
          }[state.progress];
        return (
          <section
            key={node.id}
            className={`min-w-0 border-l-2 py-1 pl-3 ${focused ? "border-primary" : "border-border"}`}
            style={{ marginInlineStart: `min(${node.depth}rem, 25%)` }}
          >
            <h3 className="font-medium">
              <span className="mr-2 text-muted-foreground tabular-nums">
                {node.number}
              </span>
              {node.title}
            </h3>
            {state && (
              <div className="my-1 flex flex-wrap items-baseline gap-x-3 gap-y-1 text-xs text-muted-foreground">
                {focused && (
                  <strong className="text-primary">{tr("Current")}</strong>
                )}
                {state.skipped && <span>{tr("Skipped")}</span>}
                <span>{stage}</span>
                {study?.nodes[node.id] != null && (
                  <span>
                    {tr("Est.")} {duration(study.nodes[node.id])}
                  </span>
                )}
              </div>
            )}
            {node.markdown && <MessageText>{node.markdown}</MessageText>}
            {state && (
              <div className="mt-2 flex flex-wrap gap-1">
                {!state.skipped && (
                  <Button
                    size="xs"
                    variant={focused ? "tonal" : "outline"}
                    disabled={change.isPending}
                    onClick={() =>
                      change.mutate({
                        path: base + "/focus",
                        body: focused ? null : node.id,
                      })
                    }
                  >
                    {focused ? tr("Deselect") : tr("Make current")}
                  </Button>
                )}
                <Button
                  size="xs"
                  variant="ghost"
                  disabled={change.isPending}
                  onClick={() =>
                    change.mutate({
                      path: base + "/nodes/" + node.id + "/skipped",
                      body: !state.skipped,
                    })
                  }
                >
                  {state.skipped ? tr("Include again") : tr("Skip")}
                </Button>
                <Button
                  size="xs"
                  variant="ghost"
                  aria-expanded={linked === node.id}
                  onClick={() => setLinked(linked === node.id ? "" : node.id)}
                >
                  <IconMessageCircle /> {tr("Discussions")}
                </Button>
              </div>
            )}
            {linked === node.id && (
              <Discussions
                path={base + "/nodes/" + node.id + "/links"}
                onOpen={onOpen}
              />
            )}
          </section>
        );
      })}
      {change.error && <p role="alert">{errorText(change.error)}</p>}
    </div>
  );
}

/** Keep prior versions read-only. Restoration requests go back through a live Ask User preview. */
function History({
  base,
  kind,
  start,
  onOpen,
}: {
  base: string;
  kind: "goal" | "plan";
  start?: Props["onStart"];
  onOpen: Props["onOpen"];
}) {
  const { t: tr } = useTranslation();

  const path = base + "/" + kind + "/revisions";
  const list = useRead<{ items: Revision[] }>(path);
  const [choice, setChoice] = useState<number>();
  const latest = list.data?.items[0];
  const selected =
    list.data?.items.find((item) => item.version === choice) ?? latest;
  const version = selected?.version;
  const entry = useQuery({
    queryKey: ["learning", path, version],
    enabled: !!version,
    queryFn: ({ signal }) => api<Goal | Plan>(path + "/" + version, { signal }),
  });
  return (
    <div className="grid min-w-0 gap-4">
      {list.isPending && <Skeleton className="h-8 w-full" />}
      {list.error && <p role="alert">{errorText(list.error)}</p>}
      {list.data && (
        <ol
          className="max-h-48 min-w-0 overflow-y-auto overscroll-contain border-y py-1"
          aria-label={tr("Saved revisions")}
        >
          {list.data.items.map((entry) => (
            <li key={entry.version}>
              <Button
                variant={entry.version === version ? "tonal" : "ghost"}
                className="h-auto w-full justify-between gap-3 py-2 whitespace-normal"
                aria-pressed={entry.version === version}
                onClick={() => setChoice(entry.version)}
              >
                <RevisionStamp
                  createdAt={entry.createdAt}
                  current={entry === latest}
                />
                {entry.version === version && (
                  <IconCheck className="text-primary" aria-hidden="true" />
                )}
              </Button>
            </li>
          ))}
        </ol>
      )}
      {entry.data && selected && selected !== latest && (
        <Button
          className="h-auto justify-self-start whitespace-normal"
          disabled={!start}
          onClick={() =>
            start?.(
              tr(
                "Show me the learning {{kind}} saved on {{time}} for approval before restoring it.",
                { kind: tr(kind), time: savedAt(selected.createdAt) },
              ),
              kind,
              selected.version,
            )
          }
        >
          {tr("Review before restoring")}
        </Button>
      )}
      {entry.isLoading && <Skeleton className="h-20 w-full" />}
      {entry.error && <p role="alert">{errorText(entry.error)}</p>}
      {entry.data &&
        ("markdown" in entry.data ? (
          <MessageText>{entry.data.markdown}</MessageText>
        ) : (
          <Tree plan={entry.data} base={base} onOpen={onOpen} />
        ))}
    </div>
  );
}

/** A pause preserves focus and only a new conversation turn resumes the estimate. */
export function StudySettings({ base }: { base: string }) {
  const { t: tr } = useTranslation();

  const change = useChange();
  const query = useRead<Study>(base + "/study");
  if (query.isPending) return <Skeleton className="h-48 w-full" />;
  if (query.error)
    return (
      <div role="alert">
        {errorText(query.error)}{" "}
        <Button onClick={() => void query.refetch()}>{tr("Retry")}</Button>
      </div>
    );
  const study = query.data;
  return (
    <section className="grid min-w-0 gap-4">
      <div className="flex flex-wrap items-baseline justify-between gap-1">
        <span className="text-muted-foreground">
          {tr("Estimated study time")}
        </span>
        <span className="inline-flex items-baseline gap-2">
          <strong className="font-medium tabular-nums">
            {duration(study.minutes)}
          </strong>
          <span className="text-xs text-muted-foreground">
            {study.active ? tr("Active") : tr("Paused")}
          </span>
        </span>
      </div>
      <form
        className="grid gap-3"
        key={JSON.stringify(study.settings)}
        onSubmit={(event) => {
          event.preventDefault();
          const values = new FormData(event.currentTarget);
          change.mutate({
            path: base + "/study",
            body: {
              dailyMinutes: Number(values.get("minutes")),
              pauseDays: Number(values.get("days")),
            },
          });
        }}
      >
        <div className="grid grid-cols-2 items-end gap-3">
          <label className="grid gap-1.5">
            {tr("Daily minutes")}
            <Input
              name="minutes"
              type="number"
              min={1}
              required
              defaultValue={study.settings.dailyMinutes}
            />
          </label>
          <label className="grid gap-1.5">
            {tr("Pause after (days)")}
            <Input
              name="days"
              type="number"
              min={1}
              required
              defaultValue={study.settings.pauseDays}
            />
          </label>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button disabled={change.isPending}>{tr("Save settings")}</Button>
          {study.active && (
            <Button
              variant="ghost"
              type="button"
              disabled={change.isPending}
              onClick={() => change.mutate({ path: base + "/study/pause" })}
            >
              {tr("Pause until next message")}
            </Button>
          )}
        </div>
        {change.error && <p role="alert">{errorText(change.error)}</p>}
        {change.isSuccess && <span role="status">{tr("Updated")}</span>}
      </form>
      <details className="text-muted-foreground">
        <summary className="cursor-pointer">
          {tr("How time is estimated")}
        </summary>
        <p className="mt-2 leading-relaxed">
          {tr(
            "Each UTC day’s minutes are split between topics by how long each was selected. Long gaps after your last chat are excluded. This estimate doesn’t measure online time or mastery.",
          )}
        </p>
      </details>
    </section>
  );
}

/** Use the same icon-only project destination in both workspace toolbars. */
export function LearningLink({ projectId }: { projectId: string }) {
  const { t: tr } = useTranslation();

  return (
    <IconButton
      asChild
      type={undefined}
      label={tr("Learning plan")}
      side="bottom"
    >
      <Link href={learningHref(projectId)} scroll={false}>
        <IconRoute aria-hidden="true" />
      </Link>
    </IconButton>
  );
}

/** Keep revision instructions local until the learner explicitly sends them for a draft. */
function RevisionRequest({
  kind,
  start,
  creating,
}: {
  kind: "plan" | "goal";
  start?: Props["onStart"];
  creating: boolean;
}) {
  const { t: tr } = useTranslation();
  const [draft, setDraft] = useState<string>();
  if (draft === undefined) {
    return (
      <Button variant="outline" disabled={!start} onClick={() => setDraft("")}>
        {kind === "plan" ? tr("Adjust plan") : tr("Adjust goal")}
      </Button>
    );
  }
  const changes = draft.trim();
  return (
    <form
      className="grid w-full min-w-0 gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        if (!changes || !start) return;
        start(
          tr(
            "Please revise my {{kind}} based on these changes and show me a draft for approval.\n\n{{changes}}",
            { kind: tr(kind), changes },
          ),
          kind,
        );
      }}
    >
      <label className="grid gap-2 text-sm">
        {kind === "plan"
          ? tr("What would you change in the plan?")
          : tr("What would you change about your goal?")}
        <Textarea
          autoFocus
          value={draft}
          disabled={creating}
          onChange={(event) => setDraft(event.target.value)}
        />
      </label>
      <div className="flex justify-end gap-2">
        <Button
          type="button"
          variant="ghost"
          disabled={creating}
          onClick={() => setDraft(undefined)}
        >
          {tr("Cancel")}
        </Button>
        <Button type="submit" disabled={!start || !changes}>
          {tr("Send message")}
        </Button>
      </div>
    </form>
  );
}

/** Keep the plan readable alongside its goal and progress. Only
 * explicit chat actions create a conversation or send a learning request. */
export default function LearningPage({
  project,
  back,
  model,
  creating,
  onStart,
  onOpen,
}: Props) {
  const { t: tr } = useTranslation();

  const base = "/projects/" + project.id;
  const learning = useRead<Learning>(base + "/learning");
  const { data } = learning;
  const study = useRead<Study>(base + "/study");
  const [history, setHistory] = useState<"goal" | "plan">();
  const tools = model.groups
    .find((g) => g.connection.id === model.connectionId)
    ?.models.find((m) => m.id === model.value)?.tools;
  const start = tools && !creating ? onStart : undefined;

  /** Creation can start with the project background and ask for missing information. */
  function create(kind: "plan" | "goal") {
    start?.(
      tr(
        "Help me create my {{kind}} for “{{project}}”. Use the project background and our discussions. Ask only for missing information, then show the full draft for my approval.",
        { kind: tr(kind), project: project.title },
      ),
      kind,
    );
  }

  const resume = (
    <Button
      variant="default"
      disabled={!start}
      onClick={() =>
        start?.(
          tr(
            "Start or continue my learning using my current item, what we have covered and my goal. Exclude skipped items. If no item is selected, suggest a next step and leave the selection to me.",
          ),
          "continue",
        )
      }
    >
      <IconMessageCircle aria-hidden="true" />
      {tr("Continue learning")}
    </Button>
  );

  return (
    <div className="primary-pane @container">
      <WorkspaceToolbar>
        <IconButton asChild type={undefined} label={back.label} side="bottom">
          <Link href={back.href} scroll={false}>
            <IconArrowLeft aria-hidden="true" />
          </Link>
        </IconButton>
        <h1 className="truncate text-base">{tr("Learning plan")}</h1>
        <ModelPicker {...model} disabled={creating || model.disabled} />
      </WorkspaceToolbar>
      <div
        className="min-h-0 flex-1 overflow-auto overscroll-contain text-sm wrap-anywhere"
        key={history ?? "current"}
      >
        <div className="mx-auto grid max-w-[1120px] gap-5 p-4 pb-14 @[520px]:p-6">
          {!tools && !model.connectionsLoading && (
            <p className="text-muted-foreground">
              {tr("Choose a model with tools to start a learning chat.")}
            </p>
          )}
          {history ? (
            <section className="mx-auto grid w-full min-w-0 max-w-[var(--reading-width)] gap-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-lg">
                  {history === "plan" ? tr("Plan history") : tr("Goal history")}
                </h2>
                <Button variant="ghost" onClick={() => setHistory(undefined)}>
                  <IconArrowLeft /> {tr("Back to current")}
                </Button>
              </div>
              <History
                base={base}
                kind={history}
                start={start}
                onOpen={onOpen}
              />
            </section>
          ) : (
            <div className="grid min-w-0 items-start gap-6 @[680px]:grid-cols-[minmax(0,1fr)_minmax(272px,30%)] @[960px]:gap-10">
              <section className="grid min-w-0 gap-5" aria-label={tr("Plan")}>
                {learning.isPending && <Skeleton className="h-64 w-full" />}
                {learning.error && (
                  <div role="alert" className="flex items-center gap-3">
                    {errorText(learning.error)}
                    <Button onClick={() => void learning.refetch()}>
                      {tr("Retry")}
                    </Button>
                  </div>
                )}
                {data &&
                  (data.plan ? (
                    <>
                      <div className="flex flex-wrap items-center gap-2">
                        <div className="flex grow items-center justify-between gap-2">
                          <h2 className="text-lg">{tr("Outline")}</h2>
                          <IconButton
                            label={tr("Plan history")}
                            onClick={() => setHistory("plan")}
                          >
                            <IconHistory />
                          </IconButton>
                        </div>
                        {resume}
                        <RevisionRequest
                          kind="plan"
                          start={start}
                          creating={creating}
                        />
                      </div>
                      <Tree
                        key={data.planVersion}
                        plan={data.plan}
                        current={data}
                        base={base}
                        study={study.data}
                        onOpen={onOpen}
                      />
                    </>
                  ) : (
                    <Empty className="gap-4 bg-muted px-4 py-10 md:px-6">
                      <EmptyHeader>
                        <IconRoute
                          className="mb-2 size-8 text-primary"
                          aria-hidden="true"
                        />
                        <EmptyTitle>{tr("No plan yet")}</EmptyTitle>
                        <EmptyDescription>
                          {tr("Review the draft before saving your plan.")}
                        </EmptyDescription>
                      </EmptyHeader>
                      <Button disabled={!start} onClick={() => create("plan")}>
                        {tr("Create learning plan")}
                      </Button>
                    </Empty>
                  ))}
              </section>
              <aside className="grid min-w-0 gap-6 border-t pt-5 @[680px]:border-t-0 @[680px]:border-l @[680px]:pt-0 @[680px]:pl-6">
                {learning.isPending && <Skeleton className="h-24 w-full" />}
                {data && (
                  <section
                    aria-label={tr("Learning goal")}
                    className="grid min-w-0 justify-items-start gap-3"
                  >
                    <div className="flex w-full items-center justify-between gap-2">
                      <h2 className="text-lg">{tr("Learning goal")}</h2>
                      {data.goal && (
                        <IconButton
                          label={tr("Goal history")}
                          onClick={() => setHistory("goal")}
                        >
                          <IconHistory />
                        </IconButton>
                      )}
                    </div>
                    {data.goal ? (
                      <MessageText>{data.goal.markdown}</MessageText>
                    ) : (
                      <p className="leading-relaxed text-muted-foreground">
                        {tr("What do you want to be able to do?")}
                      </p>
                    )}
                    {data.goal ? (
                      <RevisionRequest
                        kind="goal"
                        start={start}
                        creating={creating}
                      />
                    ) : (
                      <Button
                        variant="outline"
                        disabled={!start}
                        onClick={() => create("goal")}
                      >
                        {tr("Set learning goal")}
                      </Button>
                    )}
                  </section>
                )}
                {study.isPending && <Skeleton className="h-48 w-full" />}
                {study.error && (
                  <div role="alert" className="grid gap-2">
                    {errorText(study.error)}
                    <Button onClick={() => void study.refetch()}>
                      {tr("Retry")}
                    </Button>
                  </div>
                )}
              </aside>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
