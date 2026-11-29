"use client";

/**
 * Phones (docs/homepage-uiux-2026-10, F1/F6): the fixed bottom navigation —
 * Home · Categories · Compare · Orders · Account — and, while the cart has
 * items, a floating "View cart · N items · ₹total" bar just above it, so
 * checkout is never a scroll away.
 *
 * Shown only on the shopping pages (home, categories, shops, search, product
 * and the customer's own pages); never in Seller Central, the admin and
 * operator consoles, the rider app, sign-in or checkout, which have their
 * own bottom actions. Wide screens never show it.
 */
import Link from "next/link";
import { usePathname } from "next/navigation";
import clsx from "clsx";

import { Icon, type IconName } from "@/components/board/icons";
import { useLoginSheet } from "@/components/onboarding-v2/login-sheet-context";
import { formatRupees } from "@/lib/board/format";
import { LANG_TAG, tr, UI, type Lang } from "@/lib/board/i18n";
import { HOME } from "@/lib/home-i18n";
import { useGuestCart, useGuestCartEnabled } from "@/components/guest-cart/guest-cart-context";
import { guestCartItemCount } from "@/lib/guest-cart";

/** Pages that get the bottom navigation (a path equal to one, or under it). */
const SHOPPING_PATHS = [
  "/categories",
  "/category",
  "/shops",
  "/search",
  "/products",
  "/orders",
  "/lists",
  "/subscriptions",
  "/wallet",
  "/profile",
  "/society",
  "/refer",
  "/referral",
  "/returns",
  "/notifications",
  "/dairy",
  "/bakery",
  "/about",
  "/contact",
] as const;
/** Inside those, pages with their own bottom actions. */
const EXCEPT = ["/orders/payment-return", "/wallet/payment-return"] as const;

export function showsShoppingNav(pathname: string): boolean {
  if (EXCEPT.some((p) => pathname === p || pathname.startsWith(`${p}/`))) return false;
  return pathname === "/" || SHOPPING_PATHS.some((p) => pathname === p || pathname.startsWith(`${p}/`));
}

export function MobileShopNav({
  lang,
  signedIn,
  cartCount: accountCartCount,
  cartTotalPaise,
  priceComparison = false,
  cartTab = false,
}: {
  /** docs/ux-audit-2026-11 (A9): Cart is a tab (Home · Categories · Cart · Orders · Account). */
  cartTab?: boolean;
  lang: Lang;
  signedIn: boolean;
  cartCount: number;
  /** The cart's total as checkout would charge it; null when not known. */
  cartTotalPaise: number | null;
  /** docs/price-comparison-off-2026-11: flag local_price_comparison_enabled — off hides the Compare tab. */
  priceComparison?: boolean;
}) {
  const pathname = usePathname();
  // docs/guest-cart-2026-11: a guest's cart is counted in the browser (no total until the cart page prices it).
  const guestCartOn = useGuestCartEnabled() && !signedIn;
  const guestCart = useGuestCart(guestCartOn);
  const cartCount = guestCartOn ? guestCartItemCount(guestCart) : accountCartCount;
  // docs/onboarding-v2-2026-11 (flag onboarding_v2): Orders / Account open the login sheet for a guest, not /signin.
  const openLoginSheet = useLoginSheet();
  if (!showsShoppingNav(pathname)) return null;

  const items: { key: string; href: string; label: string; icon: IconName; active: boolean }[] = [
    { key: "home", href: "/", label: tr(HOME.home, lang), icon: "house", active: pathname === "/" },
    { key: "categories", href: "/categories", label: tr(HOME.categories, lang), icon: "layout-grid", active: pathname.startsWith("/categor") },
    ...(cartTab
      ? [{ key: "cart", href: "/cart", label: lang === "en" ? "Cart" : "कार्ट", icon: "shopping-cart" as IconName, active: pathname.startsWith("/cart") }]
      : (priceComparison
      ? [{ key: "compare", href: "/search/compare", label: tr(HOME.compare, lang), icon: "scale" as IconName, active: pathname.startsWith("/search/compare") }]
      : []) ),
    { key: "orders", href: signedIn ? "/orders" : "/signin", label: tr(HOME.orders, lang), icon: "package", active: pathname.startsWith("/orders") },
    { key: "account", href: signedIn ? "/profile" : "/signin", label: tr(HOME.account, lang), icon: "user", active: pathname.startsWith("/profile") },
  ];
  const showCart = cartCount > 0 && (signedIn || guestCartOn);

  return (
    <>
      {/* Keeps the page's last lines clear of the fixed bars. */}
      <div aria-hidden className={clsx("lg:hidden", showCart ? "h-[calc(8rem+env(safe-area-inset-bottom))]" : "h-[calc(4rem+env(safe-area-inset-bottom))]")} />
      <div lang={LANG_TAG[lang]} className="fixed inset-x-0 bottom-0 z-40 lg:hidden" data-testid="mobile-shop-nav">
        {showCart ? (
          <div className="px-2 pb-2">
            <Link
              href="/cart"
              data-testid="floating-cart"
              className="mx-auto flex h-14 max-w-xl items-center gap-3 rounded-2xl bg-kesari-700 px-4 text-white shadow-lg shadow-kesari-700/30 hover:bg-kesari-800"
            >
              <Icon name="shopping-cart" size={22} className="shrink-0" />
              <span className="min-w-0 flex-1 truncate text-base font-bold">
                {tr(UI.viewCart, lang)} · <span className="tabular-nums">{cartCount}</span> {cartCount === 1 ? tr(UI.item, lang) : tr(UI.items, lang)}
                {cartTotalPaise !== null ? <span className="tabular-nums"> · {formatRupees(cartTotalPaise)}</span> : null}
              </span>
              <Icon name="chevron-right" size={20} className="shrink-0" />
            </Link>
          </div>
        ) : null}
        <nav aria-label={tr(HOME.mainNav, lang)} className="border-t border-[var(--gk-line)] bg-white pb-[env(safe-area-inset-bottom)]">
          <ul className={clsx("mx-auto grid h-16 max-w-xl", items.length === 5 ? "grid-cols-5" : "grid-cols-4")}>
            {items.map((item) => (
              <li key={item.key}>
                <Link
                  href={item.href}
                  aria-current={item.active ? "page" : undefined}
                  data-testid="bottom-nav-item"
                  data-key={item.key}
                  onClick={
                    openLoginSheet && !signedIn && item.href === "/signin"
                      ? (event) => {
                          event.preventDefault();
                          openLoginSheet({ returnTo: item.key === "orders" ? "/orders" : "/profile" });
                        }
                      : undefined
                  }
                  className={clsx(
                    "flex h-full flex-col items-center justify-center gap-0.5 text-[0.6875rem] font-semibold leading-tight",
                    item.active ? "text-kesari-800" : "text-ink-600 hover:text-ink-900",
                  )}
                >
                  <span className={clsx("relative grid h-7 w-12 place-items-center rounded-full", item.active && "bg-kesari-100")}>
                    <Icon name={item.icon} size={24} />
                    {item.key === "cart" && cartCount > 0 ? (
                      <span className="absolute -mt-5 ml-6 min-w-5 rounded-full bg-[#C2410C] px-1 text-center text-[0.625rem] font-bold leading-5 text-white" data-testid="bottom-nav-cart-count">
                        {cartCount > 99 ? "99+" : cartCount}
                      </span>
                    ) : null}
                  </span>
                  <span className="max-w-full truncate px-0.5">{item.label}</span>
                </Link>
              </li>
            ))}
          </ul>
        </nav>
      </div>
    </>
  );
}
