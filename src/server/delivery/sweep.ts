/** Every-minute partner sweep (docs/hdms-2026-11), run by the existing timeout-sweep cron. Off with hdms_enabled. */
import { isFeatureEnabled } from "@/server/services/feature-flags";

import { pollActiveBookings } from "./bookings";
import { pollReturnCouriers } from "./return-courier";

export async function runPartnerBookingSweep(): Promise<
  { skipped: true } | (Awaited<ReturnType<typeof pollActiveBookings>> & { returnPickups: Awaited<ReturnType<typeof pollReturnCouriers>> })
> {
  if (!(await isFeatureEnabled("hdms_enabled", { districtCode: null }))) return { skipped: true };
  const deliveries = await pollActiveBookings();
  // docs/shadowfax-2026-12: courier return pickups are tracked too (every 5 minutes each).
  const returnPickups = await pollReturnCouriers();
  return { ...deliveries, returnPickups };
}
