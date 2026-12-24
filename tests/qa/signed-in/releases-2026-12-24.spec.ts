/**
 * Cases for the 24-Dec-2026 release #925 (docs/releases-2026-12-24/DECISIONS.md): slim shop header and the
 * Now / Schedule delivery choice (flag shop_order_choice_enabled), appointments for service shops (flag
 * service_booking_enabled) and closing old orders (flag close_old_orders_enabled). Declared as manual so the
 * plan, the manual workbook and the register list them; replace a manual() line with a real check when it is
 * automated here.
 */
import { manual } from "../lib/record";

const HAND = "checked by hand on the local server, 24-Dec-2026; not automated in the QA suite yet";
const OLD = "proved by tests/integration/close-old-orders.test.ts (same ID); closing an order needs one placed over a day ago, which the shared test site cannot make on demand";

manual("TC-CART-032", "Food / goods shop page opens with the slim header", HAND, { tier: "guest" });
manual("TC-CART-033", "Service or consultant shop keeps the full header", HAND, { tier: "guest" });
manual("TC-CART-034", "Cart: Now = delivered within 1 hour", HAND);
manual("TC-CART-035", "Cart: Schedule → shop delivers at a chosen time", HAND);
manual("TC-CART-036", "Cart: Schedule → pick up from the store", HAND);
manual("TC-CART-037", "Delivery choice not shown for service shops or with the flag off", HAND);

manual("TC-CON-027", "Service shop page: Book an appointment", HAND, { tier: "guest" });
manual("TC-CON-028", "Service shop without appointments: call to book", HAND, { tier: "guest" });
manual("TC-CON-029", "Owner prompt: Take bookings online", HAND);

manual("TC-OLD-001", "Only open orders over a day old can be closed", OLD);
manual("TC-OLD-002", "Flag off: closing refused", OLD);
manual("TC-OLD-003", "Order under a day old cannot be closed", OLD);
manual("TC-OLD-004", "Customer marks completed: no money step", OLD);
manual("TC-OLD-005", "Shop rejects a paid order: full refund", OLD);
manual("TC-OLD-006", "First one is final", OLD);
manual("TC-OLD-007", "Someone else's order is refused", OLD);
