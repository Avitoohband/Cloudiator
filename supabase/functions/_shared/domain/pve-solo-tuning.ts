import type { DeepDepth, NewExpeditionId } from '../contracts/commands.ts';
import { freezeDomain, type Attributes } from './types.ts';

type SoloTripId = NewExpeditionId | `deep-${DeepDepth}`;
type EncounterNumbers = { maxHp: number; armor: number; damage?: number; attributes?: Attributes };

/** Retained pve-v1 encounter numbers by route and ordinal. The catalog keeps the original recipe for unstamped trips. */
export const PVE_SOLO_TUNING: Readonly<Partial<Record<SoloTripId, readonly EncounterNumbers[]>>> = freezeDomain({
  'slatewater-ford': [
    { maxHp: 79, armor: 28, damage: 31 },
    { maxHp: 50, armor: 26, damage: 51, attributes: { strength: 14, agility: 134, vitality: 14, endurance: 14, precision: 14 } },
    { maxHp: 94, armor: 26.8, damage: 39 },
  ],
  'deep-15': [{ maxHp: 227, armor: 0.3 }, { maxHp: 309, armor: 3.5 }, { maxHp: 264, armor: 2.1 }, { maxHp: 411, armor: 3.5 }],
  'deep-20': [{ maxHp: 267, armor: 5 }, { maxHp: 402, armor: 3.5 }, { maxHp: 326, armor: 3.5 }, { maxHp: 519, armor: 4.9 }],
  'deep-25': [{ maxHp: 351, armor: 4.9 }, { maxHp: 497, armor: 4.5 }, { maxHp: 407, armor: 4.9 }, { maxHp: 662, armor: 4.5 }],
  'deep-30': [{ maxHp: 430, armor: 6.3 }, { maxHp: 597, armor: 7.7 }, { maxHp: 508, armor: 6.3 }, { maxHp: 795, armor: 7.7 }],
});
