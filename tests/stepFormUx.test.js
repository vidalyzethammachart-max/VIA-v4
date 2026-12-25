import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");

test("form is split into a setup step, one step per section and a review step", () => {
  const source = read("../src/page/FormSubmit.tsx");
  assert.match(source, /const REVIEW_STEP = sections\.length \+ 1;/);
  assert.match(source, /hidden=\{step !== SETUP_STEP\}/);
  assert.match(source, /hidden=\{step !== sectionStep\}/);
  assert.match(source, /hidden=\{step !== REVIEW_STEP\}/);
  assert.match(source, /type="submit"/);
  assert.equal((source.match(/type="submit"/g) ?? []).length, 1);
});

test("a failed submit opens the step that holds the first problem", () => {
  const source = read("../src/page/FormSubmit.tsx");
  assert.match(source, /const invalidStep = getFirstInvalidStep\(\);/);
  assert.match(source, /goToStep\(invalidStep\);/);
});

test("drafts stay on this device and are cleared once the evaluation is saved", () => {
  const source = read("../src/page/FormSubmit.tsx");
  assert.match(source, /window\.localStorage\.setItem\(key, JSON\.stringify\(draft\)\)/);
  assert.equal((source.match(/if \(draftKey\) writeDraft\(draftKey, null\);/g) ?? []).length, 3);
});

test("resending a failed evaluation loads only the signed-in user's own scores", () => {
  const source = read("../src/page/FormSubmit.tsx");
  assert.match(source, /\.eq\("id", resubmitFromId\)\s*\.eq\("user_id", authUserId\)/);
  assert.match(source, /setAnswers\(sanitizeAnswers\(data\.rubric, sections\)\)/);
  // Saving still goes through the reopen RPC so a failed evaluation keeps its number.
  assert.match(source, /supabase\.rpc\("reopen_unfinished_evaluation"/);
});

test("after sending, the form opens the evaluation's status page", () => {
  const source = read("../src/page/FormSubmit.tsx");
  assert.match(source, /navigate\(`\/preview\/\$\{evaluationId\}`, \{\s*replace: true,\s*state: \{ justSubmitted: true/);
  const preview = read("../src/page/PreviewPage.tsx");
  assert.match(preview, /if \(!justSubmitted && loaded\.document_status !== "ready"/);
  assert.match(preview, /preview\.stepGenerating/);
});

test("resend links are offered to the owner only, and My Forms refreshes while documents are pending", () => {
  const preview = read("../src/page/PreviewPage.tsx");
  assert.match(preview, /record\.user_id === authUser\.id && roleAtLeast\(normalizeRole\(authRole\), "editor"\)/);
  const forms = read("../src/page/MyFormsDashboard.tsx");
  assert.match(forms, /\.eq\("user_id", user\.id\)/);
  assert.match(forms, /window\.setInterval\(\(\) => void loadMyForms\(\), 10_000\)/);
});

test("users without editor access are sent to the role request page, not the form", () => {
  const home = read("../src/page/Home.tsx");
  assert.match(home, /const canSubmit = roleAtLeast\(normalizeRole\(role\), "editor"\);/);
  assert.match(home, /canSubmit \? \(\s*<Link to="\/form-submit"/);
  assert.match(home, /<Link to="\/role-requests"/);
});

test("the new form, status and resend texts exist in Thai and English", () => {
  const source = read("../src/i18n/translations.ts");
  const enStart = source.indexOf("\n  en: {");
  assert.ok(enStart > 0);
  const keys = (text) => new Set([...text.matchAll(/^\s{4}"([^"]+)":/gm)].map((match) => match[1]));
  const th = keys(source.slice(0, enStart));
  const en = keys(source.slice(enStart));
  for (const key of ["form.stepSetup", "form.reviewTitle", "preview.stepGenerating", "myForms.resubmit", "home.needEditorStart"]) {
    assert.ok(th.has(key), `th ${key}`);
    assert.ok(en.has(key), `en ${key}`);
  }
});
