import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";

import MainNavbar from "../components/MainNavbar";
import { getLikertLabels, getSections, type LikertValue, type Section } from "../config/sections";
import { useAuthRole } from "../hooks/useAuthRole";
import { useLanguage } from "../i18n/useLanguage";
import { normalizeRole, type AppRole } from "../lib/roles";
import { supabase } from "../lib/supabaseClient";
import { roleRequestService } from "../services/roleRequestService";
import { resolveVideoCaseMembership } from "../services/videoCaseService";
import { buildVideoCaseKey } from "../services/videoCaseIdentity";
import type { EvaluationPayload, Rubric } from "../services/evaluationService";

const MAX_VIDEO_SIZE_BYTES = 1024 * 1024 * 1024;
const MAX_LEGACY_VIDEO_SIZE_BYTES = 500 * 1024 * 1024;

const VIDEO_UPLOAD_API_URL = import.meta.env.VITE_UPLOAD_VIDEO_API_URL;
const VIDEO_UPLOAD_MODE = (import.meta.env.VITE_VIDEO_UPLOAD_MODE || "r2").toLowerCase();
const IS_LEGACY_UPLOAD_MODE = VIDEO_UPLOAD_MODE === "legacy";

type N8nRubricItem = {
  key: string;
  name: string;
  scores: number[];
};

type N8nEvaluationPayload = {
  evaluation_id: number;
  created_by: string;
  employee_number?: string;
  order_number: string;
  subjectName: string;
  email?: string;
  rubric: N8nRubricItem[];
  suggestions: string[];
  overallSuggestionRaw: string;
  hasVideo: boolean;
  video?: R2UploadedVideo;
};

type SubmissionProgress = {
  percent: number;
  label: string;
};

type R2PresignResponse = {
  provider: "cloudflare-r2";
  bucket: string;
  objectKey: string;
  uploadUrl: string;
  downloadUrl: string;
  uploadExpiresIn: number;
  downloadExpiresIn: number;
};

type R2UploadedVideo = {
  provider: "cloudflare-r2";
  bucket: string;
  objectKey: string;
  downloadUrl: string;
  fileName: string;
  mimeType: string;
  fileSize: number;
};

const N8N_RUBRIC_SECTIONS: Record<string, { key: string; name: string }> = {
  "1": { key: "language_and_script", name: "Language & Script" },
  "2": { key: "camera_angle", name: "Camera Angle" },
  "3": { key: "composition", name: "Composition" },
  "4": { key: "narrator", name: "Narrator" },
  "5": { key: "story_sequence", name: "Story Sequence" },
  "6": { key: "scene_and_location", name: "Scene & Location" },
  "7": { key: "lighting", name: "Lighting" },
  "8": { key: "audio", name: "Audio" },
  "9": { key: "graphics_and_visuals", name: "Graphics & Visuals" },
};

function formatBytes(bytes: number) {
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(1)} GB`;
}

// Returns a translation key, or null when the file can be sent.
function getVideoFileErrorKey(file: File | null) {
  if (!file) return "form.videoRequired";
  const fileName = file.name.toLowerCase();
  const isSupportedVideo = fileName.endsWith(".mp4") || fileName.endsWith(".m4v");
  if (!isSupportedVideo) return "form.videoType";
  const maxVideoSize = IS_LEGACY_UPLOAD_MODE ? MAX_LEGACY_VIDEO_SIZE_BYTES : MAX_VIDEO_SIZE_BYTES;
  if (file.size > maxVideoSize) {
    return IS_LEGACY_UPLOAD_MODE ? "form.videoTooLargeLegacy" : "form.videoTooLarge";
  }
  return null;
}

const DRAFT_KEY_PREFIX = "via-evaluation-draft";
const DRAFT_VERSION = 1;

type EvaluationDraft = {
  v: number;
  orderNumber: string;
  subjectName: string;
  answers: Record<string, Record<string, LikertValue | undefined>>;
  comment: string;
  submissionMode: "data_only" | "with_video";
  step: number;
  savedAt: number;
};

function readDraft(key: string): EvaluationDraft | null {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as EvaluationDraft;
    return parsed && parsed.v === DRAFT_VERSION && typeof parsed.answers === "object" ? parsed : null;
  } catch {
    return null;
  }
}

function writeDraft(key: string, draft: EvaluationDraft | null) {
  try {
    if (draft) window.localStorage.setItem(key, JSON.stringify(draft));
    else window.localStorage.removeItem(key);
  } catch {
    // Storage can be full or blocked (private mode); the form still works without a draft.
  }
}

function toLikert(value: unknown): LikertValue | undefined {
  const n = Number(value);
  return Number.isInteger(n) && n >= 1 && n <= 5 ? (n as LikertValue) : undefined;
}

// Keeps only scores 1-5 for the questions the form has, whatever a draft or a stored rubric holds.
function sanitizeAnswers(source: unknown, sections: Section[]) {
  const input = (source && typeof source === "object" ? source : {}) as Record<string, Record<string, unknown> | undefined>;
  return sections.reduce<Record<string, Record<string, LikertValue | undefined>>>((acc, section) => {
    acc[section.id] = section.questions.reduce<Record<string, LikertValue | undefined>>((questionAcc, question) => {
      questionAcc[question.id] = toLikert(input[section.id]?.[question.id]);
      return questionAcc;
    }, {});
    return acc;
  }, {});
}

function isTypingTarget(target: EventTarget | null) {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || target.isContentEditable;
}
function normalizeScore(value: unknown): number {
  const n = Math.round(Number(value || 0));
  return n >= 1 && n <= 5 ? n : 0;
}

function getR2PresignUrl() {
  const uploadUrl = new URL(VIDEO_UPLOAD_API_URL, window.location.origin);
  uploadUrl.pathname = "/api/r2-presign-upload";
  uploadUrl.search = "";
  return uploadUrl.toString();
}

function readJsonError(responseText: string) {
  if (!responseText) {
    return "";
  }

  try {
    const payload = JSON.parse(responseText) as {
      error?: unknown;
      message?: unknown;
    };
    if (typeof payload.error === "string" && payload.error) {
      return payload.error;
    }
    if (typeof payload.message === "string" && payload.message) {
      return payload.message;
    }
  } catch {
    // Fall back to returning the raw response text below.
  }

  return responseText;
}

function assertR2PresignResponse(value: R2PresignResponse) {
  if (
    value.provider !== "cloudflare-r2" ||
    !value.uploadUrl ||
    !value.downloadUrl ||
    !value.objectKey
  ) {
    throw new Error("R2 upload URL request returned an incomplete response.");
  }
}

function createSubmissionId() {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) {
    return crypto.randomUUID();
  }

  return `${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function buildVideoCaseDisplayLabel(orderNumber: string, subjectName: string) {
  const orderPart = orderNumber.trim();
  const subjectPart = subjectName.trim();

  if (!orderPart || !subjectPart) {
    return "";
  }

  return `${orderPart}-${subjectPart}`;
}

function FormSubmit() {
  const navigate = useNavigate();
  const location = useLocation();
  const { language, t } = useLanguage();
  const sections = useMemo(() => getSections(language), [language]);
  const likertLabels = getLikertLabels(language);
  const videoInputRef = useRef<HTMLInputElement | null>(null);
  const legacyVideoCaseUi = language === "th"
    ? {
        title: "à¸à¸¥à¸¸à¹ˆà¸¡à¸§à¸´à¸”à¸µà¹‚à¸­",
        description: "à¸£à¸°à¸šà¸šà¸ˆà¸°à¸ªà¸£à¹‰à¸²à¸‡à¸£à¸«à¸±à¸ªà¹€à¸„à¸ªà¸ˆà¸²à¸à¹€à¸¥à¸‚à¸—à¸µà¹ˆà¸ªà¸±à¹ˆà¸‡à¸‡à¸²à¸™ à¸Šà¸·à¹ˆà¸­à¸«à¸±à¸§à¸‚à¹‰à¸­ à¹à¸¥à¸°à¸£à¸«à¸±à¸ªà¸ªà¸±à¹‰à¸™à¸­à¸±à¸•à¹‚à¸™à¸¡à¸±à¸•à¸´",
        keyLabel: "à¸£à¸«à¸±à¸ªà¸à¸¥à¸¸à¹ˆà¸¡à¸§à¸´à¸”à¸µà¹‚à¸­",
        keyPlaceholder: "à¹€à¸Šà¹ˆà¸™ video-001",
        leaderLabel: "à¸‰à¸±à¸™à¹€à¸›à¹‡à¸™à¸«à¸±à¸§à¸«à¸™à¹‰à¸²à¸Šà¸¸à¸”à¸™à¸µà¹‰",
        leaderDescription: "à¸–à¹‰à¸²à¹€à¸„à¸ªà¸™à¸µà¹‰à¸¢à¸±à¸‡à¹„à¸¡à¹ˆà¸¡à¸µà¸«à¸±à¸§à¸«à¸™à¹‰à¸² à¸„à¸¸à¸“à¸ªà¸²à¸¡à¸²à¸£à¸–à¸£à¸±à¸šà¸šà¸—à¸«à¸±à¸§à¸«à¸™à¹‰à¸²à¹„à¸”à¹‰",
        keyRequired: "à¸à¸£à¸¸à¸“à¸²à¸£à¸°à¸šà¸¸à¹€à¸¥à¸‚à¸—à¸µà¹ˆà¸ªà¸±à¹ˆà¸‡à¸‡à¸²à¸™à¹à¸¥à¸°à¸Šà¸·à¹ˆà¸­à¸«à¸±à¸§à¸‚à¹‰à¸­",
        analyzing: "à¸à¸³à¸¥à¸±à¸‡à¸§à¸´à¹€à¸„à¸£à¸²à¸°à¸«à¹Œà¸§à¸´à¸”à¸µà¹‚à¸­",
      }
    : {
        title: "Video",
        description: "Enter the order number and subject name, then the system will generate the video key automatically.",
        keyLabel: "Video key (auto-generated)",
        keyPlaceholder: "e.g. 001-Test",
        leaderLabel: "I am the video leader",
        leaderDescription: "If the video has no leader yet, you can claim the role.",
        keyRequired: "Please enter an order number and a subject name.",
        analyzing: "Analyzing video",
      };
  void legacyVideoCaseUi;
  const videoCaseUi = language === "th"
    ? {
        title: "กลุ่มวิดีโอ",
        description: "ระบบจะสร้างวิดีโอจากเลขที่สั่งงานและชื่อหัวข้อโดยอัตโนมัติ เพื่อให้หลายคนประเมินงานเดียวกันได้",
        keyLabel: "Video",
        keyPlaceholder: "รอกรอกเลขที่สั่งงานและชื่อหัวข้อ",
        leaderLabel: "ฉันเป็นหัวหน้าวิดีโอนี้",
        leaderDescription: "หัวหน้าวิดีโอสามารถรวมผลของผู้ประเมินทุกคนและสั่งให้ AI วิเคราะห์ใหม่ได้",
        keyRequired: "กรุณาระบุเลขที่สั่งงานและชื่อหัวข้อ",
        analyzing: "กำลังวิเคราะห์วิดีโอ",
      }
    : {
        title: "Video",
        description: "The video entry is generated automatically from the order number and subject name so multiple people can review the same work.",
        keyLabel: "Video",
        keyPlaceholder: "Waiting for an order number and subject name",
        leaderLabel: "I am the video leader",
        leaderDescription: "The video leader can combine all reviewers' results and ask AI to analyze them again.",
        keyRequired: "Please enter an order number and a subject name.",
        analyzing: "Analyzing video",
      };
  const searchParams = new URLSearchParams(location.search);
  const videoCaseId = searchParams.get("caseId") || null;
  const resubmitFromRaw = Number(searchParams.get("from"));
  const resubmitFromId = Number.isInteger(resubmitFromRaw) && resubmitFromRaw > 0 ? resubmitFromRaw : null;
  const validateVideoFile = useCallback((file: File | null) => {
    const key = getVideoFileErrorKey(file);
    return key ? t(key) : null;
  }, [t]);

  const [orderNumber, setOrderNumber] = useState("");
  const [subjectName, setSubjectName] = useState("");
  const [answers, setAnswers] = useState<
    Record<string, Record<string, LikertValue | undefined>>
  >({});
  const [comment, setComment] = useState("");
  const [isSaving, setIsSaving] = useState(false);
  const [userEmail, setUserEmail] = useState<string | null>(null);
  const [authUserId, setAuthUserId] = useState<string | null>(null);
  const [submitErrorMessage, setSubmitErrorMessage] = useState<string | null>(null);
  const [submitSuccessMessage, setSubmitSuccessMessage] = useState<string | null>(null);
  // ProtectedRoute has already loaded the role; starting from it avoids flashing the
  // "need editor access" card while the profile query below is still in flight.
  const { role: authRole } = useAuthRole();
  const [userRole, setUserRole] = useState<AppRole>(authRole ?? "user");
  const [employeeNumber, setEmployeeNumber] = useState<string | null>(null);
  const [isRequestingRole, setIsRequestingRole] = useState(false);
  const [roleRequestMessage, setRoleRequestMessage] = useState<string | null>(null);
  const [showValidation, setShowValidation] = useState(false);
  const submittingRef = useRef(false);
  const [submissionMode, setSubmissionMode] = useState<"data_only" | "with_video">("data_only");
  const [selectedVideoFile, setSelectedVideoFile] = useState<File | null>(null);
  const [submissionProgress, setSubmissionProgress] = useState<SubmissionProgress | null>(null);
  const [loadedCaseId, setLoadedCaseId] = useState<string | null>(null);

  // Steps: 0 = video and title, 1..9 = one rubric section each, last = suggestion and review.
  const SETUP_STEP = 0;
  const REVIEW_STEP = sections.length + 1;
  const [step, setStep] = useState(SETUP_STEP);
  const [activeQuestion, setActiveQuestion] = useState<Record<string, string>>({});
  const [draftReady, setDraftReady] = useState(false);
  const [draftSavedAt, setDraftSavedAt] = useState<number | null>(null);
  const [formNotice, setFormNotice] = useState<"restored" | "resubmit" | "resubmitFailed" | null>(null);
  const draftDisabledRef = useRef(false);
  const questionRefs = useRef(new Map<string, HTMLDivElement>());
  const stepHeadingRef = useRef<HTMLHeadingElement | null>(null);
  const previousStepRef = useRef(step);
  const draftKey = authUserId ? `${DRAFT_KEY_PREFIX}:${authUserId}:${videoCaseId ?? "new"}` : null;
  const currentSection = step > SETUP_STEP && step < REVIEW_STEP ? sections[step - 1] : null;
  const totalQuestions = sections.reduce((sum, section) => sum + section.questions.length, 0);
  const countAnswered = (section: Section) =>
    section.questions.filter((question) => typeof answers[section.id]?.[question.id] === "number").length;
  const answeredTotal = sections.reduce((sum, section) => sum + countAnswered(section), 0);
  const firstUnansweredId = (section: Section) =>
    section.questions.find((question) => typeof answers[section.id]?.[question.id] !== "number")?.id ?? null;
  const activeQuestionId = currentSection
    ? activeQuestion[currentSection.id] ?? firstUnansweredId(currentSection) ?? currentSection.questions[0]?.id ?? null
    : null;

  useEffect(() => {
    void supabase.auth.getUser().then(({ data: { user } }) => {
      if (!user) {
        return;
      }

      setUserEmail(user.email ?? null);
      setAuthUserId(user.id);

      void supabase
        .from("user_information")
        .select("role, employee_number")
        .eq("auth_user_id", user.id)
        .maybeSingle()
        .then(({ data }) => {
          setUserRole(normalizeRole(data?.role));
          setEmployeeNumber(data?.employee_number ?? null);
        });
    });

  }, []);

  useEffect(() => {
    let cancelled = false;
    setLoadedCaseId(null);
    if (!videoCaseId) return;
    void supabase.from("video_cases").select("id, order_number, subject_name, deleted_at")
      .eq("id", videoCaseId).maybeSingle().then(({ data, error }) => {
        if (cancelled) return;
        if (data?.deleted_at) {
          setSubmitErrorMessage(t("form.caseInTrash"));
          return;
        }
        if (error || !data?.order_number || !data?.subject_name) {
          setSubmitErrorMessage(t("form.caseLoadFailed"));
          return;
        }
        setOrderNumber(data.order_number);
        setSubjectName(data.subject_name);
        setLoadedCaseId(data.id);
      });
    return () => { cancelled = true; };
  }, [videoCaseId, t]);

  // Restore an unfinished draft kept on this device (not when resending a failed evaluation).
  useEffect(() => {
    if (!draftKey || draftReady || resubmitFromId) return;
    const draft = readDraft(draftKey);
    if (draft) {
      setAnswers(sanitizeAnswers(draft.answers, sections));
      setComment(typeof draft.comment === "string" ? draft.comment : "");
      if (!videoCaseId) {
        setOrderNumber(typeof draft.orderNumber === "string" ? draft.orderNumber : "");
        setSubjectName(typeof draft.subjectName === "string" ? draft.subjectName : "");
      }
      setSubmissionMode(draft.submissionMode === "with_video" ? "with_video" : "data_only");
      setStep(Math.min(Math.max(SETUP_STEP, Math.trunc(Number(draft.step)) || SETUP_STEP), REVIEW_STEP));
      setDraftSavedAt(Number(draft.savedAt) || null);
      setFormNotice("restored");
    }
    setDraftReady(true);
  }, [draftKey, draftReady, resubmitFromId, videoCaseId, sections, REVIEW_STEP]);

  // Resending a failed evaluation: fill in its stored scores and suggestion, then open the review step.
  useEffect(() => {
    if (!resubmitFromId || !authUserId || draftReady) return;
    let cancelled = false;
    void supabase
      .from("evaluations")
      .select("id, order_number, subject_name, overall_suggestion, rubric")
      .eq("id", resubmitFromId)
      .eq("user_id", authUserId)
      .maybeSingle()
      .then(({ data, error }) => {
        if (cancelled) return;
        if (error || !data) {
          setFormNotice("resubmitFailed");
        } else {
          setAnswers(sanitizeAnswers(data.rubric, sections));
          setComment(data.overall_suggestion ?? "");
          if (!videoCaseId) {
            setOrderNumber(data.order_number ?? "");
            setSubjectName(data.subject_name ?? "");
          }
          setStep(REVIEW_STEP);
          setFormNotice("resubmit");
        }
        setDraftReady(true);
      });
    return () => {
      cancelled = true;
    };
  }, [resubmitFromId, authUserId, draftReady, videoCaseId, sections, REVIEW_STEP]);

  // Keep a draft on this device while the form is filled in. The video file cannot be kept.
  useEffect(() => {
    if (!draftKey || !draftReady || draftDisabledRef.current) return;
    const timer = window.setTimeout(() => {
      if (draftDisabledRef.current) return;
      const hasAnswers = Object.values(answers).some((section) =>
        Object.values(section ?? {}).some((value) => typeof value === "number"),
      );
      const hasContent = hasAnswers || Boolean(comment.trim()) || (!videoCaseId && Boolean(orderNumber.trim() || subjectName.trim()));
      if (!hasContent) {
        writeDraft(draftKey, null);
        setDraftSavedAt(null);
        return;
      }
      const savedAt = Date.now();
      writeDraft(draftKey, { v: DRAFT_VERSION, orderNumber, subjectName, answers, comment, submissionMode, step, savedAt });
      setDraftSavedAt(savedAt);
    }, 600);
    return () => window.clearTimeout(timer);
  }, [draftKey, draftReady, answers, comment, orderNumber, subjectName, submissionMode, step, videoCaseId]);

  // Move focus to the new step's heading so keyboard and screen reader users follow along.
  useEffect(() => {
    if (previousStepRef.current === step) return;
    previousStepRef.current = step;
    window.scrollTo({ top: 0 });
    stepHeadingRef.current?.focus({ preventScroll: true });
  }, [step]);

  useEffect(() => {
    if (!activeQuestionId) return;
    const element = questionRefs.current.get(activeQuestionId);
    if (!element) return;
    const reduceMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    element.scrollIntoView({ block: "nearest", behavior: reduceMotion ? "auto" : "smooth" });
  }, [activeQuestionId]);

  const answerQuestion = (sectionId: string, questionId: string, value: LikertValue, toggle: boolean) => {
    const sectionAnswers = answers[sectionId] ?? {};
    const nextValue = toggle && sectionAnswers[questionId] === value ? undefined : value;
    setAnswers((prev) => ({
      ...prev,
      [sectionId]: { ...(prev[sectionId] ?? {}), [questionId]: nextValue },
    }));
    const section = sections.find((item) => item.id === sectionId);
    let nextActive = questionId;
    if (section && nextValue !== undefined) {
      const nextAnswers = { ...sectionAnswers, [questionId]: nextValue };
      const index = section.questions.findIndex((question) => question.id === questionId);
      const ordered = [...section.questions.slice(index + 1), ...section.questions.slice(0, index)];
      nextActive = ordered.find((question) => typeof nextAnswers[question.id] !== "number")?.id ?? questionId;
    }
    setActiveQuestion((prev) => ({ ...prev, [sectionId]: nextActive }));
  };

  // Keys 1-5 answer the highlighted question while a rubric step is open.
  useEffect(() => {
    if (!currentSection || !activeQuestionId || isSaving) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || isTypingTarget(event.target)) return;
      const value = toLikert(event.key);
      if (!value) return;
      event.preventDefault();
      answerQuestion(currentSection.id, activeQuestionId, value, false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  });

  const goToStep = (nextStep: number) => {
    setStep(Math.min(Math.max(SETUP_STEP, nextStep), REVIEW_STEP));
  };

  // Same order as validateForm, so the step shown holds the message shown.
  const getFirstInvalidStep = () => {
    if (!authUserId) return REVIEW_STEP;
    if ((videoCaseId && loadedCaseId !== videoCaseId) || !orderNumber.trim() || !subjectName.trim()) return SETUP_STEP;
    const sectionIndex = sections.findIndex((section) => countAnswered(section) < section.questions.length);
    if (sectionIndex >= 0) return sectionIndex + 1;
    if (!comment.trim()) return REVIEW_STEP;
    if (submissionMode === "with_video") return SETUP_STEP;
    return REVIEW_STEP;
  };

  const discardDraft = () => {
    if (draftKey) writeDraft(draftKey, null);
    setAnswers({});
    setComment("");
    if (!videoCaseId) {
      setOrderNumber("");
      setSubjectName("");
    }
    setSubmissionMode("data_only");
    setSelectedVideoFile(null);
    if (videoInputRef.current) videoInputRef.current.value = "";
    setShowValidation(false);
    setSubmitErrorMessage(null);
    setActiveQuestion({});
    setDraftSavedAt(null);
    setFormNotice(null);
    setStep(SETUP_STEP);
  };

  const buildRubric = (): Rubric => {
    const rubric: Rubric = {};

    sections.forEach((section) => {
      const sectionAnswers = answers[section.id] ?? {};
      rubric[section.id] = {};

      section.questions.forEach((question) => {
        const value = sectionAnswers[question.id];
        rubric[section.id][question.id] = typeof value === "number" ? value : null;
      });
    });

    return rubric;
  };

  const validateForm = useCallback((): string | null => {
    if (videoCaseId && loadedCaseId !== videoCaseId) return t("form.caseLoading");
    if (!authUserId) {
      return t("form.sessionNotReady");
    }

    if (!orderNumber.trim()) {
      return t("form.fillOrderNumber");
    }

    if (!subjectName.trim()) {
      return t("form.fillSubjectName");
    }

    for (const section of sections) {
      const sectionAnswers = answers[section.id] ?? {};

      for (const question of section.questions) {
        const value = sectionAnswers[question.id];
        if (typeof value !== "number") {
          return t("form.fillAllRubric", { section: section.title });
        }
      }
    }

    if (!comment.trim()) {
      return t("form.fillOverallSuggestion");
    }

    if (submissionMode === "with_video") {
      if (!VIDEO_UPLOAD_API_URL) {
        return t("form.uploadNotConfigured");
      }
      const videoError = validateVideoFile(selectedVideoFile);
      if (videoError) {
        return videoError;
      }

    }

    return null;
  }, [videoCaseId, loadedCaseId, authUserId, orderNumber, subjectName, sections, answers, comment, submissionMode, selectedVideoFile, validateVideoFile, t]);

  const buildPayload = (): EvaluationPayload | null => {
    if (!authUserId) {
      return null;
    }

    return {
      user_id: authUserId,
      order_number: orderNumber.trim(),
      subject_name: subjectName.trim(),
      overall_suggestion: comment.trim(),
      rubric: buildRubric(),
      Email: userEmail || undefined,
      video_case_id: videoCaseId || undefined,
    };
  };

  const resetForm = () => {
    setOrderNumber("");
    setSubjectName("");
    setAnswers({});
    setComment("");
    setSelectedVideoFile(null);
    setSubmissionMode("data_only");
    setShowValidation(false);
    if (videoInputRef.current) videoInputRef.current.value = "";
  };

  const isOrderNumberInvalid = showValidation && !orderNumber.trim();
  const isSubjectNameInvalid = showValidation && !subjectName.trim();
  const isCommentInvalid = showValidation && !comment.trim();
  const isVideoInvalid =
    showValidation &&
    submissionMode === "with_video" &&
    Boolean(validateVideoFile(selectedVideoFile));
  const generatedCaseKey = buildVideoCaseKey(orderNumber, subjectName);
  const displayCaseLabel = buildVideoCaseDisplayLabel(orderNumber, subjectName);

  useEffect(() => {
    if (!showValidation) {
      return;
    }

    setSubmitErrorMessage(validateForm());
  }, [
    authUserId,
    orderNumber,
    subjectName,
    answers,
    comment,
    submissionMode,
    selectedVideoFile,
    showValidation,
    language,
    validateForm,
  ]);

  const handleSubmissionModeChange = (mode: "data_only" | "with_video") => {
    setSubmissionMode(mode);
    if (mode === "data_only") {
      setSelectedVideoFile(null);
      if (videoInputRef.current) videoInputRef.current.value = "";
    }
    if (showValidation) {
      setSubmitErrorMessage(null);
    }
  };

  const handleVideoChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0] ?? null;
    setSelectedVideoFile(file);
    if (showValidation) {
      setSubmitErrorMessage(file ? validateVideoFile(file) : validateVideoFile(null));
    }
  };

  const saveEvaluation = async (
    payload: EvaluationPayload,
    options: {
      videoCaseId: string | null;
      analysisAiModel: string | null;
      analysisAiOutput: Record<string, unknown> | null;
      analysisAiRawText: string | null;
    },
  ) => {
    const {
      data: { user },
      error: userError,
    } = await supabase.auth.getUser();

    if (userError || !user) {
      throw new Error(t("form.sessionNotReady"));
    }

    // A failed or stuck evaluation of this case is reopened so it keeps its number
    // instead of leaving a second row behind. Any error here falls back to a new row.
    if (options.videoCaseId) {
      const reopened = await supabase.rpc("reopen_unfinished_evaluation", {
        p_video_case_id: options.videoCaseId,
        p_order_number: payload.order_number ?? null,
        p_subject_name: payload.subject_name,
        p_overall_suggestion: payload.overall_suggestion ?? null,
        p_rubric: payload.rubric,
        p_analysis_ai_model: options.analysisAiModel,
        p_analysis_ai_output: options.analysisAiOutput,
        p_analysis_ai_raw_text: options.analysisAiRawText,
      });
      const reopenedId = Number(reopened.data);
      if (!reopened.error && reopened.data != null && Number.isInteger(reopenedId) && reopenedId > 0) {
        return reopenedId;
      }
    }

    const { data, error } = await supabase
      .from("evaluations")
      .insert([
        {
          user_id: user.id,
          video_case_id: options.videoCaseId,
          order_number: payload.order_number ?? null,
          subject_name: payload.subject_name,
          overall_suggestion: payload.overall_suggestion ?? null,
          rubric: payload.rubric,
          analysis_kind: "human",
          analysis_ai_model: options.analysisAiModel,
          analysis_ai_output: options.analysisAiOutput,
          analysis_ai_raw_text: options.analysisAiRawText,
          document_status: "pending",
          document_error: null,
        },
      ])
      .select("id")
      .single();

    if (error) {
      throw new Error(error.message || t("form.submitFailed"));
    }

    return data.id as number;
  };

  const buildN8nPayload = (
    payload: EvaluationPayload,
    evaluationId: number,
    hasVideo: boolean,
    video?: R2UploadedVideo,
  ): N8nEvaluationPayload[] => {
    const overallSuggestionRaw = payload.overall_suggestion?.trim() || "";

    return [
      {
        evaluation_id: evaluationId,
        created_by: authUserId || payload.user_id,
        employee_number: employeeNumber || undefined,
        order_number: payload.order_number || "",
        subjectName: payload.subject_name,
        email: payload.Email || undefined,
        rubric: sections.map((section) => {
          const rubricMeta = N8N_RUBRIC_SECTIONS[section.id];
          const sectionAnswers = answers[section.id] ?? {};

          return {
            key: rubricMeta.key,
            name: rubricMeta.name,
            scores: section.questions.map((question) =>
              normalizeScore(sectionAnswers[question.id]),
            ),
          };
        }),
        suggestions: overallSuggestionRaw ? [overallSuggestionRaw] : [],
        overallSuggestionRaw,
        hasVideo,
        video,
      },
    ];
  };

  const createR2Presign = async (
    videoFile: File,
    evaluationId: number | string,
  ): Promise<R2PresignResponse> => {
    const response = await fetch(getR2PresignUrl(), {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        fileName: videoFile.name,
        mimeType: videoFile.type || "application/octet-stream",
        fileSize: videoFile.size,
        userId: authUserId,
        evaluationId,
      }),
    });

    const responseText = await response.text().catch(() => "");
    if (!response.ok) {
      const detail = readJsonError(responseText);
      throw new Error(
        `R2 upload URL request failed: ${response.status}${detail ? ` ${detail}` : ""}`,
      );
    }

    try {
      const presign = JSON.parse(responseText) as R2PresignResponse;
      assertR2PresignResponse(presign);
      return presign;
    } catch {
      throw new Error("Upload URL request returned an invalid response.");
    }
  };

  const uploadVideoToR2 = async (
    videoFile: File,
    recordId: number | string,
    onUploadProgress?: (percent: number) => void,
  ): Promise<R2UploadedVideo> => {
    const presign = await createR2Presign(videoFile, recordId);

    await new Promise<void>((resolve, reject) => {
      const xhr = new XMLHttpRequest();

      xhr.open("PUT", presign.uploadUrl);
      xhr.setRequestHeader("Content-Type", videoFile.type || "application/octet-stream");

      xhr.upload.onprogress = (event) => {
        if (!event.lengthComputable) {
          return;
        }

        onUploadProgress?.(Math.round((event.loaded / event.total) * 100));
      };

      xhr.onload = () => {
        if (xhr.status >= 200 && xhr.status < 300) {
          resolve();
          return;
        }

        reject(new Error(`R2 direct upload failed: ${xhr.status} ${xhr.responseText}`));
      };

      xhr.onerror = () => reject(new Error("R2 direct upload failed. Check bucket CORS and the signed upload URL."));
      xhr.onabort = () => reject(new Error("R2 direct upload was cancelled."));
      xhr.send(videoFile);
    });

    return {
      provider: presign.provider,
      bucket: presign.bucket,
      objectKey: presign.objectKey,
      downloadUrl: presign.downloadUrl,
      fileName: videoFile.name,
      mimeType: videoFile.type || "application/octet-stream",
      fileSize: videoFile.size,
    };
  };

  const sendEvaluationToN8n = async (
    webhookPayload: N8nEvaluationPayload[],
    videoFile?: File | null,
    evaluationId?: number,
    onUploadProgress?: (percent: number) => void,
    preUploadedVideo?: R2UploadedVideo | null,
  ) => {
    if (IS_LEGACY_UPLOAD_MODE && videoFile) throw new Error("Video processing requires R2 upload mode.");
    const uploadedVideo = videoFile ? preUploadedVideo || await uploadVideoToR2(videoFile, evaluationId || "pending", onUploadProgress) : null;
    const body = uploadedVideo ? webhookPayload.map(item => ({ ...item, hasVideo:true, video:uploadedVideo })) : webhookPayload;
    const { data, error } = await supabase.functions.invoke("forward-to-n8n", { body });
    if (error || !data?.ok) throw new Error(data?.error || error?.message || "Could not start evaluation processing.");
    return data;
  };

  const submitForm = async () => {
    if (submittingRef.current) return;
    submittingRef.current = true;
    setSubmitErrorMessage(null);
    setSubmitSuccessMessage(null);
    setSubmissionProgress({
      percent: 5,
      label: t("form.progressPreparing"),
    });

    setIsSaving(true);

    const payload = buildPayload();
    if (!payload) {
      setSubmitErrorMessage(t("form.sessionNotReady"));
      setSubmissionProgress(null);
      submittingRef.current = false;
      setIsSaving(false);
      return;
    }

    let savedEvaluationId: number | null = null;
    try {
      const submissionId = createSubmissionId();
      const videoFile = submissionMode === "with_video" ? selectedVideoFile : null;
      let videoCaseId: string | null = null;
      let uploadedVideo: R2UploadedVideo | null = null;


      if (submissionMode === "with_video") {
        if (!videoFile) {
          setSubmitErrorMessage(validateVideoFile(videoFile));
          setSubmissionProgress(null);
          return;
        }
      }

      setSubmissionProgress({
        percent: 10,
        label: t("form.progressSaving"),
      });

      if (generatedCaseKey) {
        const resolvedCase = await resolveVideoCaseMembership({
          orderNumber: orderNumber.trim(),
          subjectName: subjectName.trim(),
          videoCaseId: loadedCaseId ?? undefined,
          caseTitle: subjectName.trim() || generatedCaseKey,
          sourceFileName: videoFile?.name ?? null,
          videoObjectKey: null,
          memberRole: "member",
        });

        videoCaseId = resolvedCase.id;
      }

      setSubmissionProgress({
        percent: 20,
        label: videoFile ? t("form.progressUploading") : t("form.progressSaving"),
      });

      if (videoFile) {
        uploadedVideo = await uploadVideoToR2(videoFile, submissionId, (uploadPercent) => {
          const mappedPercent = IS_LEGACY_UPLOAD_MODE
            ? Math.min(uploadPercent, 90)
            : 20 + Math.round(uploadPercent * 0.45);

          setSubmissionProgress({
            percent: Math.min(mappedPercent, 90),
            label: t("form.progressUploading"),
          });
        });

        await resolveVideoCaseMembership({
          orderNumber: orderNumber.trim(),
          subjectName: subjectName.trim(),
          videoCaseId: videoCaseId ?? undefined,
          caseTitle: subjectName.trim() || generatedCaseKey,
          sourceFileName: uploadedVideo.fileName,
          videoObjectKey: uploadedVideo.objectKey,
          memberRole: "member",
        });

        setSubmissionProgress({
          percent: 66,
        label: videoCaseUi.analyzing,
        });

        // Video AI starts in n8n immediately after upload and document dispatch.

      }

      const evaluationId = await saveEvaluation(payload, {
        videoCaseId,
        analysisAiModel: null,
        analysisAiOutput: null,
        analysisAiRawText: null,
      });

      savedEvaluationId = evaluationId;
      setSubmissionProgress({
        percent: 78,
        label: t("form.progressSending"),
      });

      await sendEvaluationToN8n(
        buildN8nPayload(payload, evaluationId, Boolean(videoFile)),
        videoFile,
        evaluationId,
        (uploadPercent) => {
          const mappedPercent = IS_LEGACY_UPLOAD_MODE
            ? Math.min(uploadPercent, 90)
            : 20 + Math.round(uploadPercent * 0.7);

          setSubmissionProgress({
            percent: Math.min(mappedPercent, 90),
            label: t("form.progressUploading"),
          });
        },
        uploadedVideo,
      );

      setSubmissionProgress({
        percent: 95,
        label: t("form.progressProcessing"),
      });

      draftDisabledRef.current = true;
      if (draftKey) writeDraft(draftKey, null);
      resetForm();
      navigate(`/preview/${evaluationId}`, {
        replace: true,
        state: { justSubmitted: true, evaluationId, submissionId },
      });
    } catch (error) {
      console.error("Error while saving:", error);
      if (savedEvaluationId) {
        // Keep the saved identity visible; submitting the entire form again would
        // create a second evaluation rather than retry this document.
        draftDisabledRef.current = true;
        if (draftKey) writeDraft(draftKey, null);
        navigate(`/preview/${savedEvaluationId}`, { replace: true, state: {
          dispatchError: error instanceof Error ? error.message : t("form.submitFailed"),
        } });
      } else {
        setSubmitErrorMessage(error instanceof Error ? error.message : t("form.submitFailed"));
      }
      setSubmissionProgress(null);
    } finally {
      submittingRef.current = false;
      setIsSaving(false);
    }
  };

  const handleSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();

    const validationError = validateForm();
    if (validationError) {
      setShowValidation(true);
      setSubmitErrorMessage(validationError);
      setSubmitSuccessMessage(null);
      const invalidStep = getFirstInvalidStep();
      const invalidSection = invalidStep > SETUP_STEP && invalidStep < REVIEW_STEP ? sections[invalidStep - 1] : null;
      if (invalidSection) {
        const missingId = firstUnansweredId(invalidSection);
        if (missingId) setActiveQuestion((prev) => ({ ...prev, [invalidSection.id]: missingId }));
      }
      goToStep(invalidStep);
      return;
    }

    void submitForm();
  };

  const handleRequestEditorRole = async () => {
    if (!authUserId) {
      return;
    }

    setIsRequestingRole(true);
    setRoleRequestMessage(null);

    try {
      await roleRequestService.requestRole("editor");
      setRoleRequestMessage(t("form.requestSubmitted"));
    } catch (requestError: unknown) {
      setRoleRequestMessage(
        requestError instanceof Error ? requestError.message : t("form.requestFailed"),
      );
    } finally {
      setIsRequestingRole(false);
    }
  };

  const likertValues = [1, 2, 3, 4, 5] as LikertValue[];
  const isSetupComplete =
    Boolean(orderNumber.trim() && subjectName.trim()) &&
    (submissionMode === "data_only" || !validateVideoFile(selectedVideoFile));
  const stepItems = [
    { step: SETUP_STEP, label: t("form.stepSetup"), done: isSetupComplete, detail: null as string | null },
    ...sections.map((section, index) => {
      const answered = countAnswered(section);
      return {
        step: index + 1,
        label: `${section.id} ${section.title}`,
        done: answered === section.questions.length,
        detail: answered > 0 && answered < section.questions.length
          ? t("form.sectionAnswered", { answered, total: section.questions.length })
          : null,
      };
    }),
    { step: REVIEW_STEP, label: t("form.stepReview"), done: false, detail: null as string | null },
  ];
  const nextLabel = step === REVIEW_STEP - 1
    ? t("form.toReview")
    : step < REVIEW_STEP - 1
      ? t("form.nextSection", { title: sections[step]?.title ?? "" })
      : t("form.next");
  const progressPercent = totalQuestions ? Math.round((answeredTotal / totalQuestions) * 100) : 0;
  const draftTime = draftSavedAt
    ? new Date(draftSavedAt).toLocaleTimeString(language === "th" ? "th-TH" : "en-GB", { hour: "2-digit", minute: "2-digit" })
    : null;
  const inputClass = (invalid: boolean) =>
    `w-full rounded-xl bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 dark:bg-slate-900 dark:text-slate-100 ${
      invalid
        ? "border border-red-400 focus:border-red-400 focus:ring-red-200 dark:border-red-500 dark:focus:border-red-500 dark:focus:ring-red-950/40"
        : "border border-slate-200 focus:border-primary focus:ring-primary/60 dark:border-slate-700"
    }`;

  return (
    <div className="page-canvas min-h-screen">
      <MainNavbar />
      <main className="mx-auto max-w-6xl px-4 py-6 md:py-8">
        {userRole === "user" && (
          <section className="ui-hover-card mb-6 rounded-2xl border border-slate-200 bg-white p-4 md:p-6">
            <h2 className="text-sm font-semibold text-slate-900">{t("form.needEditorTitle")}</h2>
            <p className="mt-1 text-xs text-slate-500">{t("form.needEditorDescription")}</p>
            <div className="mt-3 flex flex-col gap-2 sm:flex-row sm:items-center">
              <button
                type="button"
                onClick={handleRequestEditorRole}
                disabled={isRequestingRole}
                className="btn-primary disabled:bg-slate-400"
              >
                {isRequestingRole ? t("form.requestSubmitting") : t("form.requestEditorRole")}
              </button>
              <Link to="/role-requests" className="btn-secondary text-center font-medium">
                {t("form.viewRequests")}
              </Link>
            </div>
            {roleRequestMessage && (
              <p className="mt-3 text-xs text-slate-600">{roleRequestMessage}</p>
            )}
          </section>
        )}

        <div className="neu-raised mb-6 flex flex-col gap-3 px-4 py-4 sm:flex-row sm:items-center sm:gap-6 sm:px-6">
          <div className="flex min-w-0 flex-1 flex-col gap-2">
            <p className="text-sm font-medium text-slate-900 dark:text-slate-100" aria-live="polite">
              {t("form.answeredCount", { answered: answeredTotal, total: totalQuestions })}
            </p>
            <div
              className="h-2 overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800"
              role="progressbar"
              aria-valuemin={0}
              aria-valuemax={totalQuestions}
              aria-valuenow={answeredTotal}
              aria-label={t("form.answeredCount", { answered: answeredTotal, total: totalQuestions })}
            >
              <div className="h-full rounded-full bg-primary motion-safe:transition-all" style={{ width: `${progressPercent}%` }} />
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-3 text-xs text-slate-600 dark:text-slate-400">
            {draftTime && <span>{t("form.draftSaved")} · {draftTime}</span>}
            <Link to="/my-forms" className="font-medium text-primary underline underline-offset-4 dark:text-primary-light">
              {t("form.goToMyForms")}
            </Link>
          </div>
        </div>

        {formNotice && (
          <div
            className={`mb-6 flex flex-col gap-2 rounded-2xl border px-4 py-3 text-sm sm:flex-row sm:items-center sm:justify-between ${
              formNotice === "resubmitFailed"
                ? "border-red-200 bg-red-50 text-red-700"
                : "border-sky-200 bg-sky-50 text-sky-900 dark:border-sky-800 dark:bg-sky-950 dark:text-sky-100"
            }`}
            role="status"
          >
            <span>
              {formNotice === "restored"
                ? t("form.draftRestored")
                : formNotice === "resubmit"
                  ? t("form.resubmitLoaded")
                  : t("form.resubmitLoadFailed")}
            </span>
            {formNotice === "restored" && (
              <button type="button" onClick={discardDraft} className="btn-secondary shrink-0 text-xs">
                {t("form.draftDiscard")}
              </button>
            )}
          </div>
        )}

        <div className="flex flex-col gap-6 lg:flex-row lg:items-start">
          <nav aria-label={t("form.stepsLabel")} className="lg:sticky lg:top-24 lg:w-72 lg:shrink-0">
            <ol className="flex gap-2 overflow-x-auto pb-2 lg:flex-col lg:gap-1 lg:overflow-visible lg:pb-0">
              {stepItems.map((item) => {
                const current = item.step === step;
                return (
                  <li key={item.step} className="shrink-0">
                    <button
                      type="button"
                      onClick={() => goToStep(item.step)}
                      aria-current={current ? "step" : undefined}
                      disabled={isSaving}
                      className={`flex min-h-11 w-full items-center gap-3 rounded-xl px-3 py-2 text-left text-sm motion-safe:transition-shadow ${
                        current
                          ? "font-medium text-primary shadow-neu-in dark:text-primary-light"
                          : "text-slate-700 hover:shadow-neu-sm dark:text-slate-300"
                      }`}
                    >
                      <span
                        aria-hidden="true"
                        className={`inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs ${
                          item.done
                            ? "bg-emerald-700 text-white"
                            : current
                              ? "bg-primary text-white"
                              : "border border-slate-400 text-slate-600 dark:border-slate-500 dark:text-slate-300"
                        }`}
                      >
                        {item.done ? "✓" : item.step === SETUP_STEP ? "•" : item.step === REVIEW_STEP ? "✎" : item.step}
                      </span>
                      <span className="whitespace-nowrap lg:whitespace-normal">
                        {item.label}
                        {item.detail && <span className="ml-1 text-xs text-slate-500 dark:text-slate-400">· {item.detail}</span>}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ol>
          </nav>

          <form noValidate onSubmit={handleSubmit} className="min-w-0 flex-1 space-y-6">
            {submitErrorMessage && showValidation && (
              <div className="rounded-xl border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-700" role="alert">
                {submitErrorMessage}
              </div>
            )}

            <div hidden={step !== SETUP_STEP} className="space-y-6">
              <h1
                ref={step === SETUP_STEP ? stepHeadingRef : undefined}
                tabIndex={-1}
                className="text-2xl font-medium text-slate-900 focus:outline-none dark:text-slate-100"
              >
                {t("form.stepSetup")}
              </h1>
              <section className="ui-hover-card space-y-4 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm md:p-6">
                <div className="flex flex-col gap-4 md:flex-row md:items-end">
                  <div className="space-y-1 md:w-40">
                    <label htmlFor="form-order-number" className="text-xs font-medium text-slate-700">
                      {t("form.orderNumber")} <span className="text-red-500">*</span>
                    </label>
                    <input
                      id="form-order-number"
                      value={orderNumber}
                      readOnly={Boolean(videoCaseId)}
                      onChange={(e) => setOrderNumber(e.target.value)}
                      placeholder={t("form.orderPlaceholder")}
                      required
                      aria-invalid={isOrderNumberInvalid}
                      className={inputClass(isOrderNumberInvalid)}
                    />
                    {isOrderNumberInvalid && (
                      <p className="text-xs font-medium text-red-600">{t("form.fillField")}</p>
                    )}
                  </div>
                  <div className="flex-1 space-y-1">
                    <label htmlFor="form-subject-name" className="text-xs font-medium text-slate-700">
                      {t("form.subjectName")} <span className="text-red-500">*</span>
                    </label>
                    <input
                      id="form-subject-name"
                      value={subjectName}
                      readOnly={Boolean(videoCaseId)}
                      onChange={(e) => setSubjectName(e.target.value)}
                      placeholder={t("form.subjectPlaceholder")}
                      required
                      aria-invalid={isSubjectNameInvalid}
                      className={inputClass(isSubjectNameInvalid)}
                    />
                    {isSubjectNameInvalid && (
                      <p className="text-xs font-medium text-red-600">{t("form.fillField")}</p>
                    )}
                  </div>
                </div>
                <div className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-3">
                  <p className="text-xs font-medium text-slate-700">{videoCaseUi.keyLabel}</p>
                  <p className="mt-1 text-xs leading-5 text-slate-500">{t("form.caseKeyHint")}</p>
                  <p className="mt-3 rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono text-xs text-slate-700">
                    {displayCaseLabel || videoCaseUi.keyPlaceholder}
                  </p>
                </div>
              </section>

              <section className="ui-hover-card space-y-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm md:p-6">
                <div>
                  <h2 className="text-sm font-semibold text-slate-900 md:text-base">
                    {t("form.submissionModeTitle")}
                  </h2>
                  <p className="mt-1 text-xs text-slate-500">{t("form.submissionModeDescription")}</p>
                </div>
                <div className="grid gap-3 md:grid-cols-2">
                  {(["data_only", "with_video"] as const).map((mode) => (
                    <label
                      key={mode}
                      className={`cursor-pointer rounded-xl border p-4 motion-safe:transition ${
                        submissionMode === mode
                          ? "border-primary bg-primary/5 ring-2 ring-primary/20"
                          : "border-slate-200 bg-white hover:border-primary/40"
                      }`}
                    >
                      <input
                        type="radio"
                        name="submission_mode"
                        value={mode}
                        checked={submissionMode === mode}
                        onChange={() => handleSubmissionModeChange(mode)}
                        className="sr-only"
                      />
                      <span className="text-sm font-semibold text-slate-900">
                        {mode === "data_only" ? t("form.submitDataOnly") : t("form.submitWithVideo")}
                      </span>
                      <span className="mt-1 block text-xs leading-5 text-slate-500">
                        {mode === "data_only" ? t("form.submitDataOnlyDesc") : t("form.submitWithVideoDesc")}
                      </span>
                    </label>
                  ))}
                </div>
                <div hidden={submissionMode !== "with_video"} className={`space-y-3 rounded-xl p-4 ${isVideoInvalid ? "border border-red-300 ring-2 ring-red-100" : "border border-slate-200"}`}>
                  <div>
                    <label htmlFor="form-video-file" className="text-sm font-semibold text-slate-800">
                      {t("form.videoUpload")}
                    </label>
                    <p className="mt-1 text-xs text-slate-500">{t("form.videoUploadDescription")}</p>
                  </div>
                  <input
                    id="form-video-file"
                    ref={videoInputRef}
                    type="file"
                    name="video"
                    accept=".mp4,.m4v,video/mp4,video/x-m4v"
                    required={submissionMode === "with_video"}
                    onChange={handleVideoChange}
                    disabled={isSaving}
                    className="block w-full text-sm text-slate-600 file:mr-4 file:rounded-xl file:border-0 file:bg-primary file:px-4 file:py-2 file:text-sm file:font-semibold file:text-white hover:file:bg-primary/90 disabled:opacity-60"
                  />
                  {selectedVideoFile && (
                    <div className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm">
                      <p className="font-medium text-slate-900">{selectedVideoFile.name}</p>
                      <p className="mt-1 text-xs text-slate-500">
                        {selectedVideoFile.type || "video/*"} | {formatBytes(selectedVideoFile.size)}
                      </p>
                    </div>
                  )}
                  {isVideoInvalid && (
                    <p className="text-xs font-medium text-red-600">{validateVideoFile(selectedVideoFile)}</p>
                  )}
                </div>
              </section>
            </div>

            {sections.map((section, index) => {
              const sectionStep = index + 1;
              const answered = countAnswered(section);
              return (
                <div key={section.id} hidden={step !== sectionStep} className="space-y-5">
                  <div className="space-y-1">
                    <p className="text-sm text-slate-600 dark:text-slate-400">
                      {t("form.sectionOf", { current: sectionStep, total: sections.length })} ·{" "}
                      {t("form.sectionAnswered", { answered, total: section.questions.length })}
                    </p>
                    <h1
                      ref={step === sectionStep ? stepHeadingRef : undefined}
                      tabIndex={-1}
                      className="text-2xl font-medium text-slate-900 focus:outline-none dark:text-slate-100"
                    >
                      {section.title}
                    </h1>
                    {section.description && (
                      <p className="text-sm leading-6 text-slate-600 dark:text-slate-400">{section.description}</p>
                    )}
                    <p className="text-xs text-slate-500 dark:text-slate-400">{t("form.keyboardHint")}</p>
                  </div>

                  <ol className="space-y-3">
                    {section.questions.map((question, questionIndex) => {
                      const value = answers[section.id]?.[question.id];
                      const isActive = step === sectionStep && activeQuestionId === question.id;
                      const isMissing = showValidation && typeof value !== "number";
                      return (
                        <li key={question.id}>
                          <div
                            ref={(element) => {
                              if (element) questionRefs.current.set(question.id, element);
                              else questionRefs.current.delete(question.id);
                            }}
                            onFocusCapture={() => setActiveQuestion((prev) => ({ ...prev, [section.id]: question.id }))}
                            className={`rounded-2xl border bg-white p-4 md:p-5 ${
                              isActive
                                ? "border-primary ring-2 ring-primary/30"
                                : isMissing
                                  ? "border-red-300 bg-red-50/50"
                                  : "border-slate-200"
                            }`}
                          >
                            <p className="text-xs text-slate-500">
                              {t("form.questionLabel", { number: `${section.id}.${questionIndex + 1}` })}
                            </p>
                            <p
                              id={`question-${section.id}-${question.id}`}
                              className={`mt-1 text-base leading-7 ${isMissing ? "text-red-700" : "text-slate-900"}`}
                            >
                              {question.label}
                            </p>
                            <div
                              role="group"
                              aria-labelledby={`question-${section.id}-${question.id}`}
                              className="mt-3 grid grid-cols-5 gap-2"
                            >
                              {likertValues.map((score) => {
                                const selected = value === score;
                                return (
                                  <button
                                    key={score}
                                    type="button"
                                    aria-pressed={selected}
                                    disabled={isSaving}
                                    onClick={() => answerQuestion(section.id, question.id, score, true)}
                                    className={`flex min-h-14 flex-col items-center justify-center gap-0.5 rounded-xl px-1 py-2 text-center motion-safe:transition ${
                                      selected
                                        ? "bg-primary text-white shadow-sm"
                                        : "border border-slate-200 bg-white text-slate-700 hover:border-primary/50"
                                    }`}
                                  >
                                    <span className="text-lg font-medium leading-none">{score}</span>
                                    <span className={`text-[11px] leading-tight sm:text-xs ${selected ? "text-white" : "text-slate-500"}`}>
                                      {likertLabels[score]}
                                    </span>
                                  </button>
                                );
                              })}
                            </div>
                          </div>
                        </li>
                      );
                    })}
                  </ol>
                </div>
              );
            })}

            <div hidden={step !== REVIEW_STEP} className="space-y-6">
              <div className="space-y-1">
                <h1
                  ref={step === REVIEW_STEP ? stepHeadingRef : undefined}
                  tabIndex={-1}
                  className="text-2xl font-medium text-slate-900 focus:outline-none dark:text-slate-100"
                >
                  {t("form.reviewTitle")}
                </h1>
                <p className="text-sm text-slate-600 dark:text-slate-400">{t("form.reviewDescription")}</p>
              </div>

              <section className="ui-hover-card space-y-2 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm md:p-6">
                <label htmlFor="form-overall-suggestion" className="text-sm font-semibold text-slate-800">
                  {t("form.overallSuggestion")} <span className="text-red-500">*</span>
                </label>
                <p className="text-xs text-slate-500">{t("form.overallSuggestionDescription")}</p>
                <textarea
                  id="form-overall-suggestion"
                  value={comment}
                  onChange={(e) => setComment(e.target.value)}
                  rows={4}
                  required
                  aria-invalid={isCommentInvalid}
                  className={`mt-1 resize-none ${inputClass(isCommentInvalid)}`}
                  placeholder={t("form.overallSuggestionPlaceholder")}
                />
                {isCommentInvalid && (
                  <p className="text-xs font-medium text-red-600">{t("form.fillField")}</p>
                )}
              </section>

              <section className="ui-hover-card rounded-2xl border border-slate-200 bg-white shadow-sm">
                <button
                  type="button"
                  onClick={() => goToStep(SETUP_STEP)}
                  className="flex w-full flex-col gap-1 border-b border-slate-200 px-4 py-3 text-left sm:flex-row sm:items-center sm:gap-4 md:px-6"
                >
                  <span className="text-sm font-medium text-slate-900 sm:w-56">{t("form.stepSetup")}</span>
                  <span className="min-w-0 flex-1 truncate text-sm text-slate-600">
                    {displayCaseLabel || "-"} ·{" "}
                    {submissionMode === "with_video"
                      ? `${t("form.reviewVideo")}: ${selectedVideoFile?.name ?? "-"}`
                      : t("form.reviewNoVideo")}
                  </span>
                  <span className="text-sm font-medium text-primary dark:text-primary-light">{t("form.reviewEdit")}</span>
                </button>
                {sections.map((section, index) => {
                  const answered = countAnswered(section);
                  const missing = section.questions.length - answered;
                  return (
                    <button
                      key={section.id}
                      type="button"
                      onClick={() => goToStep(index + 1)}
                      className="flex w-full flex-col gap-2 border-b border-slate-200 px-4 py-3 text-left last:border-b-0 sm:flex-row sm:items-center sm:gap-4 md:px-6"
                    >
                      <span className="text-sm text-slate-900 sm:w-56">{section.id} {section.title}</span>
                      <span className="flex flex-1 gap-1.5" aria-hidden="true">
                        {section.questions.map((question) => {
                          const value = answers[section.id]?.[question.id];
                          return (
                            <span
                              key={question.id}
                              className={`inline-flex h-7 w-7 items-center justify-center rounded-lg text-xs ${
                                typeof value === "number" ? "bg-primary text-white" : "border border-dashed border-slate-400 text-slate-400"
                              }`}
                            >
                              {typeof value === "number" ? value : "-"}
                            </span>
                          );
                        })}
                      </span>
                      <span className={`text-xs ${missing ? "font-medium text-red-700" : "text-emerald-700"}`}>
                        {missing ? t("form.reviewMissing", { count: missing }) : t("form.reviewComplete")}
                      </span>
                      <span className="text-sm font-medium text-primary dark:text-primary-light">{t("form.reviewEdit")}</span>
                    </button>
                  );
                })}
              </section>

              {submitSuccessMessage && (
                <div className="w-full rounded-xl border border-emerald-300 bg-emerald-50 px-4 py-3 text-center text-sm font-semibold text-emerald-700">
                  {submitSuccessMessage}
                </div>
              )}
              {isSaving && submissionProgress && (
                <div className="rounded-2xl border border-primary/20 bg-white p-4 shadow-sm">
                  <div className="mb-2 flex items-center justify-between gap-3 text-sm">
                    <span className="font-semibold text-slate-800">{submissionProgress.label}</span>
                    <span className="tabular-nums font-semibold text-primary">
                      {submissionProgress.percent}%
                    </span>
                  </div>
                  <div
                    className="h-3 overflow-hidden rounded-full bg-slate-100"
                    role="progressbar"
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-valuenow={submissionProgress.percent}
                    aria-label={submissionProgress.label}
                  >
                    <div
                      className="h-full rounded-full bg-primary motion-safe:transition-all motion-safe:duration-300"
                      style={{ width: `${submissionProgress.percent}%` }}
                    />
                  </div>
                </div>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-3 pb-10">
              {step > SETUP_STEP && (
                <button type="button" onClick={() => goToStep(step - 1)} disabled={isSaving} className="btn-secondary">
                  {t("form.previous")}
                </button>
              )}
              {step < REVIEW_STEP ? (
                <button type="button" onClick={() => goToStep(step + 1)} disabled={isSaving} className="btn-primary">
                  {nextLabel}
                </button>
              ) : (
                <button type="submit" disabled={isSaving} className="btn-primary px-6 text-base">
                  {isSaving ? t("form.generating") : t("form.submit")}
                </button>
              )}
            </div>
          </form>
        </div>
      </main>
    </div>
  );
}

export default FormSubmit;
