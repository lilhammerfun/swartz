import assert from "node:assert/strict";
import test from "node:test";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import type { Channel } from "@tauri-apps/api/core";
import {
  appendHarnessUpdate,
  harnessRequest,
  loadHarnessSession,
  type HarnessUpdate,
} from "./harness-service.ts";
import type { ConversationMessage } from "./chat-store.ts";

function update(
  role: "user" | "agent",
  messageId: string,
  text: string,
): HarnessUpdate {
  return {
    sessionId: "native-1",
    update: {
      sessionUpdate: `${role}_message_chunk`,
      messageId,
      content: { type: "text", text },
    },
  };
}

test("ACP chunks retain Rig message identities and omit thoughts and tool notices", () => {
  const messages: ConversationMessage[] = [];
  appendHarnessUpdate(messages, update("user", "u1", "Remember 17."));
  appendHarnessUpdate(messages, update("agent", "a1", "It is "));
  appendHarnessUpdate(messages, {
    sessionId: "native-1",
    update: {
      sessionUpdate: "agent_thought_chunk",
      content: { type: "text", text: "private reasoning" },
    },
  });
  appendHarnessUpdate(messages, update("agent", "a1", "17."));
  appendHarnessUpdate(messages, update("agent", "a2", "A separate reply."));
  assert.deepEqual(
    messages.map(({ id, role, text }) => ({ id, role, text })),
    [
      { id: "u1", role: "user", text: "Remember 17." },
      { id: "a1", role: "assistant", text: "It is 17." },
      { id: "a2", role: "assistant", text: "A separate reply." },
    ],
  );
});

test("load restores the native replay using only sessionId, with no frontend history", async () => {
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: { crypto: globalThis.crypto },
  });
  Object.assign(globalThis, { isTauri: true });
  try {
    mockIPC((command, args) => {
      assert.equal(command, "harness_request");
      const payload = args as {
        method: string;
        params: unknown;
        events: Channel<HarnessUpdate>;
      };
      assert.equal(payload.method, "session/load");
      assert.deepEqual(payload.params, { sessionId: "native-1" });
      payload.events.onmessage(update("user", "u1", "Remember 17."));
      payload.events.onmessage(update("agent", "a1", "17."));
      return {};
    });
    const restored = await loadHarnessSession("rig-native-1");
    assert.equal(restored.id, "rig-native-1");
    assert.deepEqual(
      restored.messages.map(({ id, text }) => ({ id, text })),
      [
        { id: "u1", text: "Remember 17." },
        { id: "a1", text: "17." },
      ],
    );
    assert.equal(restored.draft, "");
  } finally {
    clearMocks();
    Reflect.deleteProperty(globalThis, "window");
    Reflect.deleteProperty(globalThis, "isTauri");
  }
});

test("the browser preview cannot pretend to own a native Rig session", async () => {
  await assert.rejects(harnessRequest("session/new", {}), /desktop app/);
});
