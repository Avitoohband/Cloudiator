import assert from 'node:assert/strict';
import { test } from 'node:test';
import { runBalance } from './rotations.mjs';

test('manual slot edits and a rotation with date pins settle the same v4 draws', () => {
  const { pairs, checks } = runBalance({ seeds: [41001], days: 7, owners: 12 });
  assert.equal(checks.mismatchedSlots, 0);
  assert.equal(checks.trainingOverLimit, 0);
  assert.equal(checks.weeklyAttemptsOverLimit, 0);
  assert.equal(checks.duplicateSettlements, 0);
  assert.equal(checks.occupiedTwice, 0);
  assert.equal(checks.blockedSlotExecuted, 0);
  assert.equal(checks.missingEvidence, 0);
  assert.ok(pairs.every(pair => pair.manual.digest === pair.rotation.digest));
  assert.ok(pairs.every(pair => pair.rotation.totals.trainingFallback > 0));
  assert.ok(pairs.some(pair => pair.rotation.totals.deep > 0));
  assert.ok(pairs.some(pair => pair.rotation.totals.tournamentEntrants > 0));
  assert.ok(pairs.some(pair => pair.rotation.totals.challengeHumans > 0));
});
