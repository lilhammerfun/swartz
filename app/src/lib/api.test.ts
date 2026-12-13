/** Verify transport feedback without changing the distinction between uncertain sends and HTTP rejection. */
import test from "node:test";
import assert from "node:assert/strict";
import { api, ApiError, errorText } from "./api.ts";

test("JSON reads respect both the deadline and caller cancellation, writes keep their signal", async (t) => {
  const deadline = new AbortController();
  const caller = new AbortController();
  t.mock.method(AbortSignal, "timeout", () => deadline.signal);
  t.mock.method(
    globalThis,
    "fetch",
    async (_url: string, { signal }: RequestInit) => {
      signal?.throwIfAborted();
      return Response.json({ ok: true });
    },
  );
  caller.abort();
  await assert.rejects(api("/projects", { signal: caller.signal }), {
    name: "AbortError",
  });
  deadline.abort(new DOMException("Expired", "TimeoutError"));
  await assert.rejects(api("/session"), (error: unknown) => {
    assert.match(errorText(error), /too long/);
    return true;
  });
  assert.deepEqual(await api("/notes", { method: "POST" }), { ok: true });
  assert.match(
    errorText(new ApiError("storage_unavailable", 503)),
    /database is unavailable/,
  );
});

test("a missing response remains a transport error so callers retain the original request key", async (t) => {
  t.mock.method(globalThis, "fetch", async () => {
    throw new TypeError("Failed to fetch");
  });
  await assert.rejects(
    api("/threads/example/runs", { method: "POST", body: "{}" }),
    (error: unknown) => {
      assert.ok(error instanceof Error);
      assert.ok(!(error instanceof ApiError));
      assert.equal(
        errorText(error),
        "No response from the server. Check your connection.",
      );
      assert.ok(error.cause instanceof TypeError);
      return true;
    },
  );
});

test("HTTP rejection retains its status and public error code", async (t) => {
  t.mock.method(
    globalThis,
    "fetch",
    async () =>
      new Response(JSON.stringify({ error: { code: "thread_busy" } }), {
        status: 409,
      }),
  );
  await assert.rejects(api("/threads/example/runs"), (error: unknown) => {
    assert.ok(error instanceof ApiError);
    assert.equal(error.status, 409);
    assert.equal(error.code, "thread_busy");
    return true;
  });
});
