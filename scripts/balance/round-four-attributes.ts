// Fixed-budget attribute controls for round 4; every other build input stays equal.
import { PARTY_CLASSES, TODAY, measureDuel, simulationFighter, type Candidate, type Weapon } from './proposal.ts';
import { LIVE_WEAPONS } from './round-three.ts';
import { pointsAt, wilson, type Attrs } from './sims.ts';

export type FocusAttribute = 'strength' | 'agility' | 'vitality';
const KEYS = ['strength', 'agility', 'vitality', 'endurance', 'precision'] as const;

export function focusedPoints(total: number, attribute: FocusAttribute, share: number): Attrs {
  if (!Number.isSafeInteger(total) || total < 0 || !Number.isFinite(share) || share < 0 || share > 1) {
    throw new RangeError('Use a nonnegative integer budget and a share between zero and one');
  }
  const focused = Math.floor(total * share), remainder = total - focused;
  const others = KEYS.filter(key => key !== attribute);
  const result = { strength: 0, agility: 0, vitality: 0, endurance: 0, precision: 0 };
  result[attribute] = focused;
  others.forEach((key, index) => { result[key] = Math.floor(remainder / 4) + (index < remainder % 4 ? 1 : 0); });
  return result;
}

export function attributeSweep(candidate: Candidate, fights = 2000) {
  return ([1, 5, 10] as const).flatMap(level => LIVE_WEAPONS.flatMap((weapon: Weapon) => PARTY_CLASSES.flatMap(classId =>
    (['strength', 'agility', 'vitality'] as const).flatMap(attribute => [0.4, 0.6].map(share => {
      const allocations = focusedPoints(pointsAt(level), attribute, share);
      const id = `${attribute}-${share * 100}-${weapon}-${classId}-L${level}`;
      const measurements = [TODAY, candidate].map(version => measureDuel(id, level, version,
        simulationFighter(level, version, { weapon, classId, allocations }),
        simulationFighter(level, version, { weapon, classId }), fights, 'r4-attributes'));
      const [today, proposed] = measurements;
      const oldBounds = wilson(today.wins, fights, 2.25), newBounds = wilson(proposed.wins, fights, 2.25);
      return { id, level, weapon, classId, attribute, share, allocations, today, proposed,
        delta: proposed.winRate - today.winRate, low95: newBounds[0] - oldBounds[1], high95: newBounds[1] - oldBounds[0],
        target: attribute === 'strength' ? 'loss at most 15 percentage points' : 'diagnostic' };
    })))));
}
