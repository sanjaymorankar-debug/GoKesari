"use client";

import Link from "next/link";
import { useState } from "react";

import { SafeImage } from "@/components/safe-image";
import { categoryEmoji } from "@/lib/board/product-look";
import { CATEGORY_GROUPS, categoryGroupOf } from "@/lib/shop-types";

/**
 * Shop categories as compact picture tiles with a search box: 44 types fit
 * in about one phone screen, and typing narrows them at once (it used to be
 * 44 text-only cards, nearly seven phone screens long). Each tile has a
 * thumbnail (testers' list 24-Dec-2026): the category's picture or a product
 * photo from it, else its emoji on a tinted square. The tiles sit in three
 * groups — Shopping, Services, Consultancy (#7) — with jump chips on top.
 */
export function CategoryFinder({ types }: { types: { key: string; label: string; goods: string[]; imageUrl?: string | null }[] }) {
  const [q, setQ] = useState("");
  const needle = q.trim().toLowerCase();
  const shown = needle
    ? types.filter((t) => t.label.toLowerCase().includes(needle) || t.goods.some((g) => g.toLowerCase().includes(needle)))
    : types;
  const groups = CATEGORY_GROUPS.map((g) => ({ ...g, items: shown.filter((t) => categoryGroupOf(t.key) === g.key) })).filter((g) => g.items.length > 0);
  return (
    <>
      <label className="mb-3 flex h-12 items-center gap-2 rounded-xl border-2 border-[var(--gk-line)] bg-white px-3 focus-within:border-kesari-600">
        <span aria-hidden>🔎</span>
        <input
          type="search"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Find a category or a product (milk, medicine…)"
          aria-label="Find a category"
          className="h-full min-w-0 flex-1 bg-transparent text-base text-ink-900 placeholder:text-ink-600 focus:outline-none"
        />
      </label>
      <p className="mb-2 text-sm text-ink-700" aria-live="polite">
        {shown.length} of {types.length}
      </p>
      {groups.length > 1 ? (
        <nav aria-label="Category groups" className="mb-3 flex flex-wrap gap-2" data-testid="category-group-chips">
          {groups.map((g) => (
            <a
              key={g.key}
              href={`#group-${g.key.toLowerCase()}`}
              className="inline-flex min-h-10 items-center gap-1 rounded-full border border-[var(--gk-line)] bg-white px-3 text-sm font-semibold text-ink-800 hover:border-kesari-300 hover:bg-kesari-50"
            >
              <span aria-hidden>{g.emoji}</span> {g.title} · {g.items.length}
            </a>
          ))}
        </nav>
      ) : null}
      {shown.length === 0 ? (
        <p className="rounded-xl border border-[var(--gk-line)] bg-white p-4 text-base text-ink-700">
          No category matches “{q}”. Try another word, or{" "}
          <Link href={`/search?q=${encodeURIComponent(q)}`} className="font-semibold text-kesari-800 underline">
            search all products and shops
          </Link>
          .
        </p>
      ) : (
        <div className="space-y-6">
          {groups.map((g) => (
            <section key={g.key} id={`group-${g.key.toLowerCase()}`} aria-labelledby={`group-${g.key.toLowerCase()}-title`} data-testid={`category-group-${g.key.toLowerCase()}`} className="scroll-mt-24">
              <h2 id={`group-${g.key.toLowerCase()}-title`} className="text-lg font-bold text-ink-900">
                <span aria-hidden>{g.emoji}</span> {g.title} <span className="text-sm font-normal text-ink-600">({g.items.length})</span>
              </h2>
              <p className="mb-2 text-sm text-ink-600">{g.blurb}</p>
              <ul className="grid grid-cols-3 gap-1.5 sm:grid-cols-4 lg:grid-cols-6 lg:gap-2">
                {g.items.map((t) => (
                  <li key={t.key} className="min-w-0">
                    <Link
                      href={`/category/${t.key}`}
                      title={t.goods.slice(0, 6).join(", ")}
                      className="flex min-h-12 flex-col items-center justify-start gap-1 rounded-xl border border-[var(--gk-line)] bg-white p-1.5 text-center hover:border-kesari-300 hover:bg-kesari-50"
                      data-testid="category-tile"
                    >
                      <span aria-hidden className="block w-full">
                        <SafeImage
                          src={t.imageUrl ?? null}
                          size="thumb"
                          alt=""
                          fallbackEmoji={categoryEmoji(t.label, t.goods.join(" "))}
                          className="aspect-square w-full rounded-lg object-cover !text-3xl"
                        />
                      </span>
                      <span className="line-clamp-2 max-w-full break-words text-[0.8125rem] font-semibold leading-tight text-ink-900">{t.label}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      )}
    </>
  );
}
