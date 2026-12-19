// 2.0.4 part 3 (design Decision 7): where a raid card's buttons lead, for every plan's picker. The Cinder Aerie's Choose party opens
// `RaidSchedule` on its Dungeon tab and Save Prince Tavin on the quest tab; Ironwake's Choose solo opens the solo panel and its Choose
// party the Raids list (where the party is chosen); a booked raid's View booking opens the booking's schedule.
import type { RaidTab } from '../raids/RaidSchedule';
import type { PickerApply } from './cards/ActivityPicker';

export type RaidPanel = 'list' | 'solo' | 'schedule';
export type RaidRoute = { tab: RaidTab; panel: RaidPanel };

export function raidRoute({ card, kind }: Pick<PickerApply, 'card' | 'kind'>): RaidRoute | null {
  if (card.key === 'cinder-aerie') {
    if (kind === 'choose-party') return { tab: 'dungeon', panel: 'list' };
    if (kind === 'save-tavin') return { tab: 'quest', panel: 'list' };
    if (kind === 'view-booking') return { tab: 'dungeon', panel: 'schedule' };
  }
  if (card.key === 'ironwake-redoubt') {
    if (kind === 'choose-solo') return { tab: 'raids', panel: 'solo' };
    if (kind === 'choose-party') return { tab: 'raids', panel: 'list' };
    if (kind === 'view-booking') return { tab: 'raids', panel: 'schedule' };
  }
  return null;
}
