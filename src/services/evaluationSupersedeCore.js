// When an evaluation got stuck, the submitter (or an admin) resubmitted the same
// video case, which created a second evaluation row. An unfinished copy is hidden once
// a newer copy of the same user and case exists; the newest copy always shows, so an
// evaluation sent after a finished one is not hidden by it. Every ready copy stays.

const groupKey = (row) => (row?.user_id && row?.video_case_id ? `${row.user_id}\u0000${row.video_case_id}` : null);
const createdMs = (row) => {
  const value = Date.parse(row?.created_at);
  return Number.isFinite(value) ? value : 0;
};
const newestFirst = (a, b) => createdMs(b) - createdMs(a) || Number(b.id) - Number(a.id);

export function collapseSupersededEvaluations(rows) {
  const groups = new Map();
  for (const row of rows ?? []) {
    const key = groupKey(row);
    if (!key) continue;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(row);
  }
  const visible = new Set();
  for (const group of groups.values()) {
    const ready = group.filter((row) => row.document_status === "ready");
    // A ready copy that never produced a document (its path columns are known and empty)
    // is hidden when another ready copy of the case has one.
    const known = (row) => "pdf_storage_path" in row || "docx_storage_path" in row;
    const hasDocument = (row) => Boolean(row.pdf_storage_path || row.docx_storage_path);
    const withDocument = ready.filter(hasDocument);
    const shown = withDocument.length > 0 ? ready.filter((row) => hasDocument(row) || !known(row)) : ready;
    shown.forEach((row) => visible.add(row));
    const newest = [...group].sort(newestFirst)[0];
    if (newest.document_status !== "ready") visible.add(newest);
  }
  return (rows ?? []).filter((row) => !groupKey(row) || visible.has(row));
}

// The newer ready copy that replaces an unfinished evaluation, or null. A ready copy
// older than the record does not replace it: the record is a later evaluation.
export function findSupersedingEvaluation(record, siblings) {
  const key = groupKey(record);
  if (!key || record.document_status === "ready") return null;
  const ready = (siblings ?? []).filter(
    (row) => row.id !== record.id && groupKey(row) === key && row.document_status === "ready" && newestFirst(row, record) < 0,
  );
  return ready.sort(newestFirst)[0] ?? null;
}

// Ids of the rows that collapseSupersededEvaluations would hide.
export function findSupersededIds(rows) {
  const visible = new Set(collapseSupersededEvaluations(rows).map((row) => row.id));
  return new Set((rows ?? []).filter((row) => !visible.has(row.id)).map((row) => row.id));
}

const normalizeText = (value) => (typeof value === "string" ? value.trim().toLowerCase() : "");
const orderSubjectKey = (row) => {
  const order = normalizeText(row?.order_number);
  const subject = normalizeText(row?.subject_name);
  return order && subject ? `${order}\u0000${subject}` : null;
};

// Stuck jobs whose work has since been completed: some ready evaluation (any submitter) carries the
// same order number and subject name. Returns the evaluation_ids to hide from the stuck-jobs list.
export function findStuckSupersededByReady(stuckRows, readyRows) {
  const readyKeys = new Set((readyRows ?? []).map(orderSubjectKey).filter(Boolean));
  const hidden = new Set();
  for (const row of stuckRows ?? []) {
    const key = orderSubjectKey(row);
    if (key && readyKeys.has(key)) hidden.add(row.evaluation_id);
  }
  return hidden;
}
