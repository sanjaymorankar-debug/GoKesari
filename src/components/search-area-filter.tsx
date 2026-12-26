import Link from "next/link";

import { OpenLocationButton } from "@/components/location-picker";
import { tr, type Lang } from "@/lib/board/i18n";
import { SEARCH_AREA, SEARCH_RADII_KM, searchAreaQuery, type SearchArea } from "@/lib/search-area";

/**
 * docs/shop-search-area-2026-12 — "All shops" on the search page: how far to
 * look (5 / 10 / 25 / 50 km / any distance) and from where (the customer's
 * location, or a typed PIN code). Links and a plain GET form, so the filter is
 * in the URL and works before the page's scripts load.
 */
export function SearchAreaFilter({
  lang,
  area,
  hasCentre,
  placed,
  locationLabel,
  base,
  fields,
}: {
  lang: Lang;
  area: SearchArea;
  /** A PIN code or the customer's location is known. */
  hasCentre: boolean;
  /** ...and it has a point on the map to measure from. */
  placed: boolean;
  locationLabel: string | null;
  /** The search without the area parameters. */
  base: string;
  /** The same search as form fields. */
  fields: Record<string, string>;
}) {
  const chip = (on: boolean) =>
    `inline-flex min-h-11 shrink-0 items-center rounded-full border px-4 text-sm font-semibold ${on ? "border-[#C2410C] bg-[#C2410C] text-white" : "border-[#F1E4D6] bg-white text-[#1C1917] hover:bg-cream-100"}`;
  const from = area.pin ? `${tr(SEARCH_AREA.pinLabel, lang)} ${area.pin}` : locationLabel;
  return (
    <section aria-label={tr(SEARCH_AREA.title, lang)} className="mb-4 rounded-[14px] border border-[#F1E4D6] bg-white p-3" data-testid="search-area">
      {placed ? (
        <nav aria-label={tr(SEARCH_AREA.within, lang)} className="flex flex-wrap items-center gap-2" data-testid="search-area-distance">
          <span className="text-sm font-semibold text-ink-700">{tr(SEARCH_AREA.within, lang)}</span>
          {[...SEARCH_RADII_KM, null].map((km) => (
            <Link
              key={km ?? "any"}
              prefetch={false}
              href={`${base}${searchAreaQuery({ radiusKm: km, pin: area.pin })}`}
              aria-current={area.radiusKm === km ? "true" : undefined}
              className={chip(area.radiusKm === km)}
            >
              {km === null ? tr(SEARCH_AREA.anyDistance, lang) : `${km} km`}
            </Link>
          ))}
        </nav>
      ) : null}
      <form action="/search" method="get" className={`flex flex-wrap items-center gap-2 ${placed ? "mt-3" : ""}`} data-testid="search-area-pin">
        {Object.entries(fields).map(([name, value]) => (
          <input key={name} type="hidden" name={name} value={value} />
        ))}
        {area.radiusKm === null ? <input type="hidden" name="km" value="any" /> : <input type="hidden" name="km" value={area.radiusKm} />}
        <label htmlFor="search-area-pin-input" className="text-sm font-semibold text-ink-700">
          {tr(SEARCH_AREA.pinLabel, lang)}
        </label>
        <input
          key={area.pin ?? ""}
          id="search-area-pin-input"
          name="pin"
          defaultValue={area.pin ?? ""}
          inputMode="numeric"
          autoComplete="postal-code"
          maxLength={7}
          placeholder="411014"
          aria-invalid={area.pinInvalid || undefined}
          aria-describedby={area.pinInvalid ? "search-area-pin-error" : undefined}
          className="min-h-11 w-28 rounded-lg border border-cream-200 bg-white px-3 text-sm text-ink-900 focus:border-kesari-500 focus:outline-none"
        />
        <button type="submit" className="inline-flex min-h-11 items-center rounded-lg bg-kesari-700 px-4 text-sm font-semibold text-white hover:bg-kesari-800">
          {tr(SEARCH_AREA.search, lang)}
        </button>
      </form>
      {area.pinInvalid ? (
        <p id="search-area-pin-error" role="alert" className="mt-2 text-sm text-red-700">
          {tr(SEARCH_AREA.invalidPin, lang)}
        </p>
      ) : null}
      <p className="mt-2 text-xs text-ink-600" data-testid="search-area-from">
        {!hasCentre ? (
          <>
            {tr(SEARCH_AREA.choose, lang)} <OpenLocationButton>{tr(SEARCH_AREA.chooseLocation, lang)}</OpenLocationButton>
          </>
        ) : !placed ? (
          tr(SEARCH_AREA.unknownPlace, lang)
        ) : (
          <>
            {tr(SEARCH_AREA.from, lang)} <strong className="font-semibold text-ink-900">{from}</strong>
          </>
        )}
        {hasCentre ? (
          <>
            {" · "}
            {area.pin && locationLabel ? (
              <Link prefetch={false} href={`${base}${searchAreaQuery({ radiusKm: area.radiusKm, pin: null })}`} className="font-medium text-kesari-600 underline hover:text-kesari-800">
                {tr(SEARCH_AREA.useMine, lang)}
              </Link>
            ) : (
              <OpenLocationButton>{tr(locationLabel ? SEARCH_AREA.change : SEARCH_AREA.chooseLocation, lang)}</OpenLocationButton>
            )}
          </>
        ) : null}
      </p>
    </section>
  );
}
