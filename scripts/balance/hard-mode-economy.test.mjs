import assert from 'node:assert/strict';
import { test } from 'node:test';
import { projectCalendar } from './hard-mode-economy.mjs';

const normal = { money: 8, xp: 16, cash: 10, gearCount: 1, rares: 0, bonusCash: 0, bonusRares: 0, eligible: 0 };
const hard = { ...normal, money: 7, xp: 15, cash: 9, bonusCash: 3, bonusRares: .1, eligible: .5 };
const dungeon = { kind: 'dungeon', stamina: 40, normal, hard };
const deep = { kind: 'deep', stamina: 45, normal, hard: { ...hard, eligible: 0 } };

test('uses only the first eligible bonus across two different dungeon slots each week', () => {
  const slots = [dungeon, dungeon, deep, null, null, null, null];
  const full = projectCalendar(1, slots, 'intensive', 1);
  assert.equal(full.cash, 34.5);
  assert.equal(full.dungeonClaims, .75);
  assert.equal(full.stamina, 125);
  assert.equal(full.xp, 45);
  assert.equal(full.gearCount, 3);
  assert.equal(projectCalendar(4, slots, 'intensive', 1).dungeonClaims, 3);
});

test('keeps matched slot costs and scales only the rarity lift', () => {
  const slots = [dungeon, dungeon, deep, null, null, null, null];
  const normalRun = projectCalendar(1, slots, 'normal', 1);
  const half = projectCalendar(1, slots, 'intensive', .5);
  assert.equal(normalRun.cash, 30);
  assert.equal(normalRun.stamina, half.stamina);
  assert.equal(normalRun.gearCount, half.gearCount);
  assert.equal(half.cash, 30.75);
  assert.equal(half.dungeonClaims, .75);
  assert.equal(projectCalendar(4, slots, 'alternating', 1).hardSlots, 6);
});
