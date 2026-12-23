import { TITLE_CATALOG } from '@domain/titles';
import { isPetId, PET_NAMES } from '@domain/pets';
import { isSkinId, SKINS } from '@domain/skins';
import type { Achievements } from '../../lib/api/reads';
import { isSeasonReward, SEASON_REWARDS } from '../../lib/api/season-pass';
import type { ShowoffLooks } from './ShowoffCard';

export const capital = (word: string) => word.charAt(0).toUpperCase() + word.slice(1);
export function showoffTitles(ids: readonly string[], worn: unknown) {
  const known = TITLE_CATALOG.filter(title => ids.includes(title.id));
  return [...known.filter(title => title.id === worn), ...known.filter(title => title.id !== worn)];
}
export function achievementRows(value: Achievements | null): [string, string][] {
  // 2.0: the counter counts Arena evenings won (most of an evening's bouts), as the Arena titles do; before 2.0 an evening was one bout.
  return [['Arena evenings won', value ? String(value.arenaWins) : '—'], ['Best tournament', value?.bestTournament === 1 ? '1st' : value?.bestTournament === 2 ? '2nd' : '—'],
    ['Dungeon clears', value ? String(value.dungeonClears) : '—'], ['Expeditions won', value ? String(value.expeditionsWon) : '—']];
}
export function looksText(looks: ShowoffLooks): string | null {
  const banner = looks.banner === 'arena' ? 'Arena banner' : looks.banner === 'supporter-banner' ? 'Supporter Banner' : looks.banner;
  // 2.0.7: any of the six pets by its name.
  const pet = isPetId(looks.pet) ? PET_NAMES[looks.pet] : looks.pet;
  const names = [banner, pet].filter(Boolean).map(value => isSeasonReward(value) ? SEASON_REWARDS[value].name : value);
  if (isSkinId(looks.skin)) names.push(SKINS[looks.skin].name);
  return names.length ? `Looks: ${names.join(', ')}.` : null;
}
