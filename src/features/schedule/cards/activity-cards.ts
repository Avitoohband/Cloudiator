// 2.0.4 part 3, the schedule's picture cards (spec Decisions 6, 8 and 9): one card per activity, with its facts, words, foes in
// order and the reward box. Pure. Every number comes from the shared domain's exports (the catalogs, RAIDS, the economy accessors,
// the rules) or from the pinned tables in card-tables.ts, never from numbers written here. The cards exist under rules v4, where
// the activity picker shows.
import type { ActivityChoice, DeepDepth, DungeonSiteId, ExpeditionId, LegacyExpeditionId } from '@contracts/commands';
import type { RotationSlotChoice } from '@contracts/rotations';
import { CATALOG_V1 } from '@domain/catalog-v1';
import { CATALOG_V2, DEEP_DEPTHS, isNewDungeonId, PVE_EXPEDITIONS, PVE_TEMPLATES } from '@domain/catalog-v2';
import { dungeonReward, expeditionReward, maximumProgressionLevel } from '@domain/economy';
import { RAIDS } from '@domain/raids';
import { isRulesV4 } from '@domain/rules';
import type { DungeonMonster, Rules, RulesV4 } from '@domain/types';
import { trainingRoom } from '../training-cap';
import { CARD_TEXT } from './card-text';
import { LEGACY_TRIP_FOES, RAID_CHESTS, RAID_FOES } from './card-tables';

export type CardKey = 'training' | 'rest' | 'arena' | 'deep' | 'cinder-aerie' | 'ironwake-redoubt' | ExpeditionId | DungeonSiteId;
/** Camp, Bookings, Expeditions, Dungeons. */
export type CardGroup = 'camp' | 'special' | 'trip' | 'dungeon';
/** `key` is the id the game uses for the foe (a creature, dungeon foe or raid foe id): the card sheet's portrait key. */
export type CardFoe = { key: string; name: string; boss: boolean };
export type ActivityCard = { key: CardKey; name: string; group: CardGroup; kind: string; level: number; stamina: number; team: string; text: string;
  foes: readonly CardFoe[]; partyFoes: readonly CardFoe[] };
export type CardMode = { hard: boolean; challenge: boolean; depth: DeepDepth };
export type CardRewards = { terms: string; gold: number; xp: number; salvage: number; gear: { chance: number; tier: number; bound: boolean; boss: boolean } | null;
  reducedAbove: number | null; reduced: boolean; noGearAbove: number | null; xpCapped: boolean; examples: readonly string[]; outcome: readonly string[] };

/** The Deep's depths, shallowest first; the shallowest is the level it opens at. */
const DEPTHS = Object.keys(DEEP_DEPTHS).map(Number) as DeepDepth[];
const CAMP = ['training', 'rest', 'arena'] as const;
type CampKey = typeof CAMP[number];
const isCamp = (key: CardKey): key is CampKey => (CAMP as readonly string[]).includes(key);
const isTrip = (key: CardKey): key is ExpeditionId => Object.hasOwn(CATALOG_V2.expeditions, key);
const isDungeon = (key: CardKey): key is DungeonSiteId => Object.hasOwn(CATALOG_V2.dungeons, key);
const isLegacyTrip = (key: ExpeditionId): key is LegacyExpeditionId => Object.hasOwn(LEGACY_TRIP_FOES, key);
/** The creature id the game gives an upper expedition's fighter (expedition.ts `expeditionTrip`). */
const creatureOf = (name: string) => name.toLowerCase().replaceAll(' ', '-');

function v4(rules: Rules): RulesV4 {
  if (!isRulesV4(rules)) throw new RangeError('Activity cards need rules v4');
  return rules;
}

function tripFoes(id: ExpeditionId): readonly CardFoe[] {
  if (isLegacyTrip(id)) return LEGACY_TRIP_FOES[id];
  const { names } = PVE_EXPEDITIONS[id];
  return names.map((name, index) => ({ key: creatureOf(name), name, boss: index === names.length - 1 }));
}

/** Each distinct room foe in order of first appearance, then the boss. */
function dungeonFoes(dungeon: { rooms: readonly (readonly DungeonMonster[])[]; major: DungeonMonster }): readonly CardFoe[] {
  const foes: CardFoe[] = [];
  for (const monster of dungeon.rooms.flat()) {
    if (!foes.some(foe => foe.name === monster.name)) foes.push({ key: monster.creature, name: monster.name, boss: false });
  }
  return [...foes, { key: dungeon.major.creature, name: dungeon.major.name, boss: true }];
}

const deepFoes = (depth: DeepDepth): readonly CardFoe[] =>
  DEEP_DEPTHS[depth].enemies.map((monster, index, all) => ({ key: monster.creature, name: monster.name, boss: index === all.length - 1 }));

const built = new WeakMap<RulesV4, readonly ActivityCard[]>();

/** The nineteen activities in display order: Camp, Bookings, Expeditions, Dungeons. */
export function activityCards(rules: Rules): readonly ActivityCard[] {
  const active = v4(rules);
  const cached = built.get(active);
  if (cached) return cached;
  const stamina = active.activityStamina;
  const card = (key: CardKey, name: string, group: CardGroup, kind: string, level: number, cost: number, team: string,
    foes: readonly CardFoe[] = [], partyFoes: readonly CardFoe[] = []): ActivityCard =>
    ({ key, name, group, kind, level, stamina: cost, team, text: CARD_TEXT[key], foes, partyFoes });
  const aerie = RAIDS['cinder-aerie'], ironwake = RAIDS['ironwake-redoubt'];
  const cards = Object.freeze([
    card('training', 'Training', 'camp', 'Practice yard', 1, stamina.training, 'Solo'),
    card('rest', 'Rest', 'camp', 'Camp', 1, stamina.rest, 'Solo'),
    card('arena', 'Arena', 'camp', 'Arena', 1, stamina.arena, 'Solo'),
    card('deep', 'The Deep', 'special', 'Solo delve', DEPTHS[0], stamina.deep, 'Solo', deepFoes(DEPTHS[0])),
    card('cinder-aerie', aerie.name, 'special', 'Party only', aerie.level, aerie.stamina, 'Party of 2–3', RAID_FOES['cinder-aerie'].solo),
    card('ironwake-redoubt', ironwake.name, 'special', 'Raids', ironwake.level, ironwake.stamina, 'Solo or party',
      RAID_FOES['ironwake-redoubt'].solo, RAID_FOES['ironwake-redoubt'].partyOnly),
    ...(Object.keys(CATALOG_V2.expeditions) as ExpeditionId[]).map(id => {
      const site = CATALOG_V2.expeditions[id];
      return card(id, site.name, 'trip', 'Expedition', site.requiredLevel, stamina.expedition, 'Solo', tripFoes(id));
    }),
    ...(Object.keys(CATALOG_V2.dungeons) as DungeonSiteId[]).map(id => {
      const site = CATALOG_V2.dungeons[id];
      return card(id, site.name, 'dungeon', 'Dungeon', site.requiredLevel, stamina.dungeon, 'Party · Auto-fill', dungeonFoes(site));
    }),
  ]);
  built.set(active, cards);
  return cards;
}

export function cardByKey(rules: Rules, key: CardKey): ActivityCard {
  const found = activityCards(rules).find(card => card.key === key);
  if (!found) throw new RangeError(`Unknown activity card: ${key}`);
  return found;
}

/** The foes the card shows: the chosen depth's for the Deep. */
export function cardFoes(card: ActivityCard, depth: DeepDepth): readonly CardFoe[] {
  return card.key === 'deep' ? deepFoes(depth) : card.foes;
}

/** The team fact: a level 17 to 27 dungeon on Party challenge needs two players. */
export function cardTeam(card: ActivityCard, mode: Pick<CardMode, 'challenge'>): string {
  return mode.challenge && isNewDungeonId(card.key) ? 'Party · 2+ players' : card.team;
}

const NOTHING = { gold: 0, xp: 0, salvage: 0, gear: null, reducedAbove: null, reduced: false, noGearAbove: null, xpCapped: false,
  examples: [], outcome: [] } as const satisfies Omit<CardRewards, 'terms'>;
const count = (value: number) => value.toLocaleString('en-US');

/** Two catalog items of a gear tier: the first two templates from tier 15 (`PVE_TEMPLATES`), the first two Common shop pieces below. */
function examples(tier: number): readonly string[] {
  if (Object.hasOwn(PVE_TEMPLATES, tier)) {
    return PVE_TEMPLATES[tier as keyof typeof PVE_TEMPLATES].slice(0, 2).map(slug => `${slug}:${tier}:common`);
  }
  return Object.values(CATALOG_V1.items).filter(item => item.tier === tier && item.rarity === 'common' && item.renownPrice === null)
    .slice(0, 2).map(item => item.id);
}

/**
 * The reward box of a card for a player of `level` with the card's modes: trips pay on victory, dungeons and the Deep for a full
 * clear (three rooms and the boss), raids their weekly chest. Over a dungeon's full-rewards level gold and XP are cut as
 * `planDungeonRun` cuts them, the upper sites' gear chance is cut by the same factor and the level 3 to 12 dungeons give no gear.
 * Training, Rest and Arena give outcome lines instead. Gear is Bound from tier 15.
 */
export function cardRewards(card: ActivityCard, input: { mode: CardMode; level: number; earnedAttributePoints: number; restMaximum: number | null },
  rules: Rules): CardRewards {
  const active = v4(rules);
  const { mode, level } = input;
  const paid = (terms: string, pay: { xp: number; gold: number; salvage: number; tier: number; chance: number | null; boss: boolean },
    cut: Pick<CardRewards, 'reducedAbove' | 'reduced' | 'noGearAbove'> = { reducedAbove: null, reduced: false, noGearAbove: null }): CardRewards => {
    const gear = pay.chance === null ? null : { chance: pay.chance, tier: pay.tier, bound: pay.tier >= 15, boss: pay.boss };
    return { terms, gold: pay.gold, xp: pay.xp, salvage: pay.salvage, gear, ...cut,
      xpCapped: pay.xp > 0 && level === maximumProgressionLevel(active), examples: gear ? examples(gear.tier) : [], outcome: [] };
  };
  const key = card.key;
  if (isCamp(key)) {
    if (key === 'training') {
      const room = trainingRoom({ level, earnedAttributePoints: input.earnedAttributePoints }, active);
      return { ...NOTHING, terms: 'When Training runs below the cap',
        outcome: [room ? `+1 attribute point · Limit ${count(room.cap)} at level ${level}` : '+1 attribute point', 'No items, gold or XP.'] };
    }
    if (key === 'rest') {
      const maximum = input.restMaximum;
      return { ...NOTHING, terms: 'At the end of the slot', outcome: [maximum === null ? 'Full stamina' : `Full stamina · ${count(maximum)} / ${count(maximum)}`, 'No items, gold or XP.'] };
    }
    const { humanWinRenown, humanLossRenown } = active.arenaEvening;
    return { ...NOTHING, terms: 'Regular Arena', outcome: [`${humanWinRenown} renown per win · ${humanLossRenown} per loss vs. players`, 'No items, gold or XP.'] };
  }
  if (key === 'cinder-aerie' || key === 'ironwake-redoubt') {
    const chest = RAID_CHESTS[key];
    const chance = mode.challenge && chest.challengeChance !== undefined ? chest.challengeChance : chest.chance;
    return paid('Weekly chest', { xp: chest.xp, gold: chest.money, salvage: chest.salvage, tier: chest.tier, chance, boss: true });
  }
  if (key === 'deep') {
    const { enemies, room, boss } = DEEP_DEPTHS[mode.depth];
    const rooms = enemies.length - 1;
    return paid('Full clear', { xp: rooms * room.xp + boss.xp, gold: rooms * room.money + boss.money, salvage: boss.salvageQuantity,
      tier: mode.depth, chance: boss.gearChance, boss: true });
  }
  if (isTrip(key)) {
    const reward = expeditionReward(active, key);
    return paid('On victory', { xp: reward.xp, gold: reward.money, salvage: reward.salvageQuantity, tier: reward.gearTier,
      chance: reward.gearChance, boss: false });
  }
  if (!isDungeon(key)) throw new RangeError(`Unknown activity card: ${key}`);
  const site = CATALOG_V2.dungeons[key];
  const upper = isNewDungeonId(key);
  const reward = dungeonReward(active, key, upper && mode.challenge ? 'challenge' : 'standard');
  const rooms = site.rooms.length;
  const reducedAbove = site.fullRewardsMaxLevel;
  const reduced = reducedAbove !== null && level > reducedAbove;
  const factor = reduced ? active.dungeon.overLevelFactor : 1;
  const total = (room: number, boss: number) => Math.floor(factor * (rooms * room + boss));
  return paid('Full clear', {
    xp: total(reward.room.xp, reward.major.xp), gold: total(reward.room.money, reward.major.money), salvage: reward.chest.salvageQuantity,
    tier: reward.chest.gearTier, chance: reduced && !upper ? null : factor * reward.chest.gearChance, boss: true,
  }, { reducedAbove, reduced, noGearAbove: upper ? null : reducedAbove });
}

/** The card sheet's picture key: the Deep shows its depth. */
export function pictureKey(card: ActivityCard, depth: DeepDepth): string {
  return card.key === 'deep' ? `deep-${depth}` : card.key;
}

/** The depth a Deep tile shows: the depth already chosen, otherwise the deepest the player's level allows (15 below that). */
export function deepTileDepth(level: number, chosen: DeepDepth | null): DeepDepth {
  return chosen ?? [...DEPTHS].reverse().find(depth => depth <= level) ?? DEPTHS[0];
}

/** The card a saved or planned choice shows. */
export function choiceCard(choice: RotationSlotChoice): CardKey {
  switch (choice.kind) {
    case 'expedition': return choice.expeditionId;
    case 'dungeon': return choice.dungeonId;
    case 'deep': return 'deep';
    case 'raid': return choice.content;
    default: return choice.kind;
  }
}

/**
 * The schedule choice a card applies with its modes: Hard for any dungeon, Party challenge for the level 17 to 27 dungeons only.
 * Null for the Deep and both raids, which are bookings made by their own panels.
 */
export function cardChoice(card: ActivityCard, mode: CardMode): ActivityChoice | null {
  const key = card.key;
  if (isCamp(key)) return { kind: key };
  if (isTrip(key)) return { kind: 'expedition', expeditionId: key };
  if (isDungeon(key)) {
    return { kind: 'dungeon', dungeonId: key, ...(mode.challenge && isNewDungeonId(key) ? { dungeonMode: 'challenge' as const } : {}),
      ...(mode.hard ? { difficulty: 'hard' as const } : {}) };
  }
  return null;
}
