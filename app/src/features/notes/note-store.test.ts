/** Verify serialized autosave, draft retention and conflict behavior independently of tab rendering. */
import test from "node:test";
import assert from "node:assert/strict";
import { NoteStore } from "./note-store.ts";
import { ApiError } from "../../lib/api.ts";
import type { Note } from "../../lib/types.ts";
const initial: Note = {
  id: "note",
  title: "Notes",
  markdown: "old",
  folderId: null,
  version: 1,
};
test("typing during save preserves new text and uses the returned version", async () => {
  let resolve!: (note: Note) => void;
  const requests: Note[] = [];
  const store = new NoteStore((note) => {
    requests.push(note);
    return new Promise((r) => {
      resolve = r;
    });
  }, 60_000);
  store.seed(initial);
  store.edit("note", { markdown: "first" });
  const first = store.flush("note");
  store.edit("note", { markdown: "second" });
  await store.flush("note");
  assert.equal(requests.length, 1);
  resolve({ ...requests[0], version: 2 });
  await first;
  assert.equal(store.get("note")?.note.markdown, "second");
  assert.equal(store.get("note")?.status, "pending");
  const second = store.flush("note");
  assert.equal(requests[1].version, 2);
  resolve({ ...requests[1], version: 3 });
  await second;
  assert.equal(store.get("note")?.status, "saved");
  store.clear();
});
test("a conflict retains text and does not automatically overwrite a newer server version", async () => {
  let calls = 0;
  const store = new NoteStore(async () => {
    calls++;
    throw new ApiError("version_conflict", 409);
  }, 60_000);
  store.seed(initial);
  store.edit("note", { markdown: "keep my writing" });
  await store.flush("note");
  store.seed({ ...initial, markdown: "server", version: 2 });
  await store.flush("note");
  assert.equal(calls, 1);
  assert.equal(store.get("note")?.note.markdown, "keep my writing");
  assert.equal(store.get("note")?.status, "conflict");
  store.clear();
});
test("removing a deleted note while save is pending cannot restore the draft", async () => {
  let resolve!: (note: Note) => void;
  const store = new NoteStore(
    () =>
      new Promise((r) => {
        resolve = r;
      }),
    60_000,
  );
  store.seed(initial);
  store.edit("note", { markdown: "in flight" });
  const saving = store.flush("note");
  store.remove("note");
  resolve({ ...initial, version: 2 });
  await saving;
  assert.equal(store.get("note"), undefined);
  store.clear();
});
test("unsubscribing the closed editor does not discard or cancel autosave", async () => {
  let calls = 0;
  const store = new NoteStore(async (note) => {
    calls++;
    return { ...note, version: 2 };
  }, 5);
  store.seed(initial);
  const unsubscribe = store.subscribe(() => {});
  store.edit("note", { markdown: "after close" });
  unsubscribe();
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(calls, 1);
  assert.equal(store.get("note")?.status, "saved");
  store.clear();
});

test("excerpt append uses the current unsaved draft and retry saves it only once", async () => {
  const requests: Note[] = [];
  const store = new NoteStore(async (note) => {
    requests.push(note);
    if (requests.length === 1) throw new Error("offline");
    return { ...note, version: 2 };
  }, 60_000);
  store.seed(initial);
  store.edit("note", { markdown: "my unsaved writing" });
  store.seed({ ...initial, markdown: "stale read" });
  const range = store.append("note", "## Selected answer\n\nExplanation");
  const expected = "my unsaved writing\n\n## Selected answer\n\nExplanation";
  assert.equal(store.get("note")?.note.markdown, expected);
  assert.equal(
    expected.slice(range.from, range.to),
    "## Selected answer\n\nExplanation",
  );
  await store.flush("note");
  assert.equal(store.get("note")?.status, "error");
  await store.flush("note");
  assert.deepEqual(
    requests.map((note) => note.markdown),
    [expected, expected],
  );
  assert.equal(store.get("note")?.status, "saved");
  store.clear();
});

test("append during an in-flight save survives and uses the new server version", async () => {
  let resolve!: (note: Note) => void;
  const requests: Note[] = [];
  const store = new NoteStore((note) => {
    requests.push(note);
    return new Promise((done) => {
      resolve = done;
    });
  }, 60_000);
  store.seed(initial);
  store.edit("note", { markdown: "draft" });
  const saving = store.flush("note");
  store.append("note", "answer");
  resolve({ ...requests[0], version: 2 });
  await saving;
  const next = store.flush("note");
  assert.equal(requests[1].markdown, "draft\n\nanswer");
  assert.equal(requests[1].version, 2);
  resolve({ ...requests[1], version: 3 });
  await next;
  store.clear();
});

test("appending to a conflicted draft retains the conflict instead of overwriting the server", async () => {
  let calls = 0;
  const store = new NoteStore(async () => {
    calls++;
    throw new ApiError("version_conflict", 409);
  }, 60_000);
  store.seed(initial);
  store.edit("note", { markdown: "mine" });
  await store.flush("note");
  store.append("note", "excerpt");
  await store.flush("note");
  assert.equal(calls, 1);
  assert.equal(store.get("note")?.status, "conflict");
  assert.equal(store.get("note")?.note.markdown, "mine\n\nexcerpt");
  store.clear();
});
