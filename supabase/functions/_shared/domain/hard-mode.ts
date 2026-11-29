import type { DeepDepth, DungeonId, DungeonMode, DungeonSiteId, NewDungeonId } from '../contracts/commands.ts';
import type { ItemRarity } from '../contracts/events.ts';
import { isNewDungeonId } from './catalog-v2.ts';
import { freezeDomain } from './types.ts';

type DeepBossRage = Readonly<{
  afterMs: number; everyMs: number; damageStep: number; intervalStep: number; maxSteps: number;
}>;
export type HardBossPressure = Readonly<{ health: number; interval: number; damage?: number; rage?: DeepBossRage }>;
export type HardBossAction = Readonly<{ quickerAfterHalf?: number; sweepEvery?: number; ashvaultTriggerPercent?: number;
  deepBoostEvery?: number; rage?: DeepBossRage }>;

const lateStrike = (afterMs: number): DeepBossRage => ({
  afterMs, everyMs: 1000, damageStep: 1.25, intervalStep: 0, maxSteps: 1,
});

export const HARD_DEEP_PRESSURE: Readonly<Record<DeepDepth, HardBossPressure>> = freezeDomain({
  15: { health: .50, interval: .80, damage: 2.50, rage: lateStrike(9000) },
  20: { health: .50, interval: .80, damage: 3, rage: lateStrike(11000) },
  25: { health: .50, interval: .80, damage: 3, rage: lateStrike(10000) },
  30: { health: .50, interval: .80, damage: 2.60, rage: lateStrike(8000) },
});

const legacyPressure: Readonly<Record<DungeonId, HardBossPressure>> = freezeDomain({
  'wolf-den': { health: 1, interval: 1 },
  'raider-stronghold': { health: 1, interval: 1 },
  'troll-hall': { health: 1.06, interval: 1 },
});

const upperPressure: Readonly<Record<NewDungeonId, Record<DungeonMode, readonly HardBossPressure[]>>> = freezeDomain({
  'siltgate-cistern': {
    standard: [{ health: .80, interval: .92, damage: 1.65 }, { health: 1, interval: .75, damage: 1.50 }, { health: 1, interval: .80, damage: 1.85 }],
    challenge: [{ health: 1, interval: .80, damage: 1.85 }, { health: 1, interval: .78, damage: 2.02 }],
  },
  'ashvault-foundry': {
    standard: [{ health: 1, interval: .88, damage: 1.12 }, { health: 1.10, interval: .88 }, { health: 1.10, interval: .86, damage: 1.14 }],
    challenge: [{ health: .80, interval: .92, damage: 1.65 }, { health: .80, interval: .92, damage: 1.65 }],
  },
  'skychain-bastion': {
    standard: [{ health: .86, interval: 1, damage: 1.12 }, { health: .86, interval: 1, damage: 1.12 }, { health: .86, interval: 1, damage: 1.12 }],
    challenge: [{ health: .90, interval: 1, damage: 1.22 }, { health: .86, interval: 1, damage: 1.19 }],
  },
});

export function hardDungeonPressure(site: DungeonSiteId, mode: DungeonMode, humans: number): HardBossPressure {
  return isNewDungeonId(site) ? upperPressure[site][mode][humans - (mode === 'challenge' ? 2 : 1)] : legacyPressure[site];
}

export const HARD_DEEP_ACTION: HardBossAction = Object.freeze({ deepBoostEvery: 3 });
const quicker: HardBossAction = Object.freeze({ quickerAfterHalf: .85 });
const sweep: HardBossAction = Object.freeze({ sweepEvery: 3 });
const hardDungeonActions: Readonly<Record<DungeonSiteId, HardBossAction>> = Object.freeze({
  'wolf-den': quicker,
  'raider-stronghold': quicker,
  'troll-hall': quicker,
  'siltgate-cistern': sweep,
  'ashvault-foundry': Object.freeze({ ashvaultTriggerPercent: 60 }),
  'skychain-bastion': sweep,
});

export function hardDungeonAction(site: DungeonSiteId): HardBossAction {
  return hardDungeonActions[site];
}

/** Same draw, pool and item selection. The top slice of Common rolls becomes Rare. */
export function bossGearRarity(roll: number, rarity: Readonly<Record<ItemRarity, number>>, lift = 0): ItemRarity {
  if (roll < rarity.common) return roll >= rarity.common - lift ? 'rare' : 'common';
  return roll < 1 - rarity.rare ? 'uncommon' : 'rare';
}

export const HARD_RARITY_LIFT = .10;
