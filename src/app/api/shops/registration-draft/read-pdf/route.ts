/**
 * Registration "Scan or upload a copy" (document-scan.tsx): the text layer of an uploaded PDF certificate.
 * Defect 30-Nov-2026: a GST certificate uploaded as a PDF showed "Couldn't read — type it" because the reader in
 * the browser only reads photos. Most e-certificates (GST REG-06, Udyam, FSSAI) are PDFs with their own text, so
 * the server reads that text (unpdf, the same reader document uploads use) and returns it; nothing is stored. A
 * scanned PDF without a text layer returns empty text and the owner types the number as before.
 *   POST multipart { file }  →  { text }
 */
import type { NextRequest } from "next/server";

import { ok, route } from "@/server/api/handler";
import { RATE_LIMITS, enforceRateLimit } from "@/server/api/rate-limit";
import { wizardActor } from "@/server/api/wizard-actor";
import { validationFailed } from "@/lib/errors";
import { pdfText } from "@/server/kyc/document-reader";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const MAX_BYTES = 5 * 1024 * 1024;

export const POST = route(async (request: NextRequest) => {
  const user = await wizardActor(request);
  enforceRateLimit(`registration-pdf-read:${user.id}`, RATE_LIMITS.SELLER_DOCUMENT_READ);
  const form = await request.formData().catch(() => null);
  const file = form?.get("file");
  if (!(file instanceof Blob) || file.size === 0) throw validationFailed("Choose a PDF to read.");
  if (file.size > MAX_BYTES) throw validationFailed("The PDF is larger than 5 MB. Take a photo of the certificate instead.");
  const data = Buffer.from(await file.arrayBuffer());
  // Only a real PDF (it starts with %PDF), whatever the browser called it.
  if (data.subarray(0, 5).toString("latin1") !== "%PDF-") throw validationFailed("This file is not a PDF.");
  const text = await pdfText(data).catch(() => "");
  return ok({ text });
});
