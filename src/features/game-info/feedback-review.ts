// Patch 1.9 (Task 23): the owner's feedback actions through the `game-info` Edge function (Task 22's M34), for the Game Info editors only:
// list (New, Answered or All: newest first, at most 100, and how many are new in all), mark read and answer (one answer per item; it is
// sent to the player as a team-reply message). A refusal is its code: `forbidden` (not an editor), `invalid`, `not-found`, `conflict` (already
// answered) or `unavailable`. The items are read defensively: a malformed one is left out rather than failing the list.
// M36 (Task 23b): an item may carry Claude's suggested answer (saved through the Game Info MCP), which only the owner sends: as shown or
// edited, with `fromSuggestion` (then `answeredVia` is 'claude-approved'; the owner's own words are 'owner'). M37: with the time of the
// suggestion the owner saw (`suggestedAtMs`); the server answers `conflict` when Claude has replaced it since. An `answeredVia` this
// client does not know (a newer server's) reads as none, so the item still shows.
import type { FeedbackAnsweredVia, FeedbackDetails, FeedbackStatus, OwnerFeedbackItem, OwnerFollowUp } from '@contracts/reads';
import { FEEDBACK, isFeedbackCategory, validFeedbackDetails } from '@domain/feedback';
import { invokeGameInfo } from './invoke';

export type FeedbackFilter = 'new' | 'answered' | 'all';
/** S-03 (2.0): `rate-limited` (HTTP 429) when the account's shared command budget (60 a rolling minute with game-command) is spent. */
export type ReviewCode = 'forbidden' | 'invalid' | 'not-found' | 'conflict' | 'unavailable' | 'rate-limited';
type Refusal = { ok: false; code: ReviewCode };

const STATUSES: readonly string[] = ['new', 'read', 'answered', 'escalated'] satisfies FeedbackStatus[];
const ANSWERED_VIA: readonly string[] = ['owner', 'claude-approved'] satisfies FeedbackAnsweredVia[];
const whole = (value: unknown, min = 0): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= min;
const record = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

/** Who answered, only when this client knows the value: any other reads as none (the plain "Answered"), never dropping the item. */
const answeredViaOf = (value: unknown): FeedbackAnsweredVia | null =>
  typeof value === 'string' && ANSWERED_VIA.includes(value) ? value as FeedbackAnsweredVia : null;

/** 2.0.9 (SQL76): one follow-up of an item's thread, or null when malformed. */
function followUpOf(value: unknown): OwnerFollowUp | null {
  if (!record(value) || (value.n !== 1 && value.n !== 2 && value.n !== 3) || typeof value.text !== 'string' || !whole(value.createdAtMs)
    || (value.answer !== null && typeof value.answer !== 'string') || (value.answeredAtMs !== null && !whole(value.answeredAtMs))) return null;
  return { n: value.n, text: value.text, createdAtMs: value.createdAtMs, answer: value.answer as string | null,
    answeredAtMs: value.answeredAtMs as number | null, answeredVia: answeredViaOf(value.answeredVia) };
}

/** One item of the list, or null when a part of the item itself is malformed (a malformed follow-up is left out alone). */
export function feedbackItemOf(value: unknown): OwnerFeedbackItem | null {
  if (!record(value) || !whole(value.id, 1) || !isFeedbackCategory(value.category) || typeof value.text !== 'string' || typeof value.status !== 'string'
    || !STATUSES.includes(value.status) || !whole(value.createdAtMs) || (value.gladiatorName !== null && typeof value.gladiatorName !== 'string')
    || (value.answer !== null && typeof value.answer !== 'string') || (value.answeredAtMs !== null && !whole(value.answeredAtMs))) return null;
  // M36's fields: absent (a server before M36) reads as none; a suggestion must be well formed and have its time.
  const suggestion = value.suggestion ?? null, suggestedAtMs = value.suggestedAtMs ?? null;
  if ((suggestion !== null && (typeof suggestion !== 'string' || !whole(suggestedAtMs))) || (suggestion === null && suggestedAtMs !== null)) return null;
  // 2.0.9's fields: absent (a server before SQL76) reads as no thread and the later of the created and answered times. As on the
  // player's read, a malformed follow-up drops alone and never hides its report (newCount still counts it).
  const thread = value.followUps === undefined ? [] : Array.isArray(value.followUps)
    ? value.followUps.map(followUpOf).filter((followUp): followUp is OwnerFollowUp => followUp !== null) : null;
  const latestAtMs = value.latestAtMs === undefined ? Math.max(value.createdAtMs, (value.answeredAtMs as number | null) ?? 0) : value.latestAtMs;
  if (!thread || !whole(latestAtMs)) return null;
  const details = value.details === null || !validFeedbackDetails(value.details) ? null : value.details as FeedbackDetails;
  return { id: value.id, category: value.category, text: value.text, details, status: value.status as FeedbackStatus, createdAtMs: value.createdAtMs,
    gladiatorName: value.gladiatorName as string | null, answer: value.answer as string | null, answeredAtMs: value.answeredAtMs as number | null,
    answeredVia: answeredViaOf(value.answeredVia), suggestion: suggestion as string | null, suggestedAtMs: suggestedAtMs as number | null,
    followUps: thread, latestAtMs };
}

/** 2.0.9: whether the item waits for the team: New, or written back on (it lists under New with the gold border). */
export const waitsForTeam = (item: Pick<OwnerFeedbackItem, 'status'>): boolean => item.status === 'new' || item.status === 'escalated';
/** Mark read is offered on a New item only; an escalated one stays as it is until it is answered. */
export const canMarkRead = (item: Pick<OwnerFeedbackItem, 'status'>): boolean => item.status === 'new';
/** The number of the item's latest follow-up (0 without one). */
const followUpNumber = (item: Pick<OwnerFeedbackItem, 'followUps'>): number => Math.max(0, ...item.followUps.map(followUp => followUp.n));
/** Whose item it is, with the follow-up it waits on: "gladiator <name> · follow-up 1 of 3". */
export function ownerWho(item: Pick<OwnerFeedbackItem, 'status' | 'gladiatorName' | 'followUps'>): string {
  const who = item.gladiatorName !== null ? `gladiator ${item.gladiatorName}` : 'No gladiator';
  const n = followUpNumber(item);
  return item.status === 'escalated' && n > 0 ? `${who} · follow-up ${n} of ${FEEDBACK.followUps}` : who;
}
/** Under the answer to a follow-up: how many more times the player can write back after it. */
export function answerAgainHelp(item: Pick<OwnerFeedbackItem, 'gladiatorName' | 'followUps'>): string {
  const who = item.gladiatorName ?? 'This player';
  const left = FEEDBACK.followUps - followUpNumber(item);
  return left > 0 ? `${who} can write back ${left} more ${left === 1 ? 'time' : 'times'}.` : `${who} cannot write back again.`;
}

/** The feedback with that status (or all), newest first, and how many are new in all. */
export async function listFeedback(filter: FeedbackFilter): Promise<{ ok: true; items: OwnerFeedbackItem[]; newCount: number } | Refusal> {
  const answer = await invokeGameInfo({ tab: 'feedback', action: 'list', filter });
  if (!answer.ok) return answer;
  const { items, newCount } = answer.data;
  if (!Array.isArray(items) || !whole(newCount)) return { ok: false, code: 'unavailable' };
  return { ok: true, items: items.map(feedbackItemOf).filter((item): item is OwnerFeedbackItem => item !== null), newCount };
}

/** New becomes Read (Read and Answered stay). */
export async function markFeedbackRead(id: number): Promise<{ ok: true } | Refusal> {
  const answer = await invokeGameInfo({ tab: 'feedback', action: 'mark-read', id });
  return answer.ok ? { ok: true } : answer;
}

/**
 * The one answer: the player gets it as a message and the item is Answered (a second answer is `conflict`). `suggestion` when the text
 * is Claude's suggestion, as shown or edited, naming the time of the suggestion the owner saw (recorded as an approved suggestion;
 * `conflict` if the item no longer holds that suggestion: Claude replaced it, or it was answered).
 */
export async function answerFeedback(id: number, text: string, suggestion?: { suggestedAtMs: number }): Promise<{ ok: true } | Refusal> {
  const answer = await invokeGameInfo({ tab: 'feedback', action: 'answer', id, text, ...(suggestion ? { fromSuggestion: true, suggestedAtMs: suggestion.suggestedAtMs } : {}) });
  return answer.ok ? { ok: true } : answer;
}
