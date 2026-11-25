import { createClient } from '@supabase/supabase-js';
import { describe, expect, it, vi } from 'vitest';
import { COMMAND_KINDS, RECEIPTED_KINDS, handleCommand, parseCommand } from '../../supabase/functions/_shared/backend/commands.ts';
import { createDatabase, createWorkerDatabase } from '../../supabase/functions/_shared/backend/database.ts';

const operationId = '10000000-0000-4000-8000-000000000001';
const targetGladiatorId = '20000000-0000-4000-8000-000000000002';
const actorId = '30000000-0000-4000-8000-000000000003';
const commands = [
  { kind: 'send-friend-request', targetGladiatorId }, { kind: 'remove-friend', targetGladiatorId },
  { kind: 'block-player', targetGladiatorId }, { kind: 'unblock-player', targetGladiatorId },
  { kind: 'send-spar-invite', targetGladiatorId }, { kind: 'respond-to-friend-request', requestId: targetGladiatorId, decision: 'accept' },
  { kind: 'cancel-friend-request', requestId: targetGladiatorId }, { kind: 'respond-to-spar-invite', sparId: targetGladiatorId, decision: 'decline' },
  { kind: 'cancel-spar-invite', sparId: targetGladiatorId },
].map(command => ({ ...command, operationId }));

function transport(responses: Record<string, unknown>) {
  const calls: { rpc: string; args: unknown }[] = [];
  const client = createClient('http://127.0.0.1:54321', 'test-key', {
    auth: { persistSession: false }, global: { fetch: async (input, init) => {
      const rpc = new URL(String(input)).pathname.split('/').at(-1)!;
      calls.push({ rpc, args: JSON.parse(String(init?.body)) });
      const result = responses[rpc];
      return new Response(JSON.stringify(result ?? null), {
        status: result && typeof result === 'object' && 'message' in result ? 400 : 200,
        headers: { 'Content-Type': 'application/json' },
      });
    } },
  });
  return { client, calls };
}

describe('Friends command boundary', () => {
  it('serves and receipts each exact mutation while rejecting extra authority and malformed payloads', () => {
    for (const command of commands) {
      expect(parseCommand(command)).toEqual(command);
      expect(COMMAND_KINDS).toContain(command.kind);
      expect(RECEIPTED_KINDS).toContain(command.kind);
      expect(parseCommand({ ...command, actorId })).toBeNull();
      expect(parseCommand({ ...command, operationId: 'bad' })).toBeNull();
      const idKey = ['targetGladiatorId', 'requestId', 'sparId'].find(key => Object.hasOwn(command, key))!;
      expect(parseCommand({ ...command, [idKey]: 'bad' })).toBeNull();
    }
    expect(parseCommand({ ...commands[5], decision: 'cancel' })).toBeNull();
    expect(parseCommand({ ...commands[7], seed: 'user-selected' })).toBeNull();
  });

  async function dispatch(body: unknown, responses: Record<string, unknown>) {
    const { client, calls } = transport(responses);
    const response = await handleCommand(new Request('https://game.example', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    }), { verifyActor: async () => ({ userId: actorId }), database: createDatabase(client), allowedOrigins: [] });
    expect(response.headers.get('cache-control')).toBe('no-store');
    return { response, calls };
  }

  it('uses verified actor authority, normalizes ids and maps the action cap contract', async () => {
    const command = { ...commands[0], targetGladiatorId: 'A0000000-0000-4000-8000-000000000002' };
    const { response, calls } = await dispatch(command, { friends_command: { code: 'CLCAP', message: 'action-limit' } });
    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({ ok: false, code: 'action-limit' });
    expect(calls).toEqual([
      { rpc: 'consume_command_rate', args: { actor_id: actorId, is_creation: false } },
      { rpc: 'friends_command', args: { actor_id: actorId, operation_id: operationId, input: { ...command, targetGladiatorId: command.targetGladiatorId.toLowerCase() } } },
    ]);
  });

  it('serves private reads with an attempt budget and without a command receipt', async () => {
    const page = { ok: true, value: { rows: [], nextCursor: null } };
    const { response, calls } = await dispatch({ kind: 'read-friends', pane: 'requests', targetId: targetGladiatorId }, { friends_read: page });
    expect(await response.json()).toEqual(page);
    expect(calls.at(-1)).toEqual({ rpc: 'friends_read', args: { actor_id: actorId, pane: 'requests', cursor: null, target_id: targetGladiatorId } });
    const cursor = `1795634400000:${targetGladiatorId}`;
    const nextPage = await dispatch({ kind: 'read-friends', pane: 'notifications', cursor }, { friends_read: page });
    expect(await nextPage.response.json()).toEqual(page);
    expect(nextPage.calls.at(-1)).toEqual({ rpc: 'friends_read', args: { actor_id: actorId, pane: 'notifications', cursor, target_id: null } });
    expect(RECEIPTED_KINDS).not.toContain('read-friends');
    const denied = await dispatch({ kind: 'read-spar-replay', sparId: targetGladiatorId }, { friend_spar_replay: { ok: false, code: 'replay-expired' } });
    expect(await denied.response.json()).toEqual({ ok: false, code: 'replay-expired' });
    expect(denied.calls.at(-1)).toEqual({ rpc: 'friend_spar_replay', args: { actor_id: actorId, spar_id: targetGladiatorId } });
    for (const invalid of [
      { kind: 'read-friends', pane: 'profile' }, { kind: 'read-friends', pane: 'friends', targetId: targetGladiatorId, cursor: targetGladiatorId },
      { kind: 'read-friends', pane: 'public' }, { kind: 'read-friends', pane: 'friends', cursor: `9007199254740992:${targetGladiatorId}` },
      { kind: 'read-spar-replay', sparId: targetGladiatorId, actorId },
    ]) {
      const refused = await dispatch(invalid, {});
      expect(refused.response.status).toBe(400);
      expect(refused.calls.map(call => call.rpc)).toEqual(['consume_command_rate']);
    }
  });
});

const side = {
  gladiatorId: targetGladiatorId, name: 'Cassia', appearance: null, items: [], level: 1, earnedPoints: 10,
  build: { classId: 'guardian', stance: 'balanced', allocations: { strength: 0, agility: 0, vitality: 0, endurance: 0, precision: 0 },
    equipment: { weapon: null, offHand: null, head: null, body: null, feet: null } },
};
const claim = { id: operationId, leaseToken: actorId, rulesVersion: 'v3', seed: '1122334455667788',
  sides: [side, { ...side, gladiatorId: actorId, name: 'Galen' }] };

describe('Friendly spar worker', () => {
  it('produces one deterministic log under each retained combat version without a potion or settlement', async () => {
    const worker = await import('../../supabase/functions/_shared/backend/friend-spars.ts');
    for (const rulesVersion of ['v1', 'v3']) {
      const job = { ...claim, rulesVersion };
      const log = worker.simulateFriendSpar(job);
      expect(log).toEqual(worker.simulateFriendSpar(job));
      expect(log.battleId).toBe(claim.id);
      expect(log.rulesVersion).toBe(rulesVersion);
      expect(log.participants.map(player => [player.gladiatorId, player.name])).toEqual([[side.gladiatorId, 'Cassia'], [actorId, 'Galen']]);
      expect(log.events.every(event => event.kind !== 'potion')).toBe(true);
    }
    expect(() => worker.simulateFriendSpar({ ...claim, rulesVersion: 'v2' })).toThrow();
    expect(() => worker.simulateFriendSpar({ ...claim, sides: [side, side] })).toThrow();
    expect(() => worker.simulateFriendSpar({ ...claim, sides: [{ ...side, items: null }, claim.sides[1]] })).toThrow();
  });

  it('uses the spar claim and fenced completion RPCs and rejects malformed claims without writing a log', async () => {
    const worker = await import('../../supabase/functions/_shared/backend/friend-spars.ts');
    const { client, calls } = transport({ claim_friend_spars: [claim], complete_friend_spar: { ok: true } });
    await expect(worker.runFriendSpars(createWorkerDatabase(client))).resolves.toMatchObject({ claimed: 1, completed: 1 });
    expect(calls.map(call => call.rpc)).toEqual(['claim_friend_spars', 'complete_friend_spar']);
    expect(calls[0].args).toEqual({ batch_limit: 5 });
    expect(calls[1].args).toEqual({ spar_id: claim.id, lease_token: claim.leaseToken, result: worker.simulateFriendSpar(claim) });
    const claimFriendSpars = vi.fn(async () => [null, { ...claim, rulesVersion: 'future' }, claim]);
    const completeFriendSpar = vi.fn(async () => ({ ok: false as const }));
    await expect(worker.runFriendSpars({ claimFriendSpars, completeFriendSpar })).resolves.toMatchObject({ claimed: 3, completed: 0, unrecorded: 3 });
    expect(completeFriendSpar).toHaveBeenCalledTimes(1);
  });
});
