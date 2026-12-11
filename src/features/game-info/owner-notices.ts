// Patch 2.0.3 (SQL66, M58, idea 145): a Game Info editor's bug and fix notices through the `game-info` Edge function. List (the live
// notices newest first, the 10 most recently ended and how many were posted this UTC day), post (a "Known bug" or "Fixed" line for 1 to 48
// hours) and end (a live one, at once). A refusal is its code, named by the HTTP status as in owner-codes.ts, and for a field or a cap
// its reason, read from the answer's JSON body. Answers are read defensively: unknown keys are dropped, a malformed notice is left out
// and a malformed list is refused.
import { NOTICES_REFUSAL_REASONS, noticeOf, type NoticeKind, type NoticesRefusalReason, type OwnerNotice } from '@contracts/owner-notices';
import { getBrowserClient } from '../../lib/api/client';
import type { ClockMode } from '../../lib/clock-setting';
import { dayText, timeOfDay } from '../../lib/time-format';

export type NoticesCode = 'forbidden' | 'invalid' | 'rate-limited' | 'not-found' | 'conflict' | 'unavailable';
export type NoticesRefusal = { ok: false; code: NoticesCode; reason?: NoticesRefusalReason };
export type NoticesResult<T> = { ok: true; value: T } | NoticesRefusal;
export type NoticesList = { live: OwnerNotice[]; ended: OwnerNotice[]; postedToday: number };

const record = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const whole = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
const unavailable: NoticesRefusal = { ok: false, code: 'unavailable' };
const STATUS_CODES: Readonly<Record<number, NoticesCode>> = { 400: 'invalid', 403: 'forbidden', 404: 'not-found', 409: 'conflict', 429: 'rate-limited' };

/** One posted notices action: its JSON answer on success, or the refusal its status (and body's reason) names. */
async function invoke(body: Record<string, unknown>): Promise<{ ok: true; data: Record<string, unknown> } | NoticesRefusal> {
  try {
    const client = getBrowserClient();
    if (!client) return unavailable;
    const { data, error } = await client.functions.invoke('game-info', { body: { tab: 'notices', ...body } });
    if (error) {
      const response = 'context' in error ? error.context : null;
      if (!(response instanceof Response)) return unavailable;
      const code = STATUS_CODES[response.status] ?? 'unavailable';
      const answer: unknown = await response.json().catch(() => null);
      const reason = record(answer) && typeof answer.reason === 'string' && (NOTICES_REFUSAL_REASONS as readonly string[]).includes(answer.reason)
        ? answer.reason as NoticesRefusalReason : null;
      return reason && code !== 'unavailable' ? { ok: false, code, reason } : { ok: false, code };
    }
    return record(data) && data.ok === true ? { ok: true, data } : unavailable;
  } catch { return unavailable; }
}

/** The list answer with its well-formed notices, or null when its shape is wrong. */
export function noticesListOf(value: unknown): NoticesList | null {
  if (!record(value) || !Array.isArray(value.live) || !Array.isArray(value.ended) || !whole(value.postedToday)) return null;
  const kept = (list: unknown[]) => list.map(noticeOf).filter((notice): notice is OwnerNotice => notice !== null);
  return { live: kept(value.live), ended: kept(value.ended), postedToday: value.postedToday };
}

export async function listNotices(): Promise<NoticesResult<NoticesList>> {
  const answer = await invoke({ action: 'list' });
  if (!answer.ok) return answer;
  const value = noticesListOf(answer.data);
  return value ? { ok: true, value } : unavailable;
}

/** Posts a notice; `text` goes as given (the tab trims it first). */
export async function postNotice(input: { kind: NoticeKind; text: string; hours: number }): Promise<NoticesResult<OwnerNotice>> {
  const answer = await invoke({ action: 'post', kind: input.kind, text: input.text, hours: input.hours });
  if (!answer.ok) return answer;
  const notice = noticeOf(answer.data.notice);
  return notice ? { ok: true, value: notice } : unavailable;
}

/** Ends a live notice at once; players stop seeing it with their next revision read. */
export async function endNotice(id: string): Promise<NoticesResult<OwnerNotice>> {
  const answer = await invoke({ action: 'end', id });
  if (!answer.ok) return answer;
  const notice = noticeOf(answer.data.notice);
  return notice ? { ok: true, value: notice } : unavailable;
}

const REASON_TEXT: Record<NoticesRefusalReason, string> = {
  text: 'Write 1 to 140 characters on one line.',
  hours: 'Choose 1 to 48 hours.',
  kind: 'Choose Known bug or Fixed.',
  'live-cap': '3 notices are live. End one first.',
  'daily-cap': 'You posted 20 notices today. Try again tomorrow.',
};
const CODE_TEXT: Record<NoticesCode, string> = {
  invalid: 'Check the fields and try again.',
  'not-found': 'This notice has already ended.',
  conflict: 'This notice has already ended.',
  forbidden: 'Only a Game Info editor can post notices.',
  'rate-limited': 'Too many requests. Wait a moment and try again.',
  unavailable: 'Notices are unavailable right now. Try again.',
};

/** A refusal in words (the plan's Global Constraints copy); an unknown code or reason reads as unavailable. */
export function noticeRefusalText(answer: { code: string; reason?: string }): string {
  if (answer.reason !== undefined && Object.hasOwn(REASON_TEXT, answer.reason)) return REASON_TEXT[answer.reason as NoticesRefusalReason];
  return Object.hasOwn(CODE_TEXT, answer.code) ? CODE_TEXT[answer.code as NoticesCode] : CODE_TEXT.unavailable;
}

/** "ends in 5 h 40 min", "ends in 12 min", "ends in 6 h": whole minutes, counted up; "ended" once the end has passed. */
export function noticeTimeLeft(endsAtMs: number, nowMs: number): string {
  if (endsAtMs <= nowMs) return 'ended';
  const minutes = Math.ceil((endsAtMs - nowMs) / 60_000);
  const hours = Math.floor(minutes / 60), rest = minutes % 60;
  return `ends in ${hours > 0 ? `${hours} h${rest > 0 ? ` ${rest} min` : ''}` : `${rest} min`}`;
}

/** "Fri 11 Dec 14:05" (or 2:05 PM, by the device's clock setting), in the editor's own time zone: the shared one-clock formatter. */
export const noticeWhen = (ms: number, clock: ClockMode) => [dayText(ms), timeOfDay(ms, clock)].filter(Boolean).join(' ');
/** When a notice stopped showing: ended early by an editor, or at its end. */
export const noticeClosedAt = (notice: OwnerNotice) => notice.endedAtMs ?? notice.endsAtMs;
/** A post with no answer whose check of Live now also failed: it may be live, so check before posting it again. */
export const NOTICE_ANSWER_LOST = 'No answer came. Check Live now before you post again.';
