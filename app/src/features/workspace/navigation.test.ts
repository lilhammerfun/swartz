/** Verify stable addresses and provenance-based removal across support tabs. */
import assert from "node:assert/strict";
import test from "node:test";
import {
  recentlyOpened,
  supportPreview,
  chatsHref,
  newChatHref,
  notesHref,
  textbookHref,
  textbookComparisonHref,
  settingsHref,
  settingsNavigation,
  settingsPages,
  projectSettingsHref,
  editionChangesHref,
  settingsReturnHref,
  projectSettingsPages,
  threadSubtree,
  workspaceLocation,
  workspaceReturnHref,
  supportHref,
  documentSourceTab,
} from "./navigation.ts";
import type { Thread } from "../../lib/types.ts";

const projectId = "3096aa22-3467-4c81-8915-f6436ce9939c";
const threadId = "46c61046-b7ce-4e94-ad57-8165d4c6dafa";
const noteId = "f94b2358-94c1-431a-98ef-218bc8dbe4c5";

test("the textbook collection is global and a project opens its own reader", () => {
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
  const collection = workspaceLocation("/textbook/", new URLSearchParams());
  assert.equal(collection.invalid, false);
  assert.equal(collection.project, null);
  for (const query of [
    "project=",
    "project=ungrouped",
    "project=../chat",
    "section=" + noteId,
    "compare=history",
    "version=2",
    "discussion=" + threadId,
    "passage=" + noteId,
  ]) {
    const invalid = workspaceLocation("/textbook/", new URLSearchParams(query));
    assert.equal(invalid.invalid, true);
    assert.equal(invalid.project, null);
  }
});

test("a task targets only its own draft and preserves the reading position without a side chat", () => {
  const path = textbookComparisonHref(projectId, threadId, {
    bookSection: noteId,
    version: 3,
    discussion: threadId,
    passage: null,
  });
  const url = new URL(path, "https://localhost");
  assert.equal(workspaceReturnHref(path), path);
  assert.equal(url.searchParams.has("discussion"), false);
  const target = workspaceLocation(url.pathname, url.searchParams);
  assert.equal(target.compare, threadId);
  assert.equal(target.project, projectId);
  assert.equal(target.bookSection, noteId);
  assert.equal(target.version, 3);
  assert.equal(supportHref(target, undefined, branch(threadId, "root")), null);
  const direct = new URL(
    textbookComparisonHref(projectId, threadId),
    "https://localhost",
  );
  assert.equal(
    workspaceLocation(direct.pathname, direct.searchParams).bookSection,
    null,
  );
});

test("published history and task comparisons are distinct and scoped to textbook pages", () => {
  const url = new URL(
    textbookComparisonHref(projectId, "history"),
    "https://localhost",
  );
  assert.equal(
    workspaceLocation(url.pathname, url.searchParams).compare,
    "history",
  );
  assert.equal(workspaceLocation("/chat/", url.searchParams).compare, null);
  url.searchParams.set("compare", "latest");
  const malformed = workspaceLocation(url.pathname, url.searchParams);
  assert.equal(malformed.invalid, true);
  assert.equal(malformed.compare, null);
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

test("a document chat restores its own edition, section and passage in a source tab", () => {
  const chat = {
    ...branch(threadId, "", threadId),
    sourceThreadId: null,
    projectId,
  };
  for (const kind of ["contents", "section"] as const) {
    const sectionId = kind === "section" ? noteId : null;
    const source = documentSourceTab({
      ...chat,
      annotation: {
        kind,
        sectionId,
        version: 4,
        bookId: "book",
        occurrence: 0,
      },
    });
    assert.equal(source?.kind, "textbook");
    assert.equal(source.id, "textbook-" + projectId);
    assert.deepEqual(source.bookRoute, {
      bookSection: sectionId,
      version: 4,
      discussion: null,
      passage: threadId,
    });
  }
  assert.deepEqual(
    documentSourceTab({
      ...chat,
      annotation: { kind: "note", noteId, version: 5 },
    }),
    { kind: "note", id: noteId, title: "" },
  );
  assert.equal(documentSourceTab(chat), undefined);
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
  const notes = new URL(notesHref("圆 & π", noteId), "https://localhost");
  notes.searchParams.set("thread", "unrelated");
  const result = workspaceLocation(notes.pathname, notes.searchParams);
  assert.equal(result.view, "notes");
  assert.equal(result.query, "圆 & π");
  assert.equal(result.project, null);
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
    "/inbox/?filter=pending",
    "/community/?topic=" + threadId + "&version=2",
    notesHref("a & b", noteId) + "#section",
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
    if (page.id === "limits" || page.id === "web")
      assert.equal(selected[0].id, "agent");
    if (page.id === "connections") assert.equal(selected[0].id, "models");
    if (page.id === "usage") assert.equal(selected[0].id, "usage");
    assert.deepEqual(selected[0].links, []);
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

test("edition history retains its textbook parent and returns to the original project workspace", () => {
  const path = editionChangesHref(projectId);
  const url = new URL(path, "https://localhost");
  const route = workspaceLocation(url.pathname, url.searchParams);
  assert.equal(route.editions, true);
  assert.equal(route.projectSettingsPage?.id, "textbook");
  assert.equal(
    settingsNavigation(projectId, route.projectSettingsPage).find(
      (g) => g.selected,
    )?.href,
    projectSettingsHref(projectId, "textbook"),
  );
  assert.equal(workspaceReturnHref(path), path);
  const book = textbookHref(projectId, noteId, 4);
  assert.equal(settingsReturnHref(book, projectId), book);
  for (const target of [
    path,
    null,
    "https://example.org/",
    chatsHref(null, threadId),
  ]) {
    assert.equal(
      settingsReturnHref(target, projectId),
      chatsHref(null, projectId),
    );
  }
  url.searchParams.set("section", "study");
  assert.equal(workspaceLocation(url.pathname, url.searchParams).invalid, true);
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

test("standalone documents accept saved discussion links without writing new tab addresses", () => {
  for (const href of [
    notesHref("topic", noteId, threadId),
    textbookHref(projectId, noteId, 4, threadId),
  ]) {
    const url = new URL(href, "https://app.example");
    const location = workspaceLocation(url.pathname, url.searchParams);
    assert.equal(location.discussion, threadId);
    assert.equal(
      supportHref(location, threadId, branch(threadId, "root")),
      null,
    );
  }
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

test("recent visits lead the preview without reordering the full collection", () => {
  const items = [1, 4, 2, 3, 0].map((id) => ({
    id,
    lastOpenedAt: id ? new Date(id * 1000).toISOString() : null,
  }));
  assert.deepEqual(
    supportPreview(items).map((i) => i.id),
    [4, 3, 2],
  );
  assert.deepEqual(recentlyOpened(items.slice(3)), [items[3]]);
  assert.deepEqual(supportPreview(items.slice(3)), items.slice(3));
  assert.deepEqual(
    items.map((i) => i.id),
    [1, 4, 2, 3, 0],
  );
});

test("support previews include unopened items without treating them as visits", () => {
  const unopened = [1, 2, 3, 4].map((id) => ({ id, lastOpenedAt: null }));
  const recent = { id: 5, lastOpenedAt: "2026-01-01T00:00:00Z" };
  assert.deepEqual(recentlyOpened(unopened), []);
  assert.deepEqual(supportPreview(unopened.slice(0, 1)), [unopened[0]]);
  assert.deepEqual(supportPreview(unopened), unopened.slice(0, 3));
  assert.deepEqual(supportPreview([...unopened, recent]), [
    recent,
    unopened[0],
    unopened[1],
  ]);
});
