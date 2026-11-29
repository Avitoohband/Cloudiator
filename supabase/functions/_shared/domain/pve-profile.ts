import { catalogItem } from './catalog.ts';
import { freezeDomain, type BuildSnapshot, type DeepReadonly } from './types.ts';

export const PVE_VERSION = 'pve-v1';
export const PVE_ABILITIES = freezeDomain({
  tank: ['stand-firm', 'shield-line'],
  summoner: ['call-ember-spirit', 'call-frost-spirit'],
  buffer: ['rally', 'ward'],
  ranger: ['longshot', 'split-shot'],
} as const);
export type PveRoleId = keyof typeof PVE_ABILITIES;
export type PveAbilityId = (typeof PVE_ABILITIES)[PveRoleId][number];
export type PveRoleLevel = 1 | 2 | 3 | 4 | 5;
export type PveRole = Readonly<{ id: PveRoleId; level: PveRoleLevel; ability: PveAbilityId }>;
export type PveSnapshot = DeepReadonly<{ version: typeof PVE_VERSION; role: PveRole | null;
  build?: BuildSnapshot; gearFallback?: true }>;

export const PVE_ELEMENTS = Object.freeze(['ember', 'frost', 'storm'] as const);
export type PveElementId = (typeof PVE_ELEMENTS)[number];
export type ElementAttack = Readonly<{ element: PveElementId; basisPoints: number }>;
export type ElementProfile = DeepReadonly<{ attack?: ElementAttack; resistances?: Partial<Record<PveElementId, number>> }>;

export function isPveRole(value: unknown): value is PveRole {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).length !== 3) return false;
  const role = value as PveRole;
  if (!Object.hasOwn(PVE_ABILITIES, role.id) || ![1, 2, 3, 4, 5].includes(role.level)) return false;
  const abilities = PVE_ABILITIES[role.id];
  return role.ability === abilities[0] || (role.level >= 3 && role.ability === abilities[1]);
}

/** Additive profile support for the retained PvE-capable versions. Earlier recipes have no extension. */
export function isPveVersion(value: unknown, rulesVersion: string): value is typeof PVE_VERSION {
  return value === PVE_VERSION && (rulesVersion === 'v3' || rulesVersion === 'v4');
}

export function effectivePveBuild(profile: PveSnapshot, worn: BuildSnapshot, level: number): BuildSnapshot {
  if (!profile || !isPveVersion(profile.version, worn.rulesVersion) || Object.keys(profile).some(key =>
    key !== 'version' && key !== 'role' && key !== 'build' && key !== 'gearFallback')
    || (profile.role !== null && (level < 3 || !isPveRole(profile.role)))
    || (profile.gearFallback !== undefined && profile.gearFallback !== true)
    || (profile.role === null && (profile.build !== undefined || profile.gearFallback !== undefined))
    || (profile.build !== undefined && profile.gearFallback)) throw new RangeError('Invalid PvE snapshot');
  const alternate = profile.build;
  if (alternate === undefined) return worn;
  if (!alternate || alternate.rulesVersion !== worn.rulesVersion || alternate.classId !== worn.classId
    || !alternate.allocations || Object.keys(worn.allocations).length !== Object.keys(alternate.allocations).length
    || (Object.keys(worn.allocations) as (keyof BuildSnapshot['allocations'])[]).some(key =>
      worn.allocations[key] !== alternate.allocations[key])) throw new RangeError('PvE build changes shared attributes');
  return alternate;
}

const ATTACK_SHARE = 2500;
const RESISTANCE_CAP = 3500;
const WEAKNESS = -1500;
const attack = (element: PveElementId, basisPoints = ATTACK_SHARE): ElementAttack => ({ element, basisPoints });
const weaponElements: Readonly<Record<string, PveElementId>> = Object.freeze({ bow: 'ember', axe: 'frost', spear: 'storm' });
const armorElements: Readonly<Record<string, readonly [PveElementId, number]>> = freezeDomain({
  'round-shield': ['storm', 1000], 'leather-hood': ['frost', 500], 'iron-helmet': ['ember', 1000],
  'light-armor': ['storm', 1000], 'heavy-armor': ['frost', 1500], 'light-boots': ['ember', 500], 'heavy-boots': ['storm', 500],
} as const);

/** Fixed normal-gear properties deliberately ignore tier, rarity, forge level and other shared item math. */
export function gearElementProfile(catalogId: string, origin: string, catalogVersion?: string): ElementProfile | undefined {
  const item = catalogVersion === undefined ? catalogItem('v1', catalogId) ?? catalogItem('v2', catalogId)
    : catalogItem(catalogVersion, catalogId);
  if (!item || origin === 'renown' || item.renownPrice !== null) return undefined;
  const template = item.arenaTemplate ?? item.templateId;
  if (Object.hasOwn(weaponElements, template)) return { attack: attack(weaponElements[template]) };
  if (Object.hasOwn(armorElements, template)) {
    const [element, value] = armorElements[template];
    return { resistances: { [element]: value } };
  }
  return undefined;
}

export function buildElementProfile(build: BuildSnapshot): ElementProfile | undefined {
  const weapon = build.equipment.weapon;
  const elementalAttack = weapon ? gearElementProfile(weapon.catalogId, weapon.origin, weapon.catalogVersion)?.attack : undefined;
  const resistances: Partial<Record<PveElementId, number>> = {};
  for (const [slot, item] of Object.entries(build.equipment)) {
    if (slot === 'weapon' || !item) continue;
    const tags = gearElementProfile(item.catalogId, item.origin, item.catalogVersion)?.resistances;
    for (const element of PVE_ELEMENTS) if (tags?.[element]) {
      resistances[element] = Math.min(RESISTANCE_CAP, (resistances[element] ?? 0) + tags[element]);
    }
  }
  const hasResistance = Object.keys(resistances).length > 0;
  return elementalAttack || hasResistance
    ? { ...(elementalAttack ? { attack: elementalAttack } : {}), ...(hasResistance ? { resistances } : {}) }
    : undefined;
}

export function hasPveBow(build: BuildSnapshot): boolean {
  const weapon = build.equipment.weapon;
  const item = weapon && catalogItem(weapon.catalogVersion, weapon.catalogId);
  return (item?.arenaTemplate ?? item?.templateId) === 'bow';
}

const archer = { attack: attack('ember') };
const frostTroll = { attack: attack('frost'), resistances: { frost: 2500, ember: WEAKNESS } };
const trollHallRoomShare = 500;
const trollHallBossShare = 100;
const trollHallFrostTroll = { ...frostTroll, attack: attack('frost', trollHallRoomShare) };
const mountainPassFrostTroll = { attack: attack('frost', 1500), resistances: { frost: 0, ember: WEAKNESS } };
const expeditionElements: Readonly<Record<string, ElementProfile>> = freezeDomain({ 'outpost:2': archer, 'mountain:2': mountainPassFrostTroll });
type DungeonTuning = Readonly<{ helperIntervalBasisPoints?: number; bossHealthReduction?: number }>;
const dungeonTuning: Readonly<Record<string, Readonly<Partial<Record<number, DungeonTuning>>>>> = freezeDomain({
  'troll-hall': { 2: { helperIntervalBasisPoints: 10_250 }, 3: { bossHealthReduction: 6 } },
});
const trollHallV4Trio: DungeonTuning = freezeDomain({ bossHealthReduction: 10 });

/** Entry roster only. A fighter falling during a run cannot change the stored encounter. */
export function pveDungeonTuning(id: string, humans: number, rulesVersion: string): DungeonTuning | undefined {
  if (rulesVersion === 'v4' && id === 'troll-hall' && humans === 3) return trollHallV4Trio;
  return Object.hasOwn(dungeonTuning, id) ? dungeonTuning[id][humans] : undefined;
}

/** Stable catalog encounter coordinates distinguish enemies sharing an art key. Positions are one-based. */
const dungeonElements: Readonly<Record<string, ElementProfile>> = freezeDomain({
  'raider-stronghold:2:3': archer, 'raider-stronghold:3:3': archer,
  'raider-stronghold:4:1': { attack: attack('ember', 100), resistances: { ember: 2500, storm: WEAKNESS } },
  'troll-hall:2:2': trollHallFrostTroll, 'troll-hall:2:3': trollHallFrostTroll,
  'troll-hall:3:1': trollHallFrostTroll, 'troll-hall:3:2': trollHallFrostTroll,
  'troll-hall:3:3': { attack: attack('storm', trollHallRoomShare), resistances: { storm: 2500 } },
  'troll-hall:4:1': { attack: attack('storm', trollHallBossShare), resistances: { ember: 2500, frost: WEAKNESS } },
});

export function expeditionElementProfile(id: string, encounter: number): ElementProfile | undefined {
  return expeditionElements[`${id}:${encounter}`];
}

export function dungeonElementProfile(id: string, fight: number, enemy: number): ElementProfile | undefined {
  return dungeonElements[`${id}:${fight}:${enemy}`];
}

export function isElementProfile(value: unknown): value is ElementProfile {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).some(key => key !== 'attack' && key !== 'resistances')) return false;
  const { attack: hit, resistances } = value as ElementProfile;
  if (hit !== undefined && (!hit || Object.keys(hit).length !== 2 || !PVE_ELEMENTS.includes(hit.element)
    || !Number.isSafeInteger(hit.basisPoints) || hit.basisPoints < 1 || hit.basisPoints > 10_000)) return false;
  return resistances === undefined || (!!resistances && typeof resistances === 'object' && !Array.isArray(resistances)
    && Object.entries(resistances).every(([id, bp]) => PVE_ELEMENTS.includes(id as PveElementId)
      && Number.isSafeInteger(bp) && (bp === WEAKNESS || (bp >= 0 && bp <= RESISTANCE_CAP))));
}
