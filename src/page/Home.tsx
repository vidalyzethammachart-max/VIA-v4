import { useMemo } from "react";
import { Link } from "react-router-dom";

import MainNavbar from "../components/MainNavbar";
import ViewfinderFrame from "../components/Viewfinder";
import { getSections } from "../config/sections";
import { useAuthRole } from "../hooks/useAuthRole";
import { useLanguage } from "../i18n/useLanguage";
import { normalizeRole, roleAtLeast } from "../lib/roles";

export default function Home() {
  const { language, t } = useLanguage();
  const { role } = useAuthRole();
  const isAdmin = roleAtLeast(normalizeRole(role), "admin");
  const sections = useMemo(() => getSections(language), [language]);

  return (
    <div className="page-canvas min-h-screen">
      <MainNavbar />

      <main className="mx-auto grid max-w-7xl grid-cols-1 items-center gap-12 px-4 py-12 sm:px-6 lg:min-h-[calc(100vh-68px)] lg:grid-cols-[minmax(0,540px)_minmax(0,1fr)] lg:gap-16 lg:px-10 lg:py-16">
        <div className="flex flex-col gap-5">
          <p className="flex items-center gap-2.5 font-display text-[15px] font-medium text-slate-600 dark:text-slate-400">
            <span aria-hidden="true" className="h-2.5 w-2.5 rounded-full bg-[#D99A00] dark:bg-tally" />
            {t("navbar.brand")}
          </p>
          <h1 className="text-3xl font-semibold leading-tight text-slate-900 dark:text-white sm:text-4xl lg:text-[2.75rem] lg:leading-[1.25]">
            {t("navbar.title")}
          </h1>
          <p className="text-base leading-7 text-slate-600 dark:text-slate-400">{t("home.heroDescription")}</p>

          <div className="mt-2 flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center">
            <Link to="/form-submit" className="btn-primary min-h-[3.125rem] px-6 text-base">
              {t("home.startEvaluation")}
            </Link>
            <Link to="/dashboard" className="btn-secondary min-h-[3.125rem] px-6 text-base">
              {t("home.viewResults")}
            </Link>
            <Link
              to="/video-groups"
              className="inline-flex min-h-[3.125rem] items-center justify-center px-4 font-display text-base font-semibold text-primary underline underline-offset-4 dark:text-[#8DBBFF]"
            >
              {t(isAdmin ? "videoGroups.navLabel" : "videoGroups.navLabelResults")}
            </Link>
          </div>
        </div>

        <figure className="relative m-3">
          <div className="relative bg-primary p-[18px] dark:bg-field">
            <ViewfinderFrame inset="-12px" showGrid={false} bracketClassName="border-primary dark:border-primary-light" />
            <ol className="grid grid-cols-3 gap-px bg-white/20 dark:bg-[#A0C4FF]/20" aria-label={t("auth.criteriaTitle")}>
              {sections.map((section) => (
                <li
                  key={section.id}
                  className="flex min-h-[124px] flex-col justify-between bg-primary px-4 py-4 dark:bg-field sm:min-h-[136px] sm:px-5"
                >
                  <span className="font-display text-2xl font-semibold text-[#8DBBFF] sm:text-3xl">{section.id}</span>
                  <span className="text-sm leading-snug text-white sm:text-[15px]">{section.title}</span>
                </li>
              ))}
            </ol>
          </div>
          <figcaption className="mt-4 text-[13px] text-slate-600 dark:text-slate-400">{t("home.criteriaCaption")}</figcaption>
        </figure>
      </main>
    </div>
  );
}
