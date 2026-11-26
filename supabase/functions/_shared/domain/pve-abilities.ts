import type { BattleAbility } from '../contracts/events.ts';
import type { SkirmishUnit } from './party-combat.ts';
import type { PveAbilityId } from './pve-profile.ts';

type WeaponCast = 'longshot' | 'split-shot';
type SpiritAbility = 'call-ember-spirit' | 'call-frost-spirit';
type TimedEffect = { caster: number; startedAt: number; until: number };
type Shield = TimedEffect & { allies: Set<number> };
type Spirit = { caster: number; ability: SpiritAbility; next: number; strikesLeft: number };
type ActionCast = WeaponCast | SpiritAbility;
type Protection = { caster: number; ability: 'stand-firm' | 'shield-line' | 'ward'; basisPoints: number };
type Announce = (event: Omit<BattleAbility, 'kind' | 'sequence' | 'elapsedMs'>) => void;

const COOLDOWN_MS = 7000;
const SUPPORT_MS = 4000;
const BOLSTER_MS = 2500;
const SPIRIT_INTERVAL_MS = 1000;
export const RALLY_FACTOR = 1.15;
export const SPIRIT_FACTOR = 0.55;
export const WEAPON_CAST_FACTORS = { longshot: [1.35], 'split-shot': [0.75, 0.55] } as const;

const live = <T extends TimedEffect>(effect: T | undefined, now: number): effect is T => effect !== undefined && effect.until > now;

/** Per-fight effects only. Cooldowns, effects, and spirit actions are never carried to another room. */
export class PveAbilities {
  private readonly turns: number[];
  private readonly readyAt: number[];
  private readonly taunts: (TimedEffect | undefined)[];
  private readonly rally: (TimedEffect | undefined)[];
  private readonly ward: (TimedEffect | undefined)[];
  private readonly spirits: (Spirit | undefined)[];
  private shield: Shield | undefined;

  constructor(private readonly units: readonly SkirmishUnit[]) {
    this.turns = units.map(() => 0);
    this.readyAt = units.map(() => 0);
    this.taunts = units.map(() => undefined);
    this.rally = units.map(() => undefined);
    this.ward = units.map(() => undefined);
    this.spirits = units.map(() => undefined);
  }

  nextStrike(): number {
    return Math.min(...this.spirits.map(effect => effect?.next ?? Infinity));
  }

  begin(now: number, standing: readonly number[], opponents: number, next: readonly number[], announce: Announce): Map<number, ActionCast> {
    const actions = new Map<number, ActionCast>();
    const scheduled = standing.filter(caster => this.units[caster].pveRole && next[caster] === now)
      .sort((left, right) => this.units[left].seat! - this.units[right].seat! || left - right);
    for (const caster of scheduled) {
      const unit = this.units[caster];
      const ability = unit.pveRole!.ability;
      if (++this.turns[caster] < 2 || this.readyAt[caster] > now) continue;
      if ((ability === 'longshot' || ability === 'split-shot') && (!unit.hasBow || (ability === 'split-shot' && opponents < 2))) continue;
      this.readyAt[caster] = now + COOLDOWN_MS;
      // Ranged cast records name the target, which is chosen inside the existing action loop.
      if (ability === 'longshot' || ability === 'split-shot') {
        actions.set(caster, ability);
        continue;
      }
      announce({ casterId: unit.id, ability });
      if (ability === 'call-ember-spirit' || ability === 'call-frost-spirit') {
        this.spirits[caster] = { caster, ability, next: now + SPIRIT_INTERVAL_MS, strikesLeft: 2 };
        actions.set(caster, ability);
        continue;
      }
      const effect = { caster, startedAt: now, until: now + (ability === 'stand-firm' ? BOLSTER_MS : SUPPORT_MS) };
      switch (ability) {
        case 'stand-firm': this.taunts[caster] = effect; break;
        case 'shield-line': this.shield = { ...effect, allies: new Set(standing) }; break;
        case 'rally': for (const ally of standing) this.rally[ally] = effect; break;
        case 'ward': for (const ally of standing) this.ward[ally] = effect; break;
      }
    }
    return actions;
  }

  taunted(now: number, standing: readonly number[]): number | undefined {
    let chosen: number | undefined;
    for (const caster of standing) {
      const effect = this.taunts[caster];
      if (!live(effect, now)) continue;
      if (chosen === undefined || effect.startedAt < this.taunts[chosen]!.startedAt
        || (effect.startedAt === this.taunts[chosen]!.startedAt && this.units[caster].seat! < this.units[chosen].seat!)) {
        chosen = caster;
      }
    }
    return chosen;
  }

  rallySource(now: number, caster: number): string | undefined {
    const effect = this.rally[caster];
    this.rally[caster] = undefined;
    return live(effect, now) ? this.units[effect.caster].id : undefined;
  }

  consumeShield(now: number): Shield | undefined {
    const effect = this.shield;
    this.shield = undefined;
    return live(effect, now) ? effect : undefined;
  }

  protect(now: number, target: number, shield: Shield | undefined): Protection | undefined {
    const ward = this.ward[target];
    this.ward[target] = undefined;
    if (shield?.allies.has(target)) return { ability: 'shield-line', caster: shield.caster, basisPoints: 3000 };
    if (live(ward, now)) return { ability: 'ward', caster: ward.caster, basisPoints: 2500 };
    return live(this.taunts[target], now) ? { ability: 'stand-firm', caster: target, basisPoints: 2000 } : undefined;
  }

  spiritsAt(now: number, standing: readonly number[]): Spirit[] {
    const due: Spirit[] = [];
    for (const [caster, effect] of this.spirits.entries()) {
      if (effect?.next !== now) continue;
      if (standing.includes(caster)) due.push(effect);
      this.spirits[caster] = effect.strikesLeft === 2 && standing.includes(caster)
        ? { ...effect, next: now + SPIRIT_INTERVAL_MS, strikesLeft: 1 } : undefined;
    }
    return due;
  }
}

export function isSpiritAbility(ability: PveAbilityId | undefined): ability is SpiritAbility {
  return ability === 'call-ember-spirit' || ability === 'call-frost-spirit';
}
