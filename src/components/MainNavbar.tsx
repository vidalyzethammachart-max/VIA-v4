import { Link, NavLink } from "react-router-dom";

import LogoBlue from "../assets/logo_no_bg.png";
import LogoWhite from "../assets/logo_white.png";
import ProfileDropdown from "./ProfileDropdown";
import { useAuthRole } from "../hooks/useAuthRole";
import { useLanguage } from "../i18n/useLanguage";
import { normalizeRole, roleAtLeast } from "../lib/roles";

const linkClass = ({ isActive }: { isActive: boolean }) =>
  `inline-flex min-h-10 items-center whitespace-nowrap rounded-xl px-4 font-display text-[15px] motion-safe:transition-shadow ${
    isActive
      ? "font-medium text-primary shadow-neu-in dark:text-primary-light"
      : "font-normal text-slate-900 hover:shadow-neu-sm dark:text-slate-200"
  }`;

export default function MainNavbar() {
  const { t } = useLanguage();
  const { role } = useAuthRole();
  const isAdmin = roleAtLeast(normalizeRole(role), "admin");

  const links = [
    { to: "/home", label: t("common.home") },
    { to: "/dashboard", label: t("dashboard.title") },
    { to: "/video-groups", label: t(isAdmin ? "videoGroups.navLabel" : "videoGroups.navLabelResults") },
    { to: "/my-forms", label: t("common.myForms") },
  ];

  return (
    <header className="page-canvas sticky top-0 z-20">
      <div className="flex h-[76px] items-center gap-6 px-4 sm:px-6 lg:px-10">
        <Link to="/" aria-label={t("common.home")} className="inline-flex shrink-0 items-center rounded-md">
          <img src={LogoBlue} alt="VIA" className="h-8 w-auto dark:hidden" />
          <img src={LogoWhite} alt="VIA" className="hidden h-8 w-auto dark:block" />
        </Link>

        <nav aria-label={t("navbar.mainMenu")} className="hidden min-w-0 items-center gap-2 overflow-x-auto p-2 md:flex">
          {links.map((link) => (
            <NavLink key={link.to} to={link.to} end={link.to === "/home"} className={linkClass}>
              {link.label}
            </NavLink>
          ))}
        </nav>

        <div className="ml-auto flex shrink-0 items-center gap-3">
          <ProfileDropdown />
        </div>
      </div>
    </header>
  );
}
