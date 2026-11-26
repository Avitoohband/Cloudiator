import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import type { TransactionSql } from 'postgres';
import { account, admin, anonymous, creation, request, resetIdentity, sql } from '../fixtures/db.ts';
import { createDatabase, createWorkerDatabase } from '../../supabase/functions/_shared/backend/database.ts';
import { handleCommand } from '../../supabase/functions/_shared/backend/commands.ts';
import { makeVerifier } from '../../supabase/functions/_shared/backend/auth.ts';
import { runFriendSpars, simulateFriendSpar } from '../../supabase/functions/_shared/backend/friend-spars.ts';
import type { FriendCommand, FriendsPage, FriendsReadResult } from '../../supabase/functions/_shared/contracts/friends.ts';

const commands = createDatabase(admin);
const worker = createWorkerDatabase(admin);
const appearance = { body: 'female', hair: 'ponytail', skin: 3, hairColor: 5, cloth: 11 } as const;
const failed = (code: string) => ({ ok: false, code });
type Operation = { kind: string; operationId: string } & Record<string, unknown>;
const operation = (kind: string, fields: Record<string, unknown>): Operation => ({ kind, operationId: randomUUID(), ...fields });
type Fighter = Awaited<ReturnType<typeof fighter>>;
type Reply = { ok: true; receiptId: string; value: { id: string; status: string } } | { ok: false; code: string };

async function rpc<T>(name: string, args: Record<string, unknown> = {}) {
  const { data, error } = await admin.rpc(name, args);
  if (error) throw Error(`${name}: ${error.code} ${error.message}`);
  return data as T;
}

async function fighter(provider = 'google') {
  const owner = await account(provider);
  const name = 'Friend ' + randomUUID().slice(0, 8);
  const created = await commands.createGladiator({ userId: owner.id }, { ...creation(name), appearance });
  if (!created.ok) throw Error(`creation refused: ${created.code}`);
  return { ...owner, gid: created.value.gladiatorId, name };
}

const command = (actor: Fighter, input: Operation) =>
  rpc<Reply>('friends_command', { actor_id: actor.id, operation_id: input.operationId, input });
const target = (actor: Fighter, kind: string, player: Fighter) =>
  command(actor, operation(kind, { targetGladiatorId: player.gid }));
const answer = (actor: Fighter, kind: string, id: string, decision?: 'accept' | 'decline') =>
  command(actor, operation(kind, { [kind.includes('spar') ? 'sparId' : 'requestId']: id, ...(decision ? { decision } : {}) }));
async function read(actor: Fighter, pane: string, options: { cursor?: string; target_id?: string } = {}) {
  const result = await rpc<FriendsReadResult>('friends_read', { actor_id: actor.id, pane, ...options });
  if (!result.ok) throw Error(result.code);
  return result.value as FriendsPage;
}
const replay = (actor: Fighter, spar_id: string) => rpc('friend_spar_replay', { actor_id: actor.id, spar_id });
const ROLLBACK = new Error('rollback-only');
async function rollback(run: (tx: TransactionSql) => Promise<void>) {
  await sql.begin(async tx => { await run(tx); throw ROLLBACK; })
    .catch(error => { if (error !== ROLLBACK) throw error; });
}

async function peers(tx: TransactionSql, count: number) {
  // Operator fixture for numeric boundaries. All seeded identities and characters roll back.
  await tx`set local session_replication_role=replica`;
  const rows = await tx`with accounts as (
      insert into auth.users(id) select gen_random_uuid() from generate_series(1,${count}) returning id
    )
    insert into public.gladiators(owner_id,name,stamina_current,stamina_maximum,processed_slot_index,created_at_ms,orientation_end_ms)
      select id,'Seed '||left(replace(id::text,'-',''),12),1,1,0,0,4800000 from accounts
    returning owner_id::text as id,id::text as gid`;
  await tx`set local session_replication_role=origin`;
  return rows as unknown as { id: string; gid: string }[];
}

const txCommand = async (tx: TransactionSql, actor: Fighter, input: Operation): Promise<Reply> =>
  (await tx`select public.friends_command(${actor.id},${input.operationId},${tx.json(input as never)}) as reply`)[0].reply;

function success(value: Reply, status?: string) {
  expect(value).toMatchObject({ ok: true, receiptId: expect.any(String), value: { id: expect.any(String), ...(status ? { status } : {}) } });
  if (!value.ok) throw Error(value.code);
  return value.value.id;
}

async function makeFriends(sender: Fighter, recipient: Fighter) {
  const requestId = success(await target(sender, 'send-friend-request', recipient), 'pending');
  expect(success(await answer(recipient, 'respond-to-friend-request', requestId, 'accept'), 'accepted')).toBe(requestId);
  return requestId;
}

async function gameState() {
  const [row] = await sql`select
    (select jsonb_agg(to_jsonb(g) order by g.id) from public.gladiators g) as gladiators,
    (select jsonb_agg(to_jsonb(b) order by b.gladiator_id) from public.builds b) as builds,
    (select jsonb_agg(to_jsonb(w) order by w.gladiator_id) from public.wallets w) as wallets,
    (select jsonb_agg(to_jsonb(s) order by s.gladiator_id) from public.schedules s) as schedules,
    (select jsonb_agg(to_jsonb(i) order by i.id) from public.item_instances i) as items,
    (select count(*)::int from public.activities) as activities,
    (select count(*)::int from private.settled_slots) as settlements,
    (select count(*)::int from public.wallet_ledger) as ledger,
    (select jsonb_agg(to_jsonb(r) order by to_jsonb(r)::text) from private.arena_ratings r) as arena_ratings,
    (select count(*)::int from public.potion_set_asides) as potions,
    (select count(*)::int from public.gladiator_titles) as titles`;
  return row;
}

const setStance = (gladiatorId: string, stance: 'balanced' | 'offensive' | 'defensive') =>
  sql`update public.builds set current_build=jsonb_set(current_build,'{stance}',to_jsonb(${stance}::text)) where gladiator_id=${gladiatorId}`;

async function useRules(version: string) {
  await sql.begin(async tx => {
    await tx`update private.rules_versions set active=false where active`;
    expect(await tx`update private.rules_versions set active=true where version=${version} returning version`).toHaveLength(1);
  });
}

async function untilBlocked(lockType = 'advisory') {
  for (let i = 0; i < 100; i++) {
    const [{ waiting }] = await sql`select exists(select 1 from pg_locks where locktype=${lockType} and not granted) as waiting`;
    if (waiting) return;
    await new Promise(resolve => setTimeout(resolve, 25));
  }
  throw Error(`Social command did not wait on a ${lockType} lock`);
}

describe('Friends and free spar (SQL37)', () => {
  beforeAll(async () => {
    await resetIdentity();
    await sql`update private.scheduler set enabled=false where singleton`;
  });
  beforeEach(async () => {
    // SQL44 invites reference friend_links. TRUNCATE requires both tables in the same statement.
    await sql`truncate private.friend_links, private.friend_blocks, private.friend_spars,
      private.social_send_limits, private.home_invites`;
  });
  afterAll(() => sql.end());

  it('writes one explicit friendship for crossed requests and concurrent accepts, with participant-only rows and notifications', async () => {
    const [sender, recipient, outsider] = await Promise.all([fighter(), fighter(), fighter()]);
    const outbound = operation('send-friend-request', { targetGladiatorId: recipient.gid });
    const initially = await command(sender, outbound);
    const requestId = success(initially, 'pending');
    expect(await command(sender, outbound)).toEqual(initially);
    expect(await command(sender, { ...outbound, targetGladiatorId: outsider.gid })).toEqual(failed('conflict'));
    const crossed = await target(recipient, 'send-friend-request', sender);
    expect(success(crossed)).toBe(requestId);
    const requested = { id: requestId, player: { gladiatorId: sender.gid, name: sender.name } };
    expect(await read(recipient, 'requests')).toMatchObject({ rows: [requested] });
    expect(await read(recipient, 'notifications')).toMatchObject({ rows: [requested] });
    expect(await read(recipient, 'requests', { target_id: requestId })).toMatchObject({ rows: [requested] });
    const [{ now }] = await sql`select floor(extract(epoch from clock_timestamp())*1000) as now`;
    expect(await commands.seeNotifications({ userId: recipient.id }, {
      kind: 'see-notifications', operationId: randomUUID(), upToMs: Number(now),
    })).toMatchObject({ ok: true });
    expect(await read(recipient, 'notifications')).toMatchObject({ rows: [requested] });
    expect(await read(sender, 'notifications')).toMatchObject({ rows: [] });
    expect(await read(outsider, 'requests')).toMatchObject({ rows: [] });
    expect(await read(outsider, 'notifications')).toMatchObject({ rows: [] });
    expect(await rpc('friends_read', { actor_id: outsider.id, pane: 'requests', target_id: requestId })).toEqual(failed('expired'));
    expect(await read(recipient, 'friends')).toMatchObject({ rows: [] });
    const denied = await answer(outsider, 'respond-to-friend-request', requestId, 'accept');
    expect(denied.ok).toBe(false);
    expect((await answer(sender, 'respond-to-friend-request', requestId, 'accept')).ok).toBe(false);
    const accept = () => answer(recipient, 'respond-to-friend-request', requestId, 'accept');
    const resolved = await Promise.all([accept(), accept()]);
    expect(resolved.filter(result => result.ok)).toHaveLength(1);
    expect(await read(recipient, 'requests')).toMatchObject({ rows: [] });
    const friends = await read(recipient, 'friends');
    expect(friends).toMatchObject({ rows: [requested] });
    expect(JSON.stringify(friends)).not.toContain(sender.id);
    expect(JSON.stringify(friends)).not.toContain(sender.email);
    expect(await read(sender, 'friends')).toMatchObject({ rows: [{ id: requestId, player: { gladiatorId: recipient.gid, name: recipient.name } }] });
  });

  it.each(['decline', 'cancel'] as const)('closes requests on %s and enforces a cooldown through deletion', async action => {
    const [sender, recipient] = await Promise.all([fighter(), fighter()]);
    const requestId = success(await target(sender, 'send-friend-request', recipient), 'pending');
    const resolved = action === 'decline'
      ? await answer(recipient, 'respond-to-friend-request', requestId, 'decline')
      : await answer(sender, 'cancel-friend-request', requestId);
    success(resolved, 'closed');
    expect(await read(sender, 'requests')).toMatchObject({ rows: [] });
    expect(await read(recipient, 'requests')).toMatchObject({ rows: [] });
    expect(await target(sender, 'send-friend-request', recipient)).toEqual(failed('rate-limited'));
    await sql`update private.social_send_limits set created_at=clock_timestamp()-interval '25 hours'`;
    expect(success(await target(sender, 'send-friend-request', recipient), 'pending')).not.toBe(requestId);
  });

  it('uses one unavailability result for a nonexistent target, self and a block, and keeps the block private', async () => {
    const [sender, recipient] = await Promise.all([fighter(), fighter()]);
    const unavailable = failed('player-unavailable');
    expect(await command(sender, operation('send-friend-request', { targetGladiatorId: randomUUID() }))).toEqual(unavailable);
    expect(await target(sender, 'send-friend-request', sender)).toEqual(unavailable);
    const requestId = success(await target(sender, 'send-friend-request', recipient), 'pending');
    success(await target(recipient, 'block-player', sender), 'blocked');
    expect(await target(sender, 'send-friend-request', recipient)).toEqual(unavailable);
    expect(await read(sender, 'blocked')).toMatchObject({ rows: [] });
    expect(await read(recipient, 'blocked')).toMatchObject({ rows: [{ player: { gladiatorId: sender.gid, name: sender.name } }] });
    expect(await read(recipient, 'profile', { target_id: sender.gid })).toMatchObject({ status: 'blocked', requestId: null });
    expect(await read(sender, 'profile', { target_id: recipient.gid })).toMatchObject({ status: 'unavailable', requestId: null });
    expect((await answer(recipient, 'respond-to-friend-request', requestId, 'accept')).ok).toBe(false);
    success(await target(recipient, 'unblock-player', sender), 'unblocked');
    expect(await read(recipient, 'blocked')).toMatchObject({ rows: [] });
    const reopened = success(await target(recipient, 'send-friend-request', sender), 'pending');
    await sql`update private.friend_links set created_at=clock_timestamp()-interval '8 days',
      expires_at=clock_timestamp()-interval '1 day' where id=${reopened}`;
    expect(await read(sender, 'requests')).toMatchObject({ rows: [] });
    expect(await answer(sender, 'respond-to-friend-request', reopened, 'accept')).toEqual(failed('expired'));
  });

  it('verifies the actor at the Edge and refuses unregistered actors and malformed service payloads', async () => {
    const [sender, recipient, email, unregistered] = await Promise.all([fighter(), fighter(), account('email'), account()]);
    const input = operation('send-friend-request', { targetGladiatorId: recipient.gid });
    const dispatch = (token: string, body: unknown) => handleCommand(request(token, body), {
      verifyActor: makeVerifier(admin), database: commands, allowedOrigins: ['http://127.0.0.1:3000'],
    });
    expect((await dispatch(email.token, input)).status).toBe(401);
    expect(await (await dispatch(sender.token, { ...input, actorId: recipient.id })).json()).toEqual(failed('invalid'));
    expect(await rpc('friends_command', { actor_id: unregistered.id, operation_id: input.operationId, input })).toEqual(failed('not-found'));
    expect(await rpc('friends_command', { actor_id: sender.id, operation_id: input.operationId, input: { ...input, unexpected: true } }))
      .toEqual(failed('invalid'));
    const sent = await dispatch(sender.token, input);
    expect(sent.status).toBe(200);
    expect(sent.headers.get('cache-control')).toBe('no-store');
    expect(await sent.json()).toMatchObject({ ok: true, value: { id: expect.any(String), status: 'pending' } });
  });

  it('applies the send budget and the existing receipted action cap without a half-written request', async () => {
    const [sender, recipient] = await Promise.all([fighter(), fighter()]);
    await sql`insert into private.social_send_limits(sender_id,recipient_id,kind,created_at)
      select ${sender.id},${recipient.id},'friend',clock_timestamp()-interval '1 hour' from generate_series(1,10)`;
    expect(await target(sender, 'send-friend-request', recipient)).toEqual(failed('rate-limited'));
    await sql`truncate private.social_send_limits`;
    const input = operation('send-friend-request', { targetGladiatorId: recipient.gid });
    await sql`insert into private.command_days(owner_id,game_day,used)
      values(${sender.id},floor(private.planning_now_ms()/14400000),1000)
      on conflict(owner_id) do update set game_day=excluded.game_day,used=excluded.used`;
    expect(await commands.friendsCommand({ userId: sender.id }, input as FriendCommand)).toEqual(failed('action-limit'));
    expect(await sql`select operation_id from public.operation_receipts where operation_id=${input.operationId}`).toEqual([]);
    expect(await sql`select id from private.friend_links`).toEqual([]);
    expect(await sql`select id from private.social_send_limits`).toEqual([]);
    await sql`update private.command_days set used=999 where owner_id=${sender.id}`;
    const result = await command(sender, input);
    success(result, 'pending');
    expect(await command(sender, input)).toEqual(result);
    expect(await sql`select used from private.command_days where owner_id=${sender.id}`).toEqual([{ used: 1000 }]);
  });

  it('caps sent and received requests, and pages accepted Friends without gaps or cross-account rows', async () => {
    const [sender, recipient] = await Promise.all([fighter(), fighter()]);
    await rollback(async tx => {
      const bulk = await peers(tx, 100);
      await tx`insert into private.friend_links(owner_low,owner_high,sender_id,sender_gladiator_id,recipient_gladiator_id,created_at,expires_at)
        select least(${sender.id}::uuid,g.owner_id),greatest(${sender.id}::uuid,g.owner_id),${sender.id},${sender.gid},g.id,
          clock_timestamp(),clock_timestamp()+interval '7 days'
        from public.gladiators g where g.id=any(${bulk.slice(0,20).map(p => p.gid)}::uuid[])`;
      expect(await txCommand(tx, sender, operation('send-friend-request', { targetGladiatorId: recipient.gid }))).toEqual(failed('requests-full'));
      await tx`delete from private.friend_links`;
      await tx`insert into private.friend_links(owner_low,owner_high,sender_id,sender_gladiator_id,recipient_gladiator_id,created_at,expires_at)
        select least(${recipient.id}::uuid,g.owner_id),greatest(${recipient.id}::uuid,g.owner_id),g.owner_id,g.id,${recipient.gid},
          clock_timestamp(),clock_timestamp()+interval '7 days'
        from public.gladiators g where g.id=any(${bulk.slice(0,40).map(p => p.gid)}::uuid[])`;
      expect(await txCommand(tx, sender, operation('send-friend-request', { targetGladiatorId: recipient.gid }))).toEqual(failed('requests-full'));
      await tx`delete from private.friend_links`;
      await tx`insert into private.friend_links(owner_low,owner_high,sender_id,sender_gladiator_id,recipient_gladiator_id,created_at,expires_at,accepted_at)
        select least(${sender.id}::uuid,g.owner_id),greatest(${sender.id}::uuid,g.owner_id),${sender.id},${sender.gid},g.id,
          clock_timestamp(),clock_timestamp()+interval '7 days',clock_timestamp()
        from public.gladiators g where g.id=any(${bulk.map(p => p.gid)}::uuid[])`;
      expect(await txCommand(tx, sender, operation('send-friend-request', { targetGladiatorId: recipient.gid }))).toEqual(failed('friends-full'));
      const incoming = success(await txCommand(tx, recipient, operation('send-friend-request', { targetGladiatorId: sender.gid })));
      expect(await txCommand(tx, sender, operation('respond-to-friend-request', { requestId: incoming, decision: 'accept' }))).toEqual(failed('friends-full'));
      const list = async (owner: Fighter, cursor: string | null): Promise<FriendsPage> =>
        (await tx`select public.friends_read(${owner.id},'friends',${cursor}::text) as result`)[0].result.value;
      const seen = new Set<string>();
      let cursor: string | null = null;
      let previousTime = Infinity;
      for (let page = 0; page < 5; page++) {
        const { rows, nextCursor } = await list(sender, cursor);
        expect(rows).toHaveLength(20);
        for (const row of rows) {
          expect(seen.has(row.player.gladiatorId)).toBe(false);
          expect(row.createdAtMs).toBeLessThanOrEqual(previousTime);
          previousTime = row.createdAtMs;
          seen.add(row.player.gladiatorId);
        }
        expect(nextCursor === null).toBe(page === 4);
        if (page === 0) await tx`delete from private.friend_links where id=${rows[19].id}`;
        cursor = nextCursor;
      }
      expect(seen).toEqual(new Set(bulk.map(p => p.gid)));
      expect(await list(recipient, null)).toMatchObject({ rows: [] });
    });
  });

  it('counts all unread social notices using the existing seen mark, independent of the page size', async () => {
    const recipient = await fighter();
    await rollback(async tx => {
      const authors = await peers(tx, 23);
      const recent = authors.slice(0, 21).map(player => player.gid);
      await tx`insert into private.friend_links(owner_low,owner_high,sender_id,sender_gladiator_id,recipient_gladiator_id,created_at,expires_at)
        select least(${recipient.id}::uuid,g.owner_id),greatest(${recipient.id}::uuid,g.owner_id),g.owner_id,g.id,${recipient.gid},
          stamp.created_at,stamp.created_at+interval '168 hours'
        from public.gladiators g
        cross join lateral (select case when g.id=any(${recent}::uuid[]) then clock_timestamp()
          when g.id=${authors[21].gid} then clock_timestamp()-interval '2 days'
          else clock_timestamp()-interval '8 days' end as created_at) stamp
        where g.id=any(${authors.map(player => player.gid)}::uuid[])`;
      const page = async (cursor: string | null = null): Promise<FriendsPage> =>
        (await tx`select public.friends_read(${recipient.id},'notifications',${cursor}::text) as reply`)[0].reply.value;
      const first = await page();
      expect(first.rows).toHaveLength(20);
      expect(first.nextCursor).toEqual(expect.any(String));
      expect(first.notificationUnread).toEqual({ count: 21, newestAtMs: first.rows[0].createdAtMs });
      const second = await page(first.nextCursor);
      expect(second.rows).toHaveLength(2);
      expect(second).not.toHaveProperty('notificationUnread');
      const [{ marked }] = await tx`select public.see_notifications(${recipient.id},9007199254740991) as marked`;
      expect(marked).toMatchObject({ ok: true });
      expect(await page()).toMatchObject({ notificationUnread: { count: 0, newestAtMs: null }, rows: first.rows });
    });
  });

  it('limits a sender to five spars per day, a recipient to ten open invites, and an owner to 500 blocks', async () => {
    const [sender, recipient] = await Promise.all([fighter(), fighter()]);
    await makeFriends(sender, recipient);
    await rollback(async tx => {
      await tx`insert into private.social_send_limits(sender_id,recipient_id,kind,created_at)
        select ${sender.id},${recipient.id},'spar',clock_timestamp() from generate_series(1,5)`;
      const invite = operation('send-spar-invite', { targetGladiatorId: recipient.gid });
      expect(await txCommand(tx, sender, invite)).toEqual(failed('rate-limited'));
      await tx`delete from private.social_send_limits where kind='spar'`;
      const bulk = await peers(tx, 10);
      await tx`insert into private.friend_spars(sender_id,recipient_id,sender_gladiator_id,recipient_gladiator_id,created_at,expires_at)
        select g.owner_id,${recipient.id},g.id,${recipient.gid},clock_timestamp(),clock_timestamp()+interval '24 hours'
        from public.gladiators g where g.id=any(${bulk.map(p => p.gid)}::uuid[])`;
      expect(await txCommand(tx, sender, invite)).toEqual(failed('requests-full'));
      await tx`with accounts as (
          insert into auth.users(id) select gen_random_uuid() from generate_series(1,500) returning id
        )
        insert into private.friend_blocks(blocker_id,blocked_id,created_at)
          select ${sender.id},id,clock_timestamp() from accounts`;
      expect(await txCommand(tx, sender, operation('block-player', { targetGladiatorId: recipient.gid }))).toEqual(failed('rate-limited'));
    });
  });

  it('refuses an invite expiring after acceptance starts but before the account lock is released', async () => {
    const [sender, recipient] = await Promise.all([fighter(), fighter()]);
    await makeFriends(sender, recipient);
    const id = success(await target(sender, 'send-spar-invite', recipient), 'pending');
    let accept: ReturnType<typeof answer> | undefined;
    await sql.begin(async tx => {
      await tx`select pg_advisory_xact_lock(hashtextextended(${sender.id}::text,0))`;
      await sql`update private.friend_spars set created_at=clock_timestamp()-interval '24 hours'+interval '2 seconds',
        expires_at=clock_timestamp()+interval '2 seconds' where id=${id}`;
      accept = answer(recipient, 'respond-to-spar-invite', id, 'accept');
      await untilBlocked();
      expect(await tx`select expires_at>clock_timestamp() as live from private.friend_spars where id=${id}`).toEqual([{ live: true }]);
      await tx`select pg_sleep(greatest(0,extract(epoch from
        (select expires_at from private.friend_spars where id=${id})-clock_timestamp()))+0.05)`;
    });
    expect(await accept).toEqual(failed('expired'));
    expect(await read(recipient, 'spars')).toMatchObject({ rows: [] });
    expect(await sql`select accepted_at, recipe from private.friend_spars where id=${id} and accepted_at is not null`).toEqual([]);
  });

  it('requires friendship, allows sender cancellation and recipient decline, and closes an open invite on removal', async () => {
    const [sender, recipient, outsider] = await Promise.all([fighter(), fighter(), fighter()]);
    expect((await target(sender, 'send-spar-invite', recipient)).ok).toBe(false);
    await makeFriends(sender, recipient);
    const first = success(await target(sender, 'send-spar-invite', recipient), 'pending');
    expect(await read(sender, 'friends')).toMatchObject({ rows: [{ openSpar: { id: first, direction: 'outgoing' } }] });
    expect(await read(recipient, 'friends')).toMatchObject({ rows: [{ openSpar: { id: first, direction: 'incoming' } }] });
    expect((await answer(outsider, 'cancel-spar-invite', first)).ok).toBe(false);
    expect((await answer(recipient, 'cancel-spar-invite', first)).ok).toBe(false);
    success(await answer(sender, 'cancel-spar-invite', first), 'closed');
    expect((await read(sender, 'friends')).rows[0]).not.toHaveProperty('openSpar');
    expect(await target(sender, 'send-spar-invite', recipient)).toEqual(failed('rate-limited'));
    const second = success(await target(recipient, 'send-spar-invite', sender), 'pending');
    success(await answer(sender, 'respond-to-spar-invite', second, 'decline'), 'closed');
    expect(await target(recipient, 'send-spar-invite', sender)).toEqual(failed('rate-limited'));
    await sql`update private.social_send_limits set created_at=clock_timestamp()-interval '25 hours'`;
    const third = success(await target(sender, 'send-spar-invite', recipient), 'pending');
    success(await target(recipient, 'remove-friend', sender), 'closed');
    expect((await answer(recipient, 'respond-to-spar-invite', third, 'accept')).ok).toBe(false);
    expect(await read(sender, 'spars')).toMatchObject({ rows: [] });
  });

  it('freezes both effective builds on acceptance and has the worker produce one private, free replay under retained rules', async () => {
    const [sender, recipient, outsider] = await Promise.all([fighter(), fighter(), fighter()]);
    await makeFriends(sender, recipient);
    const [{ version: previous }] = await sql`select version from private.rules_versions where active`;
    await sql`insert into private.rules_versions(version,active) values('v3',false) on conflict do nothing`;
    try {
      await useRules('v1');
      const id = success(await target(sender, 'send-spar-invite', recipient), 'pending');
      await setStance(sender.gid, 'offensive');
      await setStance(recipient.gid, 'defensive');
      const before = await gameState();
      const accept = operation('respond-to-spar-invite', { sparId: id, decision: 'accept' });
      const accepted = await command(recipient, accept);
      expect(success(accepted, 'accepted')).toBe(id);
      expect(await command(recipient, accept)).toEqual(accepted);
      expect(await gameState()).toEqual(before);
      const [{ recipe, rules_version, seven_days }] = await sql`select recipe, rules_version,
        replay_expires_at=accepted_at+interval '7 days' as seven_days from private.friend_spars where id=${id}`;
      expect({ recipe, rules_version, seven_days }).toMatchObject({ rules_version: 'v1', seven_days: true, recipe: expect.anything() });
      expect(JSON.stringify(recipe)).toContain('offensive');
      expect(JSON.stringify(recipe)).toContain('defensive');
      await setStance(sender.gid, 'balanced');
      await setStance(recipient.gid, 'balanced');
      await useRules('v3');
      const beforeWorker = await gameState();
      expect(await runFriendSpars(worker)).toEqual({ claimed: 1, completed: 1, unrecorded: 0 });
      expect(await gameState()).toEqual(beforeWorker);
      const first = await replay(sender, id);
      const second = await replay(recipient, id);
      expect(first).toMatchObject({ ok: true, value: { id, log: { battleId: id, rulesVersion: 'v1',
        participants: [{ name: sender.name, stance: 'offensive' }, { name: recipient.name, stance: 'defensive' }] },
      looks: { [sender.gid]: appearance, [recipient.gid]: appearance } } });
      expect(JSON.stringify(first)).toBe(JSON.stringify(second));
      expect(await replay(outsider, id)).toEqual(failed('replay-expired'));
      expect(JSON.stringify(first)).not.toContain(sender.id);
      expect(JSON.stringify(first)).not.toContain(recipient.id);
      expect(JSON.stringify(first)).not.toMatch(/health-potion|potionUsed|ratingChange|renownReward/);
      success(await target(sender, 'remove-friend', recipient), 'closed');
      expect(await replay(sender, id)).toEqual(first);
      const stored = () => sql`select replay_expires_at,recipe,log from private.friend_spars where id=${id}`;
      const beforeBlock = await stored();
      expect(beforeBlock).toHaveLength(1);
      success(await target(recipient, 'block-player', sender), 'blocked');
      expect(await stored()).toEqual(beforeBlock);
      for (const player of [sender, recipient]) {
        expect(await replay(player, id)).toEqual(failed('replay-expired'));
        expect(await read(player, 'spars')).toMatchObject({ rows: [] });
        expect(await read(player, 'notifications')).toMatchObject({ rows: [] });
      }
      expect(await command(recipient, accept)).toEqual(accepted);
      expect(await replay(recipient, id)).toEqual(failed('replay-expired'));
      success(await target(sender, 'block-player', recipient), 'blocked');
      success(await target(recipient, 'unblock-player', sender), 'unblocked');
      expect(await replay(sender, id)).toEqual(failed('replay-expired'));
      success(await target(sender, 'unblock-player', recipient), 'unblocked');
      expect(await replay(sender, id)).toEqual(first);
      expect(await replay(recipient, id)).toEqual(second);
      expect(await stored()).toEqual(beforeBlock);
      expect(await read(sender, 'friends')).toMatchObject({ rows: [] });
    } finally {
      await useRules(String(previous));
    }
  });

  it('cancels pending invites on a block and finishes accepted spars privately until their original expiry', async () => {
    const [sender, recipient] = await Promise.all([fighter(), fighter()]);
    await makeFriends(sender, recipient);
    const acceptSpar = async () => {
      const id = success(await target(sender, 'send-spar-invite', recipient), 'pending');
      success(await answer(recipient, 'respond-to-spar-invite', id, 'accept'), 'accepted');
      return id;
    };
    const inFlight = await acceptSpar();
    const [claim] = await rpc<{ id: string; leaseToken: string }[]>('claim_friend_spars', { batch_limit: 1 });
    expect(claim.id).toBe(inFlight);
    const unclaimed = await acceptSpar();
    const pending = success(await target(sender, 'send-spar-invite', recipient), 'pending');
    success(await target(recipient, 'block-player', sender), 'blocked');
    expect(await sql`select id from private.friend_spars where id=${pending}`).toEqual([]);
    expect(await answer(recipient, 'respond-to-spar-invite', pending, 'accept')).toEqual(failed('expired'));
    expect(await rpc('complete_friend_spar', {
      spar_id: inFlight, lease_token: claim.leaseToken, result: simulateFriendSpar(claim),
    })).toEqual({ ok: true });
    expect(await runFriendSpars(worker)).toEqual({ claimed: 1, completed: 1, unrecorded: 0 });
    expect(await sql`select id from private.friend_spars where log is not null order by id`)
      .toEqual([inFlight, unclaimed].sort().map(id => ({ id })));
    for (const player of [sender, recipient]) {
      expect(await read(player, 'spars')).toMatchObject({ rows: [] });
      expect(await read(player, 'notifications')).toMatchObject({ rows: [] });
      expect(await replay(player, inFlight)).toEqual(failed('replay-expired'));
    }
    // A retained recipe already beyond its original lifetime is pruned even if the pair is still blocked.
    const [{ id: expired }] = await sql`insert into private.friend_spars(
      sender_id,recipient_id,sender_gladiator_id,recipient_gladiator_id,created_at,expires_at,accepted_at,replay_expires_at,rules_version,seed,recipe)
      select sender_id,recipient_id,sender_gladiator_id,recipient_gladiator_id,
        created_at-interval '169 hours',expires_at-interval '169 hours',accepted_at-interval '169 hours',
        replay_expires_at-interval '169 hours',rules_version,seed,recipe from private.friend_spars where id=${inFlight} returning id`;
    expect(await runFriendSpars(worker)).toEqual({ claimed: 0, completed: 0, unrecorded: 0 });
    expect(await sql`select id from private.friend_spars where id=${expired}`).toEqual([]);
  });

  it('fences completion to the live lease, rejects an unrelated result, and physically purges expired replay inputs', async () => {
    const [sender, recipient] = await Promise.all([fighter(), fighter()]);
    await makeFriends(sender, recipient);
    const id = success(await target(sender, 'send-spar-invite', recipient), 'pending');
    success(await answer(recipient, 'respond-to-spar-invite', id, 'accept'), 'accepted');
    type Claim = { id: string; leaseToken: string };
    const claim = () => rpc<Claim[]>('claim_friend_spars', { batch_limit: 1 });
    const [first] = await claim();
    expect(first.id).toBe(id);
    expect(await claim()).toEqual([]);
    const log = simulateFriendSpar(first);
    const complete = (leaseToken: string, result: unknown) =>
      rpc('complete_friend_spar', { spar_id: id, lease_token: leaseToken, result });
    expect(await complete(first.leaseToken, { ...log, battleId: randomUUID() })).toEqual(failed('invalid-result'));
    await sql`update private.friend_spars set lease_expires_at=clock_timestamp()+interval '2 seconds' where id=${id}`;
    let completing: ReturnType<typeof complete> | undefined;
    await sql.begin(async tx => {
      await tx`select id from private.friend_spars where id=${id} for update`;
      completing = complete(first.leaseToken, log);
      await untilBlocked('transactionid');
      expect(await tx`select lease_expires_at>clock_timestamp() as live from private.friend_spars where id=${id}`).toEqual([{ live: true }]);
      await tx`select pg_sleep(greatest(0,extract(epoch from
        (select lease_expires_at from private.friend_spars where id=${id})-clock_timestamp()))+0.05)`;
    });
    expect(await completing).toEqual(failed('lease-lost'));
    const [second] = await claim();
    expect(second.leaseToken).not.toBe(first.leaseToken);
    expect(await complete(first.leaseToken, log)).toEqual(failed('lease-lost'));
    expect(await complete(second.leaseToken, log)).toMatchObject({ ok: true });
    expect(await replay(sender, id)).toMatchObject({ ok: true });
    const [{ id: expired }] = await sql`insert into private.friend_spars(
      sender_id,recipient_id,sender_gladiator_id,recipient_gladiator_id,created_at,expires_at,accepted_at,replay_expires_at,rules_version,seed,recipe)
      select sender_id,recipient_id,sender_gladiator_id,recipient_gladiator_id,
        created_at-interval '169 hours',expires_at-interval '169 hours',accepted_at-interval '169 hours',
        replay_expires_at-interval '169 hours',rules_version,seed,recipe from private.friend_spars where id=${id} returning id`;
    expect(await replay(sender, expired as string)).toEqual(failed('replay-expired'));
    const ruleReferences = () => sql`select id,rules_version as version from private.friend_spars order by id`;
    const version = log.rulesVersion;
    expect(await ruleReferences()).toEqual([id, expired].sort().map(id => ({ id, version })));
    expect(await claim()).toEqual([]);
    expect(await ruleReferences()).toEqual([{ id, version }]);

    const exhausted = success(await target(sender, 'send-spar-invite', recipient), 'pending');
    success(await answer(recipient, 'respond-to-spar-invite', exhausted, 'accept'), 'accepted');
    for (let attempt = 0; attempt < 3; attempt++) {
      expect(await claim()).toMatchObject([{ id: exhausted, leaseToken: expect.any(String) }]);
      await sql`update private.friend_spars set lease_expires_at=clock_timestamp()-interval '1 second' where id=${exhausted}`;
    }
    expect(await claim()).toEqual([]);
    expect(await replay(sender, exhausted)).toEqual(failed('unavailable'));
    expect(await read(sender, 'spars', { target_id: exhausted })).toMatchObject({ rows: [{ id: exhausted, status: 'replay-failed' }] });
  });

  it('dispatches a spar through the existing scheduler even when there are no ordinary jobs', async () => {
    const [sender, recipient] = await Promise.all([fighter(), fighter()]);
    await makeFriends(sender, recipient);
    const id = success(await target(sender, 'send-spar-invite', recipient), 'pending');
    await rollback(async tx => {
      // These are inert fixtures. The rollback discards the queue insertion before pg_net can make a request.
      await tx`delete from vault.secrets where name in ('game_worker_url','game_worker_secret')`;
      await tx`select vault.create_secret('http://127.0.0.1:9/never-sent','game_worker_url')`;
      await tx`select vault.create_secret('friends-dispatch-fixture-0123456789','game_worker_secret')`;
      await tx`truncate private.jobs, private.dispatch_log cascade`;
      await tx`update private.social_send_limits set created_at=clock_timestamp()-interval '25 hours'`;
      const dispatch = async () => (await tx`select private.dispatch_workers() as result`)[0].result;
      expect(await dispatch()).toMatchObject({ ok: true, dispatched: 0, claimableSpars: 0 });
      expect(await tx`select id from private.social_send_limits`).toEqual([]);
      success(await txCommand(tx, recipient, operation('respond-to-spar-invite', { sparId: id, decision: 'accept' })), 'accepted');
      expect(await dispatch()).toMatchObject({ ok: true, dispatched: 1, claimableSimple: 0, claimableCombat: 0, claimableSpars: 1 });
      expect(await tx`select count(*)::int as queued from private.dispatch_log`).toEqual([{ queued: 1 }]);
    });
  });

  it('denies clients generic access to the private data and service-only RPCs', async () => {
    const actor = await fighter();
    for (const client of [anonymous, actor.client]) {
      for (const table of ['friend_links', 'friend_blocks', 'friend_spars', 'social_send_limits']) {
        expect((await client.schema('private').from(table).select('*')).error?.code).toBe('PGRST106');
      }
      for (const [name, args] of [
        ['friends_read', { actor_id: actor.id, pane: 'friends' }],
        ['friends_command', { actor_id: actor.id, operation_id: randomUUID(), input: {} }],
        ['friend_spar_replay', { actor_id: actor.id, spar_id: randomUUID() }],
        ['claim_friend_spars', { batch_limit: 1 }],
        ['complete_friend_spar', { spar_id: randomUUID(), lease_token: randomUUID(), result: {} }],
      ] as const) {
        expect((await client.rpc(name, args)).error?.code, name).toBe('42501');
      }
    }
  });
});
