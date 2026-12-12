/**
 * One partner HTTP exchange, kept for support (12-Dec-2026): what we sent and what the partner answered,
 * so a partner's engineers can be shown the exact reply (e.g. a quote that came back without an ETA).
 *
 * The repository is public and the logs are read by staff, so nothing sensitive is stored:
 *  - request headers are never kept (they carry the token);
 *  - JSON keys that look like secrets or personal details are replaced by "[REDACTED]" at any depth;
 *  - any 10-digit mobile number inside a text is masked;
 *  - the query string keeps only its key names;
 *  - each body is cut to MAX_BODY characters.
 */

export const MAX_BODY = 4000;
export const MAX_TRACE_ENTRIES = 6;

/** Secret and personal keys, matched on the key name (case-insensitive). */
const SENSITIVE_KEY =
  /token|secret|password|passwd|authorization|api[-_]?key|apikey|credential|signature|otp|phone|mobile|contact|email|address|landmark|customer|receiver|sender|^name$|(first|last|full|billing|shipping|pickup|drop|delivery|recipient)[-_]?name$/i;

export interface TraceEntry {
  /** HTTP method and path, query values removed. */
  call: string;
  status: number | null;
  ms: number;
  request: string | null;
  response: string | null;
  /** Network failure or timeout, when there was no response. */
  error?: string;
}

function maskText(text: string): string {
  return text.replace(/(?<!\d)[6-9]\d{9}(?!\d)/g, "[PHONE]").replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, "Bearer [REDACTED]");
}

function scrub(value: unknown, depth = 0): unknown {
  if (depth > 8) return "[TRUNCATED]";
  if (Array.isArray(value)) return value.slice(0, 50).map((v) => scrub(v, depth + 1));
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = SENSITIVE_KEY.test(k) ? "[REDACTED]" : scrub(v, depth + 1);
    }
    return out;
  }
  return typeof value === "string" ? maskText(value) : value;
}

/** A body as safe, short text: JSON is key-scrubbed and re-serialised; anything else is masked as text. */
export function redactBody(raw: string | undefined | null): string | null {
  if (raw == null || raw === "") return null;
  let text: string;
  try {
    text = JSON.stringify(scrub(JSON.parse(raw)));
  } catch {
    text = maskText(raw);
  }
  return text.length > MAX_BODY ? `${text.slice(0, MAX_BODY)}…[cut at ${MAX_BODY} of ${text.length}]` : text;
}

/** "GET /v1/quote?pincode=…&weight=…" → keeps the key names only, never the values. */
export function redactCall(method: string, url: string): string {
  try {
    const u = new URL(url);
    const keys = [...u.searchParams.keys()];
    return `${method} ${u.pathname}${keys.length ? `?${keys.map((k) => `${k}=…`).join("&")}` : ""}`;
  } catch {
    return `${method} (address not readable)`;
  }
}

export function makeTraceEntry(input: { method: string; url: string; status: number | null; ms: number; requestBody?: string; responseBody?: string; error?: string }): TraceEntry {
  return {
    call: redactCall(input.method, input.url),
    status: input.status,
    ms: input.ms,
    request: redactBody(input.requestBody),
    response: redactBody(input.responseBody),
    ...(input.error ? { error: maskText(input.error).slice(0, 300) } : {}),
  };
}
