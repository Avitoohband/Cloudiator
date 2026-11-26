import type { DeepDepth, NewExpeditionId } from '../contracts/commands.ts';
import { freezeDomain } from './types.ts';

type SoloTripId = NewExpeditionId | `deep-${DeepDepth}`;
type EncounterNumbers = { maxHp: number; armor: number };

/** Retained pve-v1 encounter numbers by route and ordinal. The catalog keeps the original recipe for unstamped trips. */
export const PVE_SOLO_TUNING: Readonly<Partial<Record<SoloTripId, readonly EncounterNumbers[]>>> = freezeDomain({
  'slatewater-ford': [{ maxHp: 194, armor: 4 }, { maxHp: 224, armor: 2 }, { maxHp: 243, armor: 2.8 }],
  'deep-15': [{ maxHp: 227, armor: 0.3 }, { maxHp: 309, armor: 3.5 }, { maxHp: 264, armor: 2.1 }, { maxHp: 411, armor: 3.5 }],
  'deep-20': [{ maxHp: 267, armor: 5 }, { maxHp: 402, armor: 3.5 }, { maxHp: 326, armor: 3.5 }, { maxHp: 519, armor: 4.9 }],
  'deep-25': [{ maxHp: 351, armor: 4.9 }, { maxHp: 497, armor: 4.5 }, { maxHp: 407, armor: 4.9 }, { maxHp: 662, armor: 4.5 }],
  'deep-30': [{ maxHp: 430, armor: 6.3 }, { maxHp: 597, armor: 7.7 }, { maxHp: 508, armor: 6.3 }, { maxHp: 795, armor: 7.7 }],
});
