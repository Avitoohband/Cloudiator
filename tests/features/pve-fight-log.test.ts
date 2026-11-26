import { expect, it } from 'vitest';
import type { PartyBattleLog } from '@contracts/events';
import { pveFightLines } from '../../src/features/roles/PveFightLog';
import { STRATEGY_FIGHT } from '../fixtures/strategy';

it('keeps the physical hit linked to a role ability only after that hit is applied', () => {
  const original = STRATEGY_FIGHT.log;
  const casterId = original.participants.find(unit => unit.role === 'gladiator')!.id;
  const hit = original.events.find(event => event.kind === 'attack' && event.hit && event.attackerId === casterId);
  if (hit?.kind !== 'attack') throw new Error('Expected a seeded attack');
  const log: PartyBattleLog = { ...original, pveVersion: 'pve-v1', events: [
    { kind: 'ability', sequence: 0, elapsedMs: 0, casterId: hit.attackerId, ability: 'rally' },
    { ...hit, sequence: 1, pveAbility: { ability: 'rally', sourceId: hit.attackerId } },
    { ...hit, sequence: 2 },
  ] };
  expect(pveFightLines(log, 1, true).map(line => line.text)).toEqual([expect.stringMatching(/ uses Rally\.$/)]);
  expect(pveFightLines(log, 3, true).map(line => line.text)).toEqual([
    expect.stringMatching(/ uses Rally\.$/), expect.stringContaining(`for ${hit.damage} damage`),
  ]);
});
