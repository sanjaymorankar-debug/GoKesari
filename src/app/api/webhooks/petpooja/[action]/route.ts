/**
 * Petpooja POS webhooks (docs/petpooja-2026-12): /api/webhooks/petpooja/pushmenu, /callback, /item_stock,
 * /get_store_status, /update_store_status — each with ?token=<PETPOOJA_WEBHOOK_SECRET>, since Petpooja's panel
 * takes only a URL. Answers in Petpooja's own reply shapes; a 500 makes Petpooja try again.
 */
import { NextResponse, type NextRequest } from "next/server";

import { clientKey, enforceRateLimit } from "@/server/api/rate-limit";
import { handlePetpoojaWebhook } from "@/server/petpooja/webhooks";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest, context: { params: Promise<{ action: string }> }): Promise<NextResponse> {
  const { action } = await context.params;
  try {
    enforceRateLimit(clientKey(request, `petpooja-webhook:${action}`), { limit: 600, windowMs: 60_000 });
  } catch {
    return NextResponse.json({ success: "0", message: "Too many requests." }, { status: 429 });
  }
  const rawBody = await request.text();
  // A full menu with images and nutrition can be large.
  if (rawBody.length > 8_000_000) return NextResponse.json({ success: "0", message: "Payload too large." }, { status: 413 });
  const token = request.headers.get("x-gk-webhook-token") ?? request.nextUrl.searchParams.get("token");
  try {
    const result = await handlePetpoojaWebhook(action, rawBody, token ? token.slice(0, 200) : null);
    return NextResponse.json(result.body, { status: result.status });
  } catch (error) {
    console.error("[webhook:petpooja] failed", action, error instanceof Error ? error.message : error);
    return NextResponse.json({ success: "0", message: "Could not process the request." }, { status: 500 });
  }
}
