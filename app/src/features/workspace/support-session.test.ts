/** Exercise reloads using only the browser storage boundary of the workspace. */
import assert from "node:assert/strict";
import test from "node:test";
import {
  clearSupportPane,
  readSupportPane,
  saveSupportPane,
} from "./support-session.ts";

const project = "3096aa22-3467-4c81-8915-f6436ce9939c";
const thread = "46c61046-b7ce-4e94-ad57-8165d4c6dafa";
const note = "f94b2358-94c1-431a-98ef-218bc8dbe4c5";

test("a reload keeps the selected tab, reading location and mode without persisting private text", (t) => {
  const original = Object.getOwnPropertyDescriptor(
    globalThis,
    "sessionStorage",
  );
  const storage = new Map<string, string>();
  Object.defineProperty(globalThis, "sessionStorage", {
    configurable: true,
    value: {
      getItem: storage.get.bind(storage),
      setItem: storage.set.bind(storage),
      removeItem: storage.delete.bind(storage),
    },
  });
  t.after(() => {
    if (original) Object.defineProperty(globalThis, "sessionStorage", original);
    else Reflect.deleteProperty(globalThis, "sessionStorage");
  });
  const origin = {
    sectionId: null,
    version: 3,
    answerPreview: "private preview",
  };
  const bookRoute = {
    bookSection: null,
    version: 3,
    discussion: null,
    passage: thread,
  };
  for (const mode of ["full", "split", "hidden"] as const) {
    saveSupportPane({
      project,
      mode,
      active: thread,
      tabs: [
        { kind: "note", id: note, title: "private title" },
        { kind: "thread", id: thread, title: "private discussion", origin },
        {
          kind: "textbook",
          id: "textbook-" + project,
          title: "private book",
          bookRoute,
        },
      ],
    });
    const layout = readSupportPane(project);
    assert.equal(layout?.mode, mode);
    assert.equal(layout?.active, thread);
    assert.deepEqual(
      layout?.tabs.map((tab) => tab.id),
      [note, thread, "textbook-" + project],
    );
    assert.deepEqual(layout?.tabs[1].origin, { sectionId: null, version: 3 });
    const reader = layout?.tabs[2];
    assert.ok(reader?.kind === "textbook");
    assert.deepEqual(reader.bookRoute, bookRoute);
    assert.doesNotMatch([...storage.values()].join(""), /private/);
    assert.equal(readSupportPane("another-project"), undefined);
  }
  const [key] = storage.keys();
  storage.set(
    key,
    JSON.stringify({
      project,
      mode: "split",
      tabs: [{ kind: "thread", id: "../other" }],
    }),
  );
  assert.deepEqual(readSupportPane(project)?.tabs, []);
  storage.set(key, "invalid");
  assert.equal(readSupportPane(project), undefined);
  clearSupportPane();
  assert.equal(storage.size, 0);
});
