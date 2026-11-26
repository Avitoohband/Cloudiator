import assert from 'node:assert/strict';
import test from 'node:test';

import { auditTrollReservation, proveRaiderOnly } from './roles-troll-resume.mjs';

test('retains the original Troll Hall shards and only uses its reserved extension', () => {
  const { registration, cells, raw, rows } = auditTrollReservation();
  assert.equal(registration.seedPrefix, 'cloudiator-roles-matrix-retune-v1-reference-reference-');
  assert.deepEqual(registration.firstRange, [0, 1999]);
  assert.deepEqual(registration.reservedExtension, [2000, 9999]);
  assert.deepEqual(cells.map(cell => cell.label), ['troll-hall-humans-1', 'troll-hall-humans-2', 'troll-hall-humans-3']);
  assert.equal(raw.length, 12);
  assert.deepEqual([...rows.values()].map(series => series.length), [2000, 2000, 2000]);
});

test('allows scoped Raider literals and rejects changes to shared or passed profiles', () => {
  const held = [
    "const archer = { attack: attack('ember') };",
    "  'raider-stronghold:2:3': archer, 'raider-stronghold:3:3': archer,",
    "  'troll-hall:2:2': trollHallFrostTroll, 'troll-hall:2:3': trollHallFrostTroll,",
  ].join('\n');
  const retuned = held.replace(
    "  'raider-stronghold:2:3': archer, 'raider-stronghold:3:3': archer,",
    "const raiderStrongholdRoomShare = 500;\n  'raider-stronghold:2:3': raiderStrongholdRoom, 'raider-stronghold:3:3': raiderStrongholdRoom,",
  );
  assert.doesNotThrow(() => proveRaiderOnly(held, retuned));
  assert.throws(() => proveRaiderOnly(held, retuned.replace("attack('ember')", "attack('storm')")), /non-Raider/);
  assert.throws(() => proveRaiderOnly(held, retuned.replace("'troll-hall:2:2'", "'wolf-den:2:2'")), /non-Raider/);
  assert.throws(() => proveRaiderOnly(held, retuned.replace('raiderStrongholdRoomShare = 500;', "raiderStrongholdRoomShare = attack('storm');")), /non-Raider/);
});
