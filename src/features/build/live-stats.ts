// Plan a build's live Before / After rows (2.0.4 part 2; Avi approved the mockup). Pure: Before is the active build, After the draft;
// every figure goes through the same `cardStats` the character card uses, so a row says what a fight uses.
import type { OwnerState } from '@contracts/reads';
import { isRulesV3 } from '@domain/rules';
import { deriveStats, preserveStamina } from '@domain/stats';
import type { BuildInput, Rules } from '@domain/types';
import { buildOf, cardRules, cardSnapshot, cardStats, ownBuild, type CardStats } from '../character/profile-card';
import type { PublicBuild } from '../../lib/api/reads';

export type LiveStatKey = 'health' | 'arenaHealth' | 'damage' | 'arenaDamage' | 'speed' | 'arenaSpeed' | 'armor' | 'arenaArmor' | 'aim'
  | 'critical' | 'criticalDamage' | 'maxStamina' | 'staminaAfter' | 'load' | 'efficiency';
export type LiveStatRow = { key: LiveStatKey; label: string; before: string; after: string; change: 'better' | 'worse' | 'same'; arrow: 'up' | 'down' | null };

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

export function liveStatRows(owner: OwnerState, draft: BuildInput, rules: Rules): LiveStatRow[] | null {
  const card = cardRules(rules);
  const beforeBuild = ownBuild(owner), afterBuild = draftBuild(owner, draft);
  const before = cardStats(owner.currentBuild.classId, beforeBuild, rules), after = cardStats(draft.classId, afterBuild, rules);
  if (!before || !after) return null;
  const staminaMax = (classId: BuildInput['classId'], build: PublicBuild) => deriveStats(cardSnapshot(classId, build, card), card).maxStamina;
  const maxBefore = staminaMax(owner.currentBuild.classId, beforeBuild), maxAfter = staminaMax(draft.classId, afterBuild);
  const v3 = isRulesV3(card);
  const sec = (a: number, b: number): [string, string] => { const [x, y] = pairText(a / 1000, b / 1000, 2); return [`${x} s`, `${y} s`]; };
  const plain = (places: number) => (a: number, b: number) => pairText(a, b, places);
  const armorText = (a: number, b: number): [string, string] => pairText(a, b, 2).map(text => (Number(text) === 0 ? 'None' : text)) as [string, string];
  const arenaArmor = (a: CardStats) => `${round(a.arenaArmor, 2)} · ${a.arenaBlocks}%`;
  const specs: (Spec | null)[] = [
    { key: 'health', label: 'Health', before: before.health, after: after.health, text: whole },
    v3 ? { key: 'arenaHealth', label: 'Arena health', before: before.arenaHealth, after: after.arenaHealth, text: whole } : null,
    { key: 'damage', label: 'Damage', before: before.hit, after: after.hit, text: plain(2) },
    v3 ? { key: 'arenaDamage', label: 'Arena damage', before: before.arenaHit, after: after.arenaHit, text: plain(2) } : null,
    { key: 'speed', label: 'Attack speed', before: before.intervalMs, after: after.intervalMs, lowerIsBetter: true, text: sec },
    v3 ? { key: 'arenaSpeed', label: 'Arena speed', before: before.arenaIntervalMs, after: after.arenaIntervalMs, lowerIsBetter: true, text: sec } : null,
    { key: 'armor', label: 'Armor', before: before.armor, after: after.armor, text: armorText },
    v3 ? { key: 'arenaArmor', label: 'Arena armor', before: before.arenaArmor, after: after.arenaArmor, text: () => [arenaArmor(before), arenaArmor(after)] } : null,
    v3 ? { key: 'aim', label: 'Aim · Arena', before: before.aim ?? 0, after: after.aim ?? 0, text: (a, b) => {
      const [x, y] = pairText(a * 100, b * 100, 2);
      return [before.aim === null ? 'None' : `+${x}%`, after.aim === null ? 'None' : `+${y}%`];
    } } : null,
    { key: 'critical', label: 'Critical chance', before: before.critical, after: after.critical, text: (a, b) => pairText(a * 100, b * 100, 1).map(t => `${t}%`) as [string, string] },
    v3 ? { key: 'criticalDamage', label: 'Critical damage', before: before.criticalDamage, after: after.criticalDamage,
      text: (a, b) => pairText((a - 1) * 100, (b - 1) * 100, 1).map(t => `+${t}%`) as [string, string] } : null,
    { key: 'maxStamina', label: 'Max stamina', before: maxBefore, after: maxAfter, text: whole },
    { key: 'staminaAfter', label: 'Stamina after', before: preserveStamina(owner.stamina.current, maxBefore), after: preserveStamina(owner.stamina.current, maxAfter), text: whole },
    // Better is more room left under the carrying capacity.
    { key: 'load', label: 'Load', before: before.capacity - before.load, after: after.capacity - after.load,
      text: () => [`${round(before.load, 2)} / ${round(before.capacity, 2)}`, `${round(after.load, 2)} / ${round(after.capacity, 2)}`] },
    { key: 'efficiency', label: 'Efficiency', before: before.efficiency, after: after.efficiency, text: (a, b) => whole(a * 100, b * 100).map(t => `${t}%`) as [string, string] },
  ];
  return specs.filter((spec): spec is Spec => spec !== null).map(spec => {
    const [beforeText, afterText] = spec.text(spec.before, spec.after);
    const move = spec.after - spec.before;
    const arrow = move > 0 ? 'up' : move < 0 ? 'down' : null;
    const change = move === 0 ? 'same' : (move < 0) === Boolean(spec.lowerIsBetter) ? 'better' : 'worse';
    return { key: spec.key, label: spec.label, before: beforeText, after: afterText, change, arrow };
  });
}
