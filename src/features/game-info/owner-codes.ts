// Patch 2.0.3 (the owner Codes tab, M54): a Game Info editor's codes through the `game-info` Edge function. List (the items a code can
// hold, the 50 newest codes and how many the tab made today), make (the code text comes back once, only in this answer) and cancel (an
// active code). A refusal is its code, named by the HTTP status as in feedback-review.ts, and for a field or the day's cap its reason,
// read from the answer's JSON body. Answers are read defensively: unknown keys are dropped, a malformed entry is left out and a
// malformed list is refused. The code text is returned to the caller and never stored or logged here.
import { isSeasonPassSku, isSku, skuName } from '@contracts/payments';
import { isShopPetSku } from '@domain/pets';
import { CODES_REFUSAL_REASONS, type CodesRefusalReason, type OwnerCode, type OwnerCodeItem } from '@contracts/owner-codes';
import { getBrowserClient } from '../../lib/api/client';
import { isSeasonReward, SEASON_REWARDS } from '../../lib/api/season-pass';

export type CodesCode = 'forbidden' | 'invalid' | 'rate-limited' | 'not-found' | 'conflict' | 'unavailable';
export type CodesRefusal = { ok: false; code: CodesCode; reason?: CodesRefusalReason };
export type CodesResult<T> = { ok: true; value: T } | CodesRefusal;
export type CodesList = { items: OwnerCodeItem[]; codes: OwnerCode[]; madeToday: number };
export type CodeState = 'active' | 'used' | 'ended' | 'cancelled';

const DAY_MS = 86_400_000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CODE = /^[A-Z0-9][A-Z0-9-]{2,38}[A-Z0-9]$/;
const whole = (value: unknown, min = 0): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= min;
const record = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const unavailable: CodesRefusal = { ok: false, code: 'unavailable' };
const STATUS_CODES: Readonly<Record<number, CodesCode>> = { 400: 'invalid', 403: 'forbidden', 404: 'not-found', 409: 'conflict', 429: 'rate-limited' };

/** One posted codes action: its JSON answer on success, or the refusal its status (and body's reason) names. */
async function invoke(body: Record<string, unknown>): Promise<{ ok: true; data: Record<string, unknown> } | CodesRefusal> {
  try {
    const client = getBrowserClient();
    if (!client) return unavailable;
    const { data, error } = await client.functions.invoke('game-info', { body: { tab: 'codes', ...body } });
    if (error) {
      const response = 'context' in error ? error.context : null;
      if (!(response instanceof Response)) return unavailable;
      const code = STATUS_CODES[response.status] ?? 'unavailable';
      const answer: unknown = await response.json().catch(() => null);
      const reason = record(answer) && typeof answer.reason === 'string' && (CODES_REFUSAL_REASONS as readonly string[]).includes(answer.reason)
        ? answer.reason as CodesRefusalReason : null;
      return reason && code !== 'unavailable' ? { ok: false, code, reason } : { ok: false, code };
    }
    return record(data) && data.ok === true ? { ok: true, data } : unavailable;
  } catch { return unavailable; }
}

/** One item a code can hold, with exactly its four keys, or null when malformed. */
export function codeItemOf(value: unknown): OwnerCodeItem | null {
  if (!record(value) || typeof value.sku !== 'string' || value.sku.length < 1 || value.sku.length > 64 || typeof value.onSale !== 'boolean'
    || typeof value.pickable !== 'boolean' || (value.passEndsAtMs !== null && !whole(value.passEndsAtMs))) return null;
  return { sku: value.sku, onSale: value.onSale, pickable: value.pickable, passEndsAtMs: value.passEndsAtMs as number | null };
}

/** One listed code (never its text), with exactly its keys, or null when malformed. */
export function ownerCodeOf(value: unknown): OwnerCode | null {
  if (!record(value) || typeof value.id !== 'string' || !UUID.test(value.id) || typeof value.sku !== 'string' || !whole(value.maxRedemptions, 1)
    || !whole(value.redemptions) || !whole(value.expiresAtMs) || (value.revokedAtMs !== null && !whole(value.revokedAtMs)) || !whole(value.createdAtMs)
    || typeof value.note !== 'string' || typeof value.byScript !== 'boolean') return null;
  return { id: value.id, sku: value.sku, maxRedemptions: value.maxRedemptions, redemptions: value.redemptions, expiresAtMs: value.expiresAtMs,
    revokedAtMs: value.revokedAtMs as number | null, createdAtMs: value.createdAtMs, note: value.note, byScript: value.byScript };
}

/** The list answer, or null when its shape is wrong. */
export function codesListOf(value: unknown): CodesList | null {
  if (!record(value) || !Array.isArray(value.items) || !Array.isArray(value.codes) || !whole(value.madeToday)) return null;
  return { items: value.items.map(codeItemOf).filter((item): item is OwnerCodeItem => item !== null),
    codes: value.codes.map(ownerCodeOf).filter((code): code is OwnerCode => code !== null), madeToday: value.madeToday };
}

export async function listCodes(): Promise<CodesResult<CodesList>> {
  const answer = await invoke({ action: 'list' });
  if (!answer.ok) return answer;
  const value = codesListOf(answer.data);
  return value ? { ok: true, value } : unavailable;
}

/** A new code: its text (shown once) and the code as listed. */
export async function makeCode(input: { sku: string; maxRedemptions: number; validDays: number; note: string }): Promise<CodesResult<{ code: string; coupon: OwnerCode }>> {
  const answer = await invoke({ action: 'create', sku: input.sku, maxRedemptions: input.maxRedemptions, validDays: input.validDays, note: input.note });
  if (!answer.ok) return answer;
  const coupon = ownerCodeOf(answer.data.coupon);
  return typeof answer.data.code === 'string' && CODE.test(answer.data.code) && coupon ? { ok: true, value: { code: answer.data.code, coupon } } : unavailable;
}

/** Cancels an active code; players can no longer redeem it. */
export async function cancelCode(id: string): Promise<CodesResult<{ coupon: OwnerCode }>> {
  const answer = await invoke({ action: 'cancel', id });
  if (!answer.ok) return answer;
  const coupon = ownerCodeOf(answer.data.coupon);
  return coupon ? { ok: true, value: { coupon } } : unavailable;
}

/** Cancelled first, then used up, then ended; otherwise active. */
export function codeState(code: OwnerCode, nowMs: number): CodeState {
  if (code.revokedAtMs !== null) return 'cancelled';
  if (code.redemptions >= code.maxRedemptions) return 'used';
  if (code.expiresAtMs <= nowMs) return 'ended';
  return 'active';
}

/** "1 February" (UTC, the pass's own clock). */
export const longDay = (ms: number) => new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', day: 'numeric', month: 'long' }).format(ms);
/** "11 Dec" (UTC). */
export const shortDay = (ms: number) => new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', day: 'numeric', month: 'short' }).format(ms);
/** The most whole days a code for this pass may last from `nowMs` (at most 90), or 0 when it ends within a day. */
export const passDaysLeft = (passEndsAtMs: number, nowMs: number) => Math.max(0, Math.min(90, Math.floor((passEndsAtMs - nowMs) / DAY_MS)));

const REASON_TEXT: Record<Exclude<CodesRefusalReason, 'after-pass-end'>, string> = {
  uses: 'Uses must be a whole number from 1 to 1,000.',
  days: 'Days valid must be a whole number from 1 to 90.',
  note: 'Write a note of up to 200 characters, so you know what the code was for.',
  'note-code': "The note can't contain a code.",
  sku: "This item can't be put in a code.",
  'no-pass': 'No pass is running for this item.',
  'daily-cap': 'You made 50 codes today. Try again tomorrow.',
};
const CODE_TEXT: Record<CodesCode, string> = {
  invalid: 'Check the fields and try again.',
  'not-found': 'This code is no longer active.',
  conflict: 'This code is no longer active.',
  forbidden: 'Only a Game Info editor can make codes.',
  'rate-limited': 'Too many requests. Wait a moment and try again.',
  unavailable: 'Codes are unavailable right now. Try again.',
};

/** A refusal in words; `passEndsAtMs` names the pass end for `after-pass-end`. */
export function refusalText(result: CodesRefusal, passEndsAtMs?: number | null): string {
  if (result.reason === 'after-pass-end') {
    return typeof passEndsAtMs === 'number' ? `The pass ends ${longDay(passEndsAtMs)}, so this code must end by then.` : 'This code must end before the pass does.';
  }
  return result.reason ? REASON_TEXT[result.reason] : CODE_TEXT[result.code];
}

// 2.0.3 (idea 190, the approved mockup https://claude.ai/artifact/PvzQg7VFW59T6P3PdLhduF): the Item field searches every item, by
// name or kind word, within a kind chosen by a chip; each suggestion shows where the item comes from, and a line under the field says
// what the code gives. The season rewards come after the shop's items (SQL65).
export type CodeKind = 'pet' | 'banner' | 'skin' | 'title' | 'pass' | 'bags' | 'weapon-skin' | 'dye' | 'dye-pack' | 'coat';
export type CodeTag = 'Shop' | 'Season reward' | 'Christmas event' | 'Not on sale';
export type CodeEntry = { sku: string; name: string; kind: CodeKind | null; tag: CodeTag; pickable: boolean };
/** The chips, in the mockup's order. */
export const CODE_KINDS: readonly { kind: CodeKind | 'all'; label: string }[] = [
  { kind: 'all', label: 'All' }, { kind: 'pet', label: 'Pets' }, { kind: 'banner', label: 'Banners' }, { kind: 'skin', label: 'Skins' },
  { kind: 'title', label: 'Titles' }, { kind: 'pass', label: 'Passes' }, { kind: 'bags', label: 'Bag slots' },
  { kind: 'weapon-skin', label: 'Weapon skins' }, { kind: 'dye', label: 'Dyes' }, { kind: 'dye-pack', label: 'Dye packs' },
  { kind: 'coat', label: 'Coats' }];
export const KIND_WORD: Record<CodeKind, string> = { pet: 'Pet', banner: 'Banner', skin: 'Skin', title: 'Title', pass: 'Pass', bags: 'Bag slots',
  'weapon-skin': 'Weapon skin', dye: 'Dye', 'dye-pack': 'Dye pack', coat: 'Coat' };
const CHRISTMAS_SKINS: ReadonlySet<string> = new Set(['skin:saturnalia-reveler', 'skin:frostbell-legionary', 'skin:yule-night-watch']);
const GIVES: Record<CodeTag, string> = {
  'Shop': 'In the shop now.',
  'Season reward': 'Season reward: the code gives it as owned, no days to claim.',
  'Christmas event': 'Christmas event skin: a code gives it even outside the event.',
  'Not on sale': 'Not on sale now: a code still gives it.',
};
/** A season reward only a pass claim or a code gives (the Frostbell Legionary is also a shop skin). */
const rewardOf = (sku: string) => isSeasonReward(sku) && !sku.startsWith('skin:') ? SEASON_REWARDS[sku] : null;

export function codeEntry(item: OwnerCodeItem): CodeEntry {
  const reward = rewardOf(item.sku);
  const kind: CodeKind | null = reward ? reward.kind as CodeKind : item.sku === 'supporter-banner' ? 'banner' : item.sku === 'camp-dog' || isShopPetSku(item.sku) ? 'pet'
    : item.sku === 'bag-slots' ? 'bags' : isSeasonPassSku(item.sku) ? 'pass' : item.sku.startsWith('skin:') ? 'skin'
    : item.sku.startsWith('weapon-skin:') ? 'weapon-skin' : item.sku.startsWith('dye-pack:') ? 'dye-pack' : item.sku.startsWith('dye:') ? 'dye'
    : item.sku.startsWith('coat:') ? 'coat' : null;
  const name = reward ? reward.name : isSku(item.sku) ? skuName(item.sku) : item.sku;
  const tag: CodeTag = reward ? 'Season reward' : !item.onSale ? 'Not on sale' : CHRISTMAS_SKINS.has(item.sku) ? 'Christmas event' : 'Shop';
  return { sku: item.sku, name, kind, tag, pickable: item.pickable };
}
/** The suggestions: within the chosen kind, by name or kind word (case and spaces around it ignored), at most 8. */
export function searchItems(items: readonly OwnerCodeItem[], kind: CodeKind | 'all', text: string): CodeEntry[] {
  const query = text.trim().toLowerCase();
  return items.map(codeEntry).filter(entry => (kind === 'all' || entry.kind === kind)
    && (!query || entry.name.toLowerCase().includes(query) || (entry.kind !== null && KIND_WORD[entry.kind].toLowerCase().includes(query))))
    .slice(0, 8);
}
export function kindCounts(items: readonly OwnerCodeItem[]): Record<CodeKind | 'all', number> {
  const counts = { all: items.length, pet: 0, banner: 0, skin: 0, title: 0, pass: 0, bags: 0, 'weapon-skin': 0, dye: 0, 'dye-pack': 0, coat: 0 };
  for (const entry of items.map(codeEntry)) if (entry.kind) counts[entry.kind] += 1;
  return counts;
}
/** The line under the field: what a code for this item gives. */
export const givesLine = (entry: CodeEntry) => GIVES[entry.tag];
