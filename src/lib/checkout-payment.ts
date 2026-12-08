/**
 * The cart's pay button names the payment method the customer chose
 * (QA 24 Oct 2026: with "Pay online" chosen it still said "Pay from wallet").
 */
export type CheckoutPaymentChoice = "WALLET" | "COD" | "ONLINE";

export const PAY_BUTTON_LABELS: Record<CheckoutPaymentChoice, string> = {
  WALLET: "Pay from wallet",
  COD: "Place order — pay cash on delivery",
  ONLINE: "Pay online",
};

/** D-182 (QA 07-Dec-2026): a cash order picked up at the shop is paid at the counter, not "on delivery". */
export const PAY_CASH_AT_SHOP_LABEL = "Place order — pay cash at the shop";

export function payButtonLabel(choice: CheckoutPaymentChoice, busy = false, pickupAtShop = false): string {
  if (busy) return "Placing order…";
  return choice === "COD" && pickupAtShop ? PAY_CASH_AT_SHOP_LABEL : PAY_BUTTON_LABELS[choice];
}
