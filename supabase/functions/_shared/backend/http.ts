import type { ApiErrorCode } from '../contracts/commands.ts';

export function jsonResponse(value: unknown, status: number, origin: string | null, methods = 'POST, OPTIONS'): Response {
  const headers = new Headers({ 'Content-Type': 'application/json', 'Cache-Control': 'no-store', Vary: 'Origin' });
  if (origin) {
    headers.set('Access-Control-Allow-Origin', origin);
    headers.set('Access-Control-Allow-Headers', 'authorization, apikey, content-type, x-client-info');
    headers.set('Access-Control-Allow-Methods', methods);
  }
  return new Response(status === 204 ? null : JSON.stringify(value), { status, headers });
}
/**
 * The answer to a command preflight (OPTIONS): 204 with the exact-origin grant of jsonResponse. Task 24.1 (plan Decision 9):
 * every preflight is a billed function invocation, so a granted preflight may be cached for 7200 s (Chrome's maximum);
 * without an allowed origin there is no grant and nothing to cache.
 */
export function preflightResponse(origin: string | null, methods = 'POST, OPTIONS'): Response {
  const response = jsonResponse(null, 204, origin, methods);
  if (origin) response.headers.set('Access-Control-Max-Age', '7200');
  return response;
}
/**
 * The HTTP status of a command refusal. The 409 business refusals include conflict, processing, insufficient-funds,
 * inventory-full, sold, expired, daily-limit (patch 1.9: the day's 5 feedback are sent; S-01, 2.0: the day's 200 free changes
 * of appearance, title, tournament opt-in and banner or pet are made), level-required (S-04, 2.0: a Marketplace purchase by a
 * gladiator below level 3), action-limit (2.0, SQL34 A1: the account's 1,000 receipted commands of the game day are sent),
 * and the payments refusals owned, redeemed, paused and coupon-wrong-code-limit.
 */
export function statusFor(code: ApiErrorCode): number {
  if (code === 'unauthenticated') return 401;
  if (code === 'invalid') return 400;
  if (code === 'rate-limited') return 429;
  if (code === 'unavailable') return 503;
  if (code === 'not-found') return 404;
  return 409;
}
/**
 * Count streamed bytes as well as Content-Length; a caller cannot bypass the bound by omitting the header. game-command reads up to
 * 16,384 bytes (the default); game-info passes its own GAME_INFO_BODY_LIMIT (M51: 49,152, a 40,000-byte document and its envelope).
 */
export async function readTextBody(request: Request, maximum: number, options: { preserveBOM?: boolean } = {}): Promise<string> {
  if (Number(request.headers.get('Content-Length')) > maximum) throw new RangeError('body-size');
  const reader = request.body?.getReader();
  if (!reader) throw new SyntaxError('body');
  let size = 0;
  const chunks: Uint8Array[] = [];
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maximum) { await reader.cancel(); throw new RangeError('body-size'); }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  // Commands retain TextDecoder's original BOM handling. Only signed webhook text opts into preserving it.
  return new TextDecoder('utf-8', { fatal: true, ignoreBOM: options.preserveBOM ?? false }).decode(bytes);
}
/** JSON parsing is separate so signature verification can use the bounded, unchanged UTF-8 request text. */
export async function readJsonBody(request: Request, maximum: number): Promise<unknown> {
  return JSON.parse(await readTextBody(request, maximum));
}

/** R5: retain the caller's limit (Game Info uses 49,152); ordinary commands keep their 16,384-byte default. */
export function readCommandBody(request: Request, maximum = 16_384): Promise<unknown> {
  return readJsonBody(request, maximum);
}

/** Same fixed-length digest comparison as handleWorker, without changing the balance plan's jobs.ts. */
export async function bearerMatches(secret: string, header: string | null): Promise<boolean> {
  const digest = async (value: string) => new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value)));
  const [expected, supplied] = await Promise.all([digest(`Bearer ${secret}`), digest(header ?? '')]);
  let difference = 0;
  for (let index = 0; index < expected.length; index++) difference |= expected[index] ^ supplied[index];
  return !!secret && difference === 0;
}
