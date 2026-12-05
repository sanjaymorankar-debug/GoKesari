import type { ConfigContext, ExpoConfig } from "expo/config";
import { withAndroidManifest, type ConfigPlugin } from "expo/config-plugins";

/**
 * Two builds from one codebase, chosen by APP_VARIANT (set per profile in
 * eas.json). They have different app ids and URL schemes, so both can be
 * installed on one phone.
 *
 *   production (default)  "GoKesari"       https://gokesari.com       com.gokesari.app
 *   preview               "GoKesari Test"  https://test.gokesari.com  com.gokesari.app.preview
 *
 * The scheme must be one the website accepts (MOBILE_APP_SCHEMES in
 * src/lib/mobile-app.ts at the repository root).
 */
const VARIANTS = {
  production: {
    name: "GoKesari",
    appId: "com.gokesari.app",
    scheme: "gokesari",
    host: "gokesari.com",
  },
  preview: {
    name: "GoKesari Test",
    appId: "com.gokesari.app.preview",
    scheme: "gokesari-preview",
    host: "test.gokesari.com",
  },
} as const;

const variant = process.env.APP_VARIANT === "preview" ? VARIANTS.preview : VARIANTS.production;

/**
 * The Expo project this app builds under: replace with the id
 * `npx eas-cli@latest init` prints (README.md, "First-time setup").
 */
const EAS_PROJECT_ID: string | undefined = process.env.EAS_PROJECT_ID;

/**
 * Website pages that open in the app when tapped as links on Android (App
 * Links). Listed rather than "everything" so /api/… (file downloads, the
 * emailed sign-in link) and /mobile-auth/… (the browser half of Google
 * sign-in) always stay in the browser. Add a prefix here when the website
 * gains a new top-level page. iOS reads the same rule from the website's
 * /.well-known/apple-app-site-association.
 */
const APP_LINK_PATH_PREFIXES = [
  "/about",
  "/admin",
  "/bakery",
  "/cart",
  "/categories",
  "/category",
  "/contact",
  "/dairy",
  "/delivery/",
  "/delivery-partner",
  "/delivery-staff",
  "/disputes",
  "/gig",
  "/grievance",
  "/grocery",
  "/invoices",
  "/legal",
  "/lists",
  "/notifications",
  "/onboarding",
  "/operator",
  "/orders",
  "/product-categories",
  "/products",
  "/profile",
  "/r/",
  "/refer",
  "/returns",
  "/search",
  "/sell",
  "/shop",
  "/signin",
  "/society",
  "/subscribe",
  "/subscriptions",
  "/wallet",
  "/manufacturer", // batch-2026-10 WS-D (manufacturer portal, F9.1.2)
  "/support", // batch-2026-10 WS-C: help desk portal
  "/staff", // docs/rbac: RBAC v2 staff board (CA, Accountant, Support, Operations)
  "/dealer", // docs/dealer-programme: dealer application and portal
  "/puja", // 1.9.0, docs/puja-samagri-2026-11: the Puja Samagri storefront (shared festival / kit links)
  "/consult", // docs/consult-booking-2026-11: Find a Consultant, consultant pages, appointments
  "/health", // docs/health: My Health — records, prescriptions, doctors, medicines, home care, equipment
  "/franchise", // 1.11.0, docs/franchise: Pune franchise offer, zone booking, zone pages (1.12.0), my franchise
  "/rx", // docs/health: prescription verification QR (/rx/verify/<token>)
  "/invite/", // 1.15.0, docs/referral-sharing-2026-11: a closed or expired referral link's page
  "/app-open", // 1.15.0: the first page after an install (deferred referral link)
  "/wishlist", // 1.13.0, docs/smart-shopping-2026-11: scan my shopping list, wishlists, shop price comparison
  "/brand", // docs/search-brand-barcode-favourites-2026-11: a brand's products near the customer
  "/favourites", // docs/search-brand-barcode-favourites-2026-11: the customer's favourites list
  "/wa", // docs/customer-whatsapp-2026-11: cart links sent on WhatsApp (/wa/cart)
  "/track", // docs/guest-checkout-2026-11: order tracking without sign-in (/track, /track/<token>)
  "/account", // docs/account-deletion-2026-11: restore an account during its 90-day cooling-off (/account/restore)
  "/team", // docs/onboarding-v2-2026-11: team invite links (/team/join/<token>) and team requests (/team/invitations)
  "/agreements", // docs/seller-agreements-2026-11: owner signing links (/agreements/sign/<token>) and verification (next app build)
];

/**
 * Deep-link route map (F15.2.3): what shared links point at — product, shop,
 * order, invite/referral, notification and help-desk ticket. Same list as
 * DEEP_LINK_ROUTES in src/lib/deep-links.ts (website) and src/deep-links.ts.
 * Pages not (yet) top-level directories of the website, such as the help
 * desk's /support/tickets/…, are listed here so the intent filter has them.
 */
const DEEP_LINK_ROUTE_PREFIXES = ["/products/", "/shops/", "/orders/", "/r/", "/refer", "/invite/", "/notifications", "/support/tickets/", "/search/compare", "/dealer/commission-chart", "/dealer", "/shop/registration-fee", "/shop/manage/registration", "/shop/membership/receipt/", "/shop/register", "/franchise", "/team/"];

const INTENT_PATH_PREFIXES = [...new Set([...APP_LINK_PATH_PREFIXES, ...DEEP_LINK_ROUTE_PREFIXES])];

/**
 * Firebase settings for Android push (google-services.json). On EAS, upload the
 * file as a secret file variable named GOOGLE_SERVICES_JSON; without it the
 * app builds and runs, and push stays unavailable on Android.
 */
const GOOGLE_SERVICES_JSON: string | undefined = process.env.GOOGLE_SERVICES_JSON;

/**
 * 1.8.0 (Cashfree mobile SDK, src/cashfree.ts): UPI apps the app may open. iOS only lets an app
 * ask for these schemes when they are listed; Android 11+ only shows the app the UPI apps when
 * the manifest declares it queries the upi: intent (Cashfree's SDK lists the installed ones).
 * Same list as UPI_APP_SCHEMES in src/cashfree-request.ts.
 */
const UPI_APP_SCHEMES = [
  "upi",
  "phonepe",
  "tez",
  "gpay",
  "paytmmp",
  "paytm",
  "bhim",
  "credpay",
  "amazonpay",
  "mobikwik",
  "myairtel",
  "navipay",
  "kiwi",
  "popclubapp",
  "super",
  "simplypayupi",
  "whatsapp",
];

/** Android: <queries><intent><action VIEW/><data scheme="upi"/></intent></queries> (package visibility for UPI apps). */
const withUpiQueries: ConfigPlugin = (expoConfig) =>
  withAndroidManifest(expoConfig, (mod) => {
    const manifest = mod.modResults.manifest as unknown as {
      queries?: { intent?: { action?: { $: Record<string, string> }[]; data?: { $: Record<string, string> }[] }[] }[];
    };
    const queries = manifest.queries ?? [];
    const already = queries.some((q) => q.intent?.some((i) => i.data?.some((d) => d.$["android:scheme"] === "upi")));
    if (!already) {
      queries.push({ intent: [{ action: [{ $: { "android:name": "android.intent.action.VIEW" } }], data: [{ $: { "android:scheme": "upi" } }] }] });
    }
    manifest.queries = queries;
    return mod;
  });

const baseConfig = ({ config }: ConfigContext): ExpoConfig => ({
  ...config,
  name: variant.name,
  slug: "gokesari",
  // 1.1.0: bulk product upload (Excel/CSV) for shop owners, operators and admins — the website's
  // screens, with the phone's own document picker (Android: Files, Drive, WhatsApp and e-mail
  // attachments through the system picker; iPhone: Files).
  // 1.2.0: push notifications (expo-notifications), camera inside pages for QR scanning, deep-link
  // route map (product, shop, order, referral, notification, ticket).
  // 1.3.0: the website's new home (docs/homepage-uiux-2026-10 at the repository root) — voice search
  // on iPhone (microphone and speech-recognition descriptions below; the site shows the mic only to
  // 1.3.0 and later), "compare prices" links open in the app, white strip under the bottom navigation.
  // 1.4.0: gig worker (delivery partner) flow (docs/gig-worker-2026-10 at the repository root) — the
  // website's new registration with the phone's location, PAN and Aadhaar OTP verification, police
  // verification / character certificate upload (PDF, JPG or PNG from Files or the camera), the
  // Offline / Active / Ready switch, the optional pickup photo, shop owners' Delivery partners page and
  // "Completed" order confirmations by push. Native side: version, permission wording and release notes.
  // 1.5.0: update check (docs/app-install-2026-10 at the repository root) — at launch and when the app
  // comes back, the app asks the website for the newest build (and, once listed, the App Store) and
  // offers "Update", which opens the store listing; below the minimum version the update is required.
  // 1.7.0: dealer team and earnings, a shop's own referral link (/r/SHOP…) and registration code — the
  // dealer portal and Add my shop are deep-link routes, and commission / reward / reversal pushes open them.
  // 1.6.0: Aadhaar by DigiLocker (Sandbox.co.in stopped the Aadhaar OTP check) — the KYC page asks the
  // app to open DigiLocker in the in-app browser (ASWebAuthenticationSession / Custom Tab) and the
  // website's return link hands back to `<scheme>://digilocker-return` (src/digilocker.ts).
  // 1.8.0: card, UPI (the phone's UPI apps) and wallet payments through Cashfree's own mobile SDK
  // (react-native-cashfree-pg-sdk) when the website asks for it (src/cashfree.ts); the website
  // still confirms every payment with its server. Older builds keep Cashfree's web checkout.
  // 1.14.0: shop registration subscription (owner brief 25-Nov-2026) — registration reminder, payment-link,
  // renewal and receipt pushes open the shop's registration / fee / receipt pages (deep-link route
  // "shop-registration"). The card, banners and Pay Now / Renew are the website's pages.
  // 1.15.0: referral sharing (docs/referral-sharing-2026-11): deferred link /app-open on first open, /invite/ in the app.
  // 1.16.0: silent updates (docs/silent-update-2026-11): no "A new version of GoKesari is ready" popup; only a
  // build below the owner-set minimum (MOBILE_APP_*_MINIMUM) still asks, with "Update" alone.
  version: "1.16.0",
  scheme: variant.scheme,
  orientation: "default",
  icon: "./assets/icon.png",
  userInterfaceStyle: "light",
  backgroundColor: "#ffffff",
  ios: {
    bundleIdentifier: variant.appId,
    // Local builds (the GitHub workflows); EAS store builds number themselves (eas.json appVersionSource "remote").
    buildNumber: "17",
    supportsTablet: true,
    associatedDomains: [`applinks:${variant.host}`],
    config: { usesNonExemptEncryption: false },
    infoPlist: {
      NSCameraUsageDescription:
        "GoKesari uses the camera when you take a photo to upload, such as a product picture, a photo of the parcel at pickup or delivery, or a verification document, and to scan an order's QR code.",
      NSPhotoLibraryUsageDescription:
        "GoKesari opens your photos when you choose a picture to upload, such as a product picture or a document like a police verification form.",
      NSPhotoLibraryAddUsageDescription: "GoKesari saves a picture to your photos when you ask it to.",
      // 1.3.0: voice search in the header search (the page's Web Speech API, in English, Hindi or Marathi).
      // 1.13.0: also "say the price and stock" when a shop adds a product by photo (docs/smart-shopping-2026-11).
      NSMicrophoneUsageDescription:
        "GoKesari listens only while you tap a microphone button — to search by voice, or to say a product's price and stock when you add it to your shop.",
      NSSpeechRecognitionUsageDescription:
        "GoKesari turns what you say into text when you tap a microphone button: a search, or a product's price and stock.",
      // 1.8.0: the UPI apps Cashfree's checkout may open (pay by PhonePe, Google Pay, Paytm, BHIM …).
      LSApplicationQueriesSchemes: UPI_APP_SCHEMES,
    },
  },
  android: {
    package: variant.appId,
    versionCode: 17,
    ...(GOOGLE_SERVICES_JSON ? { googleServicesFile: GOOGLE_SERVICES_JSON } : {}),
    adaptiveIcon: {
      foregroundImage: "./assets/android-icon-foreground.png",
      monochromeImage: "./assets/android-icon-monochrome.png",
      backgroundColor: "#ffffff",
    },
    // With predictive back, Android would animate leaving the app even when
    // the back press only goes to the previous website page.
    predictiveBackGestureEnabled: false,
    // Location (expo-location) and storage for downloads on Android 9 and
    // older (expo-file-system) come from the libraries. Photo uploads hand
    // off to the camera app; CAMERA is for pages that use the camera
    // themselves (QR scanning with getUserMedia) — the WebView asks for it
    // the first time a page wants the camera. Notifications (Android 13+)
    // come from expo-notifications. Drawing over other apps is only for
    // Expo's development menu; pages never record audio.
    // 1.13.0: RECORD_AUDIO for the phone's speech recogniser (src/speech.ts) — used only while the user taps a
    // microphone button; nothing is recorded or kept. Location for Nearby / the shop price comparison: expo-location.
    permissions: ["android.permission.CAMERA", "android.permission.RECORD_AUDIO"],
    blockedPermissions: ["android.permission.SYSTEM_ALERT_WINDOW"],
    intentFilters: [
      {
        action: "VIEW",
        autoVerify: true,
        category: ["BROWSABLE", "DEFAULT"],
        data: [
          { scheme: "https", host: variant.host, path: "/" },
          ...INTENT_PATH_PREFIXES.map((pathPrefix) => ({ scheme: "https", host: variant.host, pathPrefix })),
        ],
      },
    ],
  },
  plugins: [
    "expo-web-browser",
    // 1.13.0: speech to text for pages (src/speech.ts).
    [
      "expo-speech-recognition",
      {
        microphonePermission: "GoKesari listens only while you tap a microphone button — to search by voice, or to say a product's price and stock.",
        speechRecognitionPermission: "GoKesari turns what you say into text when you tap a microphone button.",
        androidSpeechServicePackages: ["com.google.android.googlequicksearchbox"],
      },
    ],
    "expo-sharing",
    [
      "expo-notifications",
      {
        // Android's small notification icon: white on transparent.
        icon: "./assets/android-icon-monochrome.png",
        color: "#c9450c",
        defaultChannel: "default",
        // iOS push environment: only the development-client profile is signed for development;
        // ad-hoc (preview) and App Store builds use APNs production.
        mode: process.env.EAS_BUILD_PROFILE === "development" ? "development" : "production",
      },
    ],
    [
      "expo-splash-screen",
      {
        image: "./assets/splash-icon.png",
        imageWidth: 220,
        resizeMode: "contain",
        backgroundColor: "#ffffff",
      },
    ],
    [
      "expo-location",
      {
        locationWhenInUsePermission:
          "GoKesari uses your location to show shops near you and fill in your delivery address. Delivery partners share it when they register and while they are Active or Ready, so they are offered orders nearby and customers can follow their order.",
        // Foreground only: no "always" location, no motion activity.
        locationAlwaysAndWhenInUsePermission: false,
        locationAlwaysPermission: false,
        motionUsagePermission: false,
        isIosBackgroundLocationEnabled: false,
        isAndroidBackgroundLocationEnabled: false,
        isAndroidForegroundServiceEnabled: false,
      },
    ],
  ],
  extra: {
    siteUrl: `https://${variant.host}`,
    scheme: variant.scheme,
    appVariant: variant === VARIANTS.preview ? "preview" : "production",
    ...(EAS_PROJECT_ID ? { eas: { projectId: EAS_PROJECT_ID } } : {}),
  },
});

// 1.8.0: let Cashfree's SDK see the phone's UPI apps (Android 11+ package visibility).
export default (context: ConfigContext): ExpoConfig => withUpiQueries(baseConfig(context));
