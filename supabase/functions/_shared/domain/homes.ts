export const HOME_TROPHY_IDS = ['wanderer', 'bloodied', 'den-breaker', 'warlords-end', 'kingslayer', 'finalist', 'victor', 'aerie-rescuer'] as const;
export type HomeTrophyId = typeof HOME_TROPHY_IDS[number];
export type HomeTier = 0 | 1 | 2 | 3;
export type BuiltHomeTier = Exclude<HomeTier, 0>;
export type HomePlacement = { spot: number; trophyId: HomeTrophyId };
export type HomeTrophyEdit = { action: 'put-away'; spot: number } |
  { action: 'place' | 'move' | 'swap'; spot: number; trophyId: HomeTrophyId };

export function isHomeTrophyId(value: unknown): value is HomeTrophyId {
  return typeof value === 'string' && (HOME_TROPHY_IDS as readonly string[]).includes(value);
}

export function homeSpotCount(tier: HomeTier): number {
  return tier * 2;
}

export function homePlacementAction(placements: readonly HomePlacement[], spot: number, trophyId: HomeTrophyId): HomeTrophyEdit | null {
  const target = placements.find(placement => placement.spot === spot);
  if (target?.trophyId === trophyId) return null;
  const source = placements.find(placement => placement.trophyId === trophyId);
  return { action: source ? (target ? 'swap' : 'move') : 'place', spot, trophyId };
}
