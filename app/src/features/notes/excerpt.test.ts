/** Exercise answer identity, structured locations, draft freshness and write boundaries. */
import assert from "node:assert/strict";
import test from "node:test";
import type { Message, Note, Run } from "../../lib/types.ts";
import { answerQuestion, excerptText, markdownBlocks } from "./excerpt.ts";
import { NoteStore, notes } from "./note-store.ts";
import { confirmPlacement, previewPlacement } from "./placement.ts";

const saved: Note = {
  id: "first",
  title: "Database",
  projectId: "study",
  markdown: "## MVCC\n\nSnapshots 📖\n\n## Locks\n\nDetails",
  version: 1,
};
const source = {
  text: "Exact text",
  projectId: "study",
  connectionId: "connection",
  modelId: "model",
};

test("a retry uses the original question and leaves answer Markdown and selections intact", () => {
  const answer: Message = {
    id: "reply",
    kind: "assistant",
    seq: 3,
    text: "**Answer**",
    runId: "retry",
    canBranch: true,
    helpful: null,
  };
  const question = {
    ...answer,
    id: "question",
    kind: "user",
    text: "Line one\nLine two",
    seq: 1,
  };
  const runs: Run[] = [
    {
      id: "retry",
      threadId: "branch",
      userMessageId: "question",
      status: "succeeded",
      canRetry: false,
      partialOutput: [],
      revision: 1,
    },
  ];
  const original = answerQuestion(answer, runs, [
    question,
    { ...question, id: "other", text: "Other", seq: 2 },
    answer,
  ]);
  assert.equal(
    excerptText(answer.text, original),
    "> Line one\n> Line two\n\n**Answer**",
  );
  assert.equal(excerptText("  selected\nonly "), "  selected\nonly ");
});

test("headings in a fenced example, lists and tables stay inside their own blocks", () => {
  const source = [
    "# Real",
    "",
    "~~~md",
    "## Example",
    "",
    "more",
    "~~~",
    "",
    "- One",
    "- Two",
    "",
    "|a|b|",
    "|---|---|",
    "|1|2|",
    "",
  ].join("\n");
  const blocks = markdownBlocks(source);
  assert.equal(blocks.length, 4);
  assert.deepEqual(
    blocks.filter((block) => block.heading).map((block) => block.snippet),
    ["# Real"],
  );
  assert.equal(blocks.at(-1)?.end, source.length);
  assert.deepEqual(markdownBlocks(""), []);
});

test("one insertion preserves both sides and a stale preview can never be replayed", () => {
  const store = new NoteStore();
  store.seed(saved);
  const offset = markdownBlocks(saved.markdown)[1].end;
  const range = store.insert(saved, source.text, offset);
  const result = store.get(saved.id)!.note.markdown;
  assert.equal(
    result,
    "## MVCC\n\nSnapshots 📖\n\nExact text\n\n## Locks\n\nDetails",
  );
  assert.equal(result.slice(range.from, range.to), source.text);
  assert.equal(range.before, saved.markdown);
  assert.throws(() => store.insert(saved, source.text, offset), /changed/);
  assert.equal(store.get(saved.id)!.revision, 1);
  store.clear();
});

test("suggest and preview use the unsaved draft; a changed note or project requires a new choice", async (t) => {
  t.after(() => notes.clear());
  notes.seed(saved);
  notes.edit(saved.id, { markdown: "## Draft\n\nLocal text\n\n## Next" });
  let current = saved;
  const calls: string[] = [];
  t.mock.method(
    globalThis,
    "fetch",
    async (path: string, options: RequestInit) => {
      const input = options.body ? JSON.parse(String(options.body)) : undefined;
      calls.push(input?.step ?? path);
      if (input?.step === "note") {
        assert.deepEqual(input.drafts.first.headings, ["## Draft", "## Next"]);
        return Response.json({ noteId: saved.id });
      }
      if (input?.step === "position") {
        assert.deepEqual(input.blocks, ["## Draft", "Local text", "## Next"]);
        return Response.json({ index: 2 });
      }
      assert.equal(options.method, undefined);
      return Response.json(current);
    },
  );
  const preview = await previewPlacement(
    source,
    source.text,
    [{ ...saved, preview: "" }],
    "suggest",
    new AbortController().signal,
  );
  assert.deepEqual(calls, ["note", "/api/v1/notes/first", "position"]);
  assert.equal(notes.get(saved.id)!.revision, 1);
  notes.edit(saved.id, { markdown: "New local text" });
  await assert.rejects(
    confirmPlacement(preview, "study", source.text, ""),
    /changed/,
  );
  current = { ...saved, projectId: "another" };
  await assert.rejects(
    confirmPlacement(preview, "study", source.text, ""),
    /moved/,
  );
  assert.equal(notes.get(saved.id)!.note.markdown, "New local text");
});

test("new note preview is local and confirmation creates exactly one populated note", async (t) => {
  t.after(() => notes.clear());
  const create = t.mock.method(
    globalThis,
    "fetch",
    async (path: string, options: RequestInit) => {
      assert.equal(path, "/api/v1/notes");
      assert.equal(options.method, "POST");
      const input = JSON.parse(String(options.body));
      assert.deepEqual(input, {
        title: "Example",
        markdown: source.text,
        projectId: "study",
      });
      return Response.json({ ...saved, ...input });
    },
  );
  const preview = await previewPlacement(
    source,
    source.text,
    [],
    null,
    new AbortController().signal,
  );
  assert.equal(create.mock.callCount(), 0);
  const { range } = await confirmPlacement(
    preview,
    "study",
    source.text,
    "Example",
  );
  assert.equal(create.mock.callCount(), 1);
  assert.equal(range.before, "");
  assert.equal(notes.hasUnsaved(), false);
});
