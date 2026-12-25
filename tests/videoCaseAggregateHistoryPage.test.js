import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const pageSource = readFileSync(
  new URL("../src/page/VideoCaseDetailPage.tsx", import.meta.url),
  "utf8",
);
const serviceSource = readFileSync(
  new URL("../src/services/videoCaseService.ts", import.meta.url),
  "utf8",
);

const translationsSource = readFileSync(
  new URL("../src/i18n/translations.ts", import.meta.url),
  "utf8",
);
// The Thai text of a key: the first entry in the file is the Thai one.
const thai = (key) => translationsSource.match(new RegExp(`"${key.replace(/\./g, "\\.")}":\\s*"([^"]*)"`))?.[1];

test("uses Thai evaluation labels and button actions", () => {
  for (const [key, label] of [
    ["videoCase.listTitle", "รายการแบบประเมิน"],
    ["videoCase.evaluations", "แบบประเมิน"],
    ["videoCase.colAverage", "คะแนนเฉลี่ย"],
    ["videoCase.colSuggestion", "ข้อเสนอแนะโดยรวม"],
    ["videoCase.viewResult", "ดูสรุปผล"],
    ["videoCase.delete", "ลบ"],
    ["videoCase.colStatus", "สถานะ"],
  ]) {
    assert.match(pageSource, new RegExp(`t\\("${key.replace(/\./g, "\\.")}"\\)`));
    assert.equal(thai(key), label);
  }
  assert.match(pageSource, /to=\{`\/preview\/\$\{run\.id\}`\}/);
  assert.match(pageSource, />\{t\("videoCase\.viewResult"\)\}<\/th>/);
  assert.match(
    pageSource,
    /\{t\("videoCase\.viewResult"\)\}<\/th>\s*\{canCombine && <th[^>]*>\{t\("videoCase\.delete"\)\}<\/th>\}/,
  );
  assert.doesNotMatch(pageSource, /disabled=\{!combinable\}/);
  assert.doesNotMatch(pageSource, />ผลวิเคราะห์ AI<\/th>/);
  assert.doesNotMatch(pageSource, /min-w-40 border-b border-l border-slate-200 px-3 py-3 text-center font-semibold">จัดการ<\/th>/);
  assert.doesNotMatch(pageSource, /เลือกเพื่อรวม/);
});

test("old per-case aggregate history is replaced by video groups", () => {
  assert.doesNotMatch(pageSource, /ประวัติการรวมผลการประเมิน/);
  assert.doesNotMatch(pageSource, /deleteVideoCaseAggregate|getVideoCaseAggregates|aggregateToDelete/);
  assert.match(pageSource, /\/video-groups\/new\?caseId=/);
});
