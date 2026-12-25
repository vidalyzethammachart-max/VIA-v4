import { useMemo } from "react";
import { Link } from "react-router-dom";

import MainNavbar from "../components/MainNavbar";
import { getSections } from "../config/sections";
import { useAuthRole } from "../hooks/useAuthRole";
import { useLanguage } from "../i18n/useLanguage";
import { normalizeRole, roleAtLeast } from "../lib/roles";

export default function Home() {
  const { language, t } = useLanguage();
  const { role } = useAuthRole();
  const isAdmin = roleAtLeast(normalizeRole(role), "admin");
  // /form-submit needs editor; a user gets the way to ask for it instead of a silent redirect.
  const canSubmit = roleAtLeast(normalizeRole(role), "editor");
  const sections = useMemo(() => getSections(language), [language]);

  return (
    <div className="page-canvas min-h-screen">
      <MainNavbar />

      <main className="mx-auto grid max-w-7xl grid-cols-1 items-center gap-12 px-4 py-12 sm:px-6 lg:min-h-[calc(100vh-76px)] lg:grid-cols-[minmax(0,540px)_minmax(0,1fr)] lg:gap-16 lg:px-10 lg:py-16">
        <div className="flex flex-col gap-5">
          <p className="font-display text-[15px] font-medium text-slate-600 dark:text-slate-400">{t("navbar.brand")}</p>
          <h1 className="text-3xl font-semibold leading-tight text-slate-900 dark:text-white sm:text-4xl lg:text-[2.625rem] lg:leading-[1.35]">
            {t("navbar.title")}
          </h1>
          <p className="text-base leading-7 text-slate-600 dark:text-slate-400">{t("home.heroDescription")}</p>

          <div className="mt-2 flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center">
            {canSubmit ? (
              <Link to="/form-submit" className="btn-primary min-h-[3.125rem] px-6 text-base">
                {t("home.startEvaluation")}
              </Link>
            ) : (
              <Link to="/role-requests" className="btn-primary min-h-[3.125rem] px-6 text-base">
                {t("home.needEditorStart")}
              </Link>
            )}
            <Link to="/dashboard" className="btn-secondary min-h-[3.125rem] px-6 text-base">
              {t("home.viewResults")}
            </Link>
            <Link
              to="/video-groups"
              className="inline-flex min-h-[3.125rem] items-center justify-center px-4 font-display text-base font-medium text-primary underline underline-offset-4 dark:text-primary-light"
            >
              {t(isAdmin ? "videoGroups.navLabel" : "videoGroups.navLabelResults")}
            </Link>
          </div>
          {!canSubmit && (
            <p className="text-sm leading-6 text-slate-600 dark:text-slate-400">{t("home.needEditorHint")}</p>
          )}
        </div>

        <section aria-labelledby="home-criteria" className="flex flex-col gap-4">
          <h2 id="home-criteria" className="text-xl font-medium text-slate-900 dark:text-slate-100">{t("auth.criteriaTitle")}</h2>
          <ol className="grid grid-cols-2 gap-5 sm:grid-cols-3">
            {sections.map((section) => (
              <li key={section.id} className="neu-raised flex min-h-[112px] flex-col justify-between gap-3 px-4 py-4 sm:px-5">
                <span className="neu-pressed flex h-9 w-9 items-center justify-center rounded-xl font-display text-base font-semibold text-primary dark:text-primary-light">
                  {section.id}
                </span>
                <span className="text-sm leading-snug text-slate-900 dark:text-slate-100 sm:text-[15px]">{section.title}</span>
              </li>
            ))}
          </ol>
          <p className="text-[13px] text-slate-600 dark:text-slate-400">{t("home.criteriaCaption")}</p>
        </section>
      </main>
    </div>
  );
}
