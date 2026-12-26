/** Exercise draft selection and mixed-height layout independently of the model provider. */
import test from "node:test";
import assert from "node:assert/strict";
import {
  appendQuote,
  hasQuestion,
  referenceLayout,
  type PromptReference,
} from "./prompt-context.ts";

test("multiple excerpts survive replacement of the single versioned passage", () => {
  const passage = {
    version: 1,
    occurrence: 0,
    sectionId: "section",
    quote: "First",
  };
  const first = appendQuote(undefined, passage);
  assert.equal(hasQuestion({ text: "", references: first }), false);
  const second = appendQuote(first, "From a note");
  const third = appendQuote(second, "From an answer");
  const update = { ...passage, quote: "Second" };
  assert.deepEqual(appendQuote(third, update), [
    { kind: "quote", text: "From a note" },
    { kind: "quote", text: "From an answer" },
    { kind: "textbook", selection: update },
  ]);
  assert.ok(hasQuestion({ text: "", references: second }));
});

const quote: PromptReference = { kind: "quote", text: "long".repeat(100) };
const note: PromptReference = {
  kind: "mention",
  mention: { kind: "note", id: "n", title: "N" },
};
const section: PromptReference = {
  kind: "mention",
  mention: { kind: "section", id: "s", title: "S" },
};
const image: PromptReference = {
  kind: "file",
  file: { id: "a", name: "a.png", size: 123, mime: "image/png" },
};
const second: PromptReference = {
  kind: "file",
  file: { ...image.file, id: "b" },
};

test("mixed references share two rows and use a spare text cell for overflow", () => {
  const mixed = [note, image, section, second, quote];
  const phone = referenceLayout(mixed, 340);
  assert.deepEqual(phone.visible, [second, section, quote]);
  assert.deepEqual(phone.hidden, [note, image]);
  const narrow = referenceLayout(mixed, 404);
  assert.deepEqual(narrow.visible, [image, second, quote]);
  assert.deepEqual(narrow.hidden, [note, section]);
  assert.ok(narrow.paired);
  const wider = referenceLayout(mixed, 452);
  assert.deepEqual(wider.visible, [image, second, section, quote]);
  assert.deepEqual(wider.hidden, [note]);
  assert.equal(wider.paired, false);
  assert.deepEqual(referenceLayout(mixed, 528).hidden, []);
  assert.deepEqual(
    referenceLayout([note, section, quote, second], 340).visible,
    [second, section, quote],
  );
});

test("text-only references use one row and image-only overflow keeps the newest picture", () => {
  const compact = referenceLayout([note, section, quote], 340);
  assert.deepEqual(compact.visible, [section, quote]);
  assert.deepEqual(compact.hidden, [note]);
  assert.equal(compact.paired, false);
  assert.deepEqual(referenceLayout([image, second], 263).visible, [second]);
  assert.deepEqual(referenceLayout([image, second], 264).visible, [
    image,
    second,
  ]);
});

test("overflow excludes visible items and keeps equal excerpts distinct on removal", () => {
  const repeated = { ...quote };
  const draft = [quote, note, repeated];
  const { visible, hidden } = referenceLayout(draft, 340);
  assert.equal(hidden.length, 1);
  assert.equal(hidden[0], quote);
  assert.equal(visible[1], repeated);
  const remaining = draft.filter((item) => item !== hidden[0]);
  assert.deepEqual(referenceLayout(remaining, 340).hidden, []);
});
