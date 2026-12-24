/** Model selection must never pair an ID with a different account's saved key. */
import test from "node:test";
import assert from "node:assert/strict";
import { modelBrand } from "./model-brand.ts";
import {
  connectionName,
  currentModel,
  groupConnections,
  pickerGroups,
  type ModelGroup,
} from "./model-options.ts";
import type { Run } from "../../lib/types.ts";

test("a model mark can differ from the provider that routes it", () => {
  assert.equal(modelBrand("openrouter"), "openrouter");
  assert.equal(
    modelBrand("openrouter", "~anthropic/claude-sonnet-latest"),
    "claude",
  );
  assert.equal(modelBrand("copilot", "gpt-5"), "openai");
  assert.equal(modelBrand("azure.openai", "Llama-3.3-70B"), "meta");
  assert.equal(modelBrand("venice", "google-gemma-4-31b-it"), "gemma");
  assert.equal(modelBrand("huggingface", "Qwen/Qwen3.5-4B"), "qwen");
  assert.equal(modelBrand("openai", "deepseek-v4-pro"), "deepseek");
});

test("opaque IDs use a known publisher or connection without treating user input as an asset", () => {
  assert.equal(modelBrand("openrouter", "google/private"), "google");
  assert.equal(modelBrand("gcp.gemini", "company-model"), "gemini");
  assert.equal(modelBrand("openrouter", "gptcustom"), "openrouter");
  assert.equal(modelBrand("custom", "constructor"), undefined);
});

const groups: ModelGroup[] = ["first", "second"].map((id, i) => ({
  connection: {
    id,
    label: "Lab",
    providerId: "deepseek",
    keySuffix: i ? "3322" : "1144",
  },
  models: [{ id: "shared-model", label: "Shared" }],
}));
const last: Run = {
  id: "turn",
  threadId: "child",
  status: "succeeded",
  partialOutput: [],
  canRetry: false,
  revision: 0,
  connectionId: "second",
  modelId: "gateway/custom",
};

test("new chats use the account default without overriding a thread or changing its billing route", () => {
  const preferred = { connectionId: "second", modelId: "shared-model" };
  const pending = { connectionId: "first", modelId: "draft" };
  assert.deepEqual(
    currentModel(groups, pending, undefined, preferred),
    pending,
  );
  assert.deepEqual(
    currentModel(groups, undefined, undefined, preferred),
    preferred,
  );
  assert.deepEqual(currentModel(groups, undefined, last, preferred), {
    connectionId: "second",
    modelId: "gateway/custom",
  });
  assert.deepEqual(currentModel(groups, pending, last, preferred), pending);
  assert.equal(
    currentModel(groups.slice(0, 1), undefined, undefined, preferred),
    undefined,
  );
});

test("a new composer uses stable order, while saved and explicit choices use their own connection", () => {
  const root = { connectionId: "first", modelId: "shared-model" };
  const child = { connectionId: "second", modelId: "gateway/custom" };
  assert.deepEqual(currentModel(groups), root);
  assert.deepEqual(currentModel(groups, undefined, last), child);
  assert.deepEqual(currentModel(groups, root, last), root);
  assert.equal(
    currentModel([{ ...groups[0], loading: true, models: [] }, groups[1]]),
    undefined,
  );
  assert.deepEqual(
    currentModel(
      [{ ...groups[0], error: "offline", models: [] }, groups[1]],
      child,
    ),
    child,
  );
});

test("picker visibility is per key, preserves capabilities and excludes new catalog entries", () => {
  const first = {
    ...groups[0],
    connection: { ...groups[0].connection, visibleModelIds: ["chosen"] },
    models: [
      ...groups[0].models,
      { id: "chosen", label: "Chosen", tools: true },
    ],
  };
  const visible = pickerGroups([first, groups[1]]);
  assert.deepEqual(visible[0].models, [first.models[1]]);
  assert.deepEqual(visible[1], groups[1]);
  assert.deepEqual(currentModel([first, groups[1]]), {
    connectionId: "first",
    modelId: "chosen",
  });
  assert.deepEqual(
    pickerGroups([
      { ...first, connection: { ...first.connection, visibleModelIds: null } },
    ])[0].models,
    first.models,
  );
});

test("hiding a connection changes new defaults without rerouting a thread", () => {
  const hidden = {
    ...groups[0],
    connection: { ...groups[0].connection, visibleModelIds: [] },
  };
  assert.deepEqual(pickerGroups([hidden]), []);
  assert.equal(currentModel([hidden]), undefined);
  assert.equal(currentModel([hidden, groups[1]])?.connectionId, "second");
  const choice = { connectionId: "first", modelId: "shared-model" };
  assert.deepEqual(
    currentModel([hidden, groups[1]], undefined, { ...last, ...choice }),
    choice,
  );
});

test("provider keys stay together even when created in a different order", () => {
  const first = { ...groups[0].connection, label: "deepseek" };
  const second = { ...groups[1].connection, label: "DeepSeek" };
  const another = {
    id: "other",
    label: "Work",
    providerId: "openai",
    keySuffix: "1234",
  };
  const connections = groupConnections([first, another, second]);
  assert.deepEqual(connections, [first, second, another]);
  assert.equal(connectionName(first, connections), "DeepSeek ••••1144");
  assert.equal(connectionName(second, connections), "DeepSeek ••••3322");
});

test("the gateway host distinguishes an unnamed connection from a direct key", () => {
  const direct = { ...groups[0].connection, label: "DeepSeek" };
  const gateway = {
    ...direct,
    id: "work",
    baseUrl: "https://gateway.example.com/v1",
  };
  const items = [direct, gateway];
  assert.equal(connectionName(direct, items), "DeepSeek");
  assert.equal(
    connectionName(gateway, items),
    "DeepSeek via gateway.example.com",
  );
});

test("removing a key requires a new choice, even when another catalog has the same native model", () => {
  const removed = { connectionId: "second", modelId: "shared-model" };
  assert.equal(currentModel(groups.slice(0, 1), removed), undefined);
  assert.equal(
    currentModel(groups.slice(0, 1), undefined, { ...last, ...removed }),
    undefined,
  );
  assert.equal(currentModel([]), undefined);
});

test("two keys with the same provider and name can be distinguished without a plaintext key", () => {
  const connections = groups.map((group) => group.connection);
  assert.equal(
    connectionName(connections[0], connections),
    "DeepSeek (Lab) ••••1144",
  );
  assert.equal(
    connectionName(connections[1], connections),
    "DeepSeek (Lab) ••••3322",
  );
});
