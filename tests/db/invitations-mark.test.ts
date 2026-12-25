import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { sql, account, admin, anonymous, resetIdentity, creation, request } from '../fixtures/db.ts';
import { makeVerifier } from '../../supabase/functions/_shared/backend/auth.ts';
import { createDatabase } from '../../supabase/functions/_shared/backend/database.ts';
import { handleCommand } from '../../supabase/functions/_shared/backend/commands.ts';
import type { OwnerState } from '../../supabase/functions/_shared/contracts/reads.ts';

// 2.0.9 (SQL76 section 2, M66): the invitations mark. public.notification_marks.invitations_seen_ms holds how far the account has
// seen its invitations (friend and spar requests, party and raid invites); public.see_invitations moves it as see_notifications moves
// the notifications mark (ruling R3: never back, a future time cut to the database's now, no receipt). Until it is first moved it reads
// as the notifications mark (owner_state's inbox.invitationsSeenMs, ruling R2), so nothing old turns new at release.
const HOUR = 3_600_000;
const database = createDatabase(admin);
const deps = { database, verifyActor: makeVerifier(anonymous), allowedOrigins: ['http://127.0.0.1:3000'] };
beforeEach(resetIdentity);
afterAll(() => sql.end());

async function player() {
  const owner = await account();
  const created = await database.createGladiator({ userId: owner.id }, creation('Mark ' + randomUUID().slice(0, 8)));
  if (!created.ok) throw Error('creation failed');
  const gid = created.value.gladiatorId as string;
  const [{ at }] = await sql`select created_at_ms::float8 as at from public.gladiators where id=${gid}`;
  return { ...owner, gid, createdAtMs: at as number };
}
const inbox = async (who: { client: Awaited<ReturnType<typeof account>>['client'] }) => {
  const { data, error } = await who.client.from('owner_state').select('state').single();
  expect(error).toBeNull();
  return (data!.state as OwnerState).inbox;
};
const see = async (actorId: string | null, upToMs: number | null) => {
  const { data, error } = await admin.rpc('see_invitations', { actor_id: actorId, up_to_ms: upToMs });
  expect(error).toBeNull();
  return data as { ok: boolean; code?: string; value?: { seenMs: number } };
};
const seeNotifications = async (actorId: string, upToMs: number) => {
  const { data, error } = await admin.rpc('see_notifications', { actor_id: actorId, up_to_ms: upToMs });
  expect(error).toBeNull();
  return data as { ok: boolean; value?: { seenMs: number } };
};
const marks = async (ownerId: string) => (await sql`select seen_ms::float8 as seen, invitations_seen_ms::float8 as invitations
  from public.notification_marks where owner_id=${ownerId}`).map(r => ({ seen: r.seen as number, invitations: r.invitations as number | null }))[0];
const dbNow = async () => Number((await sql`select floor(extract(epoch from clock_timestamp())*1000)::bigint as ms`)[0].ms);

describe('the invitations mark', () => {
  it('the invitations mark starts at the notifications mark', async () => {
    const me = await player();
    // No marks row: both read as the gladiator's creation.
    expect(await inbox(me)).toMatchObject({ notificationsSeenMs: me.createdAtMs, invitationsSeenMs: me.createdAtMs });
    // Only seen_ms, as every account has before M66: the invitations mark reads as the notifications mark.
    const later = me.createdAtMs + 60_000;
    await sql`insert into public.notification_marks(owner_id,seen_ms) values(${me.id},${later})`;
    expect(await marks(me.id)).toEqual({ seen: later, invitations: null });
    expect(await inbox(me)).toMatchObject({ notificationsSeenMs: later, invitationsSeenMs: later });
    // A mark before the gladiator's creation still reads as the creation.
    await sql`update public.notification_marks set seen_ms=5 where owner_id=${me.id}`;
    expect(await inbox(me)).toMatchObject({ notificationsSeenMs: me.createdAtMs, invitationsSeenMs: me.createdAtMs });
    // Once moved, it is its own.
    const now = await dbNow();
    const moved = (await see(me.id, now)).value!.seenMs;
    expect(moved).toBe(now);
    expect(moved).toBeGreaterThan(me.createdAtMs);
    expect(await inbox(me)).toMatchObject({ notificationsSeenMs: me.createdAtMs, invitationsSeenMs: moved });
  });

  it('a future mark is cut to now and never moves back', async () => {
    const me = await player();
    // A new row: the invitations mark cut to the database's now, seen_ms 0 (read as no notifications mark).
    const before = await dbNow();
    const ahead = await see(me.id, before + HOUR);
    const after = await dbNow();
    expect(ahead).toEqual({ ok: true, value: { seenMs: expect.any(Number) } });
    const seen = ahead.value!.seenMs;
    expect(seen).toBeGreaterThanOrEqual(before);
    expect(seen).toBeLessThanOrEqual(after);
    expect(await marks(me.id)).toEqual({ seen: 0, invitations: seen });
    expect(await inbox(me)).toMatchObject({ notificationsSeenMs: me.createdAtMs, invitationsSeenMs: seen });
    // A lower time leaves it.
    expect(await see(me.id, seen - 1_000)).toEqual({ ok: true, value: { seenMs: seen } });
    // see_notifications moves only its own mark, up or not at all.
    expect(await seeNotifications(me.id, seen - 500)).toEqual({ ok: true, value: { seenMs: seen - 500 } });
    expect(await marks(me.id)).toEqual({ seen: seen - 500, invitations: seen });
    const notified = (await seeNotifications(me.id, (await dbNow()) + HOUR)).value!.seenMs;
    expect(await marks(me.id)).toEqual({ seen: notified, invitations: seen });
    // see_invitations moves only its own.
    const second = (await see(me.id, (await dbNow()) + HOUR)).value!.seenMs;
    expect(second).toBeGreaterThanOrEqual(notified);
    expect(await marks(me.id)).toEqual({ seen: notified, invitations: second });
    // A row from before M66 (seen_ms only): a lower time leaves the invitations mark at the notifications mark, never below it.
    const old = await player();
    await sql`insert into public.notification_marks(owner_id,seen_ms) values(${old.id},${seen})`;
    expect(await see(old.id, seen - 60_000)).toEqual({ ok: true, value: { seenMs: seen } });
    expect(await marks(old.id)).toEqual({ seen, invitations: seen });
  });

  it('it writes no receipt and refuses a bad time', async () => {
    const me = await player();
    const receipts = async () => (await sql`select count(*)::int as n from public.operation_receipts where owner_id=${me.id}`)[0].n as number;
    const budget = async () => (await sql`select game_day::float8 as day, used from private.command_days where owner_id=${me.id}`).map(r => ({ ...r }));
    const before = await receipts(), charged = await budget();
    for (const bad of [null, -1]) expect(await see(me.id, bad), String(bad)).toEqual({ ok: false, code: 'invalid' });
    expect(await see(null, 0)).toEqual({ ok: false, code: 'unauthenticated' });
    expect(await marks(me.id)).toBeUndefined();
    expect(await see(me.id, 0)).toEqual({ ok: true, value: { seenMs: 0 } });
    // Through the command endpoint: no receipt, and the action cap is not charged.
    const response = await handleCommand(request(me.token, { kind: 'see-invitations', operationId: randomUUID(), upToMs: 1_000 }), deps);
    expect([response.status, await response.json()]).toEqual([200, { ok: true, value: { seenMs: 1_000 } }]);
    expect(await receipts()).toBe(before);
    expect(await budget()).toEqual(charged);
    // No client calls it.
    for (const client of [me.client, anonymous]) expect((await client.rpc('see_invitations', { actor_id: me.id, up_to_ms: 5 })).error).not.toBeNull();
    expect(await marks(me.id)).toEqual({ seen: 0, invitations: 1_000 });
  });
});
