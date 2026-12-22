/** Verify stable addresses and provenance-based removal across support tabs. */
import assert from "node:assert/strict";
import test from "node:test";
import {
  recentlyOpened,
  chatsHref,
  newChatHref,
  notesHref,
  textbookHref,
  settingsHref,
  settingsNavigation,
  settingsPages,
  projectSettingsHref,
  projectSettingsPages,
  threadSubtree,
  workspaceLocation,
  workspaceReturnHref,
  supportHref,
} from "./navigation.ts";
import type { Thread } from "../../lib/types.ts";

const projectId = "3096aa22-3467-4c81-8915-f6436ce9939c";
const threadId = "46c61046-b7ce-4e94-ad57-8165d4c6dafa";
const noteId = "f94b2358-94c1-431a-98ef-218bc8dbe4c5";

test("textbook opens only for a named project and survives sign-in without selecting a chat", () => {
  const path = textbookHref(projectId);
  assert.equal(path, "/textbook/?project=" + projectId);
  assert.equal(workspaceReturnHref(path), path);
  const url = new URL(path, "https://localhost");
  url.searchParams.set("thread", threadId);
  const target = workspaceLocation(url.pathname, url.searchParams);
  assert.equal(target.view, "textbook");
  assert.equal(target.project, projectId);
  assert.equal(target.thread, null);
  assert.equal(target.invalid, false);
  for (const query of ["", "project=ungrouped", "project=../chat"]) {
    const invalid = workspaceLocation("/textbook/", new URLSearchParams(query));
    assert.equal(invalid.invalid, true);
    assert.equal(invalid.project, null);
  }
});

test("a textbook deep link preserves the selected edition and discussion without leaking the quote", () => {
  const path = textbookHref(projectId, noteId, 3, threadId);
  assert.equal(workspaceReturnHref(path), path);
  const url = new URL(path, "https://localhost");
  const target = workspaceLocation(url.pathname, url.searchParams);
  assert.equal(target.view, "textbook");
  assert.equal(target.project, projectId);
  assert.equal(target.version, 3);
  assert.equal(target.bookSection, noteId);
  assert.equal(target.discussion, threadId);
  assert.equal(target.thread, null);
  for (const suffix of [
    "&version=0",
    "&version=1.5",
    "&version=1e2",
    "&section=../other",
    "&discussion=..",
  ]) {
    assert.equal(
      workspaceLocation(
        "/textbook/",
        new URLSearchParams("project=" + projectId + suffix),
      ).invalid,
      true,
    );
  }
  assert.equal(
    workspaceLocation("/textbook/", new URLSearchParams()).invalid,
    true,
  );
});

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

test("contents discussion leaves the live book home in the main pane", () => {
  const home = workspaceLocation(
    "/textbook/",
    new URLSearchParams({ project: projectId }),
  );
  const chat = {
    ...branch(threadId, ""),
    rootThreadId: threadId,
    sourceThreadId: null,
  };
  const href = supportHref(home, undefined, chat, {
    sectionId: null,
    version: 4,
  });
  assert.equal(href, textbookHref(projectId, null, null, threadId));
});

test("a branch address resolves to that thread, not the root or the Notes page", () => {
  const url = new URL(chatsHref(threadId, projectId), "https://localhost");
  const location = workspaceLocation(url.pathname, url.searchParams);
  assert.equal(location.view, "chats");
  assert.equal(location.thread, threadId);
  assert.equal(location.project, projectId);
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

test("the blank composer survives reload without overriding home, a real chat or another area", () => {
  const url = new URL(newChatHref(projectId), "https://localhost");
  const draft = workspaceLocation(url.pathname, url.searchParams);
  assert.equal(draft.project, projectId);
  assert.equal(draft.thread, null);
  assert.equal(draft.compose, true);
  assert.equal(workspaceLocation("/notes/", url.searchParams).compose, false);
  url.searchParams.set("thread", threadId);
  assert.equal(workspaceLocation("/chat/", url.searchParams).compose, false);
  const home = new URL(chatsHref(null, projectId), url);
  assert.equal(
    workspaceLocation(home.pathname, home.searchParams).compose,
    false,
  );
});

test("each private area has a direct URL and ignores identifiers from other areas", () => {
  assert.equal(chatsHref(), "/chat/");
  assert.equal(chatsHref(null, projectId), "/chat/?project=" + projectId);
  assert.equal(notesHref(), "/notes/");
  assert.equal(settingsHref(), "/settings/");
  const notes = new URL(
    notesHref(projectId, "圆 & π", noteId),
    "https://localhost",
  );
  notes.searchParams.set("thread", "unrelated");
  const result = workspaceLocation(notes.pathname, notes.searchParams);
  assert.equal(result.view, "notes");
  assert.equal(result.query, "圆 & π");
  assert.equal(result.project, projectId);
  assert.equal(result.note, noteId);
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

test("mistyped locations never send an invalid identifier to a resource endpoint", () => {
  for (const [path, query] of [
    ["/unknown/", ""],
    ["/chat/", "thread=typo"],
    ["/chat/", "project=wrong"],
    ["/chat/", "project=ungrouped"],
    ["/notes/", "note=..%2Fsettings&q=hidden"],
    ["/notes/", "project=wrong&note=" + noteId],
  ]) {
    const result = workspaceLocation(path, new URLSearchParams(query));
    assert.equal(result.invalid, true);
    assert.equal(result.thread, null);
    assert.equal(result.note, null);
    assert.equal(result.project, null);
    assert.equal(result.query, "");
  }
  const valid = workspaceLocation(
    "/chat/",
    new URLSearchParams({
      thread: threadId.toUpperCase(),
      project: projectId.toUpperCase(),
    }),
  );
  assert.equal(valid.invalid, false);
  assert.equal(valid.thread, threadId);
  assert.equal(valid.project, projectId);
});

test("login returns only to a workspace path with its query and fragment intact", () => {
  for (const target of [
    "/chat/#answer",
    notesHref(projectId, "a & b", noteId) + "#section",
    settingsHref("web"),
  ]) {
    assert.equal(workspaceReturnHref(target), target);
  }
  for (const target of [
    null,
    "/",
    "/unknown/",
    "/api/v1/",
    "//example.org/chat/",
    "https://example.org/chat/",
    "/chat/../notes/",
  ]) {
    assert.equal(workspaceReturnHref(target), null);
  }
});

test("reading preferences have a personal destination independent of any project", () => {
  const url = new URL(settingsHref("reading"), "https://localhost");
  const route = workspaceLocation(url.pathname, url.searchParams);
  assert.equal(route.settingsPage?.id, "reading");
  assert.equal(route.projectSettingsPage, undefined);
  assert.equal(
    workspaceReturnHref(settingsHref("reading")),
    settingsHref("reading"),
  );
});

/** Deep links retain their scope and select just one parent in either sidebar. */
test("settings routes select a group without promoting individual fields", () => {
  for (const page of settingsPages) {
    const groups = settingsNavigation(null, page);
    const selected = groups.filter((g) => g.selected);
    assert.equal(selected.length, 1);
    assert.equal(selected[0].href, settingsHref(page.id));
    if (page.id === "reading" || page.id === "appearance")
      assert.equal(selected[0].id, "preferences");
    if (page.id === "limits" || page.id === "usage")
      assert.ok(selected[0].links.some((link) => link.id === page.id));
  }
  for (const page of projectSettingsPages) {
    const selected = settingsNavigation(projectId, page).filter(
      (g) => g.selected,
    );
    assert.equal(selected.length, 1);
    assert.equal(selected[0].href, projectSettingsHref(projectId, page.id));
    for (const link of selected[0].links)
      assert.equal(
        new URL(link.href, "https://localhost").searchParams.get("project"),
        projectId,
      );
  }
});

test("project preferences stay separate from account settings", () => {
  const previous = workspaceLocation(
    "/settings/",
    new URLSearchParams({ project: projectId, section: "delete" }),
  );
  assert.equal(previous.projectSettingsPage?.id, "general");
  for (const page of projectSettingsPages) {
    const path = projectSettingsHref(projectId, page.id);
    assert.equal(workspaceReturnHref(path), path);
    const url = new URL(path, "https://localhost");
    const route = workspaceLocation(url.pathname, url.searchParams);
    assert.equal(route.project, projectId);
    assert.equal(route.projectSettingsPage, page);
    assert.equal(route.settingsPage, undefined);
  }
  for (const query of [
    "project=ungrouped",
    "project=bad",
    "section=study",
    "project=" + projectId + "&section=profile",
    "project=" + projectId + "&section=reading",
  ]) {
    assert.equal(
      workspaceLocation("/settings/", new URLSearchParams(query)).invalid,
      true,
    );
  }
});

test("support tabs keep the selected note and only address discussions in their chapter", () => {
  const child = { ...branch(threadId, "root"), projectId };
  const origin = { sectionId: noteId, version: 4 };
  const note = workspaceLocation(
    "/notes/",
    new URLSearchParams({ project: projectId, note: noteId, q: "sample" }),
  );
  assert.equal(supportHref(note, undefined, child, origin), null);
  assert.equal(supportHref(note), null);
  const home = workspaceLocation(
    "/textbook/",
    new URLSearchParams({ project: projectId }),
  );
  assert.equal(supportHref(home, undefined, child, origin), null);
  const reader = { ...home, bookSection: noteId, version: 4 };
  assert.equal(
    supportHref(reader, undefined, child, origin),
    textbookHref(projectId, noteId, 4, threadId),
  );
  assert.equal(
    supportHref({ ...reader, discussion: threadId }),
    textbookHref(projectId, noteId, 4),
  );
  assert.equal(
    supportHref({ ...reader, version: 5 }, undefined, child, origin),
    null,
  );
  assert.equal(
    supportHref({ ...reader, bookSection: threadId }, undefined, child, origin),
    null,
  );
});
test("a note keeps its own subthreads and clears a stale follow-up on tab changes", () => {
  const target = new URL(
    notesHref(projectId, "topic", noteId, threadId),
    "https://app.example",
  );
  const note = workspaceLocation(target.pathname, target.searchParams);
  assert.equal(note.discussion, threadId);
  assert.equal(supportHref(note), notesHref(projectId, "topic", noteId));
  const child = branch(threadId, "parent");
  assert.equal(supportHref(note, undefined, child, { noteId }), null);
  assert.equal(
    supportHref({ ...note, discussion: null }, undefined, child, { noteId }),
    target.pathname + target.search,
  );
  assert.equal(
    supportHref(note, undefined, child, { noteId: threadId }),
    notesHref(projectId, "topic", noteId),
  );
});

test("a sibling editor returns the chat address to its root", () => {
  const location = workspaceLocation(
    "/chat/",
    new URLSearchParams({ project: projectId, thread: threadId }),
  );
  assert.equal(supportHref(location, noteId), chatsHref(noteId, projectId));
  assert.equal(
    supportHref(location, noteId, branch(threadId, noteId, noteId)),
    null,
  );
});

test("support previews only rank visits and leave the full collection in its original order", () => {
  const items = [1, 4, 2, 3, 0].map((id) => ({
    id,
    lastOpenedAt: id ? new Date(id * 1000).toISOString() : null,
  }));
  assert.deepEqual(
    recentlyOpened(items).map((i) => i.id),
    [4, 3, 2],
  );
  assert.deepEqual(recentlyOpened(items.slice(3)), [items[3]]);
  assert.deepEqual(
    items.map((i) => i.id),
    [1, 4, 2, 3, 0],
  );
});
