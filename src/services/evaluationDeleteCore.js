// Deleting an evaluation.
//
// The delete-evaluation Edge Function deletes the row with the caller's own JWT, so RLS on
// public.evaluations decides who may delete (owner, or case leader/admin for evaluations that
// belong to a case), and then removes the PDF/DOCX files that nothing else references.
//
// If that function is not deployed or cannot be reached (its reply carries no `reason`), the row
// alone is deleted from the browser, again leaving the decision to RLS. That query must not add
// its own user_id filter: that would stop an admin or case leader from deleting an evaluation the
// policy allows.

export class EvaluationDeleteError extends Error {
  /** @param {"in_use" | "not_allowed" | "failed"} code */
  constructor(code, message) {
    super(message);
    this.name = "EvaluationDeleteError";
    this.code = code;
  }
}

function errorForReason(reason) {
  if (reason === "in_use") return new EvaluationDeleteError("in_use", "Evaluation is used by a combined summary.");
  if (reason === "forbidden" || reason === "not_found" || reason === "unauthorized") {
    return new EvaluationDeleteError("not_allowed", "Evaluation cannot be deleted by this user.");
  }
  return new EvaluationDeleteError("failed", `Delete failed (${reason}).`);
}

// supabase-js puts the HTTP reply of a non-2xx function call on error.context.
async function readReason(error) {
  const context = error?.context;
  if (!context || typeof context.clone !== "function") return null;
  try {
    const body = await context.clone().json();
    return typeof body?.reason === "string" ? body.reason : null;
  } catch {
    return null;
  }
}

export async function deleteEvaluationRow(client, id) {
  const { data, error } = await client
    .from("evaluations")
    .delete()
    .eq("id", id)
    .select("id")
    .maybeSingle();

  if (error) {
    // 23503: a combined summary still references this evaluation (ON DELETE RESTRICT).
    if (error.code === "23503") throw new EvaluationDeleteError("in_use", error.message);
    throw new EvaluationDeleteError("failed", error.message);
  }

  // RLS hides rows the caller may not delete, so "no row" means not allowed (or already gone).
  if (!data) throw new EvaluationDeleteError("not_allowed", "No evaluation was deleted.");
}

export async function deleteEvaluationById(client, id) {
  const evaluationId = Number(id);
  let result;
  try {
    result = await client.functions.invoke("delete-evaluation", { body: { evaluationId } });
  } catch (error) {
    result = { data: null, error };
  }

  const { data, error } = result ?? {};
  if (!error && data?.ok) return;

  const reason = error ? await readReason(error) : (typeof data?.reason === "string" ? data.reason : null);
  if (reason) throw errorForReason(reason);

  console.warn("delete-evaluation is unavailable; deleting the database row only.", error);
  await deleteEvaluationRow(client, evaluationId);
}
