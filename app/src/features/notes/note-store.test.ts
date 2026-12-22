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
  projectId: "first",
  version: 1,
};
test("renaming keeps the authored heading and the latest unsaved body intact", async () => {
  const store = new NoteStore(async (note) => {
    assert.equal(note.markdown, "# Authored heading\n\nDraft");
    return { ...note, version: note.version + 1 };
  }, 60_000);
  store.seed(initial);
  store.edit(initial.id, { markdown: "# Authored heading\n\nDraft" });
  const renaming = store.flush(initial.id, { title: "File name" });
  assert.equal(store.get(initial.id)?.note.title, initial.title);
  await renaming;
  assert.equal(store.get(initial.id)?.note.title, "File name");
  assert.equal(
    store.get(initial.id)?.note.markdown,
    "# Authored heading\n\nDraft",
  );
  assert.equal(store.hasUnsaved(), false);
  store.clear();
});

test("inline title and body edits share a revision even when a previous save is in flight", async () => {
  const writes: Note[] = [];
  const store = new NoteStore(async (note) => {
    writes.push(note);
    return { ...note, version: note.version + 1 };
  }, 60_000);
  store.seed(initial);
  store.edit(initial.id, { markdown: "First paragraph" });
  const first = store.flush(initial.id);
  store.edit(initial.id, { title: "Working title" });
  store.edit(initial.id, { markdown: "Revised paragraph" });
  await first;
  assert.equal(store.get(initial.id)?.note.title, "Working title");
  await store.flush(initial.id);
  assert.deepEqual(writes, [
    { ...initial, markdown: "First paragraph" },
    {
      ...initial,
      title: "Working title",
      markdown: "Revised paragraph",
      version: 2,
    },
  ]);
  assert.equal(store.hasUnsaved(), false);
  store.clear();
});

test("a rejected rename cannot leak into the next body autosave", async () => {
  const store = new NoteStore(async (note) => {
    if (note.title !== initial.title) throw new Error("rename failed");
    return { ...note, version: note.version + 1 };
  }, 60_000);
  store.seed(initial);
  await assert.rejects(
    store.flush(initial.id, { title: "Rejected" }),
    /rename failed/,
  );
  store.edit(initial.id, { markdown: "Edited" });
  await store.flush(initial.id);
  assert.deepEqual(store.get(initial.id)?.note, {
    ...initial,
    version: 2,
    markdown: "Edited",
  });
  store.clear();
});

test("a move saves the draft once and applies the confirmed project to later typing", async () => {
  const writes: Note[] = [];
  const store = new NoteStore(async (note) => {
    writes.push(note);
    return { ...note, version: note.version + 1 };
  }, 60_000);
  store.seed(initial);
  store.edit(initial.id, { markdown: "draft" });
  const moving = store.flush(initial.id, { projectId: "next" });
  assert.equal(store.get(initial.id)?.note.projectId, "first");
  store.edit(initial.id, { markdown: "typed while moving" });
  await moving;
  await store.flush(initial.id);
  await store.flush(initial.id, { projectId: "third" });
  assert.deepEqual(writes, [
    { ...initial, projectId: "next", markdown: "draft" },
    {
      ...initial,
      projectId: "next",
      markdown: "typed while moving",
      version: 2,
    },
    {
      ...initial,
      projectId: "third",
      markdown: "typed while moving",
      version: 3,
    },
  ]);
  assert.equal(store.get(initial.id)?.note.projectId, "third");
  assert.equal(store.hasUnsaved(), false);
  store.clear();
});

test("a failed move keeps the draft in its original project and never replays on autosave", async () => {
  const writes: Note[] = [];
  const store = new NoteStore(async (note) => {
    writes.push(note);
    if (note.projectId === "gone") throw new ApiError("not_found", 404);
    return { ...note, version: note.version + 1 };
  }, 60_000);
  store.seed(initial);
  store.edit(initial.id, { markdown: "keep" });
  await assert.rejects(
    store.flush(initial.id, { projectId: "gone" }),
    /not_found/,
  );
  assert.equal(store.get(initial.id)?.note.projectId, "first");
  assert.equal(store.hasUnsaved(), true);
  await store.flush(initial.id);
  assert.deepEqual(writes[1], { ...initial, markdown: "keep" });
  store.clear();
});

test("a stale move cannot overwrite a newer note or hide a version conflict", async () => {
  const store = new NoteStore(async () => {
    throw new ApiError("version_conflict", 409);
  });
  store.seed(initial);
  await assert.rejects(
    store.flush(initial.id, { projectId: "next" }),
    /version_conflict/,
  );
  assert.equal(store.get(initial.id)?.status, "conflict");
  assert.deepEqual(store.get(initial.id)?.note, initial);
  await assert.rejects(
    store.flush(initial.id, { projectId: "next" }),
    /Resolve/,
  );
  store.clear();
});

test("deleting a project discards pending drafts for its notes without touching other projects", async () => {
  const saved: Note[] = [];
  const store = new NoteStore(async (note) => {
    saved.push(note);
    return { ...note, version: note.version + 1 };
  }, 5);
  store.seed({ ...initial, projectId: "first" });
  store.seed({ ...initial, id: "other", projectId: "second" });
  store.edit("note", { markdown: "in progress" });
  store.removeProject("first");
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(store.get("note"), undefined);
  assert.deepEqual(saved, []);
  assert.equal(store.get("other")?.note.projectId, "second");
  assert.equal(store.hasUnsaved(), false);
  store.clear();
});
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
  const range = store.insert(
    store.get("note")!.note,
    "## Selected answer\n\nExplanation",
  );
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
  store.insert(store.get("note")!.note, "answer");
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
  store.insert(store.get("note")!.note, "excerpt");
  await store.flush("note");
  assert.equal(calls, 1);
  assert.equal(store.get("note")?.status, "conflict");
  assert.equal(store.get("note")?.note.markdown, "mine\n\nexcerpt");
  store.clear();
});
