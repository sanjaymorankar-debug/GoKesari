# Shop search area and seller contact details (26-Dec-2026)

Owner request: the seller's mobile and e-mail should be visible, and "All shops" on the search page should show
shops first, near the customer, with a choice of distance or PIN code.

## Search page, "All shops" (`/search?q=…&all=1`)

- Opens on the **Shops** tab; Products is the second tab.
- Lists shops **within 10 km** by default. Choices: 5, 10, 25, 50 km or any distance (`km=`), nearest first.
- **PIN code** box (`pin=`): distances are measured from that PIN code instead of the customer's location.
  A PIN code that cannot be placed on the map shows the shops with exactly that PIN code.
- Nothing in the area: offers the next larger distance.
- A guest with no location sees every shop, and is asked for a PIN code or a location.
- Active while rule `uxAudit2026.searchAllShops` is on. "All near me" and "Delivers to me" are unchanged.

## Seller contact details

- The seller page has separate **Mobile** and **Email** lines; the shop page's info panel has a **Contact** block.
- Rule `shopContact` decides which mobile customers see:
  - `CONTACT_OR_REGISTERED` (new, default; owner decision 26-Dec-2026): the number the shopkeeper entered under
    Customer contact, else the mobile given at shop registration. The shopkeeper's form says so.
  - `SHOP_CONTACT` (the earlier default): only the entered number, else GoKesari customer care. The form then
    promises that the registration number is never shown.
  - `REGISTERED_PHONE`: always the registration mobile.
- WhatsApp links on the shop page now include the country code (91).

No database migration.
