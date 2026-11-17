// Calibration only: independent miss/normal/critical damage distributions on the engine's attack clocks.
// Final proposal evidence still uses 2,000 seeded fights per matchup. Probability tails below 1e-14 are truncated.
import type { FighterSnapshot } from '../../supabase/functions/_shared/domain/types.ts';
import { attackProfile, type AttackProfile, type CombatPolicy } from './proposal-combat.ts';

const cdfCache = new Map<string, Float64Array>();
function advance(alive: Float64Array, profile: AttackProfile) {
  const next = new Float64Array(alive.length);
  const normal = profile.hit * (1 - profile.critical), critical = profile.hit * profile.critical;
  for (let hp = 1; hp < alive.length; hp++) {
    const p = alive[hp];
    if (!p) continue;
    next[hp] += p * (1 - profile.hit);
    if (hp > profile.normalDamage) next[hp - profile.normalDamage] += p * normal;
    if (hp > profile.criticalDamage) next[hp - profile.criticalDamage] += p * critical;
  }
  return next;
}
function killCdf(profile: AttackProfile, hp: number, count: number) {
  const key = JSON.stringify([profile.hit, profile.critical, profile.normalDamage, profile.criticalDamage, hp, count]);
  const cached = cdfCache.get(key);
  if (cached) return cached;
  const cdf = new Float64Array(count + 1);
  let alive = new Float64Array(hp + 1); alive[hp] = 1;
  for (let k = 1; k <= count; k++) {
    alive = advance(alive, profile);
    let survival = 0;
    for (const p of alive) survival += p;
    cdf[k] = Math.max(0, Math.min(1, 1 - survival));
    if (survival < 1e-14) { cdf.fill(1, k); break; }
  }
  if (cdfCache.size >= 16000) cdfCache.clear();
  cdfCache.set(key, cdf);
  return cdf;
}

export function expectedDuel(fighters: readonly [FighterSnapshot, FighterSnapshot], policy: CombatPolicy) {
  const limit = policy.rules.combat.maximumDurationMs;
  if (fighters.some(f => !Number.isInteger(f.maxHealth) || f.maxHealth < 1 || f.maxHealth > 10000
    || !Number.isInteger(f.attackIntervalMs) || f.attackIntervalMs < policy.rules.combat.minimumIntervalMs)) {
    throw new RangeError('Screen bounded, valid integer-health fighters');
  }
  const profiles = fighters.map((fighter, side) => attackProfile(fighter, fighters[1 - side], policy));
  const maxK = Math.floor(limit / policy.rules.combat.minimumIntervalMs);
  const cdfs = profiles.map((profile, side) => killCdf(profile, fighters[1 - side].maxHealth, maxK));
  const counts = fighters.map(fighter => Math.floor(limit / fighter.attackIntervalMs));
  let wins = 0;
  const attacks: [number, number] = [0, 0];
  for (const side of [0, 1] as const) for (let k = 1; k <= counts[side]; k++) {
    const time = k * fighters[side].attackIntervalMs, other = 1 - side;
    const before = Math.floor((time - 1) / fighters[other].attackIntervalMs);
    attacks[side] += (1 - cdfs[side][k - 1]) * (1 - cdfs[other][before]);
    if (side === 0) {
      const kill = Math.max(0, cdfs[0][k] - cdfs[0][k - 1]);
      const atSameTime = time % fighters[1].attackIntervalMs === 0;
      const survival = atSameTime ? 1 - (cdfs[1][before] + cdfs[1][before + 1]) / 2 : 1 - cdfs[1][before];
      wins += kill * survival;
    }
  }
  const timeoutProbability = (1 - cdfs[0][counts[0]]) * (1 - cdfs[1][counts[1]]);
  if (timeoutProbability > 1e-14) {
    const alive = profiles.map((profile, side) => {
      let p = new Float64Array(fighters[1 - side].maxHealth + 1); p[p.length - 1] = 1;
      for (let k = 0; k < counts[side]; k++) p = advance(p, profile);
      return p;
    });
    const prefix = new Float64Array(alive[0].length);
    for (let hp = 1; hp < prefix.length; hp++) prefix[hp] = prefix[hp - 1] + alive[0][hp];
    for (let hp = 1; hp < alive[1].length; hp++) {
      const product = hp * fighters[1].maxHealth, denominator = fighters[0].maxHealth;
      const strict = Math.floor((product - 1) / denominator);
      const equal = product % denominator === 0 ? product / denominator : 0;
      wins += alive[1][hp] * (prefix[strict] + (equal ? alive[0][equal] / 2 : 0));
    }
  }
  return { winRate: Math.max(0, Math.min(1, wins)), attacks, timeoutProbability };
}
