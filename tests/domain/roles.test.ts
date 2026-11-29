import { describe, expect, it } from 'vitest';
import type { PartyBattleLog } from '@contracts/events.ts';
import { simulatePveExpeditionFight, simulateSkirmish, type SkirmishInput, type SkirmishUnit } from '@domain/party-combat.ts';
import { RULES_V3 } from '@domain/rules-v3.ts';
import { RULES_V4 } from '@domain/rules-v4.ts';
import { hiredRolesFor, planDungeonRun, type DungeonRunInput, type DungeonSeat } from '@domain/dungeon.ts';
import type { FighterSnapshot } from '@domain/types.ts';
import { dungeonElementProfile, expeditionElementProfile, gearElementProfile } from '@domain/pve-profile.ts';
import { reducePartyReplay } from '@/game/party-replay';
import { reduceReplay } from '@/game/replay';
import { buildAt } from '../../scripts/balance/verify-v3.ts';

const rules = { ...RULES_V3, combat: { ...RULES_V3.combat, minimumHit: 1, maximumHit: 1,
  minimumCritical: 0, maximumCritical: 0, maximumDurationMs: 10_000 } };

function unit(id: string, side: 0 | 1, fighter: Partial<FighterSnapshot> = {}, extra: Partial<SkirmishUnit> = {}): SkirmishUnit {
  return { id, side, role: side ? 'monster' : 'gladiator', seat: side ? null : 0, name: id, gladiatorId: side ? null : id,
    snapshot: { rulesVersion: 'v3', classId: null, stance: 'balanced', maxHealth: 1000,
      attributes: { strength: 0, agility: 0, vitality: 0, endurance: 0, precision: 0 },
      armor: 0, weaponDamage: 20, baseDamage: 20, attackIntervalMs: 1_000, efficiency: 1,
      equipmentSilhouettes: [], arenaHitBonus: 0, ...fighter }, ...extra };
}

function pve(...units: SkirmishUnit[]) {
  const fight: SkirmishInput = { battleId: 'pve:roles', rulesVersion: 'v3', rules, units, pveVersion: 'pve-v1' };
  return simulateSkirmish(fight, 'pve-roles');
}

const wait = { attackIntervalMs: 20_000 };

function trollHall(humanCount: 1 | 2 | 3, enabled: boolean, retained: typeof RULES_V3 | typeof RULES_V4 = RULES_V3) {
  const classes = ['berserker', 'guardian', 'duelist'] as const;
  const stances = (['defensive', 'defensive', 'balanced'] as const).slice(0, humanCount);
  const humans: DungeonSeat[] = stances.map((stance, index) => ({ kind: 'human', seat: index as 0 | 1 | 2,
    gladiatorId: classes[index], name: classes[index], activityId: `troll-test-${index}`, level: 12,
    build: { ...buildAt(12, classes[index], 'sword', 'medium'), stance, rulesVersion: retained.version },
    ...(enabled ? { pve: { version: 'pve-v1' as const, role: null } } : {}) }));
  const helpers: DungeonSeat[] = hiredRolesFor(stances).map((role, index) => ({ kind: 'hireling', seat: (humanCount + index) as 1 | 2, role }));
  const input: DungeonRunInput = { kind: 'dungeon', runId: 'troll-retune-test', slotIndex: 1, startsAtMs: RULES_V3.clock.slotMs,
    rulesVersion: retained.version, dungeonId: 'troll-hall', seats: [...humans, ...helpers], ...(enabled ? { pveVersion: 'pve-v1' as const } : {}) };
  return planDungeonRun(input, 'roles-dungeon-tuning-regression', retained);
}
const attacksIn = (log: PartyBattleLog) => log.events.filter(event => event.kind === 'attack');

describe('PvE combat profile', () => {
  it('retunes the Raider Warlord without changing Raider scouts or expedition archers', () => {
    const archerAttack = { element: 'ember', basisPoints: 2500 };
    expect(dungeonElementProfile('raider-stronghold', 2, 3)?.attack).toEqual(archerAttack);
    expect(dungeonElementProfile('raider-stronghold', 3, 3)?.attack).toEqual(archerAttack);
    expect(expeditionElementProfile('outpost', 2)?.attack).toEqual(archerAttack);
    expect(dungeonElementProfile('raider-stronghold', 4, 1)).toEqual({
      attack: { element: 'ember', basisPoints: 100 }, resistances: { ember: 2500, storm: -1500 },
    });
  });

  it('retunes Mountain Pass independently of Troll Hall and worn gear', () => {
    expect(dungeonElementProfile('troll-hall', 2, 2)).toEqual({
      attack: { element: 'frost', basisPoints: 500 }, resistances: { frost: 2500, ember: -1500 },
    });
    expect(dungeonElementProfile('troll-hall', 3, 3)?.attack).toEqual({ element: 'storm', basisPoints: 500 });
    expect(dungeonElementProfile('troll-hall', 4, 1)).toEqual({
      attack: { element: 'storm', basisPoints: 100 }, resistances: { ember: 2500, frost: -1500 },
    });
    expect(expeditionElementProfile('mountain', 2)).toEqual({
      attack: { element: 'frost', basisPoints: 1500 }, resistances: { frost: 0, ember: -1500 },
    });
    expect(gearElementProfile('axe:10:common', 'shop')?.attack).toEqual({ element: 'frost', basisPoints: 2500 });
    expect(gearElementProfile('bow:10:common', 'shop')?.attack).toEqual({ element: 'ember', basisPoints: 2500 });
  });

  it('retunes the Troll Hall helper interval and boss health only at their enabled human counts', () => {
    const helperIntervals = (plan: ReturnType<typeof trollHall>) => plan.fights[0].log.participants
      .filter(unit => unit.role === 'hireling').map(unit => unit.attackIntervalMs);
    expect(helperIntervals(trollHall(1, true))).toEqual(helperIntervals(trollHall(1, false)));
    const legacyDuo = trollHall(2, false), tunedDuo = trollHall(2, true);
    expect(helperIntervals(legacyDuo)).toHaveLength(1);
    expect(helperIntervals(tunedDuo)).toEqual(helperIntervals(legacyDuo).map(interval => Math.round(interval * 1.025)));
    expect(tunedDuo.boss).toEqual(legacyDuo.boss);
    const legacyTrio = trollHall(3, false), tunedTrio = trollHall(3, true);
    expect(tunedTrio.boss).toEqual({ ...legacyTrio.boss!, maxHp: legacyTrio.boss!.maxHp - 6 });
  });

  it('gives the v4 player trio the held-selected boss adjustment with the same duo hire interval', () => {
    const normalTrio = trollHall(3, false, RULES_V4);
    expect(trollHall(3, true, RULES_V4).boss).toEqual({ ...normalTrio.boss!, maxHp: normalTrio.boss!.maxHp - 10 });
    const normalDuo = trollHall(2, false, RULES_V4);
    const profiledDuo = trollHall(2, true, RULES_V4);
    expect(profiledDuo.boss).toEqual(normalDuo.boss);
    const hire = (plan: ReturnType<typeof trollHall>) => plan.fights[0].log.participants.find(unit => unit.role === 'hireling');
    expect(hire(profiledDuo)?.attackIntervalMs).toBe(Math.round(hire(normalDuo)!.attackIntervalMs * 1.025));
  });

  it('uses armor on the physical part, resistance on Ember, and rounds after adding both', () => {
    const attacker = unit('a', 0, { baseDamage: 100 }, { elements: { attack: { element: 'ember', basisPoints: 2500 } } });
    const defender = unit('b', 1, { armor: 10, ...wait }, { elements: { resistances: { ember: 2500 } } });
    expect(pve(attacker, defender).events[0]).toMatchObject({ damage: 79, elemental: { element: 'ember', damage: 19 } });
    expect(pve(attacker, { ...defender, elements: { resistances: { ember: -1500 } } }).events[0])
      .toMatchObject({ damage: 89, elemental: { element: 'ember', damage: 29 } });
  });

  it('keeps identical default targeting, HP, timing and random draws for a neutral fight', () => {
    const units = [unit('a', 0), unit('b', 1, { armor: 12 }), unit('c', 1, { baseDamage: 14 })];
    const legacy = simulateSkirmish({ battleId: 'pve:roles', rulesVersion: 'v3', rules, units }, 'pve-roles');
    const { pveVersion, ...projected } = pve(...units);
    expect(pveVersion).toBe('pve-v1');
    expect(JSON.stringify(projected)).toBe(JSON.stringify(legacy));
  });

  it('caps a major hit at 30 percent of each target’s own maximum health', () => {
    const log = pve(unit('a', 0, { maxHealth: 101, ...wait }), unit('major', 1, { baseDamage: 500 }, { role: 'major' }));
    expect(log.events[0]).toMatchObject({ damage: 30, healthAfter: 71 });
  });

  it('taunts single attacks on the second personal turn, using half-open protection duration', () => {
    const guard = unit('guard', 0, {}, { pveRole: { id: 'tank', level: 1, ability: 'stand-firm' } });
    const log = pve(guard, unit('ally', 0, wait, { seat: 1 }), unit('enemy', 1));
    expect(log.events.find(e => e.kind === 'ability')).toMatchObject({ elapsedMs: 2000, casterId: 'guard', ability: 'stand-firm' });
    const hits = attacksIn(log).filter(e => e.attackerId === 'enemy' && e.elapsedMs >= 2000 && e.elapsedMs < 4500);
    expect(hits).toHaveLength(3);
    expect(hits.every(e => e.defenderId === 'guard' && e.damage === 16 && e.protection?.prevented === 4)).toBe(true);
    expect(log.events.find(e => e.kind === 'attack' && e.attackerId === 'enemy' && e.elapsedMs === 5000)).toMatchObject({ damage: 20 });
  });

  it('redirects the Chain Marshal’s ordinary attacks while its sweep and lowest-HP follow-up keep their targets', () => {
    const guard = unit('guard', 0, { rulesVersion: 'v4', maxHealth: 400, attackIntervalMs: 2000 });
    const ally = unit('ally', 0, { rulesVersion: 'v4', ...wait }, { seat: 1, startingHealth: 500 });
    const boss = unit('chain-marshal', 1, { rulesVersion: 'v4' }, { role: 'major' });
    const standFirm = { ...guard, pveRole: { id: 'tank', level: 1, ability: 'stand-firm' } } as const;
    const run = (tank: SkirmishUnit) => simulateSkirmish({ battleId: 'skychain', rulesVersion: 'v4',
      rules: { ...RULES_V4, combat: rules.combat }, units: [tank, ally, boss], pveVersion: 'pve-v1' },
    'skychain-stand-firm-2', 'skychain-bastion');
    const log = run(standFirm);
    const bossAttacksAt = (fight: PartyBattleLog, elapsedMs: number) => attacksIn(fight)
      .filter(event => event.attackerId === boss.id && event.elapsedMs === elapsedMs);

    expect(log.events).toContainEqual(expect.objectContaining({ kind: 'ability', ability: 'stand-firm', elapsedMs: 4000 }));
    expect(bossAttacksAt(log, 4000).map(event => [event.defenderId, event.sweep])).toEqual([['guard', true], ['ally', true]]);
    expect(bossAttacksAt(log, 5000)).toEqual([expect.objectContaining({ defenderId: 'ally', sweep: false })]);
    expect(bossAttacksAt(run(guard), 6000)).toEqual([expect.objectContaining({ defenderId: 'ally', sweep: false })]);
    expect(bossAttacksAt(log, 6000)).toEqual([expect.objectContaining({ defenderId: 'guard', sweep: false })]);
  });

  it('uses Shield Line for the entire first enemy sweep', () => {
    const log = pve(unit('guard', 0, {}, { pveRole: { id: 'tank', level: 3, ability: 'shield-line' } }),
      unit('ally', 0, wait, { seat: 1 }), unit('major', 1, { baseDamage: 50 }, { role: 'major' }));
    const sweeps = attacksIn(log).filter(e => e.sweep);
    expect(sweeps.map(e => e.damage)).toEqual([21, 21, 30, 30]);
    expect(sweeps[1].protection).toEqual({ ability: 'shield-line', sourceId: 'guard', prevented: 9 });
  });

  it.each([['call-ember-spirit', 'ember'], ['call-frost-spirit', 'frost']] as const)('schedules two %s strikes', (ability, element) => {
    const log = pve(unit('caster', 0, { baseDamage: 100, attackIntervalMs: 2000 }, { pveRole: { id: 'summoner', level: 3, ability } }),
      unit('enemy', 1, { armor: 35, ...wait }));
    const strikes = attacksIn(log).filter(e => e.pveAbility?.ability === ability);
    expect(strikes.map(e => e.elapsedMs)).toEqual([5000, 6000]);
    expect(strikes.every(e => e.damage === 55 && e.elemental?.element === element && e.elemental.damage === 55 && !e.critical)).toBe(true);
    expect(log.events.some(e => e.kind === 'attack' && e.elapsedMs === 4000)).toBe(false);
  });

  it('consumes Rally on one action per ally and does not grow stacked charges', () => {
    const log = pve(unit('first', 0, {}, { pveRole: { id: 'buffer', level: 1, ability: 'rally' } }),
      unit('second', 0, {}, { seat: 1, pveRole: { id: 'buffer', level: 1, ability: 'rally' } }), unit('enemy', 1, wait));
    const attacks = attacksIn(log).filter(e => e.elapsedMs >= 2000 && e.elapsedMs <= 3000);
    expect(attacks.map(e => e.damage)).toEqual([23, 23, 20, 20]);
  });

  it('consumes Ward before the next landed hit and checks the existing potion afterward', () => {
    const warded = unit('warded', 0, { maxHealth: 100 }, { pveRole: { id: 'buffer', level: 3, ability: 'ward' },
      potion: { belowPercent: 60, heal: 40 } });
    const log = pve(warded, unit('first', 1), unit('second', 1));
    const group = log.events.filter(e => e.elapsedMs === 2000);
    expect(group.map(e => e.kind)).toEqual(['ability', 'attack', 'attack', 'potion', 'attack']);
    expect(group[2]).toMatchObject({ damage: 15, healthAfter: 45, protection: { ability: 'ward', prevented: 5 } });
    expect(group[4]).toMatchObject({ damage: 20, healthBefore: 85 });
  });

  it('uses the chosen Battle plan priority for the first Split Shot and falls back with one enemy', () => {
    const ranger = unit('ranger', 0, {}, { hasBow: true, targetPriority: 'hardest-hitter',
      pveRole: { id: 'ranger', level: 3, ability: 'split-shot' } });
    const first = unit('first', 1, wait, { startingHealth: 120 });
    const second = unit('second', 1, { baseDamage: 50, ...wait });
    const log = simulateSkirmish({ battleId: 'split', rulesVersion: 'v3', rules, dungeonTargetingVersion: 1,
      pveVersion: 'pve-v1', units: [ranger, first, second] }, 'pve-roles');
    const shots = attacksIn(log).filter(e => e.elapsedMs === 2000);
    expect(shots.map(e => [e.defenderId, e.damage])).toEqual([['second', 15], ['first', 11]]);
    const { targetPriority: _, ...soloRanger } = ranger;
    expect(pve(soloRanger, first).events.filter(e => e.kind === 'ability')).toEqual([]);
  });

  it('requires a bow for Longshot', () => {
    const role = { id: 'ranger', level: 1, ability: 'longshot' } as const;
    const enemy = unit('enemy', 1, wait);
    expect(pve(unit('ranger', 0, {}, { pveRole: role }), enemy).events.filter(e => e.kind === 'ability')).toEqual([]);
    const log = pve(unit('ranger', 0, {}, { pveRole: role, hasBow: true }), enemy);
    expect(log.events.find(e => e.kind === 'attack' && e.elapsedMs === 2000)).toMatchObject({ damage: 27 });
  });

  it('keeps an expedition cast in the revealed replay group without making an HP write', () => {
    const player = unit('summoner', 0);
    const enemy = unit('enemy', 1, wait);
    const role = { id: 'summoner', level: 1, ability: 'call-ember-spirit' } as const;
    const log = simulatePveExpeditionFight({ battleId: 'solo', rulesVersion: 'v3', rules, fighters: [player, enemy] },
      'role-replay', { pveRole: role }, undefined);
    expect(reduceReplay(log, 2000)).toMatchObject({ hp: [1000, 980], appliedEvents: 2,
      group: { events: [{ kind: 'ability', casterId: player.id }] } });
    expect(reduceReplay(log, 3000).hp[1]).toBeLessThan(980);
  });

  it('keeps a party cast as a timed replay event without replacing either side’s HP', () => {
    const caster = unit('summoner', 0, {}, { pveRole: { id: 'summoner', level: 1, ability: 'call-ember-spirit' } });
    const log = pve(caster, unit('enemy', 1, wait));
    expect(reducePartyReplay(log, 2000)).toMatchObject({ hp: [1000, 980], appliedEvents: 2,
      group: { events: [{ kind: 'ability', casterId: caster.id }] } });
  });
});
