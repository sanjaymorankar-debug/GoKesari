/**
 * docs/ux-audit-2026-11: the switches of the UX audit fixes (rule `uxAudit2026`,
 * Admin → Settings). A failed read means every switch is off, i.e. the site as before.
 */
import { RULES, type RuleValue } from "@/server/config/rules";
import { getRule } from "@/server/services/settings";

export type UxAuditFlags = RuleValue<"uxAudit2026">;

export async function uxAuditFlags(): Promise<UxAuditFlags> {
  return getRule("uxAudit2026").catch(() => RULES.uxAudit2026.defaults as UxAuditFlags);
}
