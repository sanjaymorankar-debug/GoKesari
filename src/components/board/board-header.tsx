"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import clsx from "clsx";

import { LocationPanel, OPEN_LOCATION_EVENT } from "@/components/location-picker";
import { RoleSwitcher } from "@/components/role-switcher";
import { StandaloneBackButton } from "@/components/standalone-back-button";
import { BrandTagline, BrandWordmark } from "@/components/brand-wordmark";
import { formatRupees } from "@/lib/board/format";
import { L, LANG_NAME, LANG_SWITCH_LABEL, LANGUAGES, tr, UI, type Lang, type Text } from "@/lib/board/i18n";
import { NotificationBell } from "@/components/notifications/notification-bell";
import { setLanguageAction } from "@/server/language-action";
import { signOutAction } from "@/server/sign-out-action";

import { Icon } from "./icons";

/** Account menu links, in the board's language. */
const ACCOUNT_LINKS = [
  { href: "/profile", label: L("My profile", "मेरी प्रोफ़ाइल", "माझे प्रोफाइल") },
  { href: "/wallet", label: L("My wallet", "मेरा वॉलेट", "माझे वॉलेट") },
  { href: "/orders", label: L("My orders", "मेरे ऑर्डर", "माझ्या ऑर्डर") },
  { href: "/lists", label: L("My wishlist", "मेरी विशलिस्ट", "माझी विशलिस्ट") },
  { href: "/society", label: L("My society", "मेरी सोसाइटी", "माझी सोसायटी") },
  { href: "/profile/bank-account", label: L("Bank account", "बैंक खाता", "बँक खाते") },
];

/** The extra account links, in the board's language (the loader names them in English). */
const EXTRA_LINK_LABELS: Record<string, Text> = {
  "/shop/staff-access": UI.shopsIHelp,
  "/referral": UI.myReferralCode,
  "/refer": UI.inviteFriends,
  "/refer/shop": UI.inviteShop,
};

export interface BoardHeaderProps {
  lang: Lang;
  user: { name: string | null; email: string; role: string } | null;
  roles: string[];
  unreadCount: number;
  /** Extra account links (shops I help with, referral pages) — names already final. */
  extraLinks?: { href: string; label: string }[];
  /** Customer: "Deliver to" chooser; staff: a small role line and a name. */
  context:
    | { kind: "customer"; locationLabel: string | null; savedAddresses: { id: string; label: string }[]; balancePaise: number | null }
    | { kind: "staff"; roleLine: string; title: string };
}

/** Closes a popover on outside click or Escape. */
function useDismiss(ref: React.RefObject<HTMLElement | null>, open: boolean, close: () => void) {
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) close();
    };
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && close();
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [ref, open, close]);
}

/**
 * The language switch: three submit buttons on one form, so it works with or
 * without JavaScript. The server stores the cookie and re-renders the page.
 * Wide screens show the three buttons; phones show one button (the current
 * language) that opens them, so each stays at least 44 px wide.
 */
export function LanguageSwitch({
  lang,
  className,
  variant = "auto",
}: {
  lang: Lang;
  className?: string;
  /** "buttons": the three buttons at every width (the footer); "auto": one menu button on phones. */
  variant?: "auto" | "buttons";
}) {
  return (
    <>
      <form action={setLanguageAction} className={clsx(variant === "buttons" ? "shrink-0" : "hidden shrink-0 lg:block", className)} data-testid="language-switch">
        <fieldset className="flex items-stretch overflow-hidden rounded-full border border-[#f2c9a5] bg-white">
          <legend className="sr-only">{tr(UI.language, lang)}</legend>
          {LANGUAGES.map((code) => (
            <button
              key={code}
              type="submit"
              name="lang"
              value={code}
              aria-pressed={code === lang}
              lang={code}
              title={LANG_NAME[code]}
              aria-label={LANG_NAME[code]}
              className={clsx(
                "min-h-11 min-w-11 px-2.5 text-sm font-bold leading-none",
                code === lang ? "bg-kesari-700 text-white" : "text-ink-700 hover:bg-kesari-50",
              )}
            >
              {LANG_SWITCH_LABEL[code]}
            </button>
          ))}
        </fieldset>
      </form>
      {variant === "buttons" ? null : (
        <details className={clsx("group relative shrink-0 lg:hidden", className)} data-testid="language-menu">
          <summary
            className="flex h-11 min-w-11 cursor-pointer list-none min-[360px]:h-12 min-[360px]:min-w-12 items-center justify-center gap-0.5 rounded-xl border border-[#f2c9a5] bg-white px-1.5 text-sm font-bold text-ink-900 [&::-webkit-details-marker]:hidden"
            aria-label={`${LANG_SWITCH_LABEL[lang]} — ${tr(UI.language, lang)}: ${LANG_NAME[lang]}`}
          >
            <span lang={lang}>{LANG_SWITCH_LABEL[lang]}</span>
            <Icon name="chevron-down" size={16} className="text-kesari-700 transition-transform group-open:rotate-180" />
          </summary>
          <form action={setLanguageAction} className="absolute right-0 top-full z-50 mt-1 w-44 rounded-xl border border-cream-200 bg-white p-1.5 shadow-lg">
            <fieldset className="flex flex-col gap-1">
              <legend className="sr-only">{tr(UI.language, lang)}</legend>
              {LANGUAGES.map((code) => (
                <button
                  key={code}
                  type="submit"
                  name="lang"
                  value={code}
                  aria-pressed={code === lang}
                  lang={code}
                  className={clsx(
                    "flex h-12 items-center justify-between rounded-lg px-3 text-base font-semibold",
                    code === lang ? "bg-kesari-700 text-white" : "text-ink-900 hover:bg-kesari-50",
                  )}
                >
                  {LANG_NAME[code]}
                  <span className="text-sm opacity-80">{LANG_SWITCH_LABEL[code]}</span>
                </button>
              ))}
            </fieldset>
          </form>
        </details>
      )}
    </>
  );
}

/**
 * The compact board header (one 56px row on phones): logo, context, language
 * switch, notifications and the account menu. Used only on the four role home
 * screens; every other page keeps the site header.
 */
export function BoardHeader({ lang, user, roles, unreadCount, extraLinks = [], context }: BoardHeaderProps) {
  const pathname = usePathname();
  const [accountOpen, setAccountOpen] = useState(false);
  const [locationOpen, setLocationOpen] = useState(false);
  const accountRef = useRef<HTMLDivElement>(null);
  const closeAccount = useCallback(() => setAccountOpen(false), []);
  useDismiss(accountRef, accountOpen, closeAccount);

  // Close popovers on navigation (render-time sync, not an effect).
  const [prevPathname, setPrevPathname] = useState(pathname);
  if (prevPathname !== pathname) {
    setPrevPathname(pathname);
    setAccountOpen(false);
    setLocationOpen(false);
  }

  // "Change location" links further down the page open the chooser here.
  useEffect(() => {
    if (context.kind !== "customer") return;
    const open = () => {
      setLocationOpen(true);
      window.scrollTo({ top: 0, behavior: "smooth" });
    };
    window.addEventListener(OPEN_LOCATION_EVENT, open);
    return () => window.removeEventListener(OPEN_LOCATION_EVENT, open);
  }, [context.kind]);

  const balance = context.kind === "customer" ? formatRupees(context.balancePaise) : null;

  return (
    <header className="sticky top-0 z-40 border-b border-[var(--gk-line)] bg-white" data-testid="board-header">
      <div className="mx-auto flex h-14 w-full max-w-[1600px] items-center gap-1.5 px-3 sm:gap-3 sm:px-4 lg:h-16 lg:px-6">
        {/* iPhone home-screen app only (no browser toolbar there); hidden on "/". */}
        <StandaloneBackButton />
        <Link href="/" className="flex min-h-11 shrink-0 items-center gap-2 py-1" aria-label="GoKesari home">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/brand/gk-mark.png" alt="" width={62} height={36} className="h-7 w-auto rounded-lg sm:h-8 lg:h-10" />
          <span className="hidden flex-col xl:flex">
            <BrandWordmark className="text-lg leading-tight" />
            <BrandTagline className="text-xs leading-tight" />
          </span>
        </Link>

        {context.kind === "customer" ? (
          <button
            type="button"
            onClick={() => setLocationOpen((v) => !v)}
            aria-expanded={locationOpen}
            aria-controls="location-panel"
            data-testid="board-location"
            className="flex min-h-11 min-w-0 shrink items-center gap-1.5 rounded-xl px-1 py-1 text-left hover:bg-kesari-50 lg:border lg:border-[#f2c9a5] lg:bg-kesari-50 lg:px-3"
          >
            <Icon name="map-pin" size={20} className="shrink-0 text-kesari-700" />
            <span className="flex min-w-0 flex-col leading-tight">
              <span className="whitespace-nowrap text-xs font-medium text-ink-600">{tr(UI.deliverTo, lang)}</span>
              <span className="truncate text-sm font-bold text-ink-900" data-testid="board-location-label">
                {context.locationLabel ?? tr(UI.chooseLocation, lang)}
              </span>
            </span>
            <Icon name="chevron-down" size={16} className={clsx("hidden shrink-0 text-kesari-700 transition-transform min-[400px]:block", locationOpen && "rotate-180")} />
          </button>
        ) : (
          <span className="flex min-w-0 flex-col leading-tight" data-testid="board-context">
            <span className="truncate text-xs font-medium text-ink-600">{context.roleLine}</span>
            <span className="truncate text-sm font-bold text-ink-900 lg:text-base">{context.title}</span>
          </span>
        )}

        {context.kind === "customer" ? (
          <form action="/search" role="search" className="mx-2 hidden min-w-0 flex-1 lg:block">
            <label className="flex h-11 items-center gap-2 rounded-xl border border-[#f2c9a5] bg-[#fffaf4] px-3 focus-within:border-kesari-600">
              <Icon name="search" size={20} className="shrink-0 text-ink-600" />
              <input
                type="search"
                name="q"
                placeholder={tr(UI.searchPlaceholder, lang)}
                aria-label={tr(UI.searchLabel, lang)}
                className="h-full min-w-0 flex-1 bg-transparent text-sm text-ink-900 placeholder:text-ink-600 focus:outline-none"
              />
            </label>
          </form>
        ) : (
          <span className="flex-1" />
        )}

        <span className="ml-auto flex shrink-0 items-center gap-1 sm:gap-2">
          <LanguageSwitch lang={lang} />

          {balance && user ? (
            <Link
              href="/wallet"
              className="hidden h-10 items-center gap-1.5 rounded-xl bg-kesari-50 px-3 text-sm font-bold tabular-nums text-kesari-800 hover:bg-kesari-100 lg:flex"
              data-testid="board-wallet"
            >
              <Icon name="wallet" size={20} />
              {balance}
            </Link>
          ) : null}

          {user ? (
            // batch-2026-10 WS-F: the bell opens the Notification Centre panel (link to /notifications without JS).
            <NotificationBell
              lang={lang}
              unreadCount={unreadCount}
              accountKey={user.email}
              testId="board-bell"
              badgeClassName="right-0"
              className="relative grid h-11 w-11 place-items-center min-[360px]:h-12 min-[360px]:w-12 rounded-xl text-ink-900 hover:bg-kesari-50"
            />
          ) : null}

          {user ? (
            <div ref={accountRef} className="relative">
              <button
                type="button"
                onClick={() => setAccountOpen((v) => !v)}
                aria-haspopup="menu"
                aria-expanded={accountOpen}
                aria-label={tr(UI.account, lang)}
                data-testid="board-account"
                className="flex h-11 min-w-11 items-center justify-center gap-2 rounded-full min-[360px]:h-12 min-[360px]:min-w-12 hover:bg-kesari-50 lg:p-0.5 lg:pr-3"
              >
                <span className="grid h-9 w-9 place-items-center rounded-full bg-kesari-700 text-sm font-bold text-white">
                  {(user.name ?? user.email).charAt(0).toUpperCase()}
                </span>
                <span className="hidden max-w-[8rem] truncate text-sm font-semibold text-ink-900 lg:inline">{user.name ?? user.email}</span>
              </button>
              {accountOpen ? (
                <div
                  role="menu"
                  data-testid="board-account-menu"
                  className="absolute right-0 top-full z-50 mt-1 max-h-[80vh] w-64 max-w-[calc(100vw-1.5rem)] overflow-y-auto rounded-xl border border-cream-200 bg-white p-1.5 shadow-lg"
                >
                  <div className="border-b border-cream-200 px-3 pb-2 pt-1.5">
                    <p className="truncate text-sm font-semibold text-ink-900">{user.name ?? tr(UI.myProfile, lang)}</p>
                    <p className="truncate text-xs text-ink-600">{user.email}</p>
                  </div>
                  {roles.length > 1 ? (
                    <div className="flex items-center justify-between gap-2 border-b border-cream-200 px-3 py-2 text-xs text-ink-600">
                      {tr(UI.actingAs, lang)}
                      <RoleSwitcher active={user.role} roles={roles} />
                    </div>
                  ) : null}
                  <div className="py-1">
                    {[...ACCOUNT_LINKS.map((l) => ({ href: l.href, label: tr(l.label, lang) })), ...extraLinks.map((l) => ({ href: l.href, label: EXTRA_LINK_LABELS[l.href] ? tr(EXTRA_LINK_LABELS[l.href], lang) : l.label }))].map((item) => (
                      <Link
                        key={item.href}
                        href={item.href}
                        role="menuitem"
                        className="flex min-h-11 items-center rounded-lg px-3 text-sm text-ink-700 hover:bg-cream-100"
                      >
                        {item.label}
                      </Link>
                    ))}
                  </div>
                  <form action={signOutAction} className="border-t border-cream-200 pt-1">
                    <button
                      type="submit"
                      role="menuitem"
                      className="flex min-h-11 w-full items-center gap-2 rounded-lg px-3 text-left text-sm font-medium text-ink-700 hover:bg-cream-100"
                    >
                      <Icon name="log-out" size={16} />
                      {tr(UI.signOut, lang)}
                    </button>
                  </form>
                </div>
              ) : null}
            </div>
          ) : (
            <Link
              href="/signin"
              className="flex h-11 items-center whitespace-nowrap rounded-xl bg-kesari-700 px-3 text-sm font-bold text-white hover:bg-kesari-800"
            >
              {tr(UI.signIn, lang)}
            </Link>
          )}
        </span>
      </div>

      {context.kind === "customer" && locationOpen ? (
        <LocationPanel
          currentLabel={context.locationLabel}
          savedAddresses={context.savedAddresses}
          onClose={() => setLocationOpen(false)}
        />
      ) : null}
    </header>
  );
}
