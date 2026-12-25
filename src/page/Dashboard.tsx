import { documentStatusLabel } from "../services/documentStatus";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { buildDashboardModel, buildDashboardStats, loadDashboardData, type DashboardData } from "../services/dashboardService";
import { Link, useNavigate } from "react-router-dom";

import { accountingService } from "../services/accountingService";
import MainNavbar from "../components/MainNavbar";
import { getLikertLabels, getSections } from "../config/sections";
import { useAuthRole } from "../hooks/useAuthRole";
import { useLanguage } from "../i18n/useLanguage";
import { normalizeRole, roleAtLeast } from "../lib/roles";

export default function Dashboard() {
  const navigate = useNavigate();
  const { loading: authLoading, user: authUser, role: authRole } = useAuthRole();
  // DOCX is for admin and super_admin only, so everyone else is offered the PDF.
  const documentLabel = roleAtLeast(normalizeRole(authRole), "admin") ? "PDF / DOCX" : "PDF";
  const { language, t } = useLanguage();
  const th = language === "th";
  const sections = useMemo(() => getSections(language), [language]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [data, setData] = useState<DashboardData | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [updatedAt, setUpdatedAt] = useState<Date | null>(null);
  const [activityKind, setActivityKind] = useState<"all" | "evaluation" | "aggregate">("all");
  const [visibleCount, setVisibleCount] = useState(8);
  const [activeTab, setActiveTab] = useState<string>(sections[0]?.id || "1");
  const [chartType, setChartType] = useState<"bar" | "donut">("bar");
  const controller = useRef<AbortController | null>(null);
  const requestVersion = useRef(0);
  const userId = authUser?.id;
  const model = useMemo(() => data ? buildDashboardModel(data) : null, [data]);
  const stats = useMemo(() => buildDashboardStats(model?.evaluations || [], sections), [model, sections]);
  const totalResponses = model?.evaluations.length || 0;
  const activities = (model?.recent || []).filter(row => activityKind === "all" || row.kind === activityKind);
  // Show per-kind counts so the tabs differ visibly even when the newest rows are all individual.
  const activityCounts = useMemo(() => {
    const recent = model?.recent || [];
    const evaluation = recent.filter(row => row.kind === "evaluation").length;
    return { all: recent.length, evaluation, aggregate: recent.length - evaluation };
  }, [model]);

  const fetchDashboard = useCallback(async () => {
    if (!userId) return;
    controller.current?.abort();
    const currentController = new AbortController();
    controller.current = currentController;
    const version = ++requestVersion.current;
    const timeout = window.setTimeout(() => currentController.abort(), 20_000);
    setRefreshing(true);
    try {
      const loaded = await loadDashboardData(currentController.signal);
      if (version !== requestVersion.current) return;
      setData(loaded);
      setUpdatedAt(new Date());
      setErrorMessage(null);
    } catch (error) {
      if (version !== requestVersion.current) return;
      setErrorMessage(currentController.signal.aborted ? "timeout" : error instanceof Error ? error.message : "Unknown error");
    } finally {
      window.clearTimeout(timeout);
      if (version === requestVersion.current) {
        controller.current = null;
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, [userId]);

  useEffect(() => {
    if (authLoading) return;
    if (!userId) { navigate("/", { replace: true }); return; }
    setData(null);
    setLoading(true);
    void fetchDashboard();
    void accountingService.logActivity({ user_id: userId, action: "dashboard.viewed", resource: "dashboard" }).catch(() => {});
    const refreshVisible = () => {
      if (document.visibilityState === "visible" && !controller.current) void fetchDashboard();
    };
    window.addEventListener("focus", refreshVisible);
    document.addEventListener("visibilitychange", refreshVisible);
    const interval = window.setInterval(refreshVisible, 30_000);
    const versionRef = requestVersion;
    return () => {
      versionRef.current++;
      controller.current?.abort();
      controller.current = null;
      window.clearInterval(interval);
      window.removeEventListener("focus", refreshVisible);
      document.removeEventListener("visibilitychange", refreshVisible);
    };
  }, [authLoading, userId, fetchDashboard, navigate]);
  if (loading) {
    return (
      <div className="page-canvas min-h-screen">
        <MainNavbar />
        <div className="flex min-h-[60vh] items-center justify-center">
          <div className="text-lg text-slate-600 dark:text-slate-400">{t("common.loading")}</div>
        </div>
      </div>
    );
  }

  const activeSectionData = stats.find((section) => section.id === activeTab);
  const sectionSummaries = stats.map((section) => {
    const answered = section.questions.filter((question) => question.count > 0);
    const average = answered.length
      ? answered.reduce((sum, question) => sum + question.average, 0) / answered.length
      : null;
    const count = section.questions.reduce((max, question) => Math.max(max, question.count), 0);
    return { id: section.id, title: section.title, average, count };
  });
  const activeSummary = sectionSummaries.find((section) => section.id === activeTab);
  const ratingLabels = getLikertLabels(language);
  const segmentedButton = (pressed: boolean) =>
    `inline-flex min-h-9 items-center rounded-lg px-3.5 font-display text-sm ${
      pressed
        ? "bg-primary font-semibold text-white dark:bg-primary-light dark:text-slate-950"
        : "font-medium text-slate-900 hover:bg-white dark:text-slate-200 dark:hover:bg-slate-800"
    }`;

  return (
    <div className="page-canvas min-h-screen">
      <MainNavbar />
      <div className="mx-auto flex max-w-7xl flex-col gap-6 px-4 py-8 sm:px-6 lg:px-10 lg:py-10">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
          <div>
            <h1 className="text-3xl font-semibold text-slate-900 dark:text-white sm:text-[2.125rem]">
              {t("dashboard.title")}
            </h1>
            {model && <p className="mt-1.5 text-[15px] text-slate-600 dark:text-slate-400">
              {t("dashboard.totalResponses", { count: totalResponses })}
            </p>}
          </div>
          <div className="flex flex-wrap items-center gap-3">
            {updatedAt && <span className="text-[13px] text-slate-600 dark:text-slate-400">{th ? "อัปเดตล่าสุด" : "Last updated"} {updatedAt.toLocaleTimeString()}</span>}
            <button type="button" className="btn-secondary" disabled={refreshing} onClick={() => void fetchDashboard()}>
              {refreshing ? (th ? "กำลังอัปเดต..." : "Updating...") : (th ? "รีเฟรชข้อมูล" : "Refresh")}
            </button>
            <Link to="/video-groups" className="btn-primary">{t(roleAtLeast(normalizeRole(authRole), "admin") ? "videoGroups.navLabel" : "videoGroups.navLabelResults")}</Link>
          </div>
        </div>

        {errorMessage && <div role="alert" className="rounded-lg border border-red-300 bg-red-50 p-4 text-sm text-red-700 dark:bg-red-950/30 dark:text-red-300">
          {th ? "โหลดข้อมูล Dashboard ไม่สำเร็จ กรุณากดรีเฟรชเพื่อลองอีกครั้ง" : "Could not load dashboard data. Refresh to try again."}
          {data && <p>{th ? "ข้อมูลด้านล่างเป็นข้อมูลจากการโหลดสำเร็จครั้งล่าสุด" : "Showing the last successfully loaded data."}</p>}
        </div>}

        {model && <>
          <div>
            <dl className="grid grid-cols-2 bg-primary text-white dark:bg-field lg:grid-cols-4">
              {[
                [th ? "วิดีโอที่ใช้งาน" : "Active videos", model.caseCount],
                [th ? "ผลประเมินรายบุคคล" : "Individual evaluations", totalResponses],
                [th ? "ผลรวมการประเมิน" : "Combined summaries", model.summaryCount],
                [th ? "รายงานพร้อมเปิด" : "Reports ready", model.readyDocumentCount],
              ].map(([label, count], index) => <div key={label} className={`flex flex-col-reverse px-5 py-4 sm:px-6 ${index > 0 ? "border-l border-white/20 dark:border-[#A0C4FF]/20" : ""} ${index === 2 ? "max-lg:border-l-0" : ""} ${index >= 2 ? "max-lg:border-t max-lg:border-white/20" : ""}`}>
                <dt className="text-sm text-[#C9D9EF]">{label}</dt>
                <dd className="mb-1 font-display text-3xl font-semibold sm:text-[2.375rem] sm:leading-tight">{count}</dd>
              </div>)}
            </dl>
            <p className="mt-3 text-[13px] leading-relaxed text-slate-600 dark:text-slate-400">
              {th ? "แสดงข้อมูลตามสิทธิ์ของคุณ ไม่รวมวิดีโอในถังขยะ กราฟด้านล่างใช้ผลประเมินรายบุคคลโดยไม่นับผลรวมซ้ำ และอัปเดตอัตโนมัติทุก 30 วินาทีขณะเปิดหน้านี้" : "Shows data you can access, excluding trashed videos. Charts use individual evaluations without double-counting summaries. Updates every 30 seconds while visible."}
            </p>
          </div>

          <section className="rounded-lg border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900 sm:px-7 sm:py-6">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <h2 className="text-xl font-semibold text-slate-900 dark:text-white">{th ? "ผลวิเคราะห์วิดีโอและรายงาน" : "Video analyses and reports"}</h2>
              <div className="flex flex-wrap gap-1 self-start rounded-xl bg-slate-100 p-1 dark:bg-slate-950" role="group" aria-label={th ? "ประเภทผลวิเคราะห์" : "Analysis type"}>
                {(["all", "evaluation", "aggregate"] as const).map(kind => <button key={kind} type="button" aria-pressed={activityKind === kind}
                  className={segmentedButton(activityKind === kind)}
                  onClick={() => { setActivityKind(kind); setVisibleCount(8); }}>
                  {kind === "all" ? (th ? "ทั้งหมด" : "All") : kind === "evaluation" ? (th ? "รายบุคคล" : "Individual") : (th ? "ผลรวมแบบกลุ่ม" : "Group summaries")} ({activityCounts[kind]})
                </button>)}
              </div>
            </div>
            {activities.length === 0 ? <p className="py-6 text-sm text-slate-600 dark:text-slate-400">{th ? "ยังไม่มีผลวิเคราะห์ประเภทนี้" : "No analyses of this type yet."}</p> : <>
              <ul className="mt-3 divide-y divide-slate-200 md:hidden dark:divide-slate-800">
                {activities.slice(0, visibleCount).map(row => <li key={row.id} className="py-3 text-sm text-slate-900 dark:text-slate-200">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      {row.videoCaseId ? <Link to={`/video-cases/${row.videoCaseId}`} className="break-words font-semibold text-primary dark:text-[#8DBBFF]">{row.title}</Link> : <span className="break-words font-semibold">{row.title}</span>}
                      <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">
                        {row.kind === "aggregate" ? (th ? `ผลรวม ${row.sourceCount} รายการ` : `${row.sourceCount} combined`) : `${th ? "รายบุคคล" : "Individual"} ${row.id.replace("evaluation-", "#")}`}
                        {", "}{new Date(row.createdAt).toLocaleString(language === "th" ? "th-TH" : "en-US", { dateStyle: "short", timeStyle: "short" })}
                      </p>
                    </div>
                    <span className="shrink-0 font-display text-lg font-semibold">{row.average === null ? "—" : row.average.toFixed(2)}</span>
                  </div>
                  <div className="mt-2 flex items-center justify-between gap-2">
                    <DocumentState ready={Boolean(row.documentPath)} label={row.documentPath ? (th ? "พร้อมเปิด" : "Ready") : documentStatusLabel(row.documentStatus, th, row.createdAt)} />
                    <div className="flex gap-2">
                      <Link to={row.resultPath} className="btn-secondary whitespace-nowrap text-xs">{th ? "ดูผล" : "View result"}</Link>
                      {row.documentPath && <Link to={row.documentPath} className="btn-primary whitespace-nowrap text-xs">{documentLabel}</Link>}
                    </div>
                  </div>
                </li>)}
              </ul>
              <div className="mt-3 hidden overflow-x-auto md:block">
                <table className="w-full min-w-[700px] text-left text-sm">
                  <thead className="border-b border-slate-200 text-slate-600 dark:border-slate-800 dark:text-slate-400"><tr>
                    {(th ? ["วิดีโอ", "ประเภท", "วันที่", "คะแนนเฉลี่ย", "เอกสาร", "เปิดดู"] : ["Video", "Type", "Date", "Average", "Document", "View"]).map((label, index) => <th key={label} className={`px-2 py-2.5 font-medium ${index === 3 ? "text-right" : ""}`}>{label}</th>)}
                  </tr></thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                    {activities.slice(0, visibleCount).map(row => <tr key={row.id} className="text-slate-900 dark:text-slate-200">
                      <td className="max-w-[280px] break-words px-2 py-3">
                        {row.videoCaseId ? <Link to={`/video-cases/${row.videoCaseId}`} className="font-semibold text-primary dark:text-[#8DBBFF]">{row.title}</Link> : <span className="font-semibold">{row.title}</span>}
                        <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-400">{row.id.replace("evaluation-", "#").replace("aggregate-", "")}</p>
                      </td>
                      <td className="px-2 py-3">{row.kind === "aggregate" ? (th ? `ผลรวม ${row.sourceCount} รายการ` : `${row.sourceCount} evaluations combined`) : (th ? "รายบุคคล" : "Individual")}</td>
                      <td className="px-2 py-3 text-slate-600 dark:text-slate-400">{new Date(row.createdAt).toLocaleString(language === "th" ? "th-TH" : "en-US")}</td>
                      <td className="px-2 py-3 text-right font-display text-base font-semibold">{row.average === null ? "—" : row.average.toFixed(2)}</td>
                      <td className="px-2 py-3"><DocumentState ready={Boolean(row.documentPath)} label={row.documentPath ? (th ? "พร้อมเปิด" : "Ready") : documentStatusLabel(row.documentStatus, th, row.createdAt)} /></td>
                      <td className="px-2 py-3"><div className="flex flex-wrap gap-2">
                        <Link to={row.resultPath} className="btn-secondary whitespace-nowrap text-xs">{th ? "ดูผล" : "View result"}</Link>
                        {row.documentPath && <Link to={row.documentPath} className="btn-primary whitespace-nowrap text-xs">{documentLabel}</Link>}
                      </div></td>
                    </tr>)}
                  </tbody>
                </table>
              </div>
              {activities.length > visibleCount && <button type="button" className="btn-secondary mt-4" onClick={() => setVisibleCount(count => count + 8)}>{th ? "แสดงเพิ่มเติม" : "Show more"}</button>}
            </>}
          </section>

          <section className="flex flex-col gap-4">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <h2 className="text-xl font-semibold text-slate-900 dark:text-white">{t("dashboard.sectionScores")}</h2>
              <div className="flex gap-1 self-start rounded-xl border border-slate-200 bg-white p-1 dark:border-slate-800 dark:bg-slate-900" role="group" aria-label={t("dashboard.chartMode")}>
                <button type="button" aria-pressed={chartType === "bar"} onClick={() => setChartType("bar")} className={`${segmentedButton(chartType === "bar")} gap-2`}>
                  <BarChartIcon />
                  {t("dashboard.barChart")}
                </button>
                <button type="button" aria-pressed={chartType === "donut"} onClick={() => setChartType("donut")} className={`${segmentedButton(chartType === "donut")} gap-2`}>
                  <DonutChartIcon />
                  {t("dashboard.donutChart")}
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-[minmax(0,400px)_minmax(0,1fr)]">
              <div role="group" aria-label={t("dashboard.selectSection")} className="grid grid-cols-3 gap-px border border-slate-200 bg-slate-200 dark:border-slate-800 dark:bg-slate-800">
                {sectionSummaries.map((section) => {
                  const selected = activeTab === section.id;
                  return (
                    <button
                      key={section.id}
                      type="button"
                      aria-pressed={selected}
                      onClick={() => setActiveTab(section.id)}
                      className={`flex min-h-[112px] flex-col justify-between gap-2 p-3 text-left sm:min-h-[132px] sm:p-3.5 ${
                        selected
                          ? "bg-primary text-white dark:bg-field"
                          : "bg-white text-slate-900 hover:bg-slate-50 dark:bg-slate-900 dark:text-slate-100 dark:hover:bg-slate-800"
                      }`}
                    >
                      <span className="flex w-full justify-between font-display text-[15px] font-semibold">
                        <span className={selected ? "text-[#8DBBFF]" : "text-slate-600 dark:text-slate-400"}>{section.id}</span>
                        <span>{section.average === null ? "—" : section.average.toFixed(2)}</span>
                      </span>
                      <span className="text-[13px] leading-snug">{section.title}</span>
                    </button>
                  );
                })}
              </div>

              {activeSectionData && activeSummary ? (
                <div className="rounded-lg border border-slate-200 bg-white px-4 py-5 dark:border-slate-800 dark:bg-slate-900 sm:px-7 sm:py-6">
                  <div className="flex flex-col gap-2 border-b border-slate-200 pb-4 dark:border-slate-800 sm:flex-row sm:items-baseline sm:justify-between">
                    <h3 className="text-lg font-semibold text-slate-900 dark:text-white sm:text-xl">
                      {t("dashboard.sectionLabel", { id: activeSectionData.id })} {activeSectionData.title}
                    </h3>
                    <p className="text-sm text-slate-600 dark:text-slate-400">
                      <span className="mr-1.5 font-display text-3xl font-semibold text-slate-900 dark:text-white">
                        {activeSummary.average === null ? "—" : activeSummary.average.toFixed(2)}
                      </span>
                      {t("dashboard.outOfFive")}, {t("dashboard.sectionAverageOf", { count: activeSummary.count })}
                    </p>
                  </div>

                  <ol>
                    {activeSectionData.questions.map((question, idx) => (
                      <li key={question.id} className="border-b border-slate-200 py-4 last:border-0 dark:border-slate-800">
                        {chartType === "bar" ? (
                          <div className="grid grid-cols-[minmax(0,1fr)_64px] gap-x-5 gap-y-2">
                            <p className="text-sm leading-relaxed text-slate-900 dark:text-slate-100">{idx + 1}. {question.label}</p>
                            <span className="row-span-2 self-center text-right font-display text-xl font-semibold text-slate-900 dark:text-white">
                              {question.count ? question.average.toFixed(2) : "—"}
                            </span>
                            <div role="img" aria-label={`${t("dashboard.distribution", { n: idx + 1 })}: ${[5, 4, 3, 2, 1].map((score) => `${score} = ${question.scores[score] || 0}`).join(", ")}`} className="flex h-[22px] gap-0.5 bg-slate-100 dark:bg-slate-800">
                              {question.count > 0 && [5, 4, 3, 2, 1].map((score) => {
                                const count = question.scores[score] || 0;
                                if (!count) return null;
                                const share = count / question.count;
                                return (
                                  <span
                                    key={score}
                                    title={`${score}: ${count}`}
                                    className="flex items-center justify-center font-display text-[11px] font-semibold"
                                    style={{ width: `${share * 100}%`, backgroundColor: scoreColor(score), color: scoreTextColor(score) }}
                                  >
                                    {share > 0.09 ? count : ""}
                                  </span>
                                );
                              })}
                            </div>
                          </div>
                        ) : (
                          <div className="flex flex-col gap-4 sm:flex-row sm:items-center">
                            <p className="flex-1 text-sm leading-relaxed text-slate-900 dark:text-slate-100">{idx + 1}. {question.label}</p>
                            <div className="flex items-center gap-5">
                              <div className="relative h-32 w-32 shrink-0">
                                <svg viewBox="0 0 100 100" className="h-full w-full -rotate-90" role="img" aria-label={t("dashboard.distribution", { n: idx + 1 })}>
                                  {(() => {
                                    const radius = 40;
                                    const circumference = 2 * Math.PI * radius;
                                    let cumulativeLength = 0;
                                    return [5, 4, 3, 2, 1].map((score) => {
                                      const count = question.scores[score] || 0;
                                      if (!question.count || count === 0) return null;
                                      const segmentLength = (count / question.count) * circumference;
                                      const strokeDasharray = `${segmentLength} ${circumference - segmentLength}`;
                                      const strokeDashoffset = -cumulativeLength;
                                      cumulativeLength += segmentLength;
                                      return (
                                        <circle key={score} cx="50" cy="50" r={radius} fill="transparent" stroke={scoreColor(score)}
                                          strokeWidth="18" strokeDasharray={strokeDasharray} strokeDashoffset={strokeDashoffset} />
                                      );
                                    });
                                  })()}
                                </svg>
                                <div className="absolute inset-0 flex flex-col items-center justify-center">
                                  <span className="font-display text-2xl font-semibold text-slate-900 dark:text-white">{question.count ? question.average.toFixed(1) : "—"}</span>
                                  <span className="text-[10px] text-slate-600 dark:text-slate-400">{t("dashboard.average")}</span>
                                </div>
                              </div>
                              <ul className="grid grid-cols-1 gap-1 text-xs">
                                {[5, 4, 3, 2, 1].map((score) => {
                                  const count = question.scores[score] || 0;
                                  const percentage = question.count > 0 ? (count / question.count) * 100 : 0;
                                  return (
                                    <li key={score} className="flex items-center gap-2">
                                      <span aria-hidden="true" className="h-3 w-3 shrink-0" style={{ backgroundColor: scoreColor(score) }} />
                                      <span className="w-4 text-slate-600 dark:text-slate-400">{score}</span>
                                      <span className="font-semibold text-slate-900 dark:text-white">{count}</span>
                                      <span className="text-slate-600 dark:text-slate-400">({percentage.toFixed(0)}%)</span>
                                    </li>
                                  );
                                })}
                              </ul>
                            </div>
                          </div>
                        )}
                      </li>
                    ))}
                  </ol>

                  <ul aria-label={t("dashboard.scoreLegend")} className="mt-4 flex flex-wrap gap-x-5 gap-y-2 text-[13px] text-slate-600 dark:text-slate-400">
                    {([5, 4, 3, 2, 1] as const).map((score) => (
                      <li key={score} className="flex items-center gap-2">
                        <span aria-hidden="true" className="h-3.5 w-3.5" style={{ backgroundColor: scoreColor(score) }} />
                        {score} {ratingLabels[score]}
                      </li>
                    ))}
                  </ul>
                </div>
              ) : (
                <div className="rounded-lg border border-slate-200 bg-white py-16 text-center dark:border-slate-800 dark:bg-slate-900">
                  <h3 className="text-sm font-medium text-slate-900 dark:text-slate-100">{t("dashboard.noData")}</h3>
                  <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">{t("dashboard.noDataDesc")}</p>
                </div>
              )}
            </div>
          </section>
        </>}
      </div>
    </div>
  );
}

function DocumentState({ ready, label }: { ready: boolean; label: string }) {
  return (
    <span className="inline-flex items-center gap-2 text-sm text-slate-900 dark:text-slate-200">
      <span aria-hidden="true" className={`h-2 w-2 rounded-full ${ready ? "bg-[#1F8A4C] dark:bg-[#4CC38A]" : "bg-[#D99A00] dark:bg-tally"}`} />
      {label}
    </span>
  );
}

// Score colours come from CSS variables so light and dark mode each get a ramp
// that stays readable (see --score-* in index.css).
function scoreColor(score: number): string {
  return `var(--score-${score})`;
}

function scoreTextColor(score: number): string {
  return `var(--score-text-${score})`;
}

function BarChartIcon() {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 20 20"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      className="h-4 w-4 shrink-0"
      aria-hidden="true"
    >
      <path strokeLinecap="round" strokeLinejoin="round" d="M3 16.25h14" />
      <path strokeLinecap="round" strokeLinejoin="round" d="M5.25 16.25v-4.5" />
      <path strokeLinecap="round" strokeLinejoin="round" d="M10 16.25V6.5" />
      <path strokeLinecap="round" strokeLinejoin="round" d="M14.75 16.25V9.5" />
    </svg>
  );
}

function DonutChartIcon() {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 20 20"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      className="h-4 w-4 shrink-0"
      aria-hidden="true"
    >
      <circle cx="10" cy="10" r="5.75" strokeLinecap="round" />
      <path
        strokeLinecap="round"
        strokeLinejoin="round"
        d="M10 4.25a5.75 5.75 0 0 1 5.75 5.75H10V4.25Z"
      />
      <circle cx="10" cy="10" r="2.25" />
    </svg>
  );
}
