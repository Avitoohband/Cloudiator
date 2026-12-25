// Plan a build's live Before / After rows (2.0.4 part 2; Avi approved the mockup). Pure: Before is the active build, After the draft;
// every figure goes through the same `cardStats` the character card uses, so a row says what a fight uses.
import type { OwnerState } from '@contracts/reads';
import { isRulesV3 } from '@domain/rules';
import { deriveStats, preserveStamina } from '@domain/stats';
import type { Attributes } from '@contracts/commands';
import type { BuildInput, Rules } from '@domain/types';
import { ATTRIBUTE_KEYS } from '../character/creation-points';
import { buildOf, cardRules, cardSnapshot, cardStats, decimals, morePercent, ownBuild, seconds, share, type CardStats } from '../character/profile-card';
import { onePointMore, tipsFor, type StatTip, type TipKey } from '../character/stat-breakdown';
import type { PublicBuild } from '../../lib/api/reads';

export type LiveStatKey = 'health' | 'arenaHealth' | 'damage' | 'arenaDamage' | 'speed' | 'arenaSpeed' | 'armor' | 'arenaArmor' | 'aim'
  | 'critical' | 'criticalDamage' | 'maxStamina' | 'staminaAfter' | 'load' | 'efficiency';
export type LiveStatRow = { key: LiveStatKey; label: string; before: string; after: string; change: 'better' | 'worse' | 'same'; arrow: 'up' | 'down' | null;
  /** What explains the After figure: the draft's breakdown (`statTips`). */
  tip?: StatTip | null };

/** The draft (stance, points and worn item ids) in the public shape the card reads. */
export const draftBuild = (owner: OwnerState, draft: Pick<BuildInput, 'stance' | 'allocation' | 'equipment'>): PublicBuild =>
  buildOf(owner, { stance: draft.stance, allocations: draft.allocation, equipment: draft.equipment });

const round = (value: number, places: number) => String(Math.round(value * 10 ** places) / 10 ** places);

/** Both numbers with at most `places` decimals, adding up to two more places until they read differently (never trailing zeros). */
export function pairText(before: number, after: number, places: number): [string, string] {
  for (let extra = 0; extra <= 2; extra++) {
    const a = round(before, places + extra), b = round(after, places + extra);
    if (a !== b || extra === 2) return [a, b];
  }
  return [round(before, places), round(after, places)];
}

type Spec = { key: LiveStatKey; label: string; before: number; after: number; lowerIsBetter?: boolean; text: (before: number, after: number) => [string, string] };

const whole = (a: number, b: number): [string, string] => [round(a, 0), round(b, 0)];

/**
 * Both figures as the card writes them (2.0.9: the tooltip's total is the same text). Where that rounding would read alike for two different
 * numbers, each also gets its exact value in brackets, as the tooltip's total writes it ("4% (3.95%)").
 */
const asCard = (shown: (value: number) => string, exact: (value: number) => string) => (a: number, b: number): [string, string] => {
  const short: [string, string] = [shown(a), shown(b)];
  if (short[0] !== short[1] || a === b) return short;
  const long = (value: number) => (exact(value) === shown(value) ? shown(value) : `${shown(value)} (${exact(value)})`);
  return [long(a), long(b)];
};

/** Which breakdown explains each row. */
const LIVE_TIP_KEYS: Record<LiveStatKey, TipKey> = { health: 'health', arenaHealth: 'health', damage: 'damage', arenaDamage: 'damage', speed: 'interval',
  arenaSpeed: 'interval', armor: 'armor', arenaArmor: 'armor', aim: 'aim', critical: 'critical', criticalDamage: 'criticalDamage',
  maxStamina: 'stamina', staminaAfter: 'stamina', load: 'load', efficiency: 'load' };

/** The Stamina after row's tip also says its own figure: the stamina breakdown is of the maximum. */
const staminaAfterTip = (tip: StatTip, after: string): StatTip => ({ ...tip, groups: [...tip.groups,
  { title: 'What it changes now', rows: [{ label: 'Stamina after: what you have now, up to the maximum', value: after }], total: null }] });

/** The Aim row's tip with no weapon aim says that figure too: the aim breakdown has no Arena group then. */
const noAimTip = (tip: StatTip, after: string): StatTip => (tip.groups.some(group => group.title === 'Arena and tournaments') ? tip : { ...tip,
  groups: [...tip.groups, { title: 'Arena and tournaments', rows: [{ label: 'Your weapon adds no aim', value: after }], total: null }] });

/** A row's tooltip, with the row's own figure added where the breakdown is of another one. */
function rowTip(tips: Record<TipKey, StatTip> | null, key: LiveStatKey, after: string): StatTip | null {
  const tip = tips?.[LIVE_TIP_KEYS[key]];
  if (!tip) return null;
  if (key === 'staminaAfter') return staminaAfterTip(tip, after);
  return key === 'aim' ? noAimTip(tip, after) : tip;
}

export function liveStatRows(owner: OwnerState, draft: BuildInput, rules: Rules): LiveStatRow[] | null {
  const card = cardRules(rules);
  const beforeBuild = ownBuild(owner), afterBuild = draftBuild(owner, draft);
  const before = cardStats(owner.currentBuild.classId, beforeBuild, rules), after = cardStats(draft.classId, afterBuild, rules);
  if (!before || !after) return null;
  const staminaMax = (classId: BuildInput['classId'], build: PublicBuild) => deriveStats(cardSnapshot(classId, build, card), card).maxStamina;
  const maxBefore = staminaMax(owner.currentBuild.classId, beforeBuild), maxAfter = staminaMax(draft.classId, afterBuild);
  const v3 = isRulesV3(card);
  // The Arena rows go where the card hides its Arena part (the projection refused either build).
  const arena = v3 && before.arenaShown && after.arenaShown;
  const speed = asCard(ms => `${seconds(ms)} s`, ms => `${round(ms / 1000, 3)} s`);
  const armor = (value: number) => (value > 0 ? decimals(value, 1) : 'None');
  const armorText = asCard(armor, value => (value > 0 ? round(value, 2) : 'None'));
  const arenaArmor = (): [string, string] => {
    const [a, b] = armorText(before.arenaArmor, after.arenaArmor);
    const text = (figure: string, stats: CardStats) => (stats.arenaArmor > 0 ? `${figure} · ${stats.arenaBlocks}%` : figure);
    return [text(a, before), text(b, after)];
  };
  const aim = (stats: CardStats) => (stats.aim === null ? 'None' : `+${share(stats.aim)}`);
  const specs: (Spec | null)[] = [
    { key: 'health', label: 'Health', before: before.health, after: after.health, text: whole },
    arena ? { key: 'arenaHealth', label: 'Arena health', before: before.arenaHealth, after: after.arenaHealth, text: whole } : null,
    { key: 'damage', label: 'Damage', before: before.hit, after: after.hit, text: whole },
    arena ? { key: 'arenaDamage', label: 'Arena damage', before: before.arenaHit, after: after.arenaHit, text: whole } : null,
    { key: 'speed', label: 'Attack speed', before: before.intervalMs, after: after.intervalMs, lowerIsBetter: true, text: speed },
    arena ? { key: 'arenaSpeed', label: 'Arena speed', before: before.arenaIntervalMs, after: after.arenaIntervalMs, lowerIsBetter: true, text: speed } : null,
    { key: 'armor', label: 'Armor', before: before.armor, after: after.armor, text: armorText },
    arena ? { key: 'arenaArmor', label: 'Arena armor', before: before.arenaArmor, after: after.arenaArmor, text: arenaArmor } : null,
    arena ? { key: 'aim', label: 'Aim · Arena', before: before.aim ?? 0, after: after.aim ?? 0, text: () => [aim(before), aim(after)] } : null,
    { key: 'critical', label: 'Critical chance', before: before.critical, after: after.critical,
      text: asCard(value => `${Math.round(value * 100)}%`, value => `${round(value * 100, 2)}%`) },
    v3 ? { key: 'criticalDamage', label: 'Critical damage', before: before.criticalDamage, after: after.criticalDamage,
      text: asCard(value => `+${morePercent(value)}`, value => `+${round((value - 1) * 100, 2)}%`) } : null,
    { key: 'maxStamina', label: 'Max stamina', before: maxBefore, after: maxAfter, text: whole },
    { key: 'staminaAfter', label: 'Stamina after', before: preserveStamina(owner.stamina.current, maxBefore), after: preserveStamina(owner.stamina.current, maxAfter), text: whole },
    // Better is more room left under the carrying capacity.
    { key: 'load', label: 'Load', before: before.capacity - before.load, after: after.capacity - after.load,
      text: () => [`${round(before.load, 2)} / ${round(before.capacity, 2)}`, `${round(after.load, 2)} / ${round(after.capacity, 2)}`] },
    { key: 'efficiency', label: 'Efficiency', before: before.efficiency, after: after.efficiency, text: (a, b) => whole(a * 100, b * 100).map(t => `${t}%`) as [string, string] },
  ];
  const tips = tipsFor(draft.classId, afterBuild, rules, true);
  return specs.filter((spec): spec is Spec => spec !== null).map(spec => {
    const [beforeText, afterText] = spec.text(spec.before, spec.after);
    const move = spec.after - spec.before;
    const arrow = move > 0 ? 'up' : move < 0 ? 'down' : null;
    const change = move === 0 ? 'same' : (move < 0) === Boolean(spec.lowerIsBetter) ? 'better' : 'worse';
    return { key: spec.key, label: spec.label, before: beforeText, after: afterText, change, arrow, tip: rowTip(tips, spec.key, afterText) };
  });
}

/** Each attribute's tooltip for the draft, its last group what one more point would change; null when the rules refuse the draft. */
export function planAttributeTips(owner: OwnerState, draft: BuildInput, rules: Rules): Record<keyof Attributes, StatTip> | null {
  const build = draftBuild(owner, draft);
  const tips = tipsFor(draft.classId, build, rules, true);
  if (!tips) return null;
  let more: ReturnType<typeof onePointMore>;
  try { more = onePointMore({ classId: draft.classId, build, rules }); } catch { return null; }
  return Object.fromEntries(ATTRIBUTE_KEYS.map(key => [key, { ...tips[key],
    groups: [...tips[key].groups, { title: 'One more point', rows: more[key], total: null }] }])) as Record<keyof Attributes, StatTip>;
}
