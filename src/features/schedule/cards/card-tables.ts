// 2.0.4 part 3 (spec Decision 9, design call D2): the card values the shared domain keeps private, copied into the client so no
// file under supabase/ changes. tests/domain/card-tables.test.ts runs the planners (planExpedition, planRaidSegment) and fails if
// a copy drifts; the game's data wins over the mockup.
import type { LegacyExpeditionId } from '@contracts/commands';
import type { RaidContent } from '@contracts/raids';
import type { CardFoe } from './activity-cards';

const foe = (key: string, name: string, boss = false): CardFoe => ({ key, name, boss });

/** The legacy trips' three fights (`CREATURES` in expedition.ts), named as the game names each creature. None is a boss: `planExpedition` runs all three from one identical enemy template. */
export const LEGACY_TRIP_FOES: Readonly<Record<LegacyExpeditionId, readonly CardFoe[]>> = {
  woodland: [foe('dire-wolf', 'Dire wolf'), foe('timber-wolf', 'Timber wolf'), foe('dire-wolf', 'Dire wolf')],
  outpost: [foe('raider', 'Raider'), foe('raider-archer', 'Raider archer'), foe('raider', 'Raider')],
  mountain: [foe('rock-troll', 'Rock troll'), foe('frost-troll', 'Frost troll'), foe('rock-troll', 'Rock troll')],
};

/**
 * The raids' foes in order of appearance (`ironwakeFoes`, `aerieFoes` and the boss in raids.ts), keyed by the game's raid foe
 * ids (the raid art's `raidArt.foes`). `solo` ends with the boss; `partyOnly` is what Ironwake's party run adds.
 */
export const RAID_FOES: {
  'ironwake-redoubt': { solo: readonly CardFoe[]; partyOnly: readonly CardFoe[] };
  'cinder-aerie': { solo: readonly CardFoe[] };
} = {
  'ironwake-redoubt': {
    solo: [foe('gate-sentry', 'Gate sentry'), foe('winch-runner', 'Winch runner'), foe('floodwall-sentry', 'Floodwall sentry'),
      foe('yard-runner', 'Yard runner'), foe('ironwake-keeper', 'Ironwake Keeper', true)],
    partyOnly: [foe('winch-guard', 'Winch guard'), foe('wall-archer', 'Wall archer'), foe('ironwake-captain', 'Ironwake Captain'),
      foe('yard-archer', 'Yard archer')],
  },
  'cinder-aerie': {
    solo: [foe('cinder-runner', 'Cinder runner'), foe('hatch-guard', 'Hatch guard'), foe('ashcaller', 'Ashcaller'), foe('veyr', 'Veyr, the Ashwing', true)],
  },
};

/** A raid clear's weekly chest (inline in `planRaidSegment`): XP, gold, Salvage and the gear tier and chance. */
export const RAID_CHESTS: Readonly<Record<RaidContent, { xp: number; money: number; salvage: number; tier: number; chance: number; challengeChance?: number }>> = {
  'ironwake-redoubt': { xp: 1250, money: 75, salvage: 8, tier: 27, chance: 0.6 },
  'cinder-aerie': { xp: 0, money: 60, salvage: 8, tier: 30, chance: 0.4, challengeChance: 0.55 },
};
