import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import {
  EvaluationDeleteError,
  deleteEvaluationById,
  deleteEvaluationRow,
} from "../src/services/evaluationDeleteCore.js";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");

// Fake supabase client: records calls; `invoke` is the Edge Function reply, `row` the fallback delete.
function fakeClient({ invoke, row = { data: { id: 7 }, error: null } }) {
  const calls = [];
  const chain = {
    delete() { calls.push(["delete"]); return chain; },
    eq(column, value) { calls.push(["eq", column, value]); return chain; },
    select(columns) { calls.push(["select", columns]); return chain; },
    maybeSingle() { calls.push(["maybeSingle"]); return Promise.resolve(row); },
  };
  const client = {
    functions: {
      invoke(name, options) {
        calls.push(["invoke", name, options]);
        return typeof invoke === "function" ? invoke() : Promise.resolve(invoke);
      },
    },
    from(table) { calls.push(["from", table]); return chain; },
  };
  return { calls, client };
}

// What supabase-js returns for a non-2xx function reply.
const httpError = (status, body) => ({
  data: null,
  error: { name: "FunctionsHttpError", context: new Response(JSON.stringify(body), { status }) },
});

const isDeleteError = (code) => (error) => error instanceof EvaluationDeleteError && error.code === code;

test("deletes through the delete-evaluation Edge Function when it answers ok", async () => {
  const { client, calls } = fakeClient({ invoke: { data: { ok: true, reason: "deleted" }, error: null } });
  await deleteEvaluationById(client, "7");
  assert.deepEqual(calls, [["invoke", "delete-evaluation", { body: { evaluationId: 7 } }]]);
});

test("the function's in_use and forbidden replies become readable errors, with no fallback delete", async () => {
  const inUse = fakeClient({ invoke: httpError(409, { ok: false, reason: "in_use" }) });
  await assert.rejects(deleteEvaluationById(inUse.client, 7), isDeleteError("in_use"));
  const forbidden = fakeClient({ invoke: httpError(403, { ok: false, reason: "forbidden" }) });
  await assert.rejects(deleteEvaluationById(forbidden.client, 7), isDeleteError("not_allowed"));
  const failed = fakeClient({ invoke: httpError(500, { ok: false, reason: "delete_failed" }) });
  await assert.rejects(deleteEvaluationById(failed.client, 7), isDeleteError("failed"));
  for (const { calls } of [inUse, forbidden, failed]) {
    assert.equal(calls.some((call) => call[0] === "from"), false);
  }
});

test("falls back to an RLS-decided row delete when the function is not deployed or unreachable", async () => {
  const originalWarn = console.warn;
  console.warn = () => {};
  try {
    const missing = fakeClient({ invoke: httpError(404, { code: "NOT_FOUND", message: "Requested function was not found" }) });
    await deleteEvaluationById(missing.client, 7);
    assert.deepEqual(missing.calls.slice(1), [
      ["from", "evaluations"],
      ["delete"],
      ["eq", "id", 7],
      ["select", "id"],
      ["maybeSingle"],
    ]);
    const offline = fakeClient({ invoke: () => Promise.reject(new TypeError("fetch failed")) });
    await deleteEvaluationById(offline.client, 7);
    assert.equal(offline.calls.some((call) => call[0] === "from"), true);
  } finally {
    console.warn = originalWarn;
  }
});

test("the row delete never filters by user_id, so RLS decides who may delete", async () => {
  const { client, calls } = fakeClient({});
  await deleteEvaluationRow(client, 7);
  assert.equal(calls.some((call) => call[0] === "eq" && call[1] === "user_id"), false);
});

test("the row delete maps zero rows, foreign-key violations and other errors", async () => {
  await assert.rejects(deleteEvaluationRow(fakeClient({ row: { data: null, error: null } }).client, 7), isDeleteError("not_allowed"));
  await assert.rejects(
    deleteEvaluationRow(fakeClient({ row: { data: null, error: { code: "23503", message: "fk" } } }).client, 7),
    isDeleteError("in_use"),
  );
  await assert.rejects(
    deleteEvaluationRow(fakeClient({ row: { data: null, error: { code: "XX000", message: "boom" } } }).client, 7),
    (error) => isDeleteError("failed")(error) && error.message === "boom",
  );
});

for (const page of ["MyFormsDashboard", "PreviewPage"]) {
  test(`${page} deletes through the shared helper, not a user_id-filtered query`, () => {
    const source = read(`../src/page/${page}.tsx`);
    assert.match(source, /deleteEvaluationById\(supabase, /);
    assert.doesNotMatch(source, /\.from\("evaluations"\)\s*\.delete\(\)/);
    assert.match(source, /myForms\.deleteUsedInSummary/);
    assert.match(source, /myForms\.deleteNotAllowed/);
  });
}

test("the video page deletes through the shared helper too", () => {
  const source = read("../src/services/videoCaseService.ts");
  assert.match(source, /deleteEvaluationById\(supabase, evaluationId\)/);
});

test("both languages define the not-allowed message", () => {
  const source = read("../src/i18n/translations.ts");
  assert.equal((source.match(/"myForms\.deleteNotAllowed"/g) ?? []).length, 2);
});
