import { useMemo, type ReactNode } from "react";

import AuthPageControls from "./AuthPageControls";
import { getSections } from "../config/sections";
import { useLanguage } from "../i18n/useLanguage";
import LogoBlue from "../assets/logo_no_bg.png";
import LogoWhite from "../assets/logo_white.png";

// Soft UI (design Y): the page and the form card share one colour; depth comes
// from paired shadows. The nine criteria sit as raised chips beside the title.
export default function AuthLayout({ children }: { children: ReactNode }) {
  const { language, t } = useLanguage();
  const sections = useMemo(() => getSections(language), [language]);

  return (
    <div className="page-canvas grid min-h-screen lg:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]">
      <section className="hidden flex-col justify-center gap-7 px-14 py-14 lg:flex xl:px-20">
        <img src={LogoBlue} alt="VIA" className="h-auto w-28 dark:hidden" />
        <img src={LogoWhite} alt="VIA" className="hidden h-auto w-28 dark:block" />
        <div className="max-w-2xl space-y-4">
          <h1 className="text-4xl font-semibold leading-tight text-slate-900 dark:text-slate-50 xl:text-[2.75rem] xl:leading-[1.35]">
            {t("navbar.title")}
          </h1>
          <p className="text-lg leading-relaxed text-slate-600 dark:text-slate-300">{t("navbar.subtitle")}</p>
        </div>

        <div className="max-w-2xl">
          <p className="mb-4 font-display text-[15px] font-medium text-slate-900 dark:text-slate-100">{t("auth.criteriaTitle")}</p>
          <ol className="grid grid-cols-3 gap-4">
            {sections.map((section) => (
              <li key={section.id} className="neu-raised flex items-center gap-3 rounded-xl px-4 py-3 text-sm text-slate-900 dark:text-slate-100">
                <span className="neu-pressed flex h-8 w-8 shrink-0 items-center justify-center rounded-lg font-display text-sm font-semibold text-primary dark:text-primary-light">
                  {section.id}
                </span>
                {section.title}
              </li>
            ))}
          </ol>
        </div>
      </section>

      <section className="relative flex flex-col justify-center px-5 pb-12 pt-24 sm:px-10 lg:px-12 xl:px-16">
        <AuthPageControls />
        <div className="neu-raised mx-auto w-full max-w-md rounded-3xl px-6 py-8 sm:px-10 sm:py-10">
          <img src={LogoBlue} alt="VIA" className="mb-8 h-auto w-28 dark:hidden lg:hidden" />
          <img src={LogoWhite} alt="VIA" className="mb-8 hidden h-auto w-28 dark:block lg:!hidden" />
          {children}
        </div>
      </section>
    </div>
  );
}
