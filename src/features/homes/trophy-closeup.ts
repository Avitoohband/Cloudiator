import type { HomePlacement, HomeTier, HomeTrophyId } from '@contracts/homes';
import type { EarnedTitle } from '@contracts/reads';
import { HOME_TROPHY_IDS } from '@domain/homes';
import { HOME_ROOM_NAMES } from './home-text';

export type CloseUpItem = { trophyId: HomeTrophyId; spot: number | null };

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const;
const pad = (value: number) => String(value).padStart(2, '0');

/** The trophies the close-up steps through: the room and a visit, the placed ones in spot order; the Trophies tab, every earned one in id order. */
export function closeUpList(from: 'room' | 'trophies' | 'guest',
  home: { placements: readonly HomePlacement[]; earnedTrophyIds?: readonly HomeTrophyId[] }): CloseUpItem[] {
  if (from !== 'trophies') return [...home.placements].sort((a, b) => a.spot - b.spot).map(({ trophyId, spot }) => ({ trophyId, spot }));
  const earned = new Set(home.earnedTrophyIds ?? []);
  return HOME_TROPHY_IDS.filter(id => earned.has(id)).map(id => ({ trophyId: id, spot: home.placements.find(entry => entry.trophyId === id)?.spot ?? null }));
}

/** The date lines under a trophy: only a result or history title says one (UTC), and a visitor passes no titles. */
export function trophyDate(trophyId: HomeTrophyId, titles: readonly EarnedTitle[] | undefined): string[] {
  const title = titles?.find(entry => entry.id === trophyId);
  if (!title || (title.source !== 'result' && title.source !== 'history')) return [];
  const at = new Date(title.earnedAtMs);
  const day = `${at.getUTCDate()} ${MONTHS[at.getUTCMonth()]} ${at.getUTCFullYear()}`;
  return title.source === 'result' ? [`Earned ${day} · ${pad(at.getUTCHours())}:${pad(at.getUTCMinutes())} UTC`]
    : [`Recorded from your history · ${day}`, 'Original win date unavailable.'];
}

export function positionLine(item: CloseUpItem, tier: HomeTier): string {
  return item.spot === null ? 'In storage' : `${HOME_ROOM_NAMES[tier]} · Spot ${item.spot}`;
}

export function stepIndex(index: number, length: number, delta: -1 | 1): number {
  return (index + delta + length) % length;
}
