import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import type { TransactionSql } from 'postgres';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createDatabase } from '../../supabase/functions/_shared/backend/database.ts';
import { account, admin, creation, resetIdentity, sql } from '../fixtures/db.ts';

// Patch 2.0.3 (SQL62, idea 183): the owner Codes tab's database function, public.owner_codes(actor_id, mcp, input). Only a Game Info
// editor (private.game_info_editors), never the MCP credential, lists, makes and cancels redeem codes for any shop item; at most 50
// tab-made codes a UTC day across editors; a Season pass only while its pass runs, never past its end. A code is in plain text only in
// the create answer: the row keeps its digest, the list never holds one. Every call here is the backend's (service_role), as the
// game-info Edge function makes it. A boolean assertion keeps even a test code's text out of failed diagnostics.

const database = createDatabase(admin);
const DAY_MS = 86_400_000;
const forbidden = { ok: false, code: 'forbidden' };
const invalid = { ok: false, code: 'invalid' };
const conflict = { ok: false, code: 'conflict' };
const notFound = { ok: false, code: 'not-found' };
const refused = (reason: string) => ({ ok: false, code: 'invalid', reason });
const dailyCap = { ok: false, code: 'rate-limited', reason: 'daily-cap' };
const rollbackOnly = new Error('rollback only');
const PASS = 'season-pass-winter';
const CODE_SHAPE = /^CAMP(-[0-9A-HJKMNP-TV-Z]{4}){4}$/;
/** The season rewards a code can hold since SQL65 (idea 190), listed after the shop's items in this order. */
const REWARDS = ['oak-banner', 'pine-banner', 'ember-banner', 'ember-hound', 'christmas-deer', 'winter-supporter'];

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Answer = Record<string, any>;
const list = { tab: 'codes', action: 'list' };
const make = (fields: Record<string, unknown> = {}) =>
  ({ tab: 'codes', action: 'create', sku: 'camp-dog', maxRedemptions: 1, validDays: 7, note: 'Owner codes test gift', ...fields });
const cancel = (id: unknown) => ({ tab: 'codes', action: 'cancel', id });

/** The backend's call through the Data API, as service_role. */
async function codes(actorId: string | null, input: unknown, mcp: boolean | null = false): Promise<Answer> {
  const { data, error } = await admin.rpc('owner_codes', { actor_id: actorId, mcp, input });
  if (error) throw Error(`owner_codes: ${error.message}`);
  return data as Answer;
}
/** The same call inside a rollback transaction, as service_role, so it sees that transaction's fixtures. */
async function codesIn(q: TransactionSql, actorId: string, input: unknown): Promise<Answer> {
  await q`set local role service_role`;
  const [row] = await q`select public.owner_codes(${actorId}::uuid, false, ${q.json(input as never)}::jsonb) as answer`;
  await q`reset role`;
  return row.answer as Answer;
}
async function inRollback(run: (q: TransactionSql) => Promise<void>) {
  try {
    await sql.begin(async q => { await run(q); throw rollbackOnly; });
  } catch (error) {
    if (error !== rollbackOnly) throw error;
  }
}

/** Editors this file allowlisted; removed after each case (other rows of the local allowlist are left alone). */
const editors: string[] = [];
async function editor() {
  const owner = await account();
  await sql`insert into private.game_info_editors(user_id) values(${owner.id})`;
  editors.push(owner.id);
  return owner;
}
/** A player with a gladiator, who can redeem a code. */
async function fighter() {
  const owner = await account();
  const made = await database.createGladiator({ userId: owner.id }, creation('Codes ' + randomUUID().slice(0, 8)));
  if (!made.ok) throw Error(`character creation: ${made.code}`);
  return owner;
}
const redeem = (ownerId: string, code: string) =>
  database.redeemCoupon({ userId: ownerId }, { kind: 'redeem-coupon', operationId: randomUUID(), code });
const couponCount = async () => (await sql`select count(*)::int as n from private.coupons`)[0].n as number;
const dbNow = async () => Number((await sql`select floor(extract(epoch from clock_timestamp())*1000)::bigint as now`)[0].now);
/** A code made by the operator script (created_by null), ending `endsInMs` from now. Returns its id. */
const byScript = async (note: string, endsInMs = 7 * DAY_MS) => (await sql`select coupon_id::text as id from private.create_coupon(null,
  'camp-dog',1,floor(extract(epoch from clock_timestamp())*1000)::bigint+${endsInMs}::bigint,${note})`)[0].id as string;
/** Records `count` tab-made codes of today for `by` directly (random digests: no code exists for them). */
const fill = (by: string, count: number) => sql`insert into private.coupons(code_digest,sku,max_redemptions,expires_at_ms,
  created_at_ms,note,created_by) select sha256(convert_to(gen_random_uuid()::text,'UTF8')),'camp-dog',1,
  floor(extract(epoch from clock_timestamp())*1000)::bigint+${DAY_MS}::bigint,floor(extract(epoch from clock_timestamp())*1000)::bigint,
  'Daily cap fixture',${by}::uuid from generate_series(1,${count}::int)`;
/** Moves every tab-made code of today to yesterday, so each case counts only its own codes against the day's 50. */
async function freshDay() {
  const [{ present }] = await sql`select exists(select 1 from information_schema.columns where table_schema='private'
    and table_name='coupons' and column_name='created_by') as present`;
  if (present) await sql`update private.coupons set created_at_ms=created_at_ms-${DAY_MS}::bigint where created_by is not null
    and created_at_ms>=floor(extract(epoch from clock_timestamp())*1000/${DAY_MS}::bigint)::bigint*${DAY_MS}::bigint`;
}
async function waitFor(check: () => Promise<boolean>, timeoutMs = 10_000) {
  const end = Date.now() + timeoutMs;
  while (!(await check())) {
    if (Date.now() > end) throw Error('timed out waiting');
    await new Promise(resolve => setTimeout(resolve, 50));
  }
}
/** Sessions waiting for the tab's advisory lock (its 64-bit key split into classid and objid). */
const lockWaiters = async () => (await sql`select count(*)::int as n from pg_locks l where l.locktype='advisory' and not l.granted
  and l.objsubid=1 and l.classid::bigint=((hashtextextended('owner-codes',0)>>32)&4294967295)
  and l.objid::bigint=(hashtextextended('owner-codes',0)&4294967295)`)[0].n as number;

beforeAll(async () => {
  // A run must not straddle a UTC midnight (it resets the day's count); wait out the last 20 seconds of a UTC day.
  const left = DAY_MS - (await dbNow()) % DAY_MS;
  if (left < 20_000) await new Promise(resolve => setTimeout(resolve, left + 1_000));
});
beforeEach(async () => { await resetIdentity(); await freshDay(); });
afterEach(async () => { await sql`delete from private.game_info_editors where user_id = any(${editors.splice(0)}::uuid[])`; });
afterAll(() => sql.end());

describe('owner codes (SQL62)', () => {
  it('refuses anyone but a Game Info editor, and the MCP credential, for every action, storing nothing', async () => {
    const stranger = await account(), owner = await editor();
    const scripted = await byScript('Script gift a stranger tries to cancel');
    const before = await couponCount();
    for (const input of [list, make(), cancel(scripted)]) {
      for (const [actorId, mcp, who] of [[stranger.id, false, 'stranger'], [null, false, 'nobody'], [null, true, 'MCP'],
        [owner.id, true, 'editor as MCP'], [owner.id, null, 'editor, caller kind missing']] as const) {
        expect(await codes(actorId, input, mcp), `${input.action} by ${who}`).toEqual(forbidden);
      }
    }
    expect(await couponCount()).toBe(before);
    expect(await sql`select revoked_at_ms from private.coupons where id=${scripted}::uuid`).toEqual([{ revoked_at_ms: null }]);
  });

  it('refuses an editor whose allowlist row was removed after a first code, for every action, storing nothing more', async () => {
    const owner = await editor();
    const first = await codes(owner.id, make({ note: 'Before removal' }));
    expect(first.ok).toBe(true);
    await sql`delete from private.game_info_editors where user_id=${owner.id}`;
    const before = await couponCount();
    for (const input of [list, make({ note: 'After removal' }), cancel(first.coupon.id)]) {
      expect(await codes(owner.id, input), input.action).toEqual(forbidden);
    }
    expect(await couponCount()).toBe(before);
    expect(await sql`select revoked_at_ms from private.coupons where id=${first.coupon.id}::uuid`).toEqual([{ revoked_at_ms: null }]);
  });

  it('makes a code an editor can redeem once: the answer holds the code, the row holds only its digest and created_by', async () => {
    const owner = await editor(), first = await fighter(), second = await fighter();
    const before = await dbNow();
    const made = await codes(owner.id, make({ note: '  Gift for a tester  ' }));
    const after = await dbNow();
    expect(Object.keys(made).sort()).toEqual(['code', 'coupon', 'ok']);
    expect(made.coupon).toEqual({ id: expect.any(String), sku: 'camp-dog', maxRedemptions: 1, redemptions: 0,
      expiresAtMs: expect.any(Number), revokedAtMs: null, createdAtMs: expect.any(Number), note: 'Gift for a tester', byScript: false });
    expect(made.coupon.createdAtMs >= before && made.coupon.createdAtMs <= after).toBe(true);
    const span = made.coupon.expiresAtMs - made.coupon.createdAtMs;
    expect(span <= 7 * DAY_MS && span > 7 * DAY_MS - 5_000).toBe(true);
    expect(CODE_SHAPE.test(made.code)).toBe(true);
    const [row] = await sql`select c.code_digest=private.coupon_code_digest(${made.code}) as digest, c.created_by::text as by,
      strpos(to_jsonb(c)::text, ${made.code})=0 as no_plain_code from private.coupons c where c.id=${made.coupon.id}::uuid`;
    expect(row).toEqual({ digest: true, by: owner.id, no_plain_code: true });
    expect(await redeem(first.id, made.code)).toMatchObject({ ok: true, value: { sku: 'camp-dog' } });
    expect(await redeem(second.id, made.code)).toEqual(notFound);
  });

  it('refuses bad fields with their reasons', async () => {
    const owner = await editor();
    const before = await couponCount();
    const { note: _note, ...noNote } = make();
    const cases: [unknown, object][] = [
      [make({ maxRedemptions: 0 }), refused('uses')], [make({ maxRedemptions: 1001 }), refused('uses')],
      [make({ maxRedemptions: -3 }), refused('uses')], [make({ maxRedemptions: 1e20 }), refused('uses')],
      [make({ validDays: 0 }), refused('days')], [make({ validDays: 91 }), refused('days')],
      [make({ note: '' }), refused('note')], [make({ note: '   ' }), refused('note')], [make({ note: 'x'.repeat(201) }), refused('note')],
      [make({ sku: 'no-such-item' }), refused('sku')], [make({ sku: 'skin:no-such-skin' }), refused('sku')],
      [make({ extra: true }), invalid], [noNote, invalid], [make({ maxRedemptions: 1.5 }), invalid], [make({ validDays: '7' }), invalid],
      [make({ note: 5 }), invalid], [make({ sku: null }), invalid], [{ tab: 'codes', action: 'grant' }, invalid],
      [{ tab: 'feedback', action: 'list' }, invalid], [{ ...list, extra: 1 }, invalid], [cancel('not-a-uuid'), invalid],
      [cancel(7), invalid], [{ ...cancel(randomUUID()), note: 'x' }, invalid], [[], invalid], ['codes', invalid], [null, invalid],
    ];
    for (const [input, answer] of cases) expect(await codes(owner.id, input), JSON.stringify(input).slice(0, 90)).toEqual(answer);
    expect(await couponCount()).toBe(before);
    // The edges are accepted: 1,000 uses, 90 days, a 200-character note.
    const edge = await codes(owner.id, make({ maxRedemptions: 1000, validDays: 90, note: 'y'.repeat(200) }));
    expect(edge).toMatchObject({ ok: true, coupon: { maxRedemptions: 1000, note: 'y'.repeat(200) } });
    expect(edge.coupon.expiresAtMs - edge.coupon.createdAtMs > 89 * DAY_MS).toBe(true);
  });

  it('refuses a note that contains a stored code', async () => {
    const owner = await editor();
    const made = await codes(owner.id, make());
    const before = await couponCount();
    expect(await codes(owner.id, make({ note: `Same as ${made.code.toLowerCase()}, for Chuchi` }))).toEqual(refused('note-code'));
    expect(await couponCount()).toBe(before);
  });

  it('offers a Season pass only while it runs and never past its end', async () => {
    const owner = await editor();
    const item = (answer: Answer) => (answer.items as Answer[]).find(entry => entry.sku === PASS);
    // The local Winter pass is a draft: listed, not pickable, refused.
    expect(item(await codes(owner.id, list))).toEqual({ sku: PASS, onSale: false, pickable: false, passEndsAtMs: null });
    expect(await codes(owner.id, make({ sku: PASS }))).toEqual(refused('no-pass'));
    /** Publishes the pass with its dates `days` from today's UTC midnight; returns its end in ms. */
    const publish = async (q: TransactionSql, starts: number, salesEnd: number, ends: number) => {
      const [row] = await q`update private.season_passes set starts_at=date_trunc('day',clock_timestamp(),'UTC')+make_interval(days=>${starts}::int),
        sales_end_at=date_trunc('day',clock_timestamp(),'UTC')+make_interval(days=>${salesEnd}::int),
        ends_at=date_trunc('day',clock_timestamp(),'UTC')+make_interval(days=>${ends}::int),
        claims_end_at=date_trunc('day',clock_timestamp(),'UTC')+make_interval(days=>${ends + 7}::int), status='published'
        where access_sku=${PASS} and status='draft' returning (extract(epoch from ends_at)*1000)::bigint as ends`;
      return Number(row.ends);
    };
    // Running and on sale, ending at the UTC midnight 11 days ahead: 10 days fit, 11 run past its end.
    await inRollback(async q => {
      const endsAtMs = await publish(q, -17, 8, 11);
      expect(item(await codesIn(q, owner.id, list))).toEqual({ sku: PASS, onSale: true, pickable: true, passEndsAtMs: endsAtMs });
      const fits = await codesIn(q, owner.id, make({ sku: PASS, validDays: 10 }));
      expect(fits).toMatchObject({ ok: true, coupon: { sku: PASS } });
      expect(fits.coupon.expiresAtMs <= endsAtMs).toBe(true);
      expect(await codesIn(q, owner.id, make({ sku: PASS, validDays: 11 }))).toEqual(refused('after-pass-end'));
    });
    // Its sale over, the pass still running: pickable, not on sale.
    await inRollback(async q => {
      const endsAtMs = await publish(q, -25, -1, 3);
      expect(item(await codesIn(q, owner.id, list))).toEqual({ sku: PASS, onSale: false, pickable: true, passEndsAtMs: endsAtMs });
      expect(await codesIn(q, owner.id, make({ sku: PASS, validDays: 2 }))).toMatchObject({ ok: true });
    });
    // The pass over: not pickable, refused.
    await inRollback(async q => {
      await publish(q, -40, -14, -12);
      expect(item(await codesIn(q, owner.id, list))).toEqual({ sku: PASS, onSale: false, pickable: false, passEndsAtMs: null });
      expect(await codesIn(q, owner.id, make({ sku: PASS, validDays: 1 }))).toEqual(refused('no-pass'));
    });
  });

  it('allows 50 codes a UTC day across editors; the 51st is rate-limited daily-cap; script-made codes do not count', async () => {
    const first = await editor(), second = await editor();
    await fill(first.id, 48);
    await byScript('Script gift on a capped day');
    expect((await codes(second.id, list)).madeToday).toBe(48);
    expect(await codes(second.id, make())).toMatchObject({ ok: true });
    expect(await codes(first.id, make())).toMatchObject({ ok: true });
    expect((await codes(first.id, list)).madeToday).toBe(50);
    const before = await couponCount();
    expect(await codes(second.id, make())).toEqual(dailyCap);
    expect(await couponCount()).toBe(before);
    // Yesterday's codes do not count.
    await freshDay();
    expect(await codes(second.id, make())).toMatchObject({ ok: true });
  });

  it('lets only one of two racing creates take the 50th slot', async () => {
    const owner = await editor();
    await fill(owner.id, 49);
    const holder = await sql.reserve();
    try {
      // Hold the tab's lock so both creates are waiting on it at once, then let them go.
      await holder`begin`;
      await holder`select pg_advisory_xact_lock(hashtextextended('owner-codes',0))`;
      const racing = [codes(owner.id, make({ note: 'Race one' })), codes(owner.id, make({ note: 'Race two' }))];
      await waitFor(async () => (await lockWaiters()) === 2);
      await holder`commit`;
      const results = await Promise.all(racing);
      expect(results.filter(result => result.ok === true).length).toBe(1);
      expect(results.filter(result => result.ok !== true)).toEqual([dailyCap]);
      expect((await codes(owner.id, list)).madeToday).toBe(50);
    } finally {
      holder.release();
    }
  });

  it('lists the 50 newest with uses, ends, note and byScript, and never a code or a digest', async () => {
    const owner = await editor();
    const scripted = await byScript('Listed script gift');
    const made = await codes(owner.id, make({ maxRedemptions: 3, note: 'Listed tab gift' }));
    const listed = await codes(owner.id, list);
    expect(Object.keys(listed).sort()).toEqual(['codes', 'items', 'madeToday', 'ok']);
    expect(listed.ok).toBe(true);
    expect(listed.madeToday).toBe(1);
    const entries = listed.codes as Answer[];
    expect(entries.length).toBe(Math.min(50, await couponCount()));
    expect(entries[0]).toEqual(made.coupon);
    expect(entries[1]).toEqual({ id: scripted, sku: 'camp-dog', maxRedemptions: 1, redemptions: 0, expiresAtMs: expect.any(Number),
      revokedAtMs: null, createdAtMs: expect.any(Number), note: 'Listed script gift', byScript: true });
    for (const entry of entries) {
      expect(Object.keys(entry).sort()).toEqual(['byScript', 'createdAtMs', 'expiresAtMs', 'id', 'maxRedemptions', 'note',
        'redemptions', 'revokedAtMs', 'sku']);
    }
    expect(entries.every((entry, n) => n === 0 || entries[n - 1].createdAtMs >= entry.createdAtMs)).toBe(true);
    const text = JSON.stringify(listed);
    expect(text.includes(made.code)).toBe(false);
    expect(/CAMP-[0-9A-Z]{4}|TEST-[0-9A-F]{4}|[0-9a-f]{64}/i.test(text)).toBe(false);
  });

  it('marks items on sale: a Christmas skin outside its event is onSale false, the Camp dog true', async () => {
    const owner = await editor();
    const skin = 'skin:yule-night-watch';
    const items = (await codes(owner.id, list)).items as Answer[];
    expect(items.map(entry => entry.sku)).toEqual([...(await sql`select sku from public.paid_catalog order by sort, sku`).map(row => row.sku), ...REWARDS]);
    for (const entry of items) expect(Object.keys(entry).sort()).toEqual(['onSale', 'passEndsAtMs', 'pickable', 'sku']);
    const bySku = (sku: string) => items.find(entry => entry.sku === sku);
    expect(bySku('camp-dog')).toEqual({ sku: 'camp-dog', onSale: true, pickable: true, passEndsAtMs: null });
    expect(bySku('skin:ashroad-ronin')).toEqual({ sku: 'skin:ashroad-ronin', onSale: true, pickable: true, passEndsAtMs: null });
    expect(bySku(skin)).toEqual({ sku: skin, onSale: false, pickable: true, passEndsAtMs: null });
    // An item off sale can still be given.
    expect(await codes(owner.id, make({ sku: skin }))).toMatchObject({ ok: true, coupon: { sku: skin } });
    // During its event the skin is on sale.
    await inRollback(async q => {
      const start = (await dbNow()) - DAY_MS, end = start + 14 * DAY_MS;
      const [announcement] = await q`insert into public.game_messages(kind,title,preview,body,action,published_at_ms)
        select 'admin',e.title,e.preview,jsonb_build_array(jsonb_build_object('p',e.title)),'open-event',${start - 1}::bigint
        from private.cosmetic_events e where e.id='christmas-2026' returning id::int as id`;
      await q`update private.cosmetic_events set status='published',starts_at=to_timestamp(${start}::float8/1000),
        ends_at=to_timestamp(${end}::float8/1000),published_at=to_timestamp(${start - 1}::float8/1000),
        message_id=${announcement.id},approval_ref='local fixture',checkout_paused=false where id='christmas-2026'`;
      const during = (await codesIn(q, owner.id, list)).items as Answer[];
      expect(during.find(entry => entry.sku === skin)).toEqual({ sku: skin, onSale: true, pickable: true, passEndsAtMs: null });
    });
  });

  it('lists the season rewards, never on sale and pickable, and makes a code that gives the Christmas deer (SQL65, idea 190)', async () => {
    const owner = await editor(), player = await fighter();
    const items = (await codes(owner.id, list)).items as Answer[];
    expect(items.slice(-REWARDS.length)).toEqual(REWARDS.map(sku => ({ sku, onSale: false, pickable: true, passEndsAtMs: null })));
    const made = await codes(owner.id, make({ sku: 'christmas-deer', note: 'Deer for a tester' }));
    expect(made).toMatchObject({ ok: true, coupon: { sku: 'christmas-deer' } });
    expect(await redeem(player.id, made.code)).toMatchObject({ ok: true, value: { sku: 'christmas-deer' } });
    expect(await sql`select source from public.entitlements where owner_id=${player.id}::uuid and sku='christmas-deer' and status='active'`)
      .toEqual([{ source: 'coupon' }]);
    expect(await codes(owner.id, make({ sku: 'season-pass-autumn' }))).toEqual(refused('sku'));
  });

  it('cancels an active code once: then conflict; unknown id not-found; a used-up or ended code conflict', async () => {
    const owner = await editor(), player = await fighter();
    const made = await codes(owner.id, make());
    const cancelled = await codes(owner.id, cancel(made.coupon.id));
    expect(cancelled).toEqual({ ok: true, coupon: { ...made.coupon, revokedAtMs: expect.any(Number) } });
    expect(await codes(owner.id, cancel(made.coupon.id))).toEqual(conflict);
    expect(await redeem(player.id, made.code)).toEqual(notFound);
    expect(await codes(owner.id, cancel(randomUUID()))).toEqual(notFound);
    const usedUp = await codes(owner.id, make());
    expect(await redeem(player.id, usedUp.code)).toMatchObject({ ok: true });
    expect(await codes(owner.id, cancel(usedUp.coupon.id))).toEqual(conflict);
    const ended = await byScript('Ended script gift', -1_000);
    expect(await codes(owner.id, cancel(ended))).toEqual(conflict);
    expect(await sql`select revoked_at_ms from private.coupons where id = any(${[usedUp.coupon.id, ended]}::uuid[])`)
      .toEqual([{ revoked_at_ms: null }, { revoked_at_ms: null }]);
    // A code the operator script made can be cancelled from the tab too.
    const scripted = await byScript('Active script gift');
    expect(await codes(owner.id, cancel(scripted))).toMatchObject({ ok: true, coupon: { id: scripted, byScript: true } });
  });

  it('grants execute on owner_codes to service_role only', async () => {
    expect(await sql`select p.prosecdef as definer, p.proconfig as config, p.proacl::text as acl, p.provolatile as volatility,
      has_function_privilege('anon', p.oid, 'EXECUTE') as anon, has_function_privilege('authenticated', p.oid, 'EXECUTE') as authenticated
      from pg_proc p where p.oid=to_regprocedure('public.owner_codes(uuid,boolean,jsonb)')`).toEqual([{ definer: false,
      config: ['search_path=""'], acl: '{postgres=X/postgres,service_role=X/postgres}', volatility: 'v', anon: false, authenticated: false }]);
    // A player's token cannot reach it through the Data API.
    const player = await account();
    const { data, error } = await player.client.rpc('owner_codes', { actor_id: player.id, mcp: false, input: list });
    expect({ data, refused: error !== null }).toEqual({ data: null, refused: true });
    // The maker column: an account's deletion keeps its codes, unattributed.
    expect(await sql`select pg_get_constraintdef(c.oid) as def from pg_constraint c where c.conrelid='private.coupons'::regclass
      and c.contype='f' and c.conkey=array[(select a.attnum from pg_attribute a where a.attrelid='private.coupons'::regclass
      and a.attname='created_by')]::smallint[]`).toEqual([{ def: 'FOREIGN KEY (created_by) REFERENCES auth.users(id) ON DELETE SET NULL' }]);
  });

  it('ships M54 completed from 62-owner-codes.sql: the column, the function verbatim, its ACL, then the reload', () => {
    // Would catch: a migration that drifts from the tested source, loses an ACL, or adds any other statement.
    const dir = new URL('../../supabase/migrations/', import.meta.url);
    const all = readdirSync(dir).filter(name => name.endsWith('.sql')).sort();
    const files = all.filter(name => name.endsWith('_owner_codes.sql'));
    expect(files).toHaveLength(1);
    expect(files[0]).toMatch(/^\d{14}_owner_codes\.sql$/);
    // The 54th migration, after M53 (codes for any shop item).
    expect(all[52]).toBe('20261208113219_codes_any_item.sql');
    expect(all[53]).toBe(files[0]);
    const m54 = readFileSync(new URL(files[0], dir), 'utf8');
    expect(m54).not.toContain('\r');
    const source = readFileSync(new URL('../../supabase/sql/62-owner-codes.sql', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
    const header = m54.match(/^(?:--[^\n]*\n)+/)?.[0] ?? '';
    for (const token of ['Supabase CLI 2.120.0', 'db pull owner_codes --local --schema public,private --diff-engine pg-delta --yes',
      'supabase/sql/62-owner-codes.sql', 'M01-M53']) expect(header, token).toContain(token);
    // The source between begin and its reload: the column (with its foreign key and index) and the backend's grants before the
    // functions, each function followed by its ACL.
    const sections = source.match(/\nbegin;\n\n(-- 1\. Who made a code in the tab\.\n[^]*?\n)\nnotify pgrst, 'reload schema';\ncommit;\n$/)![1];
    const order = ['add column if not exists created_by uuid references auth.users(id) on delete set null;',
      'create index if not exists coupons_created_by_idx', 'grant insert on private.coupons to service_role;',
      'grant execute on function private.create_coupon(text,text,integer,bigint,text) to service_role;',
      'create or replace function private.owner_code_json(',
      'revoke all on function private.owner_code_json(private.coupons) from public,anon,authenticated;',
      'grant execute on function private.owner_code_json(private.coupons) to service_role;', 'create or replace function public.owner_codes(',
      'revoke all on function public.owner_codes(uuid,boolean,jsonb) from public,anon,authenticated;',
      'grant execute on function public.owner_codes(uuid,boolean,jsonb) to service_role;'];
    const at = order.map(token => sections.indexOf(token));
    expect(at.every(n => n >= 0), 'every statement present').toBe(true);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
    expect(sections).not.toMatch(/security definer/i);
    // Exactly: the header, SET LOCAL, those sections verbatim, then the reload, last.
    const set = 'SET local check_function_bodies = off;\n\n';
    const expected = header + '\n' + set + "-- Completion 2: the source's sections 1-3, verbatim.\n" + sections + '\n'
      + '-- Completion 3.\n' + "notify pgrst, 'reload schema';\n";
    expect(m54 === expected, 'M54 is the completed source').toBe(true);
  });

  it('ships M57 generated by db pull and completed verbatim from 65-codes-season-rewards.sql, then the reload (idea 190)', () => {
    // Would catch: a migration that drifts from the tested source, loses an ACL or the replay block, adds any other statement, or
    // loses its place after M56.
    const dir = new URL('../../supabase/migrations/', import.meta.url);
    const all = readdirSync(dir).filter(name => name.endsWith('.sql')).sort();
    const files = all.filter(name => name.endsWith('_codes_season_rewards.sql'));
    expect(files).toHaveLength(1);
    expect(files[0]).toMatch(/^\d{14}_codes_season_rewards\.sql$/);
    expect(all[55]).toBe('20261209151038_welcome_gift.sql');
    expect(all[56]).toBe(files[0]);
    const m57 = readFileSync(new URL(files[0], dir), 'utf8');
    expect(m57).not.toContain('\r');
    const header = m57.match(/^(?:--[^\n]*\n)+/)?.[0] ?? '';
    for (const token of ['Supabase CLI 2.120.0', 'db pull codes_season_rewards --local --schema public,private --diff-engine pg-delta --yes',
      'supabase/sql/65-codes-season-rewards.sql', 'M01-M56']) expect(header, token).toContain(token);
    const source = readFileSync(new URL('../../supabase/sql/65-codes-season-rewards.sql', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
    const sections = source.match(/\nbegin;\n\n(-- 1\. A code holds any product\.[^]*?\n)\n-- The Data API learns[^\n]*\nnotify pgrst, 'reload schema';\n\ncommit;\n$/)![1];
    expect(sections).toContain('-- BEGIN SQL65 RESTATEMENTS');
    expect(m57.slice(header.length)).toBe("\nSET local check_function_bodies = off;\n\n-- Completion 2: the source's sections 1-5, verbatim.\n"
      + sections + "\n-- Completion 3.\nnotify pgrst, 'reload schema';\n");
  });
});
