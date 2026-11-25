import { createClient } from '@supabase/supabase-js';
import { expect, it } from 'vitest';
import { COMMAND_KINDS, RECEIPTED_KINDS, handleCommand, parseCommand } from '../../supabase/functions/_shared/backend/commands.ts';
import { createDatabase } from '../../supabase/functions/_shared/backend/database.ts';

const operationId = '10000000-0000-4000-8000-000000000001';
const actorId = '20000000-0000-4000-8000-000000000002';
const targetGladiatorId = '30000000-0000-4000-8000-000000000003';
const partyId = '40000000-0000-4000-8000-000000000004';
const inviteId = '50000000-0000-4000-8000-000000000005';
const expectedVersion = 3;
const commands = [
  { kind: 'create-dungeon-party', slotIndex: 10, dungeonId: 'troll-hall', targetGladiatorId },
  { kind: 'invite-to-dungeon-party', partyId, expectedVersion, targetGladiatorId },
  { kind: 'answer-dungeon-party-invite', inviteId, expectedVersion, decision: 'accept' },
  { kind: 'answer-dungeon-party-invite', inviteId, expectedVersion, decision: 'decline' },
  { kind: 'cancel-dungeon-party-invite', partyId, inviteId, expectedVersion },
  { kind: 'leave-dungeon-party', partyId, expectedVersion },
  { kind: 'cancel-dungeon-party', partyId, expectedVersion },
].map(command => ({ ...command, operationId }));

async function dispatch(body: unknown, responses: Record<string, unknown>) {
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
  const request = new Request('https://game.example', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  const response = await handleCommand(request, {
    verifyActor: async () => ({ userId: actorId }), database: createDatabase(client), allowedOrigins: [],
  });
  expect(response.headers.get('cache-control')).toBe('no-store');
  return { response, calls };
}

it('parses and receipts all exact dungeon party actions without caller-supplied authority', () => {
  for (const command of commands) {
    expect(parseCommand(command)).toEqual(command);
    expect(COMMAND_KINDS).toContain(command.kind);
    expect(RECEIPTED_KINDS).toContain(command.kind);
    expect(parseCommand({ ...command, actorId })).toBeNull();
    expect(parseCommand({ ...command, operationId: 'bad' })).toBeNull();
    for (const key of ['partyId', 'inviteId', 'targetGladiatorId', 'expectedVersion']) {
      if (Object.hasOwn(command, key)) expect(parseCommand({ ...command, [key]: 'bad' })).toBeNull();
    }
  }
  for (const slotIndex of [0, 2, -1, '10', 10.2, Number.MAX_SAFE_INTEGER]) {
    expect(parseCommand({ ...commands[0], slotIndex })).toBeNull();
  }
  expect(parseCommand({ ...commands[0], dungeonId: 'dragon-lair' })).toBeNull();
  expect(parseCommand({ ...commands[2], decision: 'later' })).toBeNull();
});

it('dispatches every party mutation with the verified actor and normalized UUIDs', async () => {
  const result = { ok: true, receiptId: operationId, value: { id: inviteId, status: 'pending' } };
  const mixedCase = 'A0000000-0000-4000-8000-000000000006';
  for (const body of [...commands, { ...commands[4], operationId: mixedCase, partyId: mixedCase, inviteId: mixedCase },
    { ...commands[0], targetGladiatorId: mixedCase }]) {
    const { response, calls } = await dispatch(body, { dungeon_party_command: result });
    const input = Object.fromEntries(Object.entries(body).map(([key, value]) => [key, value === mixedCase ? mixedCase.toLowerCase() : value]));
    expect([response.status, await response.json()]).toEqual([200, result]);
    expect(calls).toEqual([
      { rpc: 'consume_command_rate', args: { actor_id: actorId, is_creation: false } },
      { rpc: 'dungeon_party_command', args: { actor_id: actorId, operation_id: input.operationId, input } },
    ]);
  }
});

it('keeps the shared mutation cap and safe retry treatment at the command boundary', async () => {
  const capped = await dispatch(commands[0], { dungeon_party_command: { code: 'CLCAP', message: 'action-limit' } });
  expect([capped.response.status, await capped.response.json()]).toEqual([409, { ok: false, code: 'action-limit' }]);
  const busy = await dispatch(commands[0], { dungeon_party_command: { code: '40001', message: 'serialization failure' } });
  expect([busy.response.status, await busy.response.json()]).toEqual([409, { ok: false, code: 'processing', retryAfterMs: 1000 }]);
});

it('serves one owner-scoped receiptless read for the roster and optional invite lookup', async () => {
  const result = { ok: true, value: { slotIndex: 10, party: null, invites: [], friends: [], departure: null } };
  const read = { kind: 'read-dungeon-parties' };
  for (const body of [read, { ...read, targetId: inviteId }]) {
    const { response, calls } = await dispatch(body, { dungeon_parties_read: result });
    expect([response.status, await response.json()]).toEqual([200, result]);
    expect(calls).toEqual([
      { rpc: 'consume_command_rate', args: { actor_id: actorId, is_creation: false } },
      { rpc: 'dungeon_parties_read', args: { actor_id: actorId, target_id: 'targetId' in body ? body.targetId : null } },
    ]);
  }
  expect(RECEIPTED_KINDS).not.toContain(read.kind);
  for (const body of [{ ...read, actorId }, { ...read, operationId }, { ...read, targetId: 'invalid' }]) {
    const { response, calls } = await dispatch(body, {});
    expect(response.status).toBe(400);
    expect(calls.map(call => call.rpc)).toEqual(['consume_command_rate']);
  }
  const missing = await dispatch(read, { dungeon_parties_read: { code: 'PGRST202', message: 'RPC not available' } });
  expect([missing.response.status, await missing.response.json()]).toEqual([503, { ok: false, code: 'unavailable' }]);
});
