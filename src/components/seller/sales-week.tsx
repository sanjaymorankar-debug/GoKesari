"use client";

import clsx from "clsx";
import { useState } from "react";

import { formatRupees } from "@/lib/board/format";
import { LANG_TAG, tr, type Lang } from "@/lib/board/i18n";
import { SELLER_TEXT } from "@/lib/seller/nav";
import type { SalesDay } from "@/server/services/shop-today";

const weekday = (date: string, lang: Lang) => new Date(`${date}T00:00:00Z`).toLocaleDateString(LANG_TAG[lang], { weekday: "short", timeZone: "UTC" });
const sum = (days: SalesDay[]) => days.reduce((n, d) => n + d.salesPaise, 0);

/** Seven bars, today last; the week's total and how it compares with the week before. A day's own figures show on hover, tap or focus. */
export function SalesWeek({ lang, days }: { lang: Lang; days: SalesDay[] }) {
  const week = days.slice(-7);
  const total = sum(week);
  const before = sum(days.slice(-14, -7));
  const [picked, setPicked] = useState(week.length - 1);
  const top = Math.max(...week.map((d) => d.salesPaise), 1);
  const change = before > 0 ? Math.round(((total - before) / before) * 100) : null;
  const name = (i: number) => (i === week.length - 1 ? tr(SELLER_TEXT.today, lang) : weekday(week[i].date, lang));
  const orders = (n: number) => tr(n === 1 ? SELLER_TEXT.oneOrder : SELLER_TEXT.nOrders, lang).replace("{n}", String(n));
  const money = (paise: number) => formatRupees(paise) ?? "₹0";

  if (total === 0) return <p className="text-sm text-ink-600">{tr(SELLER_TEXT.noSales7, lang)}</p>;
  return (
    <div>
      <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-1">
        <p className="text-2xl font-bold text-ink-900" data-testid="week-total">
          {money(total)}
          {change != null ? (
            <span className="ml-2 text-sm font-medium text-ink-600">
              {tr(SELLER_TEXT.vsBefore, lang).replace("{p}", `${change >= 0 ? "▲" : "▼"} ${Math.abs(change)}%`)}
            </span>
          ) : null}
        </p>
        <p className="text-sm text-ink-700" role="status" data-testid="week-day">
          <span className="font-semibold">{name(picked)}</span> {money(week[picked].salesPaise)} · {orders(week[picked].orders)}
        </p>
      </div>
      <ul className="mt-3 flex items-stretch">
        {week.map((d, i) => (
          <li key={d.date} className="min-w-0 flex-1">
            <button
              type="button"
              onClick={() => setPicked(i)}
              onMouseEnter={() => setPicked(i)}
              onFocus={() => setPicked(i)}
              aria-label={`${name(i)}: ${money(d.salesPaise)}, ${orders(d.orders)}`}
              aria-pressed={i === picked}
              className="flex w-full flex-col items-center rounded-md"
            >
              <span className="flex h-24 w-full items-end justify-center border-b border-slate-300">
                <span
                  className={clsx("w-6 max-w-[70%] rounded-t", i === picked ? "bg-kesari-700" : "bg-kesari-300")}
                  style={{ height: d.salesPaise ? `${Math.max(3, (d.salesPaise / top) * 100)}%` : 0 }}
                />
              </span>
              <span className={clsx("mt-1 truncate text-xs", i === picked ? "font-bold text-ink-900" : "text-ink-600")}>{name(i)}</span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
