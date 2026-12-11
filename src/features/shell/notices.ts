// Patch 2.0.3 (SQL66, M58, idea 145): the bug and fix notices of the 30-second revision read (`world_revision.notices`). The server sends
// at most 3 live ones, newest first, as {id, kind, text, endsAtMs}; the client trusts none of it: a malformed column or entry is dropped,
// never failing the read. The camp shows the newest one this device has not dismissed and whose end has not passed on the server clock.
// × keeps the notice's id on this device (the 20 newest); the device's storage may be missing, blocked or hold garbage, so every read
// and write is guarded and the page's own memory answers then.

export type LiveNotice = { id: string; kind: 'bug' | 'fixed'; text: string; endsAtMs: number };

export const NOTICES_DISMISSED_KEY = 'cloudiator.notices.dismissed';
const KEEP = 20;
const SHOWN = 3;
const TEXT_MAX = 140;

function noticeOf(value: unknown): LiveNotice | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const { id, kind, text, endsAtMs } = value as Record<string, unknown>;
  if (typeof id !== 'string' || id.length === 0 || id.length > 64) return null;
  if (kind !== 'bug' && kind !== 'fixed') return null;
  if (typeof text !== 'string') return null;
  const trimmed = text.trim();
  const length = [...trimmed].length;
  if (length < 1 || length > TEXT_MAX || /[\r\n]/.test(trimmed)) return null;
  if (typeof endsAtMs !== 'number' || !Number.isSafeInteger(endsAtMs)) return null;
  return { id, kind, text: trimmed, endsAtMs };
}

/** The well-formed notices of a revision read, in its order, at most 3; [] for anything that is not an array. Never throws. */
export function parseLiveNotices(raw: unknown): LiveNotice[] {
  if (!Array.isArray(raw)) return [];
  const notices: LiveNotice[] = [];
  for (const value of raw) {
    const notice = noticeOf(value);
    if (notice) notices.push(notice);
    if (notices.length === SHOWN) break;
  }
  return notices;
}

/** The first notice neither dismissed on this device nor ended at `nowMs` (server time), or null. */
export function noticeToShow(notices: readonly LiveNotice[], dismissed: readonly string[], nowMs: number): LiveNotice | null {
  return notices.find(notice => notice.endsAtMs > nowMs && !dismissed.includes(notice.id)) ?? null;
}

let memory: string[] = [];

function readStored(): string[] {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(NOTICES_DISMISSED_KEY) ?? '[]');
    return Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === 'string' && id.length > 0) : [];
  } catch { return []; }
}

/** The ids of the notices dismissed on this device: what the device stored, then what this page remembers. */
export function readDismissedNotices(): string[] {
  return [...new Set([...readStored(), ...memory])];
}

/** Remembers `id` as dismissed, keeping the 20 newest: in memory first, then stored if the device lets it. Never throws. */
export function dismissNotice(id: string): string[] {
  const ids = [...readDismissedNotices().filter(known => known !== id), id].slice(-KEEP);
  memory = ids;
  try { localStorage.setItem(NOTICES_DISMISSED_KEY, JSON.stringify(ids)); } catch { /* No storage: the page's memory answers. */ }
  return ids;
}

/** Tests only: forgets the page's memory. */
export function resetNoticeMemory(): void {
  memory = [];
}
