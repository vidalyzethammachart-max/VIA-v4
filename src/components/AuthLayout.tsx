import { useMemo, type ReactNode } from "react";

import AuthPageControls from "./AuthPageControls";
import ViewfinderFrame from "./Viewfinder";
import { getSections } from "../config/sections";
import { useLanguage } from "../i18n/useLanguage";
import LogoBlue from "../assets/logo_no_bg.png";
import LogoWhite from "../assets/logo_white.png";

export default function AuthLayout({ children }: { children: ReactNode }) {
  const { language, t } = useLanguage();
  const sections = useMemo(() => getSections(language), [language]);

  return (
    <div className="grid min-h-screen bg-white dark:bg-slate-900 lg:grid-cols-[minmax(0,1.45fr)_minmax(0,1fr)]">
      <section className="relative hidden flex-col justify-between overflow-hidden bg-primary px-14 py-14 text-white dark:bg-field lg:flex xl:px-16">
        <ViewfinderFrame />
        <p className="relative flex items-center gap-2.5 font-display text-sm font-medium">
          <span aria-hidden="true" className="h-2.5 w-2.5 rounded-full bg-tally" />
          {t("navbar.brand")}
        </p>

        <div className="relative max-w-xl space-y-5">
          <img src={LogoWhite} alt="VIA" className="h-auto w-36" />
          <h1 className="text-4xl font-semibold leading-tight xl:text-[2.875rem] xl:leading-[1.25]">
            {t("navbar.title")}
          </h1>
          <p className="text-lg leading-relaxed text-[#D6E3F5]">{t("navbar.subtitle")}</p>
        </div>

        <div className="relative">
          <p className="mb-3.5 font-display text-[15px] font-semibold">{t("auth.criteriaTitle")}</p>
          <ol className="grid grid-cols-3 gap-x-6 gap-y-2.5">
            {sections.map((section) => (
              <li key={section.id} className="flex gap-2.5 text-sm text-[#D6E3F5]">
                <span className="min-w-3 font-display font-semibold text-white">{section.id}</span>
                {section.title}
              </li>
            ))}
          </ol>
        </div>
      </section>

      <section className="relative flex flex-col justify-center px-5 pb-12 pt-24 sm:px-10 lg:px-14 xl:px-16">
        <AuthPageControls />
        <div className="mx-auto w-full max-w-md">
          <img src={LogoBlue} alt="VIA" className="mb-8 h-auto w-32 dark:hidden lg:hidden" />
          <img src={LogoWhite} alt="VIA" className="mb-8 hidden h-auto w-32 dark:block lg:!hidden" />
          {children}
        </div>
      </section>
    </div>
  );
}
