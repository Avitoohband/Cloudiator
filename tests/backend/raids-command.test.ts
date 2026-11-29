import { describe, expect, it } from 'vitest';
import { createClient } from '@supabase/supabase-js';
import { handleCommand, parseCommand, RECEIPTED_KINDS } from '../../supabase/functions/_shared/backend/commands.ts';
import { createDatabase } from '../../supabase/functions/_shared/backend/database.ts';

const operationId = 'f93d31cd-8582-44d2-852b-f99de06419e1';
const targetGladiatorId = 'd9e9d887-5a73-4f6e-9031-4f873f94fe24';

describe('raid command boundary', () => {
  it('accepts only exact eligible dated slot shapes and the named quest', () => {
    const plan = { kind: 'plan-solo-raid', operationId, slotIndex: 301 };
    const cancel = { ...plan, kind: 'cancel-raid', expectedVersion: 1 };
    const quest = { kind: 'finish-quest', operationId, questId: 'save-prince-tavin' };
    expect(parseCommand(plan)).toEqual(plan);
    expect(parseCommand(cancel)).toEqual(cancel);
    expect(parseCommand(quest)).toEqual(quest);
    expect(parseCommand({ ...plan, slotIndex: 302 })).toBeNull();
    expect(parseCommand({ ...plan, stamina: 0 })).toBeNull();
    expect(parseCommand({ ...quest, questId: 'unrelated' })).toBeNull();
  });

  it('admits special destinations only through their dated party command', () => {
    const invite = { kind: 'create-dungeon-party', operationId, dungeonId: 'cinder-aerie', dungeonMode: 'challenge', slotIndex: 301, targetGladiatorId };
    expect(parseCommand(invite)).toEqual(invite);
    expect(parseCommand({ ...invite, dungeonId: 'ironwake-redoubt' })).toBeNull();
    expect(parseCommand({ kind: 'edit-schedule', operationId, expectedVersion: 1, phase: 'afternoon',
      choice: { kind: 'dungeon', dungeonId: 'cinder-aerie' } })).toBeNull();
  });

  it('uses the verified account and exact service RPC arguments for commands and both private reads', async () => {
    const calls: { name: string; body: unknown }[] = [];
    const refusal = { ok: false, code: 'not-found' };
    const booking = { kind: 'plan-solo-raid', operationId, slotIndex: 301 };
    const receipt = { ok: true, receiptId: operationId, value: { slotIndex: 301, version: 1 } };
    const owner = { ok: true, value: { booking: null, activeActivityId: null, results: [] } };
    const database = createDatabase(createClient('http://local.supabase.test', 'test-key', {
      auth: { persistSession: false },
      global: { fetch: async (url, init) => {
        const name = new URL(String(url)).pathname.split('/').at(-1)!;
        calls.push({ name, body: JSON.parse(String(init?.body)) });
        return Response.json(name === 'raids_command' ? receipt : name === 'raids_read' ? owner
          : name === 'raid_run_read' ? refusal : null);
      } },
    }));
    const send = async (body: unknown) => {
      const request = new Request('http://local', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      const response = await handleCommand(request, { allowedOrigins: [], verifyActor: async () => ({ userId: targetGladiatorId }), database });
      return [response.status, await response.json()];
    };
    expect(RECEIPTED_KINDS).toContain(booking.kind);
    expect(await send(booking)).toEqual([200, receipt]);
    expect(await send({ kind: 'read-raids' })).toEqual([200, owner]);
    expect(await send({ kind: 'read-raid-run', activityId: operationId.toUpperCase() })).toEqual([404, refusal]);
    expect(await send({ kind: 'read-raids', actorId: operationId })).toEqual([400, { ok: false, code: 'invalid' }]);
    const actor = { actor_id: targetGladiatorId };
    const rate = { name: 'consume_command_rate', body: { ...actor, is_creation: false } };
    expect(calls).toEqual([rate, { name: 'raids_command', body: { ...actor, operation_id: operationId, input: booking } },
      rate, { name: 'raids_read', body: actor }, rate, { name: 'raid_run_read', body: { ...actor, activity_id: operationId } }, rate]);
  });
});
