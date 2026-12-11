/**
 * Patch 2.0.3 (SQL66, M58): the owner Notices tab in Game Info. A Game Info editor lists the live notices and the 10 most recently ended
 * ones, posts a "Known bug" or "Fixed" line for 1 to 48 hours, and ends a live one early. The MCP credential never. Shared by the
 * game-info Edge function, which parses requests and rebuilds answers with exactly these keys, and the client's tab.
 */
export type NoticeKind = 'bug' | 'fixed';

/** A notice as the tab lists it (never its author). `endedAtMs`: when an editor ended it early, else null. */
export type OwnerNotice = { id: string; kind: NoticeKind; text: string; createdAtMs: number; endsAtMs: number; endedAtMs: number | null };

export type NoticesRequest = { tab: 'notices'; action: 'list' }
  | { tab: 'notices'; action: 'post'; kind: NoticeKind; text: string; hours: number }
  | { tab: 'notices'; action: 'end'; id: string };

export type NoticesListAnswer = { ok: true; live: OwnerNotice[]; ended: OwnerNotice[]; postedToday: number };
/** The answer to a post (the new notice) or an end (the ended notice). */
export type NoticeAnswer = { ok: true; notice: OwnerNotice };
export type NoticesAnswer = NoticesListAnswer | NoticeAnswer;

/** The field or cap a refusal names: `invalid` for a field, `conflict` for `live-cap`, `rate-limited` for `daily-cap`. */
export type NoticesRefusalReason = 'kind' | 'text' | 'hours' | 'live-cap' | 'daily-cap';
export const NOTICES_REFUSAL_REASONS: readonly NoticesRefusalReason[] = ['kind', 'text', 'hours', 'live-cap', 'daily-cap'];

/** The limits public.owner_notices enforces: 1 to 140 characters on one line once trimmed, 1 to 48 whole hours (6 by default), 3 live, 20 posted a UTC day. */
export const NOTICE_LIMITS = { text: 140, hoursMin: 1, hoursMax: 48, hoursDefault: 6, live: 3, daily: 20 } as const;

const object = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const whole = (value: unknown, minimum = 0): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= minimum;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const kindOf = (value: unknown): value is NoticeKind => value === 'bug' || value === 'fixed';

/** 1 to 140 characters (code points) on one line once trimmed, as the store counts them. */
export function validNoticeText(text: unknown): text is string {
  if (typeof text !== 'string') return false;
  const trimmed = text.trim();
  const length = [...trimmed].length;
  return length >= 1 && length <= NOTICE_LIMITS.text && !/[\r\n]/.test(trimmed);
}

export const validNoticeHours = (hours: unknown): hours is number =>
  whole(hours, NOTICE_LIMITS.hoursMin) && hours <= NOTICE_LIMITS.hoursMax;

/** Exactly one notices action with exactly its keys and valid values, or null. A post's text goes to the store as typed (it trims). */
export function parseNoticesRequest(raw: unknown): NoticesRequest | null {
  if (!object(raw) || raw.tab !== 'notices') return null;
  const { action, kind, text, hours, id } = raw;
  const size = Object.keys(raw).length;
  if (action === 'list' && size === 2) return { tab: 'notices', action };
  if (action === 'post' && size === 5 && kindOf(kind) && validNoticeText(text) && validNoticeHours(hours)) {
    return { tab: 'notices', action, kind, text, hours };
  }
  if (action === 'end' && size === 3 && typeof id === 'string' && UUID.test(id)) return { tab: 'notices', action, id };
  return null;
}

/** A notice from the store, rebuilt from its keys, or null. */
export function noticeOf(value: unknown): OwnerNotice | null {
  if (!object(value) || typeof value.id !== 'string' || !UUID.test(value.id) || !kindOf(value.kind) || typeof value.text !== 'string'
      || !whole(value.createdAtMs) || !whole(value.endsAtMs) || !(value.endedAtMs === null || whole(value.endedAtMs))) return null;
  return { id: value.id, kind: value.kind, text: value.text, createdAtMs: value.createdAtMs, endsAtMs: value.endsAtMs, endedAtMs: value.endedAtMs };
}

/** The store's answer to a notices action, rebuilt from that action's expected keys only; null when it is not a success of that action. */
export function rebuildNoticesAnswer(action: NoticesRequest['action'], raw: unknown): NoticesAnswer | null {
  if (!object(raw) || raw.ok !== true) return null;
  if (action === 'list') {
    if (!Array.isArray(raw.live) || !Array.isArray(raw.ended) || !whole(raw.postedToday)) return null;
    const live = raw.live.map(noticeOf), ended = raw.ended.map(noticeOf);
    if (live.some(notice => notice === null) || ended.some(notice => notice === null)) return null;
    return { ok: true, live: live as OwnerNotice[], ended: ended as OwnerNotice[], postedToday: raw.postedToday };
  }
  const notice = noticeOf(raw.notice);
  return notice ? { ok: true, notice } : null;
}
