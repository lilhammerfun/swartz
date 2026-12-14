"use client";
/** Inspect approved learning documents, select a topic, or start a new project conversation. */
import { useState } from "react";
import { useQuery, useQueryClient, useMutation } from "@tanstack/react-query";
import { IconRoute, IconMessageCircle, IconHistory } from "@tabler/icons-react";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/controls";
import { Input } from "@/components/ui/input";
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

type Props = {
  /** Current workspace project, never the ungrouped notebook. */
  project: Project;
  /** Use the same account and model as the project's new-chat composer. */
  model: ModelPickerProps;
  /** Submit an explicit learning request as a normal new chat. */
  onStart: (text: string, request: "goal" | "plan" | "continue") => void;
  /** Reveal an answer or its follow-up in the existing workspace. */
  onOpen: (thread: string, message?: string) => void;
};
type Link = {
  threadId: string;
  messageId: string;
  title: string;
  branches: { id: string; title: string }[];
};

/** Present estimates in rounded minutes without implying measured online time. */
function duration(minutes: number) {
  const total = Math.round(minutes);
  return total >= 60
    ? `${Math.floor(total / 60)}h ${total % 60}m`
    : `${total}m`;
}

/** Keep document history, current facts and estimates fresh on every opening. */
function useRead<T>(path: string) {
  return useQuery({
    queryKey: ["learning", path],
    queryFn: ({ signal }) => api<T>(path, { signal }),
    staleTime: 0,
  });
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
  const { data, error } = useRead<Link[]>(path);
  if (error) return <p role="alert">{errorText(error)}</p>;
  if (!data) return <p>Loading discussions…</p>;
  if (!data.length)
    return <p className="text-muted-foreground">No linked discussions yet.</p>;
  return (
    <ul className="grid gap-2">
      {data.map((link, i) => (
        <li key={link.messageId}>
          <button
            className="text-left text-primary hover:underline"
            onClick={() => onOpen(link.threadId, link.messageId)}
          >
            {link.title} · Answer {data.length - i}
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
            not_started: "Not started",
            explaining: "Explaining",
            explained: "Explained",
          }[state.progress];
        return (
          <section
            key={node.id}
            className={`min-w-0 border-l-2 py-1 pl-3 ${focused ? "border-primary" : "border-border"}`}
            style={{ marginInlineStart: `min(${node.depth}rem, 25%)` }}
          >
            <h4 className="font-medium">
              <span className="mr-2 text-muted-foreground tabular-nums">
                {node.number}
              </span>
              {node.title}
            </h4>
            {state && (
              <div className="my-1 text-xs text-muted-foreground">
                {focused && (
                  <strong className="text-primary">Current · </strong>
                )}
                {state.skipped && "Skipped · "}
                {stage}
                {study?.nodes[node.id] != null &&
                  ` · Est. ${duration(study.nodes[node.id])}`}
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
                    {focused ? "Deselect" : "Make current"}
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
                  {state.skipped ? "Include again" : "Skip"}
                </Button>
                <Button
                  size="xs"
                  variant="ghost"
                  aria-expanded={linked === node.id}
                  onClick={() => setLinked(linked === node.id ? "" : node.id)}
                >
                  <IconMessageCircle /> Discussions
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
  const path = base + "/" + kind + "/revisions";
  const list = useRead<{ items: Revision[] }>(path);
  const [version, setVersion] = useState<number>();
  const entry = useQuery({
    queryKey: ["learning", path, version],
    enabled: !!version,
    queryFn: ({ signal }) => api<Goal | Plan>(path + "/" + version, { signal }),
  });
  return (
    <div className="grid gap-3">
      {list.error && <p role="alert">{errorText(list.error)}</p>}
      {list.data && (
        <label>
          Saved versions
          <select
            className="rounded-md border bg-background p-2"
            value={version ?? ""}
            onChange={(e) => setVersion(Number(e.target.value))}
          >
            <option value="">Choose a version</option>
            {list.data.items.map((v, i) => (
              <option key={v.version} value={v.version}>
                v{v.version} · {new Date(v.createdAt).toLocaleString()}
                {i === 0 ? " (current)" : ""}
              </option>
            ))}
          </select>
        </label>
      )}
      {entry.error && <p role="alert">{errorText(entry.error)}</p>}
      {entry.data &&
        ("markdown" in entry.data ? (
          <MessageText>{entry.data.markdown}</MessageText>
        ) : (
          <Tree plan={entry.data} base={base} onOpen={onOpen} />
        ))}
      {entry.data && version !== list.data?.items[0]?.version && (
        <Button
          disabled={!start}
          onClick={() =>
            start?.(
              `Show me the exact saved ${kind} v${version} for approval before restoring it as a new version.`,
              kind,
            )
          }
        >
          Review restoration in new chat
        </Button>
      )}
    </div>
  );
}

/** A pause preserves focus and only a new conversation turn resumes the estimate. */
function StudySettings({ base, study }: { base: string; study: Study }) {
  const change = useChange();
  return (
    <details className="border-t pt-3">
      <summary className="cursor-pointer font-medium">
        Estimated study · {duration(study.minutes)} ·{" "}
        {study.active ? "Active" : "Paused"}
      </summary>
      <p className="my-2 text-muted-foreground">
        Each UTC learning day shares one budget across current items by time
        selected. Long gaps are excluded after your last conversation day. This
        estimate does not measure online time or mastery.
      </p>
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
        <div className="grid grid-cols-2 gap-3">
          <label>
            Daily minutes
            <Input
              name="minutes"
              type="number"
              min={1}
              required
              defaultValue={study.settings.dailyMinutes}
            />
          </label>
          <label>
            Pause after (days)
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
          <Button disabled={change.isPending}>Save settings</Button>
          {study.active && (
            <Button
              type="button"
              disabled={change.isPending}
              onClick={() => change.mutate({ path: base + "/study/pause" })}
            >
              Pause until next message
            </Button>
          )}
        </div>
        {change.error && <p role="alert">{errorText(change.error)}</p>}
        {change.isSuccess && <span role="status">Updated</span>}
      </form>
    </details>
  );
}

/** Load only when opened. All chat actions run through the ordinary new-thread flow. */
function Reader({
  project,
  model,
  onStart,
  onOpen,
  close,
}: Props & { close: () => void }) {
  const base = "/projects/" + project.id;
  const { data, error } = useRead<Learning>(base + "/learning");
  const study = useRead<Study>(base + "/study");
  const [history, setHistory] = useState<"goal" | "plan">();
  const tools = model.groups
    .find((g) => g.connection.id === model.connectionId)
    ?.models.find((m) => m.id === model.value)?.tools;
  const start: Props["onStart"] | undefined = tools
    ? (text, request) => {
        close();
        onStart(text, request);
      }
    : undefined;
  const open: Props["onOpen"] = (thread, message) => {
    close();
    onOpen(thread, message);
  };
  return (
    <Dialog
      title={project.title + " · Learning"}
      onClose={close}
      className="!w-[min(44rem,calc(100vw-2rem))] !max-w-none"
    >
      <div className="grid min-w-0 gap-4 text-sm wrap-anywhere">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <ModelPicker {...model} />
          {history ? (
            <Button onClick={() => setHistory(undefined)}>
              Back to current
            </Button>
          ) : (
            <Button
              variant="default"
              disabled={!start}
              onClick={() =>
                start?.(
                  "Start or continue my learning using my current item, what we have covered and my goal. Exclude skipped items. If no item is selected, suggest a next step and leave the selection to me.",
                  "continue",
                )
              }
            >
              Continue in new chat
            </Button>
          )}
        </div>
        {!tools && (
          <p className="text-muted-foreground">
            Choose a model with tools to discuss or restore learning documents.
          </p>
        )}
        {error && <p role="alert">{errorText(error)}</p>}
        {history ? (
          <History
            key={history}
            base={base}
            kind={history}
            start={start}
            onOpen={open}
          />
        ) : (
          data && (
            <>
              {(["goal", "plan"] as const).map((kind) => {
                const version =
                  kind === "goal" ? data.goal?.version : data.planVersion;
                return (
                  <section
                    className="grid min-w-0 gap-2 border-t pt-3"
                    key={kind}
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="mr-auto font-semibold capitalize">
                        {kind}{" "}
                        {version && (
                          <span className="font-normal text-muted-foreground">
                            v{version}
                          </span>
                        )}
                      </h3>
                      {version && (
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => setHistory(kind)}
                        >
                          <IconHistory />
                          History
                        </Button>
                      )}
                      <Button
                        size="sm"
                        disabled={!start}
                        onClick={() =>
                          start?.(
                            `Help me ${version ? "revise" : "create"} my learning ${kind} for “${project.title}”. Use the project background and our discussions. Ask only for missing information, then show the full draft for my approval.`,
                            kind,
                          )
                        }
                      >
                        {version ? "Discuss changes" : "Create"} in chat
                      </Button>
                    </div>
                    {!version ? (
                      <p className="text-muted-foreground">
                        No {kind} yet. You can keep chatting without one.
                      </p>
                    ) : kind === "goal" && data.goal ? (
                      <MessageText>{data.goal.markdown}</MessageText>
                    ) : (
                      data.plan && (
                        <Tree
                          plan={data.plan}
                          current={data}
                          base={base}
                          study={study.data}
                          onOpen={open}
                        />
                      )
                    )}
                  </section>
                );
              })}
              {study.error && <p role="alert">{errorText(study.error)}</p>}
              {study.data && <StudySettings base={base} study={study.data} />}
            </>
          )
        )}
      </div>
    </Dialog>
  );
}

/** Keep the learning reader available from both new and existing project chats. */
export default function LearningDialog(props: Props) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button
        variant="ghost"
        aria-label="Project learning"
        title="Project learning"
        onClick={() => setOpen(true)}
      >
        <IconRoute />
        <span className="hidden sm:inline">Learning</span>
      </Button>
      {open && <Reader {...props} close={() => setOpen(false)} />}
    </>
  );
}
