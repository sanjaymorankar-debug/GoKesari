/**
 * Presentational primitives.
 *
 * Deliberately dumb: no data fetching, no business rules. They render what a
 * server component hands them (§3 — business logic stays out of the UI).
 */
import clsx from "clsx";
import Link from "next/link";
import type { ReactNode } from "react";

import { formatPaiseCompact } from "@/lib/money";

/* --------------------------------------------------------------- layout */

export function Card({
  children,
  className,
  ...rest
}: {
  children: ReactNode;
  className?: string;
} & React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={clsx(
        "rounded-xl border border-cream-200 bg-white shadow-sm",
        className,
      )}
      {...rest}
    >
      {children}
    </div>
  );
}

export function PageHeader({
  title,
  description,
  action,
}: {
  title: string;
  description?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="mb-6 flex flex-wrap items-start justify-between gap-4">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-ink-900 sm:text-3xl">
          {title}
        </h1>
        {description ? (
          <p className="mt-1 text-sm text-ink-500">{description}</p>
        ) : null}
      </div>
      {action}
    </div>
  );
}

export function Section({
  title,
  href,
  linkLabel = "View all",
  id,
  children,
}: {
  title: string;
  href?: string;
  linkLabel?: string;
  /** Anchor for links into the page (e.g. /admin#shop-finance). */
  id?: string;
  children: ReactNode;
}) {
  return (
    <section id={id} className="mb-10">
      <div className="mb-3 flex items-baseline justify-between">
        <h2 className="text-lg font-semibold text-ink-900">{title}</h2>
        {href ? (
          // The tap area grows upwards only, since whatever comes first in the
          // section (e.g. the shop grid's view toggle) sits just below; 44px
          // keeps it 8px clear of a control ending just above the section.
          <Link
            href={href}
            className="tap-target text-sm font-medium text-kesari-600 hover:underline [--tap-dy:-12px] [--tap-h:44px]"
            // Several sections on a page can each say "View all" for a
            // different list; the section title tells them apart.
            aria-label={`${linkLabel}: ${title}`}
          >
            {linkLabel} <span aria-hidden>→</span>
          </Link>
        ) : null}
      </div>
      {children}
    </section>
  );
}

/* --------------------------------------------------------------- badges */

export function ClassificationBadge({
  value,
  lang = "en",
}: {
  value: "KESARI" | "GREEN" | null;
  /** docs/hindi-marathi-2026-11: the badge in the reader's language. */
  lang?: "en" | "hi" | "mr";
}) {
  if (!value) return null;
  const isKesari = value === "KESARI";
  return (
    <span
      className={clsx(
        "inline-flex items-center rounded-full px-2 py-0.5 text-xs font-semibold",
        isKesari
          ? "bg-kesari-100 text-kesari-700"
          : "bg-leaf-100 text-leaf-700",
      )}
    >
      {isKesari ? { en: "Kesari", hi: "केसरी", mr: "केसरी" }[lang] : { en: "Green", hi: "हरित", mr: "हरित" }[lang]}
    </span>
  );
}

export function Badge({
  children,
  tone = "neutral",
}: {
  children: ReactNode;
  tone?: "neutral" | "success" | "warning" | "danger" | "info";
}) {
  const tones = {
    neutral: "bg-slate-100 text-ink-600",
    success: "bg-leaf-100 text-leaf-700",
    warning: "bg-amber-100 text-amber-700",
    danger: "bg-red-100 text-red-700",
    info: "bg-sky-100 text-sky-700",
  } as const;
  return (
    <span
      className={clsx(
        "inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium",
        tones[tone],
      )}
    >
      {children}
    </span>
  );
}

/** Makes the §12 online/offline distinction unmistakable on every product. */
export function AvailabilityBadge({
  onlineSaleEnabled,
  offlineSaleEnabled,
  isAvailable,
  outOfStock,
}: {
  onlineSaleEnabled: boolean;
  offlineSaleEnabled: boolean;
  isAvailable: boolean;
  outOfStock: boolean;
}) {
  if (!onlineSaleEnabled && offlineSaleEnabled) {
    return <Badge tone="warning">In-shop only</Badge>;
  }
  if (onlineSaleEnabled && !isAvailable) {
    return <Badge tone="danger">Unavailable</Badge>;
  }
  if (onlineSaleEnabled && outOfStock) {
    return <Badge tone="danger">Out of stock</Badge>;
  }
  if (onlineSaleEnabled && offlineSaleEnabled) {
    return <Badge tone="success">Online &amp; in-shop</Badge>;
  }
  if (onlineSaleEnabled) return <Badge tone="info">Online only</Badge>;
  return <Badge>Unavailable</Badge>;
}

const SUCCESS_STATUSES = new Set(["DELIVERED", "CONFIRMED", "APPROVED", "PAID", "MATCHED", "RECONCILED", "SETTLED"]);
const DANGER_STATUSES = new Set([
  "CANCELLED",
  "REJECTED",
  "PAYMENT_FAILED",
  "WALLET_INSUFFICIENT",
  "FAILED",
  "DISPUTED",
  "REVERSED",
  "EXCEPTION",
  "UNMATCHED",
]);
const WARNING_STATUSES = new Set(["PENDING", "PENDING_APPROVAL", "RETURNED", "PARTIAL", "PROCESSING", "UNPAID"]);

/** `label`: the status in the reader's language (lib/order-status-i18n); default is the status in lower case. */
export function StatusBadge({ status, label }: { status: string; label?: string }) {
  const tone = SUCCESS_STATUSES.has(status)
    ? "success"
    : DANGER_STATUSES.has(status)
      ? "danger"
      : WARNING_STATUSES.has(status)
        ? "warning"
        : "info";
  return <Badge tone={tone}>{label ?? status.replace(/_/g, " ").toLowerCase()}</Badge>;
}

/* -------------------------------------------------------------- controls */

export function Button({
  children,
  variant = "primary",
  size = "md",
  className,
  type = "button",
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: "primary" | "secondary" | "ghost" | "danger";
  size?: "sm" | "md" | "lg";
}) {
  const variants = {
    // Disabled buttons stay readable (ink-600 on cream-200 is 6.6:1) instead of fading to 1.7:1,
    // so it is clear what the button is even while it cannot be used yet.
    primary:
      "bg-kesari-600 text-white hover:bg-kesari-800 disabled:bg-cream-200 disabled:text-ink-600",
    secondary:
      "border border-cream-200 bg-white text-ink-700 hover:bg-cream-100 disabled:bg-cream-100 disabled:text-ink-600",
    ghost: "text-ink-600 hover:bg-cream-100 disabled:text-ink-500",
    danger: "bg-red-700 text-white hover:bg-red-800 disabled:bg-cream-200 disabled:text-ink-600",
  } as const;
  // Touch targets (docs/ux-audit-2026-11 Part D): 44 px for every button, small ones included.
  const sizes = {
    sm: "min-h-11 px-3 py-1.5 text-sm",
    md: "min-h-11 px-4 py-2 text-sm",
    lg: "min-h-12 px-5 py-2.5 text-base",
  } as const;

  return (
    <button
      type={type}
      className={clsx(
        "inline-flex items-center justify-center gap-1.5 rounded-lg font-medium transition-colors disabled:cursor-not-allowed",
        variants[variant],
        sizes[size],
        className,
      )}
      {...props}
    >
      {children}
    </button>
  );
}

export function LinkButton({
  href,
  children,
  variant = "primary",
  className,
}: {
  href: string;
  children: ReactNode;
  variant?: "primary" | "secondary";
  className?: string;
}) {
  const classes = clsx(
    "inline-flex min-h-11 items-center justify-center gap-1.5 rounded-lg px-4 py-2 text-sm font-medium transition-colors",
    variant === "primary"
      ? "bg-kesari-600 text-white hover:bg-kesari-800"
      : "border border-cream-200 bg-white text-ink-700 hover:bg-cream-100",
    className,
  );
  // Release #332 check B-2: an API route (a PDF, a file) is not a page. A plain link, so the
  // router does not prefetch it (building the file on every view) or try to render it.
  if (href.startsWith("/api/")) {
    return (
      <a href={href} className={classes}>
        {children}
      </a>
    );
  }
  return (
    <Link href={href} className={classes}>
      {children}
    </Link>
  );
}

export function Money({
  paise,
  className,
}: {
  paise: number;
  className?: string;
}) {
  return (
    <span className={clsx("tabular-nums", className)}>
      {formatPaiseCompact(paise)}
    </span>
  );
}

/* ---------------------------------------------------------- feedback */

export function EmptyState({
  title,
  description,
  action,
  illustration,
  secondaryAction,
  testId,
}: {
  title: string;
  description?: string;
  action?: ReactNode;
  /** docs/homepage-uiux-2026-10 (F3): a picture above the title (components/empty-illustrations.tsx). */
  illustration?: ReactNode;
  /** A second, quieter next step beside the main one. */
  secondaryAction?: ReactNode;
  testId?: string;
}) {
  return (
    <Card className={clsx("text-center", illustration ? "px-6 py-8" : "p-10")} data-testid={testId}>
      {illustration ? <div className="mb-3">{illustration}</div> : null}
      <p className={clsx(illustration ? "text-lg font-bold text-ink-900" : "text-base font-medium text-ink-700")}>{title}</p>
      {description ? (
        <p className="mx-auto mt-1 max-w-sm text-sm text-ink-500">
          {description}
        </p>
      ) : null}
      {action || secondaryAction ? (
        <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
          {action}
          {secondaryAction}
        </div>
      ) : null}
    </Card>
  );
}

export function Alert({
  tone = "info",
  title,
  children,
}: {
  tone?: "info" | "warning" | "danger" | "success";
  title?: string;
  children: ReactNode;
}) {
  const tones = {
    info: "border-sky-200 bg-sky-50 text-sky-900",
    warning: "border-amber-200 bg-amber-50 text-amber-900",
    danger: "border-red-200 bg-red-50 text-red-900",
    success: "border-leaf-300 bg-leaf-50 text-leaf-700",
  } as const;
  return (
    // Announced to screen readers when it appears (onboarding Phase B, G29): errors at once, the rest politely.
    <div className={clsx("rounded-lg border p-3 text-sm", tones[tone])} role={tone === "danger" ? "alert" : "status"}>
      {title ? <p className="font-semibold">{title}</p> : null}
      <div className={title ? "mt-0.5" : undefined}>{children}</div>
    </div>
  );
}

export function Field({
  label,
  hint,
  error,
  children,
}: {
  label: ReactNode;
  hint?: string;
  error?: string;
  children: ReactNode;
}) {
  return (
    <label className="block">
      <span className="mb-1 block text-sm font-medium text-ink-700">
        {label}
      </span>
      {children}
      {hint && !error ? (
        <span className="mt-1 block text-xs text-ink-500">{hint}</span>
      ) : null}
      {error ? (
        <span className="mt-1 block text-xs text-red-600">{error}</span>
      ) : null}
    </label>
  );
}

export const inputClass =
  "w-full rounded-lg border border-cream-200 bg-white px-3 py-2 text-sm text-ink-900 placeholder:text-ink-500 focus:border-kesari-500 focus:outline-none";

/**
 * The typed-name "signature" box on agreement screens. Owner, 09-Dec-2026: the plain box was hard to see on a
 * phone, so it gets a thick saffron border, a tinted background and larger text until it is filled in.
 */
export function signatureInputClass(filled: boolean): string {
  return `w-full rounded-lg border-2 px-3 py-3 text-base font-medium text-ink-900 placeholder:font-normal placeholder:text-ink-600 focus:outline-none focus:ring-4 focus:ring-kesari-300 ${
    filled ? "border-green-600 bg-white" : "border-kesari-500 bg-kesari-50"
  }`;
}
