import { randomUUID } from 'node:crypto';
import { setTimeout as pause } from 'node:timers/promises';
import type { TransactionSql } from 'postgres';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { resetIdentity, sql } from '../fixtures/db.ts';
import { fighter, SLOT } from '../fixtures/boundary.ts';

async function resident() {
  const name = 'Home ' + randomUUID().slice(0, 8);
  return { ...await fighter({ name }), name };
}
type Fighter = Awaited<ReturnType<typeof resident>>;
type Fields = Record<string, string | boolean | number>;
type Input = { kind: string; operationId: string } & Fields;
type Failure = { ok: false; code: string };
type Success<T> = { ok: true; receiptId?: string; value: T };
type NoticePage = {
  rows: { id: string; hostName: string; sentAtMs: number; expiresAtMs: number }[];
  nextCursor: string | null;
  unread: { count: number; latestAtMs: number | null };
};
const op = (kind: string, fields: Fields = {}): Input => ({ kind, operationId: randomUUID(), ...fields });
const fail = (code: string): Failure => ({ ok: false, code });
function value<T>(reply: Success<T> | Failure): T {
  if (!reply.ok) throw Error(reply.code);
  return reply.value;
}

async function command(player: Fighter, input: Input, q: typeof sql | TransactionSql = sql) {
  const [{ reply }] = await q<{ reply: Success<{ status: string; id?: string }> | Failure }[]>`
    select public.homes_command(${player.id},${input.operationId},${q.json(input)}) as reply`;
  return reply;
}
async function read<T>(player: Fighter, pane: string, cursor: string | null = null, target: string | null = null) {
  const [{ reply }] = await sql<{ reply: Success<T> | Failure }[]>`
    select public.homes_read(${player.id},${pane},${cursor},${target}) as reply`;
  return reply;
}
const build = (player: Fighter) => command(player,op('build-home',{ expectedTier: 0,quoteRevision: 1 }));
const upgrade = (player: Fighter,expectedTier: number) =>
  command(player,op('upgrade-home',{ expectedTier,quoteRevision: 1 }));
const privacy = (player: Fighter,enabled: boolean) => command(player,op('set-home-invitations',{ enabled }));
const send = (host: Fighter,guest: Fighter) => command(host,op('send-home-invite',{ targetGladiatorId: guest.gid }));
const trophy = (player: Fighter,expectedRevision: number,action: string,spot: number,trophyId?: string) =>
  command(player,op('edit-home-trophy',{ expectedRevision,action,spot,...(trophyId === undefined ? {} : { trophyId }) }));
const visit = (player: Fighter,inviteId: string) => read(player,'visit',null,inviteId);

function inviteId(reply: Awaited<ReturnType<typeof send>>) {
  const id = value(reply).id;
  if (!id) throw Error('Expected home invitation ID');
  return id;
}

async function social(player: Fighter, input: Input) {
  const [{ reply }] = await sql<{ reply: Success<{ id: string }> | Failure }[]>`
    select public.friends_command(${player.id},${input.operationId},${sql.json(input)}) as reply`;
  return value(reply);
}
async function befriend(host: Fighter, guest: Fighter) {
  const { id } = await social(host,op('send-friend-request',{ targetGladiatorId: guest.gid }));
  await social(guest,op('respond-to-friend-request',{ requestId: id,decision: 'accept' }));
  return id;
}
async function invitePair() {
  const host = await resident(),guest = await resident();
  await befriend(host,guest);
  await build(host);
  await privacy(host,true);
  return { host,guest,invite: inviteId(await send(host,guest)) };
}
async function earn(player: Fighter, ...titleIds: string[]) {
  for (const id of titleIds) {
    await sql`insert into public.gladiator_titles(gladiator_id,title_id,earned_at_ms,source)
      values(${player.gid},${id},0,'history') on conflict do nothing`;
  }
}
async function wallet(player: Fighter, amount: number) {
  await sql`update public.wallets set money=${amount} where gladiator_id=${player.gid}`;
}

beforeEach(async () => {
  await resetIdentity();
  await sql`update private.scheduler set enabled=false where singleton`;
});
afterAll(() => sql.end());

describe('SQL44 homes', () => {
  it('opens the vacant plot and builds a private lodge with zero gold', async () => {
    const player = await resident();
    await wallet(player,0);
    expect(value(await read(player,'owner'))).toEqual({
      tier: 0,revision: 0,invitationsEnabled: false,gold: 0,
      nextUpgrade: { tier: 1,gold: 0,spots: 2,quoteRevision: 1 },
      earnedTrophyIds: [],placements: [],openInvites: [],
    });
    const input = op('build-home',{ expectedTier: 0,quoteRevision: 1 });
    const receipt = await command(player,input);
    expect(receipt).toMatchObject({ ok: true,receiptId: expect.any(String),value: { status: 'built' } });
    expect(await command(player,input)).toEqual(receipt);
    expect(await build(player)).toEqual({ ok: true,value: { status: 'unchanged' } });
    expect(value(await read(player,'owner'))).toMatchObject({
      tier: 1,revision: 1,invitationsEnabled: false,gold: 0,
      nextUpgrade: { tier: 2,gold: 60,spots: 4,quoteRevision: 1 },
    });
    expect(await sql`select 1 from public.wallet_ledger where gladiator_id=${player.gid} and reason like 'home-%'`).toEqual([]);
    expect(await sql`select 1 from public.operation_receipts where owner_id=${player.id} and request->>'kind'='build-home'`).toHaveLength(1);
  });

  it('debits each upgrade once under simultaneous requests and respects held gold', async () => {
    const player = await resident();
    await build(player);
    await wallet(player,60);
    await sql`insert into public.reservations(gladiator_id,operation_id,money,status) values(${player.gid},${randomUUID()},1,'held')`;
    expect(value(await read(player,'owner'))).toMatchObject({ gold: 59 });
    expect(await upgrade(player,1)).toEqual(fail('insufficient-funds'));
    await sql`delete from public.reservations where gladiator_id=${player.gid}`;
    const first = op('upgrade-home',{ expectedTier: 1,quoteRevision: 1 });
    const second = op('upgrade-home',{ expectedTier: 1,quoteRevision: 1 });
    const results = await Promise.all([command(player,first),command(player,second)]);
    expect(results.map(reply => value(reply).status).sort()).toEqual(['unchanged','upgraded']);
    const paid = results.findIndex(reply => value(reply).status === 'upgraded');
    const paidInput = paid === 0 ? first : second;
    expect(await command(player,paidInput)).toEqual(results[paid]);
    expect(await command(player,{ ...paidInput,expectedTier: 2 })).toEqual(fail('conflict'));
    await wallet(player,150);
    expect(value(await upgrade(player,2)).status).toBe('upgraded');
    expect(value(await read(player,'owner'))).toMatchObject({ tier: 3,revision: 3,gold: 0,nextUpgrade: null });
    expect(await sql`select money_delta::int as gold,renown_delta::int as renown from public.wallet_ledger
      where gladiator_id=${player.gid} and reason='home-upgrade' order by money_delta`)
      .toEqual([{ gold: -150,renown: 0 },{ gold: -60,renown: 0 }]);
  });

  it('rejects forged fields and stale prices without an upgrade receipt', async () => {
    const player = await resident();
    expect(await upgrade(player,2)).toEqual(fail('conflict'));
    await build(player);
    const input = op('upgrade-home',{ expectedTier: 1,quoteRevision: 1 });
    expect(await command(player,{ ...input,quoteRevision: 2 })).toEqual(fail('conflict'));
    expect(await command(player,{ ...input,expectedTier: '1' })).toEqual(fail('invalid'));
    expect(await command(player,{ ...input,gold: 0 })).toEqual(fail('invalid'));
    expect(value(await read(player,'owner'))).toMatchObject({ tier: 1,gold: 100 });
    expect(await sql`select 1 from public.operation_receipts where owner_id=${player.id} and request->>'kind'='upgrade-home'`).toEqual([]);
  });

  it('rolls back the wallet and tier when the action cap rejects the receipt', async () => {
    const player = await resident();
    await build(player);
    await sql`update private.command_days set used=1000 where owner_id=${player.id}`;
    await expect(upgrade(player,1)).rejects.toMatchObject({ code: 'CLCAP' });
    expect(value(await read(player,'owner'))).toMatchObject({ tier: 1,gold: 100 });
    expect(await sql`select 1 from public.wallet_ledger where gladiator_id=${player.gid} and reason='home-upgrade'`).toEqual([]);
  });

  it('prunes expired Home invitations and old Deep rows while retaining the current Deep attempt', async () => {
    const { host, invite } = await invitePair();
    const old = 1, recent = 253, published = 300;
    const rollback = Error('rollback retention fixture');
    await expect(sql.begin(async q => {
      await q`update private.coordinator set published_slot=${published} where singleton`;
      await q`update private.home_invites set sent_at=statement_timestamp()-interval '49 hours',
        expires_at=statement_timestamp()-interval '1 hour' where id=${invite}`;
      for (const slot of [old, recent]) {
        await q`insert into private.deep_bookings(owner_id,gladiator_id,slot_index,week_start_ms,depth,created_at_ms,status)
          values(${host.id},${host.gid},${slot},private.pve30_week_start(${slot}),15,${slot * SLOT - 1},'started')`;
        await q`insert into private.deep_attempts(owner_id,gladiator_id,slot_index,week_start_ms,depth,started_at_ms)
          values(${host.id},${host.gid},${slot},private.pve30_week_start(${slot}),15,${slot * SLOT})`;
      }
      await q`select private.prune_friend_social()`;
      expect(await q`select 1 from private.home_invites where id=${invite}`).toHaveLength(0);
      expect(await q`select slot_index::int as slot from private.deep_bookings where owner_id=${host.id}`).toEqual([{ slot: recent }]);
      expect(await q`select slot_index::int as slot from private.deep_attempts where owner_id=${host.id}`).toEqual([{ slot: recent }]);
      throw rollback;
    })).rejects.toBe(rollback);
  });

  it('derives trophies from earned titles, including historical titles, and rejects a high spot', async () => {
    const player = await resident();
    await earn(player,'wanderer','founder');
    await build(player);
    expect(value(await read(player,'owner'))).toMatchObject({ earnedTrophyIds: ['wanderer'] });
    expect(await trophy(player,1,'place',1,'bloodied')).toEqual(fail('trophy-unavailable'));
    expect(await trophy(player,1,'place',3,'wanderer')).toEqual(fail('invalid'));
    await earn(player,'bloodied','den-breaker','warlords-end','kingslayer','finalist','victor');
    expect(value(await read(player,'owner'))).toMatchObject({
      earnedTrophyIds: ['wanderer','bloodied','den-breaker','warlords-end','kingslayer','finalist','victor'],
    });
  });

  it('atomically moves, swaps and replaces displays and protects edits with the revision', async () => {
    const player = await resident();
    await earn(player,'wanderer','bloodied','den-breaker');
    await build(player);
    expect(value(await trophy(player,1,'place',1,'wanderer')).status).toBe('placed');
    expect(await trophy(player,1,'place',2,'bloodied')).toEqual(fail('conflict'));
    expect(value(await trophy(player,2,'move',2,'wanderer')).status).toBe('moved');
    expect(value(await trophy(player,3,'place',1,'bloodied')).status).toBe('placed');
    expect(value(await trophy(player,4,'swap',1,'wanderer')).status).toBe('swapped');
    expect(value(await trophy(player,5,'place',1,'den-breaker')).status).toBe('placed');
    await upgrade(player,1);
    expect(value(await read(player,'owner'))).toMatchObject({
      tier: 2,revision: 7,placements: [{ spot: 1,trophyId: 'den-breaker' },{ spot: 2,trophyId: 'bloodied' }],
    });
    expect(value(await trophy(player,7,'put-away',2)).status).toBe('stored');
    expect(await trophy(player,8,'put-away',2)).toEqual({ ok: true,value: { status: 'unchanged' } });
    expect(value(await read(player,'owner'))).toMatchObject({
      revision: 8,placements: [{ spot: 1,trophyId: 'den-breaker' }],earnedTrophyIds: ['wanderer','bloodied','den-breaker'],
    });
  });

  it('requires opt-in and projects only the invited room to the recipient', async () => {
    const host = await resident(),guest = await resident(),outsider = await resident();
    await befriend(host,guest);
    await build(host);
    await earn(host,'wanderer','bloodied');
    await trophy(host,1,'place',2,'wanderer');
    expect(await send(host,guest)).toEqual(fail('unavailable'));
    await privacy(host,true);
    expect(await send(host,outsider)).toEqual(fail('player-unavailable'));
    expect(await send(host,host)).toEqual(fail('player-unavailable'));
    const invitation = op('send-home-invite',{ targetGladiatorId: guest.gid });
    const sent = await command(host,invitation);
    const id = inviteId(sent);
    expect(await command(host,invitation)).toEqual(sent);
    expect(await send(host,guest)).toEqual({ ok: true,value: { status: 'unchanged',id } });
    expect(await sql`select 1 from private.social_send_limits where sender_id=${host.id} and kind='home-invite'`).toHaveLength(1);
    const { rows,unread } = value(await read<NoticePage>(guest,'notifications'));
    expect(rows).toEqual([{ id,hostName: host.name,sentAtMs: expect.any(Number),expiresAtMs: expect.any(Number) }]);
    expect(rows[0].expiresAtMs - rows[0].sentAtMs).toBe(172_800_000);
    expect(unread.count).toBe(1);
    expect(value(await read(outsider,'notifications'))).toMatchObject({ rows: [] });
    expect(await visit(outsider,id)).toEqual(fail('not-found'));
    expect(await visit(guest,randomUUID())).toEqual(fail('not-found'));
    expect(value(await visit(guest,id))).toEqual({
      hostName: host.name,tier: 1,placements: [{ spot: 2,trophyId: 'wanderer' }],
      expiresAtMs: rows[0].expiresAtMs,serverTimeMs: expect.any(Number),
    });
    expect(await visit(guest,id)).toMatchObject({ ok: true });
    await sql`insert into public.notification_marks(owner_id,seen_ms) values(${guest.id},${rows[0].sentAtMs})`;
    expect(value(await read(guest,'notifications'))).toMatchObject({ rows,unread: { count: 0,latestAtMs: null } });
  });

  it.each(['decline-home-invite','revoke-home-invite'] as const)('limits %s to the proper participant', async kind => {
    const { host,guest,invite } = await invitePair();
    expect(await command(kind === 'decline-home-invite' ? host : guest,op(kind,{ inviteId: invite }))).toEqual(fail('not-found'));
    const input = op(kind,{ inviteId: invite });
    const actor = kind === 'decline-home-invite' ? guest : host;
    const reply = await command(actor,input);
    expect(reply).toMatchObject({ ok: true,value: { status: kind === 'decline-home-invite' ? 'declined' : 'revoked',id: invite } });
    expect(await command(actor,input)).toEqual(reply);
    expect(await visit(guest,invite)).toEqual(fail('not-found'));
    expect(await send(host,guest)).toEqual(fail('invite-pair-limit'));
  });

  it.each(['close','remove-friend','block-player'] as const)('never resurrects an invite after %s', async action => {
    const { host,guest,invite } = await invitePair();
    if (action === 'close') {
      await privacy(host,false);
      await privacy(host,true);
    } else {
      await social(host,op(action,{ targetGladiatorId: guest.gid }));
      if (action === 'block-player') await social(host,op('unblock-player',{ targetGladiatorId: guest.gid }));
      await sql`update private.social_send_limits set created_at=clock_timestamp()-interval '25 hours'
        where sender_id=${host.id} and kind='friend'`;
      await befriend(host,guest);
    }
    expect(await visit(guest,invite)).toEqual(fail('not-found'));
    expect(value(await read(host,'owner'))).toMatchObject({ openInvites: [] });
    expect(await send(host,guest)).toEqual(fail('invite-pair-limit'));
  });

  it('limits open invitations and retains the rolling send budget after revocation', async () => {
    const host = await resident();
    const guests = await Promise.all(Array.from({ length: 6 }, () => resident()));
    for (const guest of guests) await befriend(host,guest);
    await build(host);
    await privacy(host,true);
    const active = [];
    for (const guest of guests.slice(0,5)) active.push(inviteId(await send(host,guest)));
    expect(await send(host,guests[5])).toEqual(fail('invite-open-limit'));
    await command(host,op('revoke-home-invite',{ inviteId: active[0] }));
    expect(await send(host,guests[5])).toEqual(fail('invite-limit'));
    await sql`update private.social_send_limits set created_at=clock_timestamp()-interval '24 hours'
      where sender_id=${host.id} and kind='home-invite'`;
    expect(value(await send(host,guests[5])).status).toBe('invited');
  });

  it('rechecks expiry after the invite row lock wait', { timeout: 12_000 }, async () => {
    const { host,guest,invite } = await invitePair();
    expect(await visit(guest,invite)).toMatchObject({ ok: true });
    await sql`with time as (select clock_timestamp()+interval '2 seconds' as expiry)
      update private.home_invites set sent_at=time.expiry-interval '48 hours',expires_at=time.expiry
      from time where id=${invite}`;
    let decline: Promise<Awaited<ReturnType<typeof command>>> | undefined;
    await sql.begin(async q => {
      await q`select id from private.home_invites where id=${invite} for update`;
      decline=command(guest,op('decline-home-invite',{ inviteId: invite }));
      const deadline = Date.now()+1000;
      for (;;) {
        const [{ blocking }] = await q`select exists(select 1 from pg_stat_activity
          where pid<>pg_backend_pid() and query like '%select public.homes_command%' and wait_event_type='Lock') as blocking`;
        if (blocking) break;
        if (Date.now()>deadline) throw Error('Decline did not reach the held invitation row');
        await pause(10);
      }
      const [{ wait_ms }] = await q`select ceil(extract(epoch from (expires_at-clock_timestamp()))*1000)::int as wait_ms
        from private.home_invites where id=${invite}`;
      await pause(Math.max(0,wait_ms)+30);
    });
    expect(await decline).toEqual(fail('not-found'));
    expect(await visit(guest,invite)).toEqual(fail('not-found'));
    expect(value(await read(host,'owner'))).toMatchObject({ openInvites: [] });
  });

  it('pages visible invites once when timestamps are equal', { timeout: 60_000 }, async () => {
    const guest = await resident(),hosts: Fighter[] = [];
    for (let group=0;group<7;group++) hosts.push(...await Promise.all([resident(),resident(),resident()]));
    const hostIds = hosts.map(host => host.gid);
    await sql`insert into private.homes(gladiator_id,tier,invitations_enabled)
      select g.id,1,true from public.gladiators g where g.id in ${sql(hostIds)}`;
    await sql`insert into private.friend_links(owner_low,owner_high,sender_id,sender_gladiator_id,recipient_gladiator_id,
      created_at,expires_at,accepted_at)
      select least(host.owner_id,guest.owner_id),greatest(host.owner_id,guest.owner_id),host.owner_id,host.id,guest.id,
        statement_timestamp()-interval '1 hour',statement_timestamp()+interval '1 hour',statement_timestamp()
      from public.gladiators host cross join public.gladiators guest
      where host.id in ${sql(hostIds)} and guest.id=${guest.gid}`;
    const inserted=await sql`with sampled as (select date_trunc('milliseconds',statement_timestamp()) as sent)
      insert into private.home_invites(host_gladiator_id,recipient_gladiator_id,friend_link_id,sent_at,expires_at)
      select f.sender_gladiator_id,f.recipient_gladiator_id,f.id,sampled.sent,sampled.sent+interval '48 hours'
      from private.friend_links f cross join sampled where f.recipient_gladiator_id=${guest.gid}
      returning id`;
    expect(await read(guest,'notifications','9999999999999999:'+randomUUID())).toEqual(fail('invalid'));
    const first = value(await read<NoticePage>(guest,'notifications'));
    expect(first.rows).toHaveLength(20);
    expect(first.unread.count).toBe(21);
    expect(first.nextCursor).toEqual(expect.any(String));
    const second = value(await read<NoticePage>(guest,'notifications',first.nextCursor));
    expect(second.rows).toHaveLength(1);
    expect(second.nextCursor).toBeNull();
    expect([...first.rows,...second.rows].map(row=>row.id).sort()).toEqual(inserted.map(row=>row.id).sort());
  });

  it('blocks a concurrently sent invite before it can be opened', async () => {
    const host = await resident(),guest = await resident();
    await befriend(host,guest);
    await build(host);
    await privacy(host,true);
    const [sent] = await Promise.all([send(host,guest),social(guest,op('block-player',{ targetGladiatorId: host.gid }))]);
    expect(value(await read(guest,'notifications'))).toMatchObject({ rows: [] });
    expect(value(await read(host,'owner'))).toMatchObject({ openInvites: [] });
    if (sent.ok) expect(await visit(guest,inviteId(sent))).toEqual(fail('not-found'));
    else expect(sent).toEqual(fail('player-unavailable'));
  });

  it('turns off guest access without deleting the room when paused', async () => {
    const { host,guest,invite } = await invitePair();
    const abort = new Error('rollback pause test');
    await sql.begin(async q => {
      await q`update private.home_settings set enabled=false where singleton`;
      const [{ reply }] = await q`select public.homes_read(${guest.id},'visit',null,${invite}) as reply`;
      expect(reply).toEqual(fail('disabled'));
      const [{ notices }] = await q`select public.homes_read(${guest.id},'notifications',null,null) as notices`;
      expect(notices).toEqual({ ok: true, value: { rows: [], nextCursor: null, unread: { count: 0, latestAtMs: null } } });
      expect(await command(host,op('set-home-invitations',{ enabled:false }),q)).toEqual(fail('disabled'));
      throw abort;
    }).catch(error => { if (error !== abort) throw error; });
    expect(await visit(guest,invite)).toMatchObject({ ok: true });
  });

  it('shares the command-attempt budget and leaves the recipient activity signal untouched', async () => {
    const { guest,invite } = await invitePair();
    await sql`delete from private.owner_signals where owner_id=${guest.id}`;
    await sql`delete from private.command_attempts where actor_id=${guest.id}`;
    expect(await visit(guest,invite)).toMatchObject({ ok: true });
    expect(await sql`select 1 from private.owner_signals where owner_id=${guest.id}`).toEqual([]);
    await sql`insert into private.command_attempts(actor_id,is_creation,attempted_at)
      select ${guest.id}::uuid,false,clock_timestamp() from generate_series(1,59)`;
    expect(await visit(guest,invite)).toMatchObject({ ok: false,code: 'rate-limited',retryAfterMs: expect.any(Number) });
    expect(await sql`select 1 from private.command_attempts where actor_id=${guest.id}`).toHaveLength(60);
    expect(await sql`select 1 from private.owner_signals where owner_id=${guest.id}`).toEqual([]);
  });
});
