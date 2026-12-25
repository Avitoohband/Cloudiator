import type { Actor } from './auth.ts';
import { jsonResponse, preflightResponse, readCommandBody } from './http.ts';
import { validFeedbackAnswer, validFeedbackSuggestion } from '../domain/feedback.ts';
import { CODES_REFUSAL_REASONS, OWNER_CODE_LIMITS, type CodesRequest, type OwnerCode, type OwnerCodeItem } from '../contracts/owner-codes.ts';
import { NOTICES_REFUSAL_REASONS, parseNoticesRequest, rebuildNoticesAnswer, type NoticesRequest } from '../contracts/owner-notices.ts';
import { parsePetsRequest, rebuildPetsAnswer, type PetsRequest } from '../contracts/owner-pets.ts';

type Tab = 'wiki' | 'future';
type RequestBody = { action: 'read'; tab: Tab } | { action: 'publish'; tab: Tab; expectedVersion: number } |
  { action: 'save'; tab: Tab; expectedVersion: number; document: Record<string, unknown> };
/**
 * Patch 1.9 (M34, M36): the feedback actions. `list` answers {ok, items, newCount} and `mark-read` {ok, id, status}, for a signed-in
 * Game Info editor (public.review_feedback checks the allowlist) and for the MCP credential (Claude). Only the editor sends:
 * `answer` (1 to 2,000 characters once trimmed; `fromSuggestion: true` when it sends Claude's suggestion, as shown or edited, and then
 * also `suggestedAtMs`, the time of the suggestion the editor saw: M37 answers `conflict` when Claude has replaced it since) answers
 * {ok, id, status: 'answered', messageId}. Only the MCP credential suggests: `suggest` (1 to 2,000 characters once trimmed) saves a
 * suggested answer the editor may send later, and answers {ok, id, status, suggestedAtMs}; it reaches no player. 2.0.9 (SQL76): an item
 * carries its `followUps` and `latestAtMs`, and `mark-read` and `suggest` may answer the status `escalated`.
 */
export type FeedbackRequest = { tab: 'feedback'; action: 'list'; filter: 'new' | 'answered' | 'all' } | { tab: 'feedback'; action: 'mark-read'; id: number }
  | { tab: 'feedback'; action: 'answer'; id: number; text: string }
  | { tab: 'feedback'; action: 'answer'; id: number; text: string; fromSuggestion: true; suggestedAtMs: number }
  | { tab: 'feedback'; action: 'suggest'; id: number; text: string };

type Dependencies = {
  allowedOrigins: readonly string[];
  verifyOwner(request: Request): Promise<Actor>;
  verifyMcp(authorization: string): Promise<boolean>;
  edit(actorId: string | null, mcp: boolean, input: RequestBody): Promise<unknown>;
  /** The verified editor's account with mcp false, or no account with mcp true for the MCP credential. */
  feedback(actorId: string | null, mcp: boolean, input: FeedbackRequest): Promise<unknown>;
  /** 2.0.3 (SQL62): the owner Codes tab, public.owner_codes(actorId, false, input), for the verified editor only (never the MCP credential). */
  codes(actorId: string, input: CodesRequest): Promise<unknown>;
  /** 2.0.3 (SQL66): the owner Notices tab, public.owner_notices(actorId, false, input), for the verified editor only (never the MCP credential). */
  notices(actorId: string, input: NoticesRequest): Promise<unknown>;
  /** 2.0.7 (SQL74 C): the owner's Reported pets, public.owner_pets(actorId, false, input), for the verified editor only (never the MCP credential). */
  pets(actorId: string, input: PetsRequest): Promise<unknown>;
  /**
   * S-03 (2.0): the verified account's shared command budget, public.consume_command_rate(actorId, false): the same 60 a rolling minute as
   * game-command, shared with it. Null admits, -1 is a system identity, and a positive result is the retry delay in milliseconds.
   */
  consumeRate(actorId: string): Promise<number | null>;
  /** S-03 (2.0): the MCP credential's own budget, public.consume_mcp_rate() (60 a rolling minute): null admits, a positive result the retry delay. */
  consumeMcpRate(): Promise<number | null>;
};

/**
 * M51 (SQL59; M40's was 32,768): the largest request body game-info reads, in bytes. A document may hold 40,000 bytes of jsonb text
 * (private.valid_game_info_document decides); this leaves room for its envelope and JSON escapes. game-command keeps 16,384.
 */
export const GAME_INFO_BODY_LIMIT = 49_152;

const object = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const whole = (value: unknown, minimum = 0): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= minimum;

/** Exactly one feedback action with exactly its keys, or null. */
function parseFeedback(input: Record<string, unknown>): FeedbackRequest | null {
  const { action, filter, id, text, suggestedAtMs } = input;
  const size = Object.keys(input).length;
  if (action === 'list' && size === 3 && (filter === 'new' || filter === 'answered' || filter === 'all')) return { tab: 'feedback', action, filter };
  if (action === 'mark-read' && size === 3 && whole(id, 1)) return { tab: 'feedback', action, id };
  if (action === 'answer' && whole(id, 1) && validFeedbackAnswer(text)) {
    if (size === 4) return { tab: 'feedback', action, id, text };
    // M37: an approval names the suggestion it approves by its time.
    if (size === 6 && input.fromSuggestion === true && whole(suggestedAtMs)) return { tab: 'feedback', action, id, text, fromSuggestion: true, suggestedAtMs };
  }
  if (action === 'suggest' && size === 4 && whole(id, 1) && validFeedbackSuggestion(text)) return { tab: 'feedback', action, id, text };
  return null;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SKU = /^[a-z0-9][a-z0-9:-]{0,63}$/;
const CODE = /^[A-Z0-9][A-Z0-9-]{2,38}[A-Z0-9]$/;

/**
 * 2.0.3 (SQL62): exactly one codes action with exactly its keys, or null. A create's uses (1 to 1,000), days (1 to 90) and note (1 to 200
 * characters once trimmed) are checked here too; the note goes to the store as typed (it trims), and the store decides the item.
 */
function parseCodes(input: Record<string, unknown>): CodesRequest | null {
  const { action, sku, maxRedemptions, validDays, note, id } = input;
  const size = Object.keys(input).length;
  if (action === 'list' && size === 2) return { tab: 'codes', action };
  if (action === 'create' && size === 6 && typeof sku === 'string' && SKU.test(sku)
      && whole(maxRedemptions, 1) && maxRedemptions <= OWNER_CODE_LIMITS.maxUses && whole(validDays, 1) && validDays <= OWNER_CODE_LIMITS.maxDays
      && typeof note === 'string' && note.trim().length > 0 && [...note.trim()].length <= OWNER_CODE_LIMITS.maxNote) {
    return { tab: 'codes', action, sku, maxRedemptions, validDays, note };
  }
  if (action === 'cancel' && size === 3 && typeof id === 'string' && UUID.test(id)) return { tab: 'codes', action, id };
  return null;
}

function parse(input: unknown): RequestBody | FeedbackRequest | CodesRequest | NoticesRequest | PetsRequest | null {
  if (object(input) && input.tab === 'feedback') return parseFeedback(input);
  if (object(input) && input.tab === 'codes') return parseCodes(input);
  if (object(input) && input.tab === 'notices') return parseNoticesRequest(input);
  if (object(input) && input.tab === 'pets') return parsePetsRequest(input);
  if (!object(input) || (input.tab !== 'wiki' && input.tab !== 'future')) return null;
  const { action, tab, expectedVersion, document } = input;
  const size = Object.keys(input).length;
  if (action === 'read' && size === 2) return { action, tab };
  if (typeof expectedVersion !== 'number' || !Number.isSafeInteger(expectedVersion) || expectedVersion < 0) return null;
  if (action === 'publish' && size === 3) return { action, tab, expectedVersion };
  if (action === 'save' && size === 4 && object(document)) return { action, tab, expectedVersion, document };
  return null;
}

/** A deployment can enable the owner editor before it provisions a separate MCP credential. */
export async function createMcpVerifier(token: string | undefined) {
  if (!token) return async () => false;
  if (!/^[A-Za-z0-9_-]{43,128}$/.test(token)) throw Error('Invalid Game Info MCP configuration');
  const digest = async (value: string) => new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value)));
  const expected = await digest(token);
  return async (authorization: string) => {
    if (!/^Bearer [A-Za-z0-9_-]{43,128}$/i.test(authorization)) return false;
    const candidate = await digest(authorization.slice(7));
    let difference = 0;
    for (let index = 0; index < expected.length; index++) difference |= expected[index] ^ candidate[index];
    return difference === 0;
  };
}

const errorStatus = { forbidden: 403, conflict: 409, invalid: 400, unavailable: 503, 'not-found': 404, 'rate-limited': 429 } as const;
type Refusal = keyof typeof errorStatus;

/** The store's answer to a feedback action, rebuilt from its expected keys only; null when it is not a success of that action. */
function feedbackAnswer(input: FeedbackRequest, result: unknown) {
  if (!object(result) || result.ok !== true) return null;
  if (input.action === 'list') return Array.isArray(result.items) && whole(result.newCount) ? { ok: true, items: result.items, newCount: result.newCount } : null;
  if (!whole(result.id, 1)) return null;
  // 2.0.9 (SQL76): an escalated report stays escalated when it is marked read or given a suggestion.
  if (input.action === 'mark-read') {
    return result.status === 'read' || result.status === 'answered' || result.status === 'escalated' ? { ok: true, id: result.id, status: result.status } : null;
  }
  if (input.action === 'suggest') {
    return (result.status === 'new' || result.status === 'read' || result.status === 'escalated') && whole(result.suggestedAtMs)
      ? { ok: true, id: result.id, status: result.status, suggestedAtMs: result.suggestedAtMs } : null;
  }
  return result.status === 'answered' && whole(result.messageId, 1) ? { ok: true, id: result.id, status: 'answered', messageId: result.messageId } : null;
}

const nullableWhole = (value: unknown): value is number | null => value === null || whole(value);
/** A shop item from the store, rebuilt from its keys, or null. */
function itemOf(value: unknown): OwnerCodeItem | null {
  if (!object(value) || typeof value.sku !== 'string' || typeof value.onSale !== 'boolean' || typeof value.pickable !== 'boolean'
      || !nullableWhole(value.passEndsAtMs)) return null;
  return { sku: value.sku, onSale: value.onSale, pickable: value.pickable, passEndsAtMs: value.passEndsAtMs };
}
/** A code from the store, rebuilt from its keys (never a code or a digest), or null. */
function codeOf(value: unknown): OwnerCode | null {
  if (!object(value) || typeof value.id !== 'string' || !UUID.test(value.id) || typeof value.sku !== 'string' || !whole(value.maxRedemptions, 1)
      || !whole(value.redemptions) || !whole(value.expiresAtMs) || !nullableWhole(value.revokedAtMs) || !whole(value.createdAtMs)
      || typeof value.note !== 'string' || typeof value.byScript !== 'boolean') return null;
  return { id: value.id, sku: value.sku, maxRedemptions: value.maxRedemptions, redemptions: value.redemptions, expiresAtMs: value.expiresAtMs,
    revokedAtMs: value.revokedAtMs, createdAtMs: value.createdAtMs, note: value.note, byScript: value.byScript };
}
/** The store's answer to a codes action, rebuilt from its expected keys only; null when it is not a success of that action. */
function codesAnswer(input: CodesRequest, result: unknown) {
  if (!object(result) || result.ok !== true) return null;
  if (input.action === 'list') {
    if (!Array.isArray(result.items) || !Array.isArray(result.codes) || !whole(result.madeToday)) return null;
    const items = result.items.map(itemOf), codes = result.codes.map(codeOf);
    return items.every(item => item !== null) && codes.every(code => code !== null) ? { ok: true, items, codes, madeToday: result.madeToday } : null;
  }
  const coupon = codeOf(result.coupon);
  if (!coupon) return null;
  if (input.action === 'create') return typeof result.code === 'string' && CODE.test(result.code) ? { ok: true, code: result.code, coupon } : null;
  return { ok: true, coupon };
}

export function createGameInfoHandler(deps: Dependencies) {
  return async (request: Request): Promise<Response> => {
    const origin = request.headers.get('Origin');
    const fail = (code: Refusal, allowedOrigin = origin) => jsonResponse({ ok: false, code }, errorStatus[code], allowedOrigin);
    if (origin !== null && !deps.allowedOrigins.includes(origin)) return fail('forbidden', null);
    if (request.method === 'OPTIONS') return preflightResponse(origin);
    if (request.method !== 'POST') return jsonResponse({ ok: false, code: 'invalid' }, 405, origin);

    let input: RequestBody | FeedbackRequest | CodesRequest | NoticesRequest | PetsRequest | null;
    try { input = parse(await readCommandBody(request, GAME_INFO_BODY_LIMIT)); } catch { return fail('invalid'); }
    if (!input) return fail('invalid');
    const authorization = request.headers.get('Authorization');
    if (!authorization) return fail('forbidden');

    const mcp = origin === null && await deps.verifyMcp(authorization);
    // Each caller keeps to its own actions. The MCP credential (Claude) reads and saves drafts, lists feedback, marks it read and
    // suggests answers: it never publishes and never sends an answer (M36: only Avi sends, approving or editing a suggestion).
    // The editor never suggests. SQL checks the same again.
    if (mcp && (input.action === 'publish' || (input.tab === 'feedback' && input.action === 'answer'))) return fail('forbidden');
    if (!mcp && input.tab === 'feedback' && input.action === 'suggest') return fail('forbidden');
    // 2.0.3 (SQL62, SQL66), 2.0.7 (SQL74 C): codes, notices and reported pets are the editor's alone; the MCP credential is refused before
    // any budget or store call.
    if (mcp && (input.tab === 'codes' || input.tab === 'notices' || input.tab === 'pets')) return fail('forbidden');
    let actorId: string | null = null;
    if (!mcp) {
      try { actorId = (await deps.verifyOwner(request)).userId; } catch { return fail('forbidden'); }
    }
    // S-03 (2.0): after Auth (and the MCP credential's action checks, which do no database work) and before the store, a budget is
    // charged: the verified account's shared command budget, or the MCP credential's own (the only caller without an account). Over
    // it 429 with the retry delay; a system identity is forbidden; a budget that cannot be read, or an answer that is none of these, is
    // unavailable. None of them reaches the store.
    let retry: number | null;
    try { retry = actorId === null ? await deps.consumeMcpRate() : await deps.consumeRate(actorId); } catch { return fail('unavailable'); }
    if (retry === -1) return fail('forbidden');
    if (retry !== null) {
      return whole(retry, 1) ? jsonResponse({ ok: false, code: 'rate-limited', retryAfterMs: retry }, errorStatus['rate-limited'], origin) : fail('unavailable');
    }

    // A codes or notices refusal keeps its status, and its reason only when it names a field or a cap.
    const refusal = (result: unknown, reasons: readonly string[]) => {
      if (!object(result) || result.ok !== false || typeof result.code !== 'string' || !Object.hasOwn(errorStatus, result.code)) return fail('unavailable');
      const code = result.code as Refusal;
      const reason = typeof result.reason === 'string' && reasons.includes(result.reason) ? result.reason : null;
      return jsonResponse(reason ? { ok: false, code, reason } : { ok: false, code }, errorStatus[code], origin);
    };
    try {
      if (input.tab === 'codes') {
        if (actorId === null) return fail('forbidden');
        const result = await deps.codes(actorId, input);
        const answer = codesAnswer(input, result);
        return answer ? jsonResponse(answer, 200, origin) : refusal(result, CODES_REFUSAL_REASONS);
      }
      if (input.tab === 'notices') {
        if (actorId === null) return fail('forbidden');
        const result = await deps.notices(actorId, input);
        const answer = rebuildNoticesAnswer(input.action, result);
        return answer ? jsonResponse(answer, 200, origin) : refusal(result, NOTICES_REFUSAL_REASONS);
      }
      // 2.0.7: a refusal names no field or cap (conflict: the words changed since the list, or the reports are already closed).
      if (input.tab === 'pets') {
        if (actorId === null) return fail('forbidden');
        const result = await deps.pets(actorId, input);
        const answer = rebuildPetsAnswer(input.action, result);
        return answer ? jsonResponse(answer, 200, origin) : refusal(result, []);
      }
      if (input.tab === 'feedback') {
        const result = await deps.feedback(actorId, mcp, input);
        const answer = feedbackAnswer(input, result);
        if (answer) return jsonResponse(answer, 200, origin);
        if (object(result) && result.ok === false && typeof result.code === 'string' && Object.hasOwn(errorStatus, result.code)) {
          return fail(result.code as Refusal);
        }
        return fail('unavailable');
      }
      const result = await deps.edit(actorId, mcp, input);
      if (object(result) && result.ok === true && typeof result.version === 'number' && Number.isSafeInteger(result.version) &&
          result.version >= 0 && object(result.document)) {
        return jsonResponse({ ok: true, version: result.version, document: result.document }, 200, origin);
      }
      if (object(result) && result.ok === false && typeof result.code === 'string' && Object.hasOwn(errorStatus, result.code)) {
        return fail(result.code as Refusal);
      }
    } catch { /* Internal errors are intentionally absent from the response. */ }
    return fail('unavailable');
  };
}
