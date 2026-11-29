/**
 * docs/ux-audit-2026-11 (B, rule uxAudit2026.stockSwitch): stock is a switch.
 *
 * A listing added without a quantity starts IN STOCK with its quantity not tracked
 * (track_inventory = false, so it is never hidden for "stock 0"); once the owner enters a
 * quantity the listing tracks it again. With the switch off, every path keeps its old default
 * (0 and "Needs stock", or the flow_f13 default stock).
 */
import { uxAuditFlags } from "./flags";

export interface StockDefaults {
  trackInventory?: boolean;
  stockPending?: boolean;
}

/** Extra column values for a new listing; empty when the switch is off or a quantity was given. */
export async function newListingStockDefaults(quantityGiven: boolean): Promise<StockDefaults> {
  if (quantityGiven) return {};
  return (await uxAuditFlags()).stockSwitch ? { trackInventory: false, stockPending: false } : {};
}

export async function stockSwitchOn(): Promise<boolean> {
  return (await uxAuditFlags()).stockSwitch;
}
