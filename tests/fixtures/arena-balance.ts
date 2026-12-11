import { validateBuild } from '../../supabase/functions/_shared/domain/build.ts';
import { CATALOG_V1 } from '../../supabase/functions/_shared/domain/catalog-v1.ts';
import { RULES_V4 } from '../../supabase/functions/_shared/domain/rules-v4.ts';
import type { Attributes, BuildSnapshot, ClassId, Stance } from '../../supabase/functions/_shared/domain/types.ts';

// Patch 2.0.3 (idea 198, docs/superpowers/specs/2026-12-11-arena-class-balance-design.md): in the Arena only, armor counts half,
// health is 175 + 5.25 per Vitality and the Duelist deals 30% more damage. The kits and point splits are the balance
// simulation's (logs/arena-balance-20261211/arena-class-balance.mts): class-typical gear, the creation dialog's suggested shares.
const KEYS = ['strength', 'agility', 'vitality', 'endurance', 'precision'] as const;
const SUGGESTED: Record<ClassId, Attributes> = {
  berserker: { strength: 5, agility: 1, vitality: 2, endurance: 1, precision: 1 },
  guardian: { strength: 2, agility: 0, vitality: 5, endurance: 2, precision: 1 },
  duelist: { strength: 2, agility: 4, vitality: 0, endurance: 0, precision: 4 },
};
const TYPICAL: Record<ClassId, { weapon: string | null; shield: boolean; armor: readonly string[]; stance: Stance }> = {
  guardian: { weapon: 'sword', shield: true, armor: ['iron-helmet', 'heavy-armor', 'heavy-boots'], stance: 'defensive' },
  berserker: { weapon: 'axe', shield: true, armor: ['iron-helmet', 'light-armor', 'light-boots'], stance: 'offensive' },
  duelist: { weapon: 'bow', shield: false, armor: ['leather-hood', 'light-armor', 'light-boots'], stance: 'balanced' },
};
export const CLASSES = Object.keys(TYPICAL) as ClassId[];
export const LEVELS = [10, 20, 30];

function split(points: number, shares: Attributes): Attributes {
  const total = KEYS.reduce((sum, key) => sum + shares[key], 0);
  const parts = KEYS.map((key, order) => ({ key, order, share: shares[key], whole: Math.floor(points * shares[key] / total),
    rest: (points * shares[key]) % total }));
  const out = Object.fromEntries(parts.map(part => [part.key, part.whole])) as Attributes;
  const left = points - parts.reduce((sum, part) => sum + part.whole, 0);
  [...parts].sort((a, b) => b.rest - a.rest || b.share - a.share || a.order - b.order).slice(0, left).forEach(part => { out[part.key]++; });
  return out;
}
const pointsAt = (level: number) => level >= RULES_V4.progressionPolicy.levelCap ? RULES_V4.progressionPolicy.basePointsCap : 10 + 4 * level;
function item(template: string, owner: string) {
  const id = `${template}:10:common`;
  const entry = CATALOG_V1.items[id];
  if (!entry) throw new Error(id);
  return { id: `${owner}-${id}`, ownerId: owner, catalogId: id, catalogVersion: 'v1', tier: 10, rarity: entry.rarity,
    stats: structuredClone(entry.stats), quantity: 1, origin: 'shop', binding: entry.binding, reservation: null };
}
/** A valid v4 build: the class's typical kit (or none), the suggested split of the level's points. */
export function build(classId: ClassId, level: number, gear = true): BuildSnapshot {
  const kit = TYPICAL[classId];
  const owner = `${classId}-${level}`;
  const pieces = gear ? { weapon: kit.weapon ? item(kit.weapon, owner) : null, offHand: kit.shield ? item('round-shield', owner) : null,
    head: item(kit.armor[0], owner), body: item(kit.armor[1], owner), feet: item(kit.armor[2], owner) }
    : { weapon: null, offHand: null, head: null, body: null, feet: null };
  const owned = Object.values(pieces).filter(Boolean);
  const equipment = Object.fromEntries(Object.entries(pieces).map(([slot, piece]) => [slot, piece?.id ?? null]));
  const points = pointsAt(level);
  const result = validateBuild({ classId, stance: kit.stance, allocation: split(points, SUGGESTED[classId]), equipment } as never,
    owned as never, points, level, RULES_V4);
  if (!result.ok) throw new Error(`invalid build ${classId} ${level}: ${result.reason}`);
  return result.snapshot;
}
