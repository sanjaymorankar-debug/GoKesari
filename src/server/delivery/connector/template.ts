/**
 * Template filling and reply reading for the universal connector (docs/delivery-partner-hub-2026-11). Pure.
 */
import type { BookingStatus } from "@/server/db/hdms-schema";

export type Context = Record<string, unknown>;

/** Reads "a.b[0].c" (or "$" for the whole value). Undefined when any part is missing. */
export function getPath(value: unknown, path: string): unknown {
  const p = path.trim();
  if (p === "$" || p === "") return value;
  const parts = p.replace(/^\$\.?/, "").match(/[^.[\]]+|\[\d+\]/g) ?? [];
  let cur: unknown = value;
  for (const raw of parts) {
    if (cur == null) return undefined;
    if (raw.startsWith("[")) {
      const i = Number(raw.slice(1, -1));
      if (!Array.isArray(cur)) return undefined;
      cur = cur[i];
    } else if (Array.isArray(cur) && /^\d+$/.test(raw)) {
      cur = cur[Number(raw)];
    } else if (typeof cur === "object") {
      cur = (cur as Record<string, unknown>)[raw];
    } else {
      return undefined;
    }
  }
  return cur;
}

const PLACEHOLDER = /\{\{\s*([^{}]+?)\s*\}\}/g;
const ONLY = /^\{\{\s*([^{}]+?)\s*\}\}$/;

const empty = (v: unknown) => v === undefined || v === null || v === "";

/** One expression: "a.b", "a ?? b", "a ?? 'text'". */
function evalExpr(expr: string, ctx: Context): unknown {
  for (const alt of expr.split("??").map((s) => s.trim())) {
    const lit = /^'(.*)'$/.exec(alt) ?? /^"(.*)"$/.exec(alt);
    const v = lit ? lit[1] : /^-?\d+(\.\d+)?$/.test(alt) ? Number(alt) : getPath(ctx, alt);
    if (!empty(v)) return v;
  }
  return undefined;
}

function toText(v: unknown): string {
  if (v === undefined || v === null) return "";
  if (typeof v === "object") return JSON.stringify(v);
  return String(v);
}

/** Fills a template (any JSON value). See ./config.ts for the syntax. */
export function render(tpl: unknown, ctx: Context): unknown {
  if (typeof tpl === "string") {
    const only = ONLY.exec(tpl);
    if (only) {
      const v = evalExpr(only[1], ctx);
      return v === undefined ? "" : v;
    }
    return tpl.replace(PLACEHOLDER, (_m, expr: string) => toText(evalExpr(expr, ctx)));
  }
  if (Array.isArray(tpl)) return tpl.map((t) => render(t, ctx));
  if (tpl && typeof tpl === "object") {
    const o = tpl as Record<string, unknown>;
    if (typeof o.$each === "string" && "$item" in o) {
      const list = getPath(ctx, o.$each);
      if (!Array.isArray(list)) return [];
      return list.map((item, index) => render(o.$item, { ...ctx, item, index }));
    }
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(o)) out[k] = render(v, ctx);
    return out;
  }
  return tpl;
}

export function renderText(tpl: string | undefined, ctx: Context): string | null {
  if (tpl == null) return null;
  const v = render(tpl, ctx);
  return empty(v) ? null : toText(v);
}

export function toNumber(v: unknown): number | null {
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  if (typeof v === "string" && /\d/.test(v)) {
    // "₹1,234.50" → 1234.5; text with no digits is not a number (never ₹0).
    const cleaned = v.replace(/,/g, "").replace(/[^\d.-]/g, "");
    if (!/^-?\d*\.?\d+$/.test(cleaned)) return null;
    const n = Number(cleaned);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

export function feeToPaise(v: unknown, unit: "RUPEES" | "PAISE"): number | null {
  const n = toNumber(v);
  if (n == null || n < 0) return null;
  return unit === "PAISE" ? Math.round(n) : Math.round(n * 100);
}

export function etaToMinutes(v: unknown, unit: "MINUTES" | "HOURS" | "DAYS" | "DATETIME", now = new Date()): number | null {
  if (unit === "DATETIME") {
    const d = parseTime(v, "ISO");
    // "0001-01-01 01:00:00" is a partner's empty date (Shiprocket), not an arrival "now".
    if (!d || d.getUTCFullYear() < 2000) return null;
    return Math.max(0, Math.round((d.getTime() - now.getTime()) / 60_000));
  }
  const n = toNumber(v);
  if (n == null || n < 0) return null;
  return Math.round(unit === "DAYS" ? n * 1440 : unit === "HOURS" ? n * 60 : n);
}

/** Reads a partner time. "DD MM YYYY HH:mm:ss" (Shiprocket) and naive "YYYY-MM-DD HH:mm:ss" are IST. */
export function parseTime(v: unknown, format: "ISO" | "EPOCH_MS" | "EPOCH_S" | "DD MM YYYY HH:mm:ss"): Date | null {
  if (v == null || v === "") return null;
  if (format === "EPOCH_MS" || format === "EPOCH_S") {
    const n = toNumber(v);
    if (n == null) return null;
    const d = new Date(format === "EPOCH_S" ? n * 1000 : n);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  const s = String(v).trim();
  const dmy = /^(\d{1,2})[ -/](\d{1,2})[ -/](\d{4})[ T](\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(s);
  if (dmy) {
    const [, dd, mm, yyyy, hh, mi, ss] = dmy;
    const d = new Date(`${yyyy}-${mm.padStart(2, "0")}-${dd.padStart(2, "0")}T${hh.padStart(2, "0")}:${mi}:${ss ?? "00"}+05:30`);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  const naive = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}(?::\d{2})?)$/.exec(s);
  const d = new Date(naive ? `${naive[1]}T${naive[2].length === 5 ? `${naive[2]}:00` : naive[2]}+05:30` : s);
  return Number.isNaN(d.getTime()) ? null : d;
}

/** Partner status → GoKesari status by the admin's table (case and spaces ignored); null = unknown. */
export function mapStatus(raw: unknown, table: readonly { value: string; status: BookingStatus }[]): BookingStatus | null {
  if (raw == null) return null;
  const norm = (s: string) => s.trim().toUpperCase().replace(/[\s_-]+/g, " ");
  const key = norm(String(raw));
  return table.find((r) => norm(r.value) === key)?.status ?? null;
}

/** Ten-digit Indian mobile number (drops +91 / 0), or the digits as given. */
export function phone10(phone: string | null | undefined): string {
  const digits = (phone ?? "").replace(/\D/g, "");
  return digits.length > 10 ? digits.slice(-10) : digits;
}

/** "YYYY-MM-DD HH:mm" in IST. */
export function istStamp(d: Date): string {
  const p = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false }).formatToParts(d);
  const g = (t: string) => p.find((x) => x.type === t)?.value ?? "00";
  return `${g("year")}-${g("month")}-${g("day")} ${g("hour") === "24" ? "00" : g("hour")}:${g("minute")}`;
}
