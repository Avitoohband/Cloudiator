import { TITLES_V1 } from '@domain/titles';
import type { Achievements } from '../../lib/api/reads';

export const capital = (word: string) => word.charAt(0).toUpperCase() + word.slice(1);
export function showoffTitles(ids: readonly string[], worn: unknown) {
  const known = TITLES_V1.filter(title => ids.includes(title.id));
  return [...known.filter(title => title.id === worn), ...known.filter(title => title.id !== worn)];
}
export function achievementRows(value: Achievements | null): [string, string][] {
  // 2.0: the counter counts Arena evenings won (most of an evening's bouts), as the Arena titles do; before 2.0 an evening was one bout.
  return [['Arena evenings won', value ? String(value.arenaWins) : '—'], ['Best tournament', value?.bestTournament === 1 ? '1st' : value?.bestTournament === 2 ? '2nd' : '—'],
    ['Dungeon clears', value ? String(value.dungeonClears) : '—'], ['Expeditions won', value ? String(value.expeditionsWon) : '—']];
}
export const looksText = (banner: 'arena' | null) => banner === 'arena' ? 'Looks: Arena banner. Skins and dyes will show here too.' : null;
