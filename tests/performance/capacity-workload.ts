import type { ActivityChoice, DeepDepth, Schedule } from '../../supabase/functions/_shared/contracts/commands.ts';

const REST = { kind: 'rest' } as const;
const ARENA = { kind: 'arena' } as const;
const TRAINING = { kind: 'training' } as const;
const WOLF_DEN = { kind: 'dungeon', dungeonId: 'wolf-den' } as const;
const SKYCHAIN = { kind: 'dungeon', dungeonId: 'skychain-bastion' } as const;
const expedition = (expeditionId: Extract<ActivityChoice, { kind: 'expedition' }>['expeditionId']): ActivityChoice =>
  ({ kind: 'expedition', expeditionId });

export type CapacityCharacter = { level: number; schedule: Schedule; gear?: { weapon: string; body: string }; depth?: DeepDepth };

const slatewater = { weapon: 'slatewater-axe:15:common', body: 'ford-coat:15:common' };
const cohorts: readonly CapacityCharacter[] = [
  { level: 30, schedule: { morning: TRAINING, afternoon: REST, evening: ARENA },
    gear: { weapon: 'sunbreak-blade:30:common', body: 'summit-plate:30:common' } },
  { level: 7, schedule: { morning: REST, afternoon: WOLF_DEN, evening: ARENA } },
  { level: 8, schedule: { morning: REST, afternoon: WOLF_DEN, evening: ARENA } },
  { level: 16, schedule: { morning: expedition('woodland'), afternoon: REST, evening: REST }, gear: slatewater, depth: 15 },
  { level: 1, schedule: { morning: expedition('woodland'), afternoon: REST, evening: ARENA } },
  { level: 6, schedule: { morning: expedition('outpost'), afternoon: REST, evening: ARENA } },
  { level: 12, schedule: { morning: expedition('mountain'), afternoon: REST, evening: REST } },
  { level: 18, schedule: { morning: expedition('slatewater-ford'), afternoon: REST, evening: ARENA }, gear: slatewater },
  { level: 21, schedule: { morning: expedition('cinderstep-pass'), afternoon: REST, evening: REST },
    gear: { weapon: 'cinderstep-axe:20:common', body: 'cinderweave-coat:20:common' } },
  { level: 27, schedule: { morning: expedition('stormglass-ridge'), afternoon: SKYCHAIN, evening: ARENA },
    gear: { weapon: 'stormglass-axe:25:common', body: 'windbreak-coat:25:common' } },
];

export function v4CapacityPlan(players: number) {
  const characters = Array.from({ length: players }, (_, index) => {
    const profile = cohorts[players === 3 && index === 2 ? 3 : index % cohorts.length];
    return index === 0 ? { ...profile, schedule: { ...profile.schedule, morning: REST } } : profile;
  });
  const parties: [number, number][] = [];
  if (players > 3) for (let leader = 1; leader + 1 < players; leader += cohorts.length) parties.push([leader, leader + 1]);
  const deep = characters.flatMap((profile, index) => profile.depth === undefined ? [] : [index]);
  const tournament = characters.flatMap((profile, index) => profile.level === 1 ? [index] : []);
  return { characters, parties, raid: 0, deep, tournament };
}
