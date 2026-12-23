# GoKesari on Google Play — listing and Data safety draft (23-Dec-2026)

Draft for the owner to review before it goes into Play Console. Nothing here has
been submitted. App: `com.gokesari.app`, version 1.16.0 (versionCode 17),
built from `mobile/` (Expo). Developer account: **Organisation**, in the name of
ASMY GLOBAL TRADING & CONSULTANCY INDIA PRIVATE LIMITED.

Character limits are Google's: title 30, short description 80, full description 4,000.

---

## 1. Store listing (Main store listing → English (India), en-IN default)

**App name (8/30)**

> GoKesari

Alternative, if Google says the name is taken or a longer one is wanted (30/30):

> GoKesari: Local Shops Near You

**Short description (73/80)** — owner's wording, 23-Dec-2026

> Order from trusted local shops near you — everything you need, now online

Alternatives: "Your trusted local shop is now online — order everything you need, nearby" (73) · earlier draft "Order from local shops near you — groceries, food, puja items, doctors & more" (77)

**Full description**

> GoKesari brings the shops of your neighbourhood into one app. Order groceries, dairy, bakery items, food, puja samagri, household goods and more from real local shops near you, and get them delivered to your door or pick them up yourself.
>
> SHOP LOCAL, DELIVERED FAST
> • See the shops that deliver to your area, with their own prices and stock
> • Search by product, shop or category, or just speak your search in English, Hindi or Marathi
> • Add items from many shops, check out once, and track every order live
> • Pay by UPI, card, net banking or wallet, or choose cash on delivery where the shop offers it
>
> DAILY ESSENTIALS ON SUBSCRIPTION
> • Milk, newspaper and other daily needs on a schedule you choose
> • Pause, skip or change any day from the app
>
> HEALTH AND SERVICES
> • Find doctors by specialty, book an appointment and keep your prescriptions in one place
> • Order prescribed medicines from a nearby medical store
> • Book home services and therapy sessions from local providers
>
> SAFE AND TRANSPARENT
> • Every shop is checked (PAN / GSTIN, and FSSAI for food) before it can sell
> • Invoices for every order, simple returns, and a grievance officer you can reach
> • Your location is used only to show shops near you and deliver your order
>
> FOR SHOP OWNERS
> Open your shop on GoKesari in minutes. List products in bulk from Excel or with photos, take orders on a simple order board, manage stock, print invoices, and get paid straight to your bank account.
>
> FOR DELIVERY PARTNERS
> Earn by delivering orders in your area. Go online when you want, see nearby orders, and track your earnings and weekly payouts.
>
> GoKesari — Everything for Everyone, Everywhere.
> Questions? support@gokesari.com

(About 1,700 characters.)

**Owner to check in the text above:** that Health (doctors, medicines) is ON on
gokesari.com when the app is submitted — if it is off, delete the "HEALTH AND
SERVICES" lines (Google rejects listings that describe features the reviewer
cannot find). Same for cash on delivery and subscriptions.

### Hindi and Marathi (optional extra listings: hi-IN, mr-IN)

Owner to read before use; machine-quality wording.

| | Hindi (hi-IN) | Marathi (mr-IN) |
|---|---|---|
| Name | GoKesari | GoKesari |
| Short description | पास की भरोसेमंद दुकानों से ऑर्डर करें — आपकी ज़रूरत की हर चीज़, अब ऑनलाइन | जवळच्या विश्वासू दुकानांतून ऑर्डर करा — तुम्हाला हवे ते सर्व, आता ऑनलाइन |

### Graphics (to make)

| Asset | Size | Content |
|---|---|---|
| App icon | 512 × 512 PNG, 32-bit | Same as `mobile/assets` adaptive icon on white |
| Feature graphic | 1024 × 500 PNG/JPG | GoKesari logo + "Your local shops, delivered" on saffron |
| Phone screenshots | 2–8, 1080 × 1920 (9:16) or larger | 1 Home with nearby shops · 2 Shop page / search · 3 Cart and checkout · 4 Live order tracking · 5 Doctors / Health · 6 Shop owner order board · 7 Delivery partner screen |
| 7" / 10" tablet screenshots | optional | Skip for the first release |

Screenshots must come from the real app on gokesari.com (no test.gokesari.com
"Test" banners, no sandbox payment page).

### Store settings

| Field | Value |
|---|---|
| App or game | App |
| Free or paid | Free |
| Category | Shopping |
| Tags | Grocery delivery, Local shopping, Food delivery (pick up to 5 in Console) |
| Contact e-mail | support@gokesari.com |
| Contact phone | Owner to decide (grievance line 9175193009 is shown publicly on the site) |
| Website | https://gokesari.com |
| Privacy policy | https://gokesari.com/legal/privacy-policy |
| Countries | India only |

---

## 2. App content (Policy → App content)

| Section | Answer |
|---|---|
| Privacy policy | https://gokesari.com/legal/privacy-policy |
| Ads | **No**, the app contains no ads |
| App access | **All or some functionality is restricted** → give reviewer sign-in instructions (see §5 — blocker) |
| Content rating (IARC questionnaire) | Category: *All other app types*. Violence, sexual content, profanity, drugs, gambling: **No**. Users can interact / exchange content: **Yes** (support chat, reviews). Shares user's location with other users: **Yes** (the delivery partner's live location is shown to the customer during a delivery). Digital purchases: **No**. Expected rating: 3+ / Everyone (may show "Users interact, Shares location") |
| Target audience | **18 and over** only. Appeals to children: No |
| News app | No |
| COVID-19 contact tracing / status | No |
| Data safety | §3 below |
| Government app | No |
| Financial features | **Yes, payments only**: "Mobile payments and digital wallets" — the app takes payments through a licensed gateway (Cashfree) and has a closed-loop GoKesari wallet. No loans, credit, insurance, crypto or trading. Licence document: not needed for the gateway role (Cashfree holds the PA licence); keep Cashfree merchant agreement ready if asked |
| Health apps | **Yes**: "Medical — appointment booking, health records / e-prescriptions, connecting to pharmacies / doctors". Not a medical device, does not diagnose or treat. See §4 risk on medicine sales |
| Account deletion | Users can delete their account in the app (Profile → Delete account). Web link for people without the app: **https://gokesari.com/profile/delete** (asks them to sign in with their e-mail code). Deleted: name, e-mail, mobile, photo, addresses, saved refund bank/UPI, push tokens, subscriptions. Kept (law): orders, invoices, payments, refunds, disputes, rider earnings/TDS, consent record — without name or contact details. Restorable for the cooling-off days shown on the page |
| Advertising ID | **No**, the app does not use the advertising ID. (Check the built manifest for `com.google.android.gms.permission.AD_ID`; if a library adds it, block it in `app.config.ts`.) |
| Permissions — location | Foreground only (no "all the time"), so no background-location declaration is needed |
| Photo and video permissions | The app uses the system photo picker and hands off to the camera app, so no READ_MEDIA_IMAGES declaration should be needed. Confirm on the built `.aab` (Console warns if one is) |

---

## 3. Data safety form

General questions:

| Question | Answer |
|---|---|
| Does your app collect or share any of the required user data types? | **Yes** |
| Is all user data encrypted in transit? | **Yes** (HTTPS only) |
| Do you provide a way for users to request that their data is deleted? | **Yes** — in the app and at https://gokesari.com/profile/delete |
| Independent security review (MASA) | No (optional badge) |
| Committed to Play Families Policy | Not applicable (18+) |

"Shared" in Google's sense means given to a third party that is **not** acting
on GoKesari's behalf. Payment gateway, push service, maps and KYC providers act
for GoKesari (service providers) and are therefore **not** "sharing". The shop
and the delivery partner receiving a customer's name, phone and address to
fulfil the order is a transfer the user starts, which Google also exempts
("user-initiated action"). So **Shared = No** throughout, with the notes below.

For every type collected: **Processed ephemerally: No** (stored) unless noted;
**Required or optional** as stated.

| Data type | Collected | Shared | Required? | Purposes | Notes |
|---|---|---|---|---|---|
| **Location — Approximate** | Yes | No | Optional | App functionality | Nearby shops, delivery area; user can type a PIN code instead |
| **Location — Precise** | Yes | No | Optional (required for delivery partners while online) | App functionality | Map pin of saved addresses; delivery partner's latest position while online |
| **Personal info — Name** | Yes | No | Required | App functionality, Account management | |
| **Personal info — Email address** | Yes | No | Required | App functionality, Account management, Developer communications | Sign-in code, order e-mails |
| **Personal info — User IDs** | Yes | No | Required | App functionality, Account management, Fraud prevention/security | Account id, referral code |
| **Personal info — Address** | Yes | No | Required to order | App functionality | Delivery addresses; shop address for shop owners |
| **Personal info — Phone number** | Yes | No | Optional for customers, required for shops / riders | App functionality, Account management | |
| **Personal info — Other info** | Yes | No | Required for shop owners / riders only | App functionality, Fraud prevention/security, Compliance | PAN, GSTIN, Udyam, FSSAI, rider documents (encrypted, masked) |
| **Financial info — User payment info** | Yes | No | Optional | App functionality | Card / UPI details are entered into Cashfree's SDK inside the app and go to Cashfree; GoKesari keeps only the payment reference. Mark **Processed ephemerally: Yes** |
| **Financial info — Purchase history** | Yes | No | Required | App functionality, Analytics, Account management | Orders, subscriptions, wallet |
| **Financial info — Other financial info** | Yes | No | Optional (shop owners / riders / refunds) | App functionality | Bank account or UPI ID for payouts and refunds |
| **Health and fitness — Health info** | Yes | No | Optional (only users of GoKesari Health) | App functionality | Patient profile, consultations, prescriptions, reports; shown to a doctor / medical store only with the patient's consent |
| **Messages — Other in-app messages** | Yes | No | Optional | App functionality, Customer support | Support tickets, grievances, order chat |
| **Photos and videos — Photos** | Yes | No | Optional | App functionality | Product photos, proof of delivery, documents, profile photo |
| **Files and docs** | Yes | No | Optional | App functionality | Shop documents, bulk product Excel/CSV, supplier bills |
| **Audio — Voice or sound recordings** | **No** | — | — | — | Voice search uses the phone's own speech recogniser; the app receives text only and keeps no audio. Mark "not collected" |
| **App activity — App interactions** | Yes | No | Required | App functionality, Analytics | Cart activity, pages used (server logs) |
| **App activity — In-app search history** | Yes | No | Optional (signed-in only; can be cleared) | App functionality, Personalization | Recent / trending searches |
| **App info and performance — Crash logs / Diagnostics** | No | — | — | — | No crash SDK in the app today. Change to Yes if one is added |
| **Device or other IDs** | Yes | No | Optional | App functionality | Push notification token, device identifier and name |
| Contacts, Calendar, Web browsing, Installed apps, SMS/call log, Race, Religion, Political, Sexual orientation, Credit score, Fitness | No | — | — | — | Sharing uses the system share sheet; no contacts read |

---

## 4. Open points before submitting (owner decisions)

1. **Reviewer sign-in (blocker).** Google's reviewers must get past sign-in,
   but GoKesari signs in only with a code sent to e-mail or mobile, which they
   cannot read. The site has no store-review login today. Options:
   (a) build a reviewer account on gokesari.com that accepts one fixed code,
   only for one named e-mail, switched on by a rule, logged and turned off after
   review; or (b) say in "App access" that browsing, search, shop pages and the
   cart work without signing in, and offer the reviewer a demo video of the
   signed-in parts. (a) is the reliable option; Google often rejects (b).
2. **Privacy policy: what the owner needs to do.** Google compares the
   privacy policy (https://gokesari.com/legal/privacy-policy) with the Data
   safety form in §3. Today the policy does not mention: GoKesari Health
   records, voice search, photo and document uploads, delivery partners'
   documents and bank details, or that KYC checks now go through Cashfree.
   Claude writes the new text; the owner answers these four questions and
   approves it:
   1. **Health records:** how long a patient's records are kept after they stop
      using GoKesari Health (3 years is common for medical records; owner's
      call).
   2. **KYC:** shop documents (PAN, GSTIN, Udyam, FSSAI) are checked through
      Cashfree since 12-Dec-2026. Is Sandbox.co.in still used anywhere?
   3. **Delivery partners:** the documents taken (licence, vehicle, PAN, bank
      account, from the code). Anything to leave out?
   4. **Re-acceptance:** raise the policy version (signed-in users may be asked
      to accept again; usual when new kinds of data are added) or a quiet text
      update?
   Then it goes as a normal PR through the staging queue and the 11 PM
   production release. It must be live on gokesari.com before the app is
   submitted to Google.
3. **Medicine orders, explained.**
   - *Indian law:* prescription medicines may be sold only by a shop with a
     retail drug licence (Form 20/21), against a valid prescription, with a
     registered pharmacist.
   - *Google Play:* allows apps that help sell prescription medicines only where
     that is legal and the seller is licensed. Google can ask for proof.
   - *What GoKesari already does:* a medical store enters its drug licence
     number and registered pharmacist on its Health pharmacy page
     (`/shop/health/pharmacy`) and GoKesari verifies them; medicine orders need
     a doctor's prescription.
   - *Owner action:* check in admin that every live medical store has its drug
     licence and pharmacist **verified**, and keep a copy of each licence. If
     Google asks, send those copies with one line: "orders need a prescription
     and go only to licensed medical stores". If no medical store is live yet,
     launch with medicine orders switched off and switch them on after the app
     is approved.
4. **Organisation account first.** D-U-N-S for the company (free from Dun &
   Bradstreet India), then register Play Console as an Organisation (US$25).
5. **App signing key.** After the first upload, copy Play's App signing key
   SHA-256 into `MOBILE_ANDROID_CERT_SHA256` on gokesari.com (it holds the
   Expo debug key today) so gokesari.com links open in the app.
6. **After go-live:** set `MOBILE_APP_ANDROID_URL` to the Play link and
   `MOBILE_APP_ANDROID_LATEST=1.16.0`.

## 5. "App access" text (once the reviewer login from 4.1 exists)

> GoKesari signs in with a one-time code. For review, use:
> E-mail: <reviewer address> — code: <fixed code>
> 1. Open the app, tap Sign in, enter the e-mail, tick "I agree", tap Get code.
> 2. Enter the code above.
> Browsing shops, search and the cart work without signing in.

## 6. First release notes ("What's new", en-IN, ≤500 characters)

> Welcome to GoKesari on Google Play! Order from local shops near you,
> subscribe to daily essentials, book doctors, and track every delivery live.
