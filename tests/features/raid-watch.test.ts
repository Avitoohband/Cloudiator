// Fix E (2.0.4 fix release, Avi 19 Dec): the raid live view shows your gladiator, what it does and where it is.
import { describe, expect, it } from 'vitest';
import type { BattleAbility, BattlePotion, PartyAttack, PartyBattleLog, PartyCombatant } from '@contracts/events';
import {
  entranceDots, movingTo, ownIndex, ownTarget, partyBeforeFirstFight, raidActionLines, raidDots, raidLogLines, rosterOrder,
} from '../../src/features/raids/raid-watch';
import { DUNGEON_FIXTURES } from '../fixtures/dungeons';

const fighter = (id: string, name: string, side: 0 | 1, gladiatorId: string | null, initialHealth = 100): PartyCombatant => ({
  id, gladiatorId, name, classId: null, stance: 'balanced',
  attributes: { strength: 5, agility: 5, vitality: 5, endurance: 5, precision: 5 },
  maxHealth: 100, initialHealth, armor: 0, weaponDamage: 5, attackIntervalMs: 1000, efficiencyBasisPoints: 10_000,
  equipmentSilhouettes: [], side, role: side === 0 ? gladiatorId ? 'gladiator' : 'hireling' : 'monster', seat: side === 0 ? 0 : null,
});
let sequence = 0;
const hit = (elapsedMs: number, attackerId: string, defenderId: string, damage: number, healthBefore: number,
  extra: Partial<PartyAttack> = {}): PartyAttack => ({
  kind: 'attack', sequence: sequence++, elapsedMs, attackerId, defenderId, hit: damage > 0, critical: false, defend: false,
  evade: damage === 0, damage, healthBefore, healthAfter: Math.max(0, healthBefore - damage), sweep: false, ...extra,
});
const potion = (elapsedMs: number, drinkerId: string, healthBefore: number, healthAfter: number): BattlePotion => ({
  kind: 'potion', sequence: sequence++, elapsedMs, drinkerId, belowPercent: 40, healthBefore, healthAfter,
});

// Varro is logged before the owner, so the roster must lift the owner to the top.
const OWN = 'g-aster';
const party = [
  fighter('v', 'Varro', 0, 'g-varro'), fighter('a', 'Aster', 0, OWN), fighter('hired:2', 'Hired Mender', 0, null),
  fighter('enemy:0:0', 'Gate runner', 1, null), fighter('enemy:0:1', 'Gate guard', 1, null),
];
const log: Pick<PartyBattleLog, 'participants' | 'events'> = {
  participants: party,
  events: [
    hit(100, 'a', 'enemy:0:0', 9, 30),
    hit(200, 'enemy:0:0', 'v', 0, 100),
    hit(300, 'v', 'enemy:0:1', 18, 100, { critical: true }),
    potion(400, 'a', 30, 52),
    hit(500, 'enemy:0:1', 'a', 10, 52),
    hit(600, 'a', 'enemy:0:0', 21, 21),
    hit(700, 'enemy:0:1', 'hired:2', 12, 12),
  ],
};

describe('raid watch: you', () => {
  it('finds the owner by gladiator id only, never by name or a null id', () => {
    expect(ownIndex(log, OWN)).toBe(1);
    expect(ownIndex(log, null)).toBe(-1);
    expect(ownIndex(log, 'g-someone-else')).toBe(-1);
    // A visitor's own gladiator that shares a name with a fighter is still not in this fight.
    expect(ownIndex({ participants: [fighter('x', 'Aster', 0, 'g-other')], events: [] }, OWN)).toBe(-1);
  });

  it('puts the owner first in the fighters list and keeps the logged order for everyone else', () => {
    expect(rosterOrder(log, OWN)).toEqual([1, 0, 2, 3, 4]);
    expect(rosterOrder(log, null)).toEqual([0, 1, 2, 3, 4]);
  });
});

describe('raid watch: what it does', () => {
  it('writes one plain line per hit, potion and fall up to the shown time, and marks the owner’s', () => {
    expect(raidActionLines(log, 700, OWN).map(line => [line.text, line.own])).toEqual([
      ['Aster hits Gate runner for 9 damage.', true],
      ['Varro lands a critical hit on Gate guard for 18 damage.', false],
      ['Aster drinks a health potion, +22 HP.', true],
      ['Gate guard hits Aster for 10 damage.', true],
      ['Aster hits Gate runner for 21 damage.', true],
      ['Gate runner falls.', false],
      ['Gate guard hits Hired Mender for 12 damage.', false],
      ['Hired Mender falls.', false],
    ]);
  });

  it('shows no line before its event and the line from the event’s own millisecond', () => {
    expect(raidActionLines(log, 99, OWN)).toEqual([]);
    expect(raidActionLines(log, 100, OWN).map(line => line.text)).toEqual(['Aster hits Gate runner for 9 damage.']);
  });

  it('marks the owner’s own fall', () => {
    const fall = { participants: party, events: [hit(100, 'enemy:0:1', 'a', 40, 30)] };
    expect(raidActionLines(fall, 100, OWN).map(line => [line.text, line.own])).toEqual([
      ['Gate guard hits Aster for 40 damage.', true], ['Aster falls.', true],
    ]);
  });

  it('marks nothing as the owner’s for a visitor', () => {
    expect(raidActionLines(log, 700, null).some(line => line.own)).toBe(false);
  });

  it('keeps every boss cue and only the newest action lines, in time order', () => {
    const cues = [{ elapsedMs: 50, text: 'Veyr draws a breath.' }, { elapsedMs: 450, text: 'Veyr breathes across the party.' },
      { elapsedMs: 900, text: 'Veyr spreads its wings.' }];
    expect(raidLogLines(log, cues, 700, OWN, 3).map(line => line.text)).toEqual([
      'Veyr draws a breath.',
      'Veyr breathes across the party.',
      'Gate runner falls.',
      'Gate guard hits Hired Mender for 12 damage.',
      'Hired Mender falls.',
    ]);
    const all = raidLogLines(log, cues, 700, OWN);
    expect(all).toHaveLength(10);
    expect(new Set(all.map(line => line.key)).size).toBe(all.length);
  });

  it('bounds a whole recorded fight to the newest forty action lines', () => {
    const fight = DUNGEON_FIXTURES['full-victory'].fights[3].log;
    const lines = raidLogLines(fight, [], fight.durationMs, fight.participants[0].gladiatorId);
    expect(raidActionLines(fight, fight.durationMs, null).length).toBeGreaterThan(40);
    expect(lines).toHaveLength(40);
    expect(lines.at(-1)!.text).toBe('Alpha of the Den falls.');
  });

  it('names the foe the owner is attacking, from his latest own attack on a foe still standing', () => {
    expect(ownTarget(log, 99, OWN)).toBeNull();
    expect(ownTarget(log, 100, OWN)).toBe('Gate runner');
    // At 600 the owner fells the runner and has swung at no other foe yet.
    expect(ownTarget(log, 600, OWN)).toBeNull();
    expect(ownTarget(log, 700, null)).toBeNull();
  });

  it('keeps the owner’s own target while another foe hits him (fix round 1)', () => {
    // The owner hits the runner at 100; the guard hits the owner at 500: he is still attacking the runner.
    expect(ownTarget(log, 500, OWN)).toBe('Gate runner');
    const pressed = { participants: party, events: [
      hit(100, 'a', 'enemy:0:0', 5, 100), hit(200, 'enemy:0:1', 'a', 5, 100), hit(300, 'enemy:0:1', 'a', 5, 95),
    ] };
    expect(ownTarget(pressed, 300, OWN)).toBe('Gate runner');
  });

  it('takes the target of the owner’s ability aimed at a foe', () => {
    const ability: BattleAbility = { kind: 'ability', sequence: sequence++, elapsedMs: 200, casterId: 'a', ability: 'longshot', targetId: 'enemy:0:1' };
    const cast = { participants: party, events: [hit(100, 'a', 'enemy:0:0', 5, 100), ability] };
    expect(ownTarget(cast, 150, OWN)).toBe('Gate runner');
    expect(ownTarget(cast, 200, OWN)).toBe('Gate guard');
  });

  it('names no target once the owner has fallen', () => {
    const fall = { participants: party, events: [hit(100, 'a', 'enemy:0:0', 5, 100), hit(200, 'enemy:0:1', 'a', 40, 30)] };
    expect(ownTarget(fall, 150, OWN)).toBe('Gate runner');
    expect(ownTarget(fall, 200, OWN)).toBeNull();
  });
});

describe('raid watch: between fights', () => {
  const names = ['Gate watch', 'Winch room', 'Floodwall'];
  it('names the next room while no fight runs', () => {
    expect(movingTo(names, 0, false, false)).toBe('Moving to Gate watch');
    expect(movingTo(names, 1, false, false)).toBe('Moving to Winch room');
    expect(movingTo(names, 2, false, false)).toBe('Moving to Floodwall');
  });
  it('says nothing during a fight, at the safe point or after the last room', () => {
    expect(movingTo(names, 1, true, false)).toBeNull();
    expect(movingTo(names, 1, false, true)).toBeNull();
    expect(movingTo(names, 3, false, false)).toBeNull();
  });
});

describe('raid watch: where', () => {
  const hp = [100, 30, 0, 20, 70];
  it('draws the party with the owner first and ringed, and the foes only during a fight', () => {
    const fighting = raidDots(log, hp, OWN, true);
    expect(fighting.map(dot => [dot.name, dot.foe, dot.own, dot.fallen])).toEqual([
      ['Aster', false, true, false], ['Varro', false, false, false], ['Hired Mender', false, false, true],
      ['Gate runner', true, false, false], ['Gate guard', true, false, false],
    ]);
    expect(raidDots(log, hp, OWN, false).map(dot => dot.name)).toEqual(['Aster', 'Varro', 'Hired Mender']);
  });

  it('spreads the dots so no two share a place, party on one side and foes on the other', () => {
    const dots = raidDots(log, hp, OWN, true);
    expect(new Set(dots.map(dot => `${dot.dx}:${dot.dy}`)).size).toBe(dots.length);
    expect(dots.filter(dot => !dot.foe).every(dot => dot.dx < 0)).toBe(true);
    expect(dots.filter(dot => dot.foe).every(dot => dot.dx > 0)).toBe(true);
    // The owner sits in the top row, so the "You" label above it covers no other dot.
    const own = dots.find(dot => dot.own)!;
    expect(dots.every(dot => dot.dy >= own.dy)).toBe(true);
  });

  it('wraps a large side into further columns instead of stacking dots', () => {
    const crowd = { participants: Array.from({ length: 7 }, (_, index) => fighter(`f${index}`, `Foe ${index}`, 1, null)), events: [] };
    const dots = raidDots(crowd, crowd.participants.map(() => 50), null, true);
    expect(new Set(dots.map(dot => `${dot.dx}:${dot.dy}`)).size).toBe(7);
    expect(Math.max(...dots.map(dot => Math.abs(dot.dy)))).toBeLessThanOrEqual(1);
  });

  it('rings no dot for a visitor', () => {
    expect(raidDots(log, hp, null, true).some(dot => dot.own)).toBe(false);
  });
});

describe('raid watch: before the first fight (fix round 1)', () => {
  it('shows the party as it enters, from the first fight’s log, owner first and no foes', () => {
    expect(partyBeforeFirstFight(log, OWN, 'Aster')).toEqual([
      { id: 'a', name: 'Aster', own: true, hp: 100, maxHp: 100 },
      { id: 'v', name: 'Varro', own: false, hp: 100, maxHp: 100 },
      { id: 'hired:2', name: 'Hired Mender', own: false, hp: 100, maxHp: 100 },
    ]);
  });

  it('shows the owner alone, health unknown, when no fight is read yet (a live raid before its first fight)', () => {
    expect(partyBeforeFirstFight(undefined, OWN, 'Aster')).toEqual([{ id: OWN, name: 'Aster', own: true, hp: null, maxHp: null }]);
    expect(partyBeforeFirstFight(undefined, null, null)).toEqual([]);
    expect(partyBeforeFirstFight(undefined, OWN, null)).toEqual([]);
  });

  it('draws the entering party at the entrance, the owner ringed in the top row, apart and on the party side', () => {
    const dots = entranceDots(partyBeforeFirstFight(log, OWN, 'Aster'));
    expect(dots.map(dot => [dot.name, dot.own, dot.foe, dot.fallen])).toEqual([
      ['Aster', true, false, false], ['Varro', false, false, false], ['Hired Mender', false, false, false],
    ]);
    expect(new Set(dots.map(dot => `${dot.dx}:${dot.dy}`)).size).toBe(3);
    expect(dots.every(dot => dot.dx < 0 && dot.dy >= dots[0].dy)).toBe(true);
    expect(entranceDots(partyBeforeFirstFight(undefined, OWN, 'Aster'))).toEqual([
      { id: OWN, name: 'Aster', own: true, foe: false, fallen: false, dx: -1.5, dy: 0 },
    ]);
  });
});
