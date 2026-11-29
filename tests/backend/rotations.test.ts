import { createClient } from '@supabase/supabase-js';
import { expect, it } from 'vitest';
import { handleCommand, parseCommand, RECEIPTED_KINDS } from '../../supabase/functions/_shared/backend/commands.ts';
import { createDatabase } from '../../supabase/functions/_shared/backend/database.ts';
import { parseScheduleRotationsRead } from '../../supabase/functions/_shared/contracts/rotations.ts';

const operationId = '10000000-0000-4000-8000-000000000001';
const accountId = '20000000-0000-4000-8000-000000000002';
const rest = { kind: 'rest' };
const normalDay = { morning: { kind: 'training' }, afternoon: { kind: 'dungeon', dungeonId: 'ashvault-foundry', dungeonMode: 'challenge' }, evening: { kind: 'arena' } };
const save = { kind: 'save-rotation', operationId, expectedVersion: 0, effectiveSlot: 303, days: [normalDay, normalDay, normalDay] };
const toggle = { kind: 'set-rotation-enabled', operationId, expectedVersion: 1, effectiveSlot: 303, intent: 'cancel-start' };
const pin = { kind: 'set-day-override', operationId, expectedVersion: 1, slotIndex: 305, choice: rest };
const read = { available: true, unlocked: true, version: 0, dayIndex: 100, nextMorningSlot: 303, active: null, pending: null, saved: null, days: [] };

async function dispatch(body: unknown, options: { anonymous?: boolean; capped?: boolean; unchanged?: boolean } = {}) {
  const calls: { rpc: string; args: unknown }[] = [];
  const value = { version: 2, effectiveSlot: 305 };
  const database = createDatabase(createClient('http://127.0.0.1:54321', 'test-key', { auth: { persistSession: false }, global: { fetch: async (input, init) => {
    const rpc = new URL(String(input)).pathname.split('/').at(-1)!;
    calls.push({ rpc, args: JSON.parse(String(init?.body)) });
    if (rpc === 'consume_command_rate') return Response.json(null);
    if (rpc === 'schedule_rotations_read') return Response.json({ ok: true, value: read });
    if (options.capped) return Response.json({ code: 'CLCAP' }, { status: 400 });
    if (options.unchanged) return Response.json({ ok: true, value });
    return Response.json({ ok: true, receiptId: operationId, value });
  } } }));
  const response = await handleCommand(new Request('https://game.example', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  }), { allowedOrigins: [], database, verifyActor: async () => {
    if (options.anonymous) throw new Error('missing session');
    return { userId: accountId };
  } });
  return { response, calls, value };
}

it('accepts the full matrix, approved control intents, and exact-slot pin or clear', () => {
  for (const command of [save, toggle, { ...toggle, intent: 'pause' }, { ...toggle, intent: 'keep' }, { ...toggle, intent: 'restart' }, pin, { ...pin, choice: null }]) {
    expect(parseCommand(command)).toEqual(command);
    expect(RECEIPTED_KINDS).toContain(command.kind);
  }
});

it('accepts exact Hard dungeon choices in a saved day, in a rotation, and on an afternoon pin', () => {
  const choice = { ...normalDay.afternoon, difficulty: 'hard' };
  const hardDay = { ...normalDay, afternoon: choice };
  for (const command of [
    { kind: 'edit-schedule', operationId, expectedVersion: 1, phase: 'afternoon', choice },
    { kind: 'edit-day-schedule', operationId, expectedVersion: 1, day: hardDay },
    { ...save, days: [hardDay, normalDay, normalDay] },
    { ...pin, slotIndex: 304, choice },
  ]) expect(parseCommand(command)).toEqual(command);
  for (const extra of [{ difficulty: 'normal' }, { difficulty: undefined }, { dungeonId: 'cinder-aerie' }, { accountId }]) {
    expect(parseCommand({ ...pin, slotIndex: 304, choice: { ...choice, ...extra } })).toBeNull();
  }
});

it('rejects extra identity, malformed versions, dates, choices and phases', () => {
  const day = (choices: object) => ({ ...save, days: [{ ...normalDay, ...choices }, normalDay, normalDay] });
  for (const invalid of [{ ...save, accountId }, { ...save, expectedVersion: -1 }, { ...save, effectiveSlot: 304 }, { ...save, days: [normalDay] },
    { ...save, days: Array(4).fill(normalDay) }, day({ noon: rest }), day({ morning: { kind: 'arena' } }), day({ afternoon: { kind: 'deep', depth: 15 } }),
    day({ afternoon: { kind: 'dungeon', dungeonId: 'wolf-den', dungeonMode: 'challenge' } }), { ...toggle, intent: 'extend' },
    { ...pin, slotIndex: 303, choice: { kind: 'arena' } }, { ...pin, slotIndex: Number.MAX_SAFE_INTEGER }, { ...pin, choice: undefined }]) {
    expect(parseCommand(invalid)).toBeNull();
  }
});

it('reads only the verified owner through the guarded read and does not mark presence', async () => {
  const { response, calls } = await dispatch({ kind: 'read-rotations' });
  expect(response.status).toBe(200);
  expect(response.headers.get('cache-control')).toBe('no-store');
  expect(await response.json()).toEqual({ ok: true, value: read });
  expect(calls).toEqual([{ rpc: 'schedule_rotations_read', args: { actor_id: accountId } }]);
  const anonymous = await dispatch({ kind: 'read-rotations' }, { anonymous: true });
  expect(anonymous.response.status).toBe(401);
  expect(anonymous.calls).toEqual([]);
  const identity = await dispatch({ kind: 'read-rotations', accountId });
  expect(identity.response.status).toBe(400);
  expect(identity.calls.map(({ rpc }) => rpc)).toEqual(['consume_command_rate']);
});

it('sends rotation commands through the shared attempt budget and maps the durable action limit', async () => {
  const { response, calls, value } = await dispatch(pin);
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ ok: true, receiptId: operationId, value });
  expect(calls).toEqual([
    { rpc: 'consume_command_rate', args: { actor_id: accountId, is_creation: false } },
    { rpc: 'rotation_command', args: { actor_id: accountId, operation_id: operationId, input: pin } },
  ]);
  const capped = await dispatch(pin, { capped: true });
  expect(capped.response.status).toBe(409);
  expect(await capped.response.json()).toEqual({ ok: false, code: 'action-limit' });
  const unchanged = await dispatch(pin, { unchanged: true });
  expect(await unchanged.response.json()).toEqual({ ok: true, value });
});

it('validates four exact owner dates, optional frozen results, and a dated Deep', () => {
  const days = [100, 101, 102, 103].map(dayIndex => ({ dayIndex, rotationDay: null, slots: ['morning', 'afternoon', 'evening'].map((phase, part) => ({
    slotIndex: dayIndex * 3 + part, phase, choice: rest as unknown, baseChoice: rest, dayChoice: null, source: 'daily', status: 'future',
  })) }));
  Object.assign(days[0].slots[0], { status: 'ended', choice: null, baseChoice: null, resolvedKind: null });
  Object.assign(days[0].slots[1], { status: 'running', choice: { kind: 'dungeon', dungeonId: 'wolf-den' }, resolvedKind: 'rest', restReason: 'level' });
  Object.assign(days[1].slots[1], { choice: { kind: 'deep', depth: 15 }, source: 'deep' });
  const snapshot = { ...read, days };
  expect(parseScheduleRotationsRead(snapshot)).toEqual(snapshot);
  expect(parseScheduleRotationsRead({ ...read, available: false, unlocked: false })).not.toBeNull();
  expect(parseScheduleRotationsRead(read)).toBeNull();
  expect(parseScheduleRotationsRead({ ...snapshot, nextMorningSlot: 306 })).toBeNull();
  expect(parseScheduleRotationsRead({ ...snapshot, days: [days[1], days[0], ...days.slice(2)] })).toBeNull();
  expect(parseScheduleRotationsRead({ ...snapshot, days: Array(4) })).toBeNull();
  const incorrect = structuredClone(snapshot);
  incorrect.days[1].slots[1].source = 'rotation';
  expect(parseScheduleRotationsRead(incorrect)).toBeNull();
});

it('preserves Hard dated and stored choices alongside both Ironwake segments in the calendar', () => {
  const hard = { ...normalDay.afternoon, difficulty: 'hard' };
  const days = [100, 101, 102, 103].map(dayIndex => ({ dayIndex, rotationDay: null, slots: ['morning', 'afternoon', 'evening'].map((phase, part) => ({
    slotIndex: dayIndex * 3 + part, phase, choice: rest as unknown, baseChoice: rest, dayChoice: null, source: 'daily', status: 'future',
  })) }));
  Object.assign(days[0].slots[1], { choice: hard, baseChoice: hard, source: 'party', restReason: 'hard-locked' });
  Object.assign(days[1].slots[1], { choice: { kind: 'deep', depth: 15, difficulty: 'hard' }, source: 'deep' });
  for (const segment of [1, 2]) Object.assign(days[2].slots[segment], {
    choice: { kind: 'raid', content: 'ironwake-redoubt', mode: 'party', segment }, source: 'raid',
  });
  const snapshot = { ...read, active: Array(3).fill({ ...normalDay, afternoon: hard }), days };
  expect(parseScheduleRotationsRead(snapshot)).toEqual(snapshot);
  for (const extra of [{ difficulty: 'normal' }, { future: true }]) {
    const incorrect = structuredClone(snapshot);
    Object.assign(incorrect.days[1].slots[1].choice as object, extra);
    expect(parseScheduleRotationsRead(incorrect)).toBeNull();
  }
});
