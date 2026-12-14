/** Verify stable addresses and provenance-based removal across support tabs. */
import assert from "node:assert/strict";
import test from "node:test";
import {
  chatsHref,
  notesHref,
  settingsHref,
  threadSubtree,
  workspaceLocation,
} from "./navigation.ts";
import type { Thread } from "../../lib/types.ts";

/** Build related conversations in a shared project with independent root identities. */
function branch(id: string, parent: string, root = "main"): Thread {
  return {
    id,
    title: id,
    rootThreadId: root,
    sourceThreadId: parent,
    sourceMessageId: "answer",
    selectedText: "passage",
    projectId: "project",
  };
}

test("a branch address resolves to that thread, not the root or the Notes page", () => {
  const url = new URL(chatsHref("child", "project"), "https://localhost");
  const location = workspaceLocation(url.pathname, url.searchParams);
  assert.equal(location.view, "chats");
  assert.equal(location.thread, "child");
  assert.equal(location.project, "project");
});

test("deleting a branch follows its source chain even when descendants appear first", () => {
  const threads = [
    branch("leaf", "nested"),
    branch("sibling", "main"),
    branch("nested", "child"),
    branch("child", "main"),
    branch("other", "second", "second"),
  ];
  assert.deepEqual(
    threadSubtree("child", threads),
    new Set(["child", "nested", "leaf"]),
  );
  assert.deepEqual(
    threadSubtree("main", [threads[0], threads[4]]),
    new Set(["main", "leaf"]),
  );
});

test("each private area has a direct URL and ignores identifiers from other areas", () => {
  assert.equal(chatsHref(null, "ungrouped"), "/chat/");
  assert.equal(notesHref(), "/notes/");
  assert.equal(settingsHref(), "/settings/");
  const notes = new URL(
    notesHref("class", "圆 & π", "lesson"),
    "https://localhost",
  );
  notes.searchParams.set("thread", "unrelated");
  const result = workspaceLocation(notes.pathname, notes.searchParams);
  assert.equal(result.view, "notes");
  assert.equal(result.query, "圆 & π");
  assert.equal(result.project, "class");
  assert.equal(result.note, "lesson");
  assert.equal(result.thread, null);
  const settings = new URL(settingsHref("connections"), notes);
  assert.equal(
    workspaceLocation(settings.pathname, settings.searchParams).settingsPage
      ?.id,
    "connections",
  );
  assert.equal(
    workspaceLocation("/settings", new URLSearchParams("section=missing"))
      .invalid,
    true,
  );
});
