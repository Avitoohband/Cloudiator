import { createClient } from '@supabase/supabase-js';
import { expect, it } from 'vitest';
import { handleCommand, parseCommand, RECEIPTED_KINDS } from '../../supabase/functions/_shared/backend/commands.ts';
import { createDatabase } from '../../supabase/functions/_shared/backend/database.ts';

const operationId = '10000000-0000-4000-8000-000000000001';
const actorId = '20000000-0000-4000-8000-000000000002';
const inviteId = 'A0000000-0000-4000-8000-000000000003';
const build = { kind: 'build-home', operationId, expectedTier: 0, quoteRevision: 1 };
const upgrade = { kind: 'upgrade-home', operationId, expectedTier: 1, quoteRevision: 1 };
const edit = { kind: 'edit-home-trophy', operationId, expectedRevision: 3, action: 'move', spot: 4, trophyId: 'wanderer' };

async function dispatch(body: unknown, responses: Record<string, unknown>, signedIn = true) {
  const calls: { rpc: string; args: unknown }[] = [];
  const client = createClient('http://127.0.0.1:54321', 'test-key', {
    auth: { persistSession: false }, global: { fetch: async (input, init) => {
      const rpc = new URL(String(input)).pathname.split('/').at(-1)!;
      calls.push({ rpc, args: JSON.parse(String(init?.body)) });
      const data = responses[rpc];
      return new Response(JSON.stringify(data ?? null), {
        status: data && typeof data === 'object' && 'message' in data ? 400 : 200,
        headers: { 'Content-Type': 'application/json' },
      });
    } },
  });
  const request = new Request('https://game.example', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  const response = await handleCommand(request, {
    verifyActor: async () => {
      if (!signedIn) throw new Error('missing session');
      return { userId: actorId };
    },
    database: createDatabase(client), allowedOrigins: [],
  });
  return { response, calls };
}

it('parses exact home mutations and rejects caller-supplied authority, prices, and malformed spots', () => {
  const commands = [build, upgrade, edit,
    { kind: 'edit-home-trophy', operationId, expectedRevision: 4, action: 'put-away', spot: 6 },
    { kind: 'set-home-invitations', operationId, enabled: false },
    { kind: 'send-home-invite', operationId, targetGladiatorId: inviteId },
    { kind: 'decline-home-invite', operationId, inviteId },
    { kind: 'revoke-home-invite', operationId, inviteId }];
  for (const command of commands) {
    expect(parseCommand(command)).toEqual(command);
    expect(RECEIPTED_KINDS).toContain(command.kind);
    expect(parseCommand({ ...command, actorId })).toBeNull();
  }
  for (const invalid of [{ ...build, price: 1 }, { ...build, expectedTier: 1 }, { ...upgrade, expectedTier: 3 },
    { ...edit, expectedRevision: -1 }, { ...edit, action: 'put-away' }, { ...edit, spot: 7 }, { ...edit, trophyId: 'founder' },
    { ...commands[5], targetGladiatorId: 'unknown' }]) expect(parseCommand(invalid)).toBeNull();
});

it('passes the verified actor, normalized ids and the original home choice to the guarded mutation', async () => {
  const body = { kind: 'revoke-home-invite', operationId, inviteId };
  const confirmed = { ok: true, receiptId: operationId, value: { status: 'revoked' } };
  const { response, calls } = await dispatch(body, { homes_command: confirmed });
  expect([response.status, await response.json()]).toEqual([200, confirmed]);
  expect(calls).toEqual([
    { rpc: 'consume_command_rate', args: { actor_id: actorId, is_creation: false } },
    { rpc: 'homes_command', args: { actor_id: actorId, operation_id: operationId, input: { ...body, inviteId: inviteId.toLowerCase() } } },
  ]);
});

it('serves an authorized home visit without updating presence or creating an operation receipt', async () => {
  const answer = { ok: true, value: { hostName: 'Galen', tier: 1, placements: [{ spot: 1, trophyId: 'wanderer' }], expiresAtMs: 200, serverTimeMs: 100 } };
  const body = { kind: 'read-homes', pane: 'visit', targetId: inviteId };
  const { response, calls } = await dispatch(body, { homes_read: answer });
  expect([response.status, await response.json()]).toEqual([200, answer]);
  expect(response.headers.get('cache-control')).toBe('no-store');
  expect(calls).toEqual([{ rpc: 'homes_read', args: { actor_id: actorId, pane: 'visit', cursor: null, target_id: inviteId.toLowerCase() } }]);
  const signedOut = await dispatch(body, {}, false);
  expect(signedOut.response.status).toBe(401);
  expect(signedOut.calls).toEqual([]);
});

it('does not authorize an invitation lookup under the owner or notices pane', async () => {
  for (const body of [{ kind: 'read-homes', pane: 'owner', targetId: inviteId },
    { kind: 'read-homes', pane: 'notifications', targetId: inviteId }, { kind: 'read-homes', pane: 'visit' }]) {
    const { response, calls } = await dispatch(body, {});
    expect(response.status).toBe(400);
    expect(calls.map(call => call.rpc)).not.toContain('homes_read');
  }
});
