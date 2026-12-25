import { useEffect, useState } from "react";
import { Link, Navigate, useLocation, useNavigate, useParams } from "react-router-dom";

import ConfirmModal from "../components/ConfirmModal";
import MainNavbar from "../components/MainNavbar";
import { useAuthRole } from "../hooks/useAuthRole";
import { useLanguage } from "../i18n/useLanguage";
import { normalizeRole, roleAtLeast } from "../lib/roles";
import { supabase } from "../lib/supabaseClient";
import { buildDocumentDownloadUrl } from "../services/documentDownload.js";
import { EvaluationDeleteError, deleteEvaluationById } from "../services/evaluationDeleteCore.js";
import { findSupersedingEvaluation } from "../services/evaluationSupersedeCore.js";
import { isEvaluationStuck } from "../services/stuckEvaluationCore.js";
import { getStuckEvaluationReport, reportStuckEvaluation } from "../services/stuckEvaluationService";

function minutesSince(iso: string | null | undefined) {
  const started = Date.parse(iso ?? "");
  return Number.isFinite(started) ? Math.max(0, Math.floor((Date.now() - started) / 60000)) : null;
}

const DOCUMENTS_BUCKET = "evaluation-documents";

type PreviewRecord = {
  id: number;
  user_id: string | null;
  order_number: string | null;
  subject_name: string | null;
  overall_suggestion: string | null;
  video_case_id: string | null;
  pdf_storage_path: string | null;
  docx_storage_path: string | null;
  document_status: "pending" | "ready" | "failed";
  document_error: string | null;
  created_at: string;
};

type ArtifactUrls = {
  source: "storage";
  previewUrl: string | null;
  pdfUrl: string | null;
  docxUrl: string | null;
};

export default function PreviewPage() {
  const location = useLocation();
  const navigate = useNavigate();
  const { t } = useLanguage();
  const { docId } = useParams<{ docId: string }>();
  const evaluationId = Number(docId);
  const [loading, setLoading] = useState(true);
  const [record, setRecord] = useState<PreviewRecord | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [artifactUrls, setArtifactUrls] = useState<ArtifactUrls | null>(null);
  const [artifactLoading, setArtifactLoading] = useState(false);
  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const { user: authUser, role: authRole } = useAuthRole();
  const [stuckReported, setStuckReported] = useState<boolean | null>(null);
  const [reportingStuck, setReportingStuck] = useState(false);
  const [stuckReportError, setStuckReportError] = useState<string | null>(null);

  const dispatchError = (location.state as { dispatchError?: string } | null)?.dispatchError;
  const justSubmitted = Boolean((location.state as { justSubmitted?: boolean } | null)?.justSubmitted);
  const hasStorageArtifact = Boolean(record?.pdf_storage_path || record?.docx_storage_path);
  const isStuck = isEvaluationStuck(record);
  const isAdmin = roleAtLeast(normalizeRole(authRole), "admin");
  // RLS lets only the owner, a case leader or an admin delete; this page offers it to owner and admin.
  const canDelete = Boolean(record && authUser && (record.user_id === authUser.id || isAdmin));
  const canReportStuck = Boolean(record && authUser && (record.user_id === authUser.id || isAdmin));
  // The form reloads the owner's stored scores; only the owner can send them again.
  const canResubmit = Boolean(record && authUser && record.user_id === authUser.id && roleAtLeast(normalizeRole(authRole), "editor"));
  const resubmitPath = record
    ? `/form-submit?${record.video_case_id ? `caseId=${encodeURIComponent(record.video_case_id)}&` : ""}from=${record.id}`
    : "/form-submit";
  const elapsedMinutes = minutesSince(record?.created_at);

  useEffect(() => {
    if (!isStuck || !canReportStuck || !record) return;
    let cancelled = false;
    getStuckEvaluationReport(record.id)
      .then((report) => {
        if (!cancelled) setStuckReported(report.reported);
      })
      .catch(() => {
        // The notify button still works; the server refuses duplicate reports.
        if (!cancelled) setStuckReported(false);
      });
    return () => {
      cancelled = true;
    };
  }, [isStuck, canReportStuck, record?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const handleReportStuck = async () => {
    if (!record) return;
    try {
      setReportingStuck(true);
      setStuckReportError(null);
      await reportStuckEvaluation(record.id);
      setStuckReported(true);
    } catch (error) {
      setStuckReportError(error instanceof Error ? error.message : t("preview.stuckReportFailed"));
    } finally {
      setReportingStuck(false);
    }
  };

  useEffect(() => {
    const loadPreview = async () => {
      if (!Number.isInteger(evaluationId) || evaluationId <= 0) {
        setErrorMessage(t("preview.invalidRequest"));
        setLoading(false);
        return;
      }

      const { data, error } = await supabase
        .from("evaluations")
        .select("id, user_id, order_number, subject_name, overall_suggestion, video_case_id, pdf_storage_path, docx_storage_path, document_status, document_error, created_at")
        .eq("id", evaluationId)
        .maybeSingle();

      if (error) {
        setErrorMessage(error.message);
        setLoading(false);
        return;
      }

      if (!data) {
        setErrorMessage(t("preview.notFound"));
        setLoading(false);
        return;
      }

      const loaded = data as PreviewRecord;
      // A stuck evaluation whose case was resubmitted and finished opens the finished copy.
      // Not right after a submit: the evaluation just sent is the one to follow.
      if (!justSubmitted && loaded.document_status !== "ready" && loaded.user_id && loaded.video_case_id) {
        const { data: siblings } = await supabase
          .from("evaluations")
          .select("id, user_id, video_case_id, document_status, created_at")
          .eq("user_id", loaded.user_id)
          .eq("video_case_id", loaded.video_case_id)
          .eq("document_status", "ready");
        const replacement = findSupersedingEvaluation(loaded, siblings ?? []);
        if (replacement) {
          navigate(`/preview/${replacement.id}`, { replace: true });
          return;
        }
      }

      setRecord(loaded);
      setLoading(false);
    };

    void loadPreview();
  }, [evaluationId, navigate, t, justSubmitted]);

  useEffect(() => {
    if (!record || record.document_status !== "pending") {
      return;
    }

    const intervalId = window.setInterval(async () => {
      const { data, error } = await supabase
        .from("evaluations")
        .select("id, user_id, order_number, subject_name, overall_suggestion, video_case_id, pdf_storage_path, docx_storage_path, document_status, document_error, created_at")
        .eq("id", evaluationId)
        .maybeSingle();

      if (!error && data) {
        setRecord(data as PreviewRecord);
      }
    }, 5000);

    return () => {
      window.clearInterval(intervalId);
    };
  }, [evaluationId, record]);

  useEffect(() => {
    const loadArtifactUrls = async () => {
      if (!record || record.document_status !== "ready" || !hasStorageArtifact) {
        setArtifactUrls(null);
        return;
      }

      setArtifactLoading(true);

      const [pdfSigned, docxSigned] = await Promise.all([
        record.pdf_storage_path
          ? supabase.storage.from(DOCUMENTS_BUCKET).createSignedUrl(record.pdf_storage_path, 60 * 60)
          : Promise.resolve({ data: null, error: null }),
        record.docx_storage_path && isAdmin
          ? supabase.storage.from(DOCUMENTS_BUCKET).createSignedUrl(record.docx_storage_path, 60 * 60)
          : Promise.resolve({ data: null, error: null }),
      ]);

      if (pdfSigned.error || docxSigned.error) {
        setArtifactUrls(null);
        setErrorMessage(
          `${pdfSigned.error?.message || docxSigned.error?.message || t("preview.resolveFailed")} Bucket: ${DOCUMENTS_BUCKET}. Path: ${record.pdf_storage_path || record.docx_storage_path || "-"}`,
        );
        setArtifactLoading(false);
        return;
      }

      setArtifactUrls({
        source: "storage",
        previewUrl: pdfSigned.data?.signedUrl ?? null,
        pdfUrl: pdfSigned.data?.signedUrl ?? null,
        docxUrl: docxSigned.data?.signedUrl ?? null,
      });
      setArtifactLoading(false);
    };

    void loadArtifactUrls();
  }, [hasStorageArtifact, isAdmin, record, t]);

  const handleDelete = async () => {
    if (!record) {
      return;
    }

    try {
      setDeleting(true);
      setErrorMessage(null);

      const {
        data: { user },
        error: authError,
      } = await supabase.auth.getUser();

      if (authError || !user) {
        navigate("/", { replace: true });
        return;
      }

      await deleteEvaluationById(supabase, record.id);

      navigate("/my-forms", { replace: true });
    } catch (error) {
      console.error("Failed to delete preview record:", error);
      if (error instanceof EvaluationDeleteError && error.code === "in_use") {
        setErrorMessage(t("myForms.deleteUsedInSummary"));
      } else if (error instanceof EvaluationDeleteError && error.code === "not_allowed") {
        setErrorMessage(t("myForms.deleteNotAllowed"));
      } else {
        setErrorMessage(error instanceof Error ? error.message : t("myForms.deleteFailed"));
      }
    } finally {
      setDeleting(false);
      setDeleteConfirmOpen(false);
    }
  };

  if (!docId) {
    return <Navigate to="/my-forms" replace />;
  }

  return (
    <div className="page-canvas min-h-screen">
      <MainNavbar />
      <ConfirmModal
        isOpen={deleteConfirmOpen}
        title={t("myForms.deleteTitle")}
        message={t("myForms.deleteMessage", {
          label: record?.subject_name || t("myForms.untitled"),
        })}
        variant="danger"
        onCancel={() => {
          if (!deleting) setDeleteConfirmOpen(false);
        }}
        onConfirm={() => void handleDelete()}
        confirmLabel={t("myForms.confirmDelete")}
        cancelLabel={t("common.cancel")}
        confirmDisabled={deleting}
      />

      <main className="mx-auto flex w-full max-w-7xl flex-col gap-4 px-4 py-6 md:py-8">
        <section className="ui-hover-card rounded-2xl border border-slate-200 bg-white p-4 shadow-sm md:p-6">
          <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
            <div>
              <p className="text-xs font-semibold text-slate-500">
                {t("preview.documentLabel")}
              </p>
              <h2 className="mt-1 text-lg font-semibold text-slate-900 md:text-xl">
                {record?.subject_name || t("preview.generatedDoc")}
              </h2>
              {record?.video_case_id && (
                <p className="mt-2 text-xs text-slate-500">
                  Video ID: {record.video_case_id} · <span className="font-medium text-[#04418b]">Linked video</span>
                </p>
              )}
              {location.state && "generated" in (location.state as Record<string, unknown>) && (
                <p className="mt-2 text-sm font-medium text-emerald-600">
                  {t("preview.generatedSuccess")}
                </p>
              )}
            </div>

            <div className="flex flex-col gap-2 sm:flex-row">
              {artifactUrls && record?.document_status === "ready" && (
                <>
                  {artifactUrls.docxUrl && (
                    <a
                      href={buildDocumentDownloadUrl(artifactUrls.docxUrl, record.subject_name, "docx", `evaluation-${record.id}`)}
                      target="_blank"
                      rel="noreferrer"
                      className="btn-primary text-center"
                    >
                      {t("preview.downloadDocx")}
                    </a>
                  )}
                  {artifactUrls.pdfUrl && (
                    <a
                      href={buildDocumentDownloadUrl(artifactUrls.pdfUrl, record.subject_name, "pdf", `evaluation-${record.id}`)}
                      target="_blank"
                      rel="noreferrer"
                      className="btn-secondary text-center"
                    >
                      {t("preview.downloadPdf")}
                    </a>
                  )}
                </>
              )}
              <Link to="/my-forms" className="btn-secondary text-center">
                {t("preview.backToMyForms")}
              </Link>
              {canDelete && (
                <button
                  type="button"
                  onClick={() => setDeleteConfirmOpen(true)}
                  disabled={deleting}
                  className="btn-danger text-center"
                >
                  {t("myForms.delete")}
                </button>
              )}
            </div>
          </div>
        </section>

        {loading ? (
          <section className="rounded-2xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500 shadow-sm">
            {t("preview.loading")}
          </section>
        ) : errorMessage ? (
          <section className="rounded-2xl border border-red-200 bg-red-50 p-8 text-center text-sm text-red-700 shadow-sm">
            {errorMessage}
          </section>
        ) : record?.document_status === "failed" ? (
          <section className="rounded-2xl border border-red-200 bg-red-50 p-8 shadow-sm">
            <h3 className="text-base font-semibold text-red-800">{t("preview.generationFailed")}</h3>
            <p className="mt-2 text-sm text-red-700">
              {/\(HTTP 429\)/.test(record.document_error || "")
                ? t("myForms.failedQuota")
                : record.document_error || t("preview.generatorNoDoc")}
            </p>
            {canResubmit && (
              <div className="mt-4 flex flex-col gap-2 sm:flex-row sm:items-center">
                <Link to={resubmitPath} className="btn-primary text-center">
                  {t("preview.resubmit")}
                </Link>
                <p className="text-sm text-red-700">{t("preview.resubmitHint")}</p>
              </div>
            )}
          </section>
        ) : record?.document_status !== "ready" || artifactLoading || !hasStorageArtifact ? (
          <section className="rounded-2xl border border-amber-200 bg-amber-50 p-8 shadow-sm">
            <h3 className="text-base font-semibold text-amber-900">
              {isStuck ? t("preview.stuckTitle") : t("preview.processingTitle")}
            </h3>
            <p className="mt-2 text-sm text-amber-800">
              {isStuck ? t("preview.stuckDesc") : justSubmitted ? t("preview.justSubmitted") : t("preview.processingDesc")}
            </p>
            {record?.document_status === "pending" && (
              <ol className="mt-5 space-y-3" aria-label={t("preview.processingTitle")}>
                {[
                  { key: "saved", label: t("preview.stepSaved"), state: "done" },
                  { key: "sent", label: t("preview.stepSent"), state: dispatchError ? "error" : "done" },
                  {
                    key: "generating",
                    label: t("preview.stepGenerating"),
                    state: dispatchError ? "todo" : "current",
                    detail: elapsedMinutes !== null && !dispatchError
                      ? `${t("preview.elapsed", { minutes: elapsedMinutes })}${isStuck ? "" : ` · ${t("preview.stuckHint")}`}`
                      : null,
                  },
                  { key: "ready", label: t("preview.stepReady"), state: "todo" },
                ].map((item, index) => (
                  <li key={item.key} className="flex items-start gap-3">
                    <span
                      aria-hidden="true"
                      className={`inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-xs font-semibold ${
                        item.state === "done"
                          ? "bg-emerald-700 text-white"
                          : item.state === "current"
                            ? "bg-primary text-white ring-4 ring-primary/20"
                            : item.state === "error"
                              ? "bg-red-700 text-white"
                              : "border border-amber-400 text-amber-800"
                      }`}
                    >
                      {item.state === "done" ? "✓" : item.state === "error" ? "!" : index + 1}
                    </span>
                    <span className="flex flex-col">
                      <span className={`text-sm ${item.state === "current" ? "font-semibold text-amber-950" : "text-amber-900"}`}>
                        {item.label}
                      </span>
                      {item.detail && <span className="text-xs text-amber-800">{item.detail}</span>}
                    </span>
                  </li>
                ))}
              </ol>
            )}
            {justSubmitted && (
              <div className="mt-5">
                <Link to="/form-submit" className="btn-secondary text-sm">
                  {t("preview.nextEvaluation")}
                </Link>
              </div>
            )}
            {isStuck && canReportStuck && (
              <div className="mt-4 flex flex-wrap items-center gap-3">
                {stuckReported ? (
                  <p className="text-sm font-semibold text-amber-900">{t("preview.stuckReported")}</p>
                ) : (
                  <button
                    type="button"
                    onClick={() => void handleReportStuck()}
                    disabled={reportingStuck || stuckReported === null}
                    className="btn-primary text-sm"
                  >
                    {reportingStuck ? t("preview.stuckReporting") : t("preview.stuckReport")}
                  </button>
                )}
                {isAdmin && (
                  <Link to="/admin/stuck-jobs" className="btn-secondary text-sm">
                    {t("preview.stuckAdminList")}
                  </Link>
                )}
              </div>
            )}
            {stuckReportError && (
              <p role="alert" className="mt-3 text-sm text-red-700">
                {stuckReportError}
              </p>
            )}
            {(record?.document_error || dispatchError) && (
              <p role="alert" className="mt-3 text-sm text-amber-900">
                {record?.document_error || dispatchError}
              </p>
            )}
            {record?.document_status === "ready" && !hasStorageArtifact && (
              <p className="mt-3 text-xs text-amber-700">
                Document status is ready, but pdf_storage_path and docx_storage_path are still empty.
              </p>
            )}
          </section>
        ) : artifactUrls?.previewUrl ? (
          <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
            <p className="border-b border-slate-200 px-4 py-3 text-sm text-slate-500">
              {t("preview.pdfFallback")}
            </p>
            <iframe
              title="Generated document preview"
              src={artifactUrls.previewUrl}
              className="h-[800px] w-full"
            />
          </section>
        ) : (
          <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
            <dl className="grid gap-4 text-sm md:grid-cols-2">
              <div>
                <dt className="font-semibold text-slate-700">Evaluation ID</dt>
                <dd className="mt-1 text-slate-900">{record?.id}</dd>
              </div>
              <div>
                <dt className="font-semibold text-slate-700">User ID</dt>
                <dd className="mt-1 break-all text-slate-900">{record?.user_id || "-"}</dd>
              </div>
              <div>
                <dt className="font-semibold text-slate-700">Order number</dt>
                <dd className="mt-1 text-slate-900">{record?.order_number || "-"}</dd>
              </div>
              <div>
                <dt className="font-semibold text-slate-700">Created at</dt>
                <dd className="mt-1 text-slate-900">
                  {record?.created_at ? new Date(record.created_at).toLocaleString() : "-"}
                </dd>
              </div>
              <div className="md:col-span-2">
                <dt className="font-semibold text-slate-700">Overall suggestion</dt>
                <dd className="mt-1 whitespace-pre-wrap text-slate-900">
                  {record?.overall_suggestion || "-"}
                </dd>
              </div>
            </dl>
          </section>
        )}
      </main>
    </div>
  );
}
