import { createClient } from '@supabase/supabase-js';
import { expect, it } from 'vitest';
import { handleCommand, parseCommand, RECEIPTED_KINDS } from '../../supabase/functions/_shared/backend/commands.ts';
import { createDatabase } from '../../supabase/functions/_shared/backend/database.ts';

const operationId = '10000000-0000-4000-8000-000000000001';
const accountId = '20000000-0000-4000-8000-000000000002';
const itemId = '30000000-0000-4000-8000-000000000003';
const worn = { kind: 'save-pve-role', operationId, expectedRevision: 0, roleId: 'tank', abilityId: 'stand-firm', gearMode: 'worn' };
const custom = { ...worn, stance: 'defensive', gearMode: 'custom', equipment: { weapon: itemId, offHand: null, head: null, body: null, feet: null } };
const noRole = { kind: 'save-pve-role', operationId, expectedRevision: 1, roleId: null };

async function dispatch(body: unknown, authenticated = true, retry: number | null = null) {
  const calls: { rpc: string; args: unknown }[] = [];
  const value = { revision: 0, level: 3, roleId: null, effectiveSlotIndex: null, presets: {}, progress: {
    tank: { xp: 0, level: 1 }, summoner: { xp: 0, level: 1 }, buffer: { xp: 0, level: 1 }, ranger: { xp: 0, level: 1 },
  } };
  const client = createClient('http://127.0.0.1:54321', 'test-key', { auth: { persistSession: false }, global: { fetch: async (input, init) => {
    const rpc = new URL(String(input)).pathname.split('/').at(-1)!;
    calls.push({ rpc, args: JSON.parse(String(init?.body)) });
    if (rpc === 'consume_command_rate') return Response.json(null);
    if (rpc === 'consume_read_rate') return Response.json(retry);
    return Response.json(rpc === 'pve_roles_read' ? { ok: true, value } : { ok: true, receiptId: operationId, value });
  } } });
  const response = await handleCommand(new Request('https://game.example', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  }), { allowedOrigins: [], database: createDatabase(client), verifyActor: async () => {
    if (!authenticated) throw new Error('missing session');
    return { userId: accountId };
  } });
  return { response, calls, value };
}

it('accepts only bounded role saves without caller-supplied progress or identity', () => {
  for (const command of [worn, custom, noRole]) expect(parseCommand(command)).toEqual(command);
  expect(RECEIPTED_KINDS).toContain(worn.kind);
  for (const invalid of [{ ...worn, accountId }, { ...worn, xp: 100 }, { ...worn, abilityId: 'rally' },
    { ...worn, expectedRevision: -1 }, { ...worn, equipment: custom.equipment }, { ...custom, stance: 'passive' },
    { ...custom, equipment: { ...custom.equipment, head: 'not-an-item-id' } }, { ...noRole, abilityId: 'stand-firm' }]) {
    expect(parseCommand(invalid)).toBeNull();
  }
});

it('reads the verified player’s roles through a private uncached request', async () => {
  const { response, calls, value } = await dispatch({ kind: 'read-pve-roles' });
  expect(response.status).toBe(200);
  expect(response.headers.get('cache-control')).toBe('no-store');
  expect(await response.json()).toEqual({ ok: true, value });
  expect(calls).toEqual([
    { rpc: 'consume_read_rate', args: { actor_id: accountId } },
    { rpc: 'pve_roles_read', args: { actor_id: accountId } },
  ]);
  const anonymous = await dispatch({ kind: 'read-pve-roles' }, false);
  expect(anonymous.response.status).toBe(401);
  expect(anonymous.calls).toEqual([]);
});

it.each(['read-pve-roles', 'read-hard-mode'])('does not start %s when the shared account budget is exhausted', async kind => {
  const { response, calls } = await dispatch({ kind }, true, 4500);
  expect(response.status).toBe(429);
  expect(await response.json()).toEqual({ ok: false, code: 'rate-limited', retryAfterMs: 4500 });
  expect(calls).toEqual([{ rpc: 'consume_read_rate', args: { actor_id: accountId } }]);
});

it('passes the selected preset through the existing command budget and guarded write', async () => {
  const { response, calls } = await dispatch(custom);
  expect(response.status).toBe(200);
  expect(calls).toEqual([
    { rpc: 'consume_command_rate', args: { actor_id: accountId, is_creation: false } },
    { rpc: 'pve_roles_command', args: { actor_id: accountId, operation_id: operationId, input: custom } },
  ]);
});
