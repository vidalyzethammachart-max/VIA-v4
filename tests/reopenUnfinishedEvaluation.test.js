import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";

const owner = "00000000-0000-4000-8000-000000000001";
const other = "00000000-0000-4000-8000-000000000002";
const caseA = "10000000-0000-4000-8000-00000000000a";
const caseB = "10000000-0000-4000-8000-00000000000b";
const migration = new URL("../supabase/migrations/20261225090000_reopen_unfinished_evaluation.sql", import.meta.url);

async function database(rows) {
  const db = new PGlite();
  await db.exec(`
    CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
    CREATE SCHEMA auth;
    CREATE TABLE auth.users(id uuid PRIMARY KEY);
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql AS
      'SELECT nullif(current_setting(''request.jwt.claim.sub'',true),'''')::uuid';
    CREATE TABLE public.evaluations(id bigint PRIMARY KEY, user_id uuid, video_case_id uuid,
      analysis_kind text NOT NULL DEFAULT 'human', order_number text, subject_name text,
      overall_suggestion text, rubric jsonb, analysis_ai_model text, analysis_ai_output jsonb,
      analysis_ai_raw_text text, document_status text, document_error text,
      pdf_storage_path text, docx_storage_path text, created_at timestamptz);
    CREATE TABLE public.evaluation_stuck_reports(id serial PRIMARY KEY, evaluation_id bigint,
      resolved_at timestamptz, resolved_by uuid);
    INSERT INTO auth.users VALUES ('${owner}'),('${other}');
  `);
  for (const sql of rows) await db.exec(sql);
  await db.exec(await readFile(migration, "utf8"));
  return db;
}

const row = (id, user, videoCase, status, age, extra = "'human'") =>
  `INSERT INTO public.evaluations(id,user_id,video_case_id,analysis_kind,order_number,subject_name,
     analysis_ai_model,analysis_ai_output,document_status,document_error,pdf_storage_path,created_at)
   VALUES (${id},'${user}','${videoCase}',${extra},'old','Old subject','old-model','{"old":true}',
     '${status}','boom','evaluations/${id}/old.pdf',now()-interval '${age}')`;

async function reopen(db, user, videoCase = caseA) {
  await db.query("SELECT set_config('request.jwt.claim.sub', $1, false)", [user]);
  const result = await db.query(
    "SELECT public.reopen_unfinished_evaluation($1,'001','New subject','note','{\"a\":1}'::jsonb,'gemini','{\"new\":true}'::jsonb,'raw') AS id",
    [videoCase],
  );
  return result.rows[0].id == null ? null : Number(result.rows[0].id);
}

test("a failed evaluation of the case is reopened with the new answers and keeps its number", async () => {
  const db = await database([row(1, owner, caseA, "failed", "5 minutes")]);
  await db.exec("INSERT INTO public.evaluation_stuck_reports(evaluation_id) VALUES (1)");
  assert.equal(await reopen(db, owner), 1);
  const { rows } = await db.query("SELECT * FROM public.evaluations WHERE id = 1");
  const updated = rows[0];
  assert.equal(updated.document_status, "pending");
  assert.equal(updated.document_error, null);
  assert.equal(updated.pdf_storage_path, null);
  assert.equal(updated.subject_name, "New subject");
  assert.equal(updated.order_number, "001");
  assert.equal(updated.analysis_ai_model, "gemini");
  assert.deepEqual(updated.analysis_ai_output, { new: true });
  assert.equal(updated.analysis_ai_raw_text, "raw");
  const reports = await db.query("SELECT resolved_by FROM public.evaluation_stuck_reports");
  assert.equal(reports.rows[0].resolved_by, owner);
});

test("a pending evaluation is reopened only once it has waited 30 minutes", async () => {
  const fresh = await database([row(2, owner, caseA, "pending", "5 minutes")]);
  assert.equal(await reopen(fresh, owner), null);
  const stuck = await database([row(3, owner, caseA, "pending", "45 minutes")]);
  assert.equal(await reopen(stuck, owner), 3);
});

test("ready rows, aggregates, other people's rows and other cases are never reopened", async () => {
  const db = await database([
    row(4, owner, caseA, "ready", "2 hours"),
    row(5, owner, caseA, "failed", "2 hours", "'aggregate'"),
    row(6, other, caseA, "failed", "2 hours"),
    row(7, owner, caseB, "failed", "2 hours"),
  ]);
  assert.equal(await reopen(db, owner), null);
  const { rows } = await db.query("SELECT count(*)::int AS n FROM public.evaluations WHERE document_status = 'pending'");
  assert.equal(rows[0].n, 0);
});

test("the newest unfinished row is the one reopened", async () => {
  const db = await database([
    row(8, owner, caseA, "failed", "3 hours"),
    row(9, owner, caseA, "failed", "1 hour"),
  ]);
  assert.equal(await reopen(db, owner), 9);
});

test("signed-out callers are refused", async () => {
  const db = await database([row(10, owner, caseA, "failed", "1 hour")]);
  await assert.rejects(reopen(db, ""), /Authentication required/);
});
