# Product photos: swipe and zoom (16-Dec-2026)

Owner: "if any product have multiple photos, it does not show option to scroll photos and user can
not zoom in to photos."

| Before | Now |
|---|---|
| Small 160 px tiles in a row, nothing saying there are more | One large photo to swipe, "1 / 4", thumbnails, arrows with a mouse |
| No zoom | Tap opens it full screen: pinch, double tap, mouse wheel, + / − buttons, keys |
| Tapping the photo on a product card did nothing | Opens the product; a small "4" on the card says how many photos there are |

- `src/components/product-photos.tsx` — gallery and full-screen viewer; `src/lib/photo-zoom.ts` — the sums (unit-tested).
- `StorefrontProduct.photoCount` — the approved photos the product's page shows (the listing's own, else the product's).

No migration, no flag.
