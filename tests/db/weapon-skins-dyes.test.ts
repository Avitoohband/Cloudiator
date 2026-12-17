import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { TransactionSql } from 'postgres';
import { account, admin, anonymous, creation, resetIdentity, sql } from '../fixtures/db.ts';
import { createDatabase } from '../../supabase/functions/_shared/backend/database.ts';
import { createPaymentStore } from '../../supabase/functions/_shared/backend/payments.ts';
import type { PaymentOutcome, Sku } from '../../supabase/functions/_shared/contracts/payments.ts';
import { DYE_IDS, DYE_MS, DYE_PACK_IDS, DYE_PACKS, DYE_RENOWN, type DyeId } from '../../supabase/functions/_shared/domain/dyes.ts';
import { WEAPON_SKINS, type WeaponSkinId } from '../../supabase/functions/_shared/domain/weapon-skins.ts';

// 2.0.4 weapon skins and dyes (supabase/sql/70-weapon-skins-dyes.sql; spec docs/superpowers/specs/2026-12-17-skins-and-dyes-build-design.md).
// Weapon skins are one-per-account entitlements (weapon-skin:<theme>-<kind>); dyes are units in public.dye_stock, used one at a
// time for 30 days into public.dye_colors (Avi, 17 Dec: one running color covers armor and weapon; the same color again adds 30 days).
const database = createDatabase(admin);
const store = createPaymentStore(admin);
const DAY = 86_400_000;
const SLOT_MS = 4_800_000;
const WEAPON_SKIN_IDS = Object.keys(WEAPON_SKINS) as WeaponSkinId[];
const invalid = { ok: false, code: 'invalid' };
const notFound = { ok: false, code: 'not-found' };
const conflict = { ok: false, code: 'conflict' };
/** The worn extras every public and owner look carries when nothing new is worn. */
const NO_EXTRAS = { weaponSkin: null, showWeapon: false, showShield: false };

async function fighter() {
  const owner = await account();
  const created = await database.createGladiator({ userId: owner.id }, creation('Dye ' + randomUUID().slice(0, 8)));
  if (!created.ok) throw Error(`creation refused: ${created.code}`);
  return { ...owner, gid: created.value.gladiatorId as string };
}
type Fighter = Awaited<ReturnType<typeof fighter>>;

async function setLooks(owner: Fighter, slots: Record<string, unknown>, operationId = randomUUID()) {
  const { data, error } = await admin.rpc('set_looks', { actor_id: owner.id, operation_id: operationId,
    input: { command: { kind: 'set-looks', operationId, ...slots } } });
  if (error) throw Error(error.message);
  return data;
}

async function capture(owner: Fighter, sku: Sku): Promise<PaymentOutcome> {
  const reservation = await store.reserve(owner.id, sku);
  if (!reservation.ok) throw Error(`reservation refused: ${reservation.code}`);
  const order = reservation.order;
  const providerOrderId = randomUUID();
  expect(await store.attach(order.id, providerOrderId, `http://127.0.0.1:54399/checkoutnow?token=${providerOrderId}`))
    .toEqual({ ok: true });
  expect(await store.beginCapture(order.id, owner.id)).toMatchObject({ status: 'capturing' });
  return { orderId: order.id, environment: order.environment, providerOrderId, captureId: randomUUID(),
    amountMinor: order.amountMinor, currency: order.currency, kind: 'completed', eventId: null, eventType: null };
}

async function buy(owner: Fighter, sku: Sku) {
  const outcome = await capture(owner, sku);
  expect(await store.apply(outcome)).toEqual({ ok: true, orderId: outcome.orderId, status: 'paid' });
  return outcome;
}

const refund = (outcome: PaymentOutcome) => store.apply({ ...outcome, kind: 'full-refund' });

async function ownerLooks(owner: Fighter) {
  const { data, error } = await owner.client.from('owner_state').select('state').single();
  expect(error).toBeNull();
  return data?.state.looks;
}

/** buy_dye and use_dye through the backend's Data API, as the game-command Edge function calls them. */
async function rpc(name: 'buy_dye' | 'use_dye', owner: Fighter, command: Record<string, unknown>, operationId = randomUUID()) {
  const { data, error } = await admin.rpc(name, { actor_id: owner.id, operation_id: operationId,
    input: { command: { ...command, operationId } } });
  if (error) throw Error(error.message);
  return data;
}

const dbNow = async () => Number((await sql`select private.planning_now_ms() as now`)[0].now);

/** Gives `n` unused units of a color, each from its own fresh dye:<color> code (as tests/db/coupons.test.ts makes codes). */
async function grantUnits(owner: Fighter, color: DyeId, n: number) {
  for (let i = 0; i < n; i++) {
    const code = 'DYE-' + randomBytes(8).toString('hex').toUpperCase();
    const expiresAt = await dbNow() + 3_600_000;
    await sql`select coupon_id from private.create_coupon(${code},${'dye:' + color},1,${expiresAt},'Dye test units')`;
    const redeemed = await database.redeemCoupon({ userId: owner.id }, { kind: 'redeem-coupon', operationId: randomUUID(), code });
    expect(redeemed).toMatchObject({ ok: true, value: { sku: `dye:${color}` } });
  }
}

async function issue(sku: Sku) {
  const code = 'DYE-' + randomBytes(8).toString('hex').toUpperCase();
  await sql`select coupon_id from private.create_coupon(${code},${sku},1,${await dbNow() + 3_600_000},'Dye test code')`;
  return code;
}

const sleep = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));
async function waitFor(predicate: () => boolean) {
  for (let attempt = 0; attempt < 200 && !predicate(); attempt++) await sleep(10);
  expect(predicate()).toBe(true);
}

/** Operator placement, as tests/db/action-cap.test.ts places a character: processed up to the current slot (no `processing`). */
const caughtUp = (owner: Fighter) =>
  sql`update public.gladiators set processed_slot_index=floor(private.planning_now_ms()/4800000)::bigint where id=${owner.gid}`;
const renown = async (owner: Fighter) => Number((await sql`select renown from public.wallets where gladiator_id=${owner.gid}`)[0].renown);
const usedChanges = (owner: Fighter) => sql`select used from private.free_changes where owner_id=${owner.id}`;
const lookReceipts = async (owner: Fighter) => Number((await sql`select count(*) as n from public.operation_receipts
  where owner_id=${owner.id} and request->>'kind'='set-looks'`)[0].n);
const worn = (owner: Fighter) => sql`select look_weapon_skin,look_armor_dye,look_weapon_dye,look_show_weapon,look_show_shield
  from public.gladiators where id=${owner.gid}`;
const endsOf = async (owner: Fighter, color: DyeId) =>
  (await sql`select ends_at_ms::float8 as ends from public.dye_colors where owner_id=${owner.id} and color=${color}`).map(r => r.ends as number)[0];

async function publicLooks(owner: Fighter) {
  const [world, profile] = await Promise.all([
    anonymous.from('world_actor_reads').select('actor').eq('gladiator_id', owner.gid).single(),
    anonymous.from('public_profile_reads').select('profile').eq('gladiator_id', owner.gid).single(),
  ]);
  expect([world.error, profile.error]).toEqual([null, null]);
  expect(profile.data?.profile.actor.looks).toEqual(world.data?.actor.looks);
  return world.data?.actor.looks;
}

const ROLLBACK = new Error('rollback-only');
async function rollback(run: (tx: TransactionSql) => Promise<void>) {
  await expect(sql.begin(async tx => { await run(tx); throw ROLLBACK; })).rejects.toBe(ROLLBACK);
}
/** A rollback-only operator stand-in for the server clock (tests/db/activities.test.ts's recipe). */
const fixClock = (tx: TransactionSql, ms: number) => tx.unsafe(`create or replace function private.planning_now_ms() returns bigint
  language sql volatile security invoker set search_path='' as 'select ${ms}::bigint'`);

describe('weapon skins and dyes (SQL70)', () => {
  let settings: { checkout_enabled: boolean; environment: string } | undefined;
  beforeAll(async () => {
    [settings] = await sql<{ checkout_enabled: boolean; environment: string }[]>`
      select checkout_enabled,environment from public.payment_settings where singleton`;
    // buy-dye requires the current slot, and the shared free-change budget restarts at a game day (a slot boundary).
    const [{ remaining }] = await sql<{ remaining: number }[]>`
      select (${SLOT_MS}::int-private.planning_now_ms()%${SLOT_MS}::int)::int as remaining`;
    if (remaining < 120_000) await sleep(remaining + 1_000);
  }, 151_000);
  beforeEach(async () => {
    await resetIdentity();
    await sql`update public.payment_settings set checkout_enabled=true,environment='fake' where singleton`;
  });
  afterAll(async () => {
    try {
      if (settings) await sql`update public.payment_settings set checkout_enabled=${settings.checkout_enabled},
        environment=${settings.environment} where singleton`;
    } finally {
      await sql.end();
    }
  });

  it('sells 12 weapon skins at 249, 11 dyes at 99 or 200 renown and 4 packs at 199', async () => {
    expect(await sql`select sku,amount_minor,currency,renown_price,max_per_account,sort from public.paid_catalog
      where starts_with(sku,'weapon-skin:') or starts_with(sku,'dye:') or starts_with(sku,'dye-pack:') order by sort`).toEqual([
      ...WEAPON_SKIN_IDS.map((id, i) => ({ sku: `weapon-skin:${id}`, amount_minor: 249, currency: 'USD', renown_price: null,
        max_per_account: 1, sort: 30 + i })),
      ...DYE_IDS.map((id, i) => ({ sku: `dye:${id}`, amount_minor: 99, currency: 'USD', renown_price: DYE_RENOWN,
        max_per_account: 1, sort: 50 + i })),
      ...DYE_PACK_IDS.map((id, i) => ({ sku: `dye-pack:${id}`, amount_minor: 199, currency: 'USD', renown_price: null,
        max_per_account: 1, sort: 61 + i })),
    ]);
    expect(await sql`select product_type,count(*)::int as n from private.entitlement_products
      where product_type in ('weapon-skin','dye','dye-pack') group by product_type order by product_type`)
      .toEqual([{ product_type: 'dye', n: 11 }, { product_type: 'dye-pack', n: 4 }, { product_type: 'weapon-skin', n: 12 }]);
    // Each kind is pinned to its own SKUs and price. Each probe runs in a transaction that always rolls back, so a check that let one
    // through fails here without changing the shared price list for later cases.
    const refused = (statement: (tx: TransactionSql) => Promise<unknown>) =>
      expect(sql.begin(async tx => { await statement(tx); throw ROLLBACK; })).rejects.toMatchObject({ code: '23514' });
    await refused(tx => tx`insert into private.entitlement_products(sku,product_type) values('weapon-skin:firebird-hammer','weapon-skin')`);
    await refused(tx => tx`insert into private.entitlement_products(sku,product_type) values('dye:teal','dye')`);
    await refused(tx => tx`update public.paid_catalog set amount_minor=299 where sku='weapon-skin:firebird-sword'`);
    await refused(tx => tx`update public.paid_catalog set renown_price=null where sku='dye:gold'`);
    await refused(tx => tx`update public.paid_catalog set renown_price=300 where sku='dye:gold'`);
    await refused(tx => tx`update public.paid_catalog set renown_price=200 where sku='dye-pack:metals'`);
  });

  it('a completed weapon skin order grants it once and a second order is refused as owned', async () => {
    const owner = await fighter();
    const sku = 'weapon-skin:firebird-sword';
    const order = await buy(owner, sku);
    expect(await store.reserve(owner.id, sku)).toEqual({ ok: false, code: 'owned' });
    expect(await store.apply(order)).toEqual({ ok: true, orderId: order.orderId, status: 'paid' });
    expect(await sql`select sku,slot,source,status from public.entitlements where owner_id=${owner.id}`)
      .toEqual([{ sku, slot: 1, source: 'paypal', status: 'active' }]);
    expect(await ownerLooks(owner)).toMatchObject({ ...NO_EXTRAS, owned: [sku] });
    expect(await sql`select count(*)::int as n from public.dye_stock where owner_id=${owner.id}`).toEqual([{ n: 0 }]);
  });

  it('a dye order adds one unused dye, a pack adds its three, and the same dye can be bought again', async () => {
    const owner = await fighter();
    const single = await buy(owner, 'dye:silver');
    await buy(owner, 'dye-pack:metals');
    await buy(owner, 'dye-pack:night-and-day');
    expect((await ownerLooks(owner)).dyes).toEqual({ unused: { silver: 3, bronze: 1, gold: 1, black: 1, white: 1 }, running: {} });
    // A repeated completion of the same capture grants nothing more.
    expect(await store.apply(single)).toEqual({ ok: true, orderId: single.orderId, status: 'paid' });
    const again = await buy(owner, 'dye:silver');
    expect((await ownerLooks(owner)).dyes.unused).toEqual({ silver: 4, bronze: 1, gold: 1, black: 1, white: 1 });
    expect(await sql`select color,source,status,redemption_id,granted_receipt_id from public.dye_stock where order_id=${again.orderId}`)
      .toEqual([{ color: 'silver', source: 'paypal', status: 'unused', redemption_id: null, granted_receipt_id: null }]);
    expect(await sql`select count(*)::int as n from public.entitlements where owner_id=${owner.id}`).toEqual([{ n: 0 }]);
    expect((await ownerLooks(owner)).owned).toEqual([]);
  });

  it('buy-dye spends 200 renown for one unused dye and refuses below 200 as insufficient-funds', async () => {
    const owner = await fighter();
    await caughtUp(owner);
    await sql`update public.wallets set renown=250 where gladiator_id=${owner.gid}`;
    const command = { kind: 'buy-dye', color: 'gold' };
    for (const shape of [{ kind: 'buy-dye', color: 'teal' }, { kind: 'buy-dye' }, { kind: 'buy-dye', color: 1 },
      { kind: 'buy-dye', color: 'gold', price: 0 }, { kind: 'use-dye', color: 'gold' }]) {
      expect(await rpc('buy_dye', owner, shape), JSON.stringify(shape)).toEqual(invalid);
    }
    await sql`update public.gladiators set processed_slot_index=processed_slot_index-1 where id=${owner.gid}`;
    expect(await rpc('buy_dye', owner, command)).toEqual({ ok: false, code: 'processing', retryAfterMs: 1000 });
    await caughtUp(owner);
    const operationId = randomUUID();
    const first = await rpc('buy_dye', owner, command, operationId);
    expect(first).toEqual({ ok: true, receiptId: expect.any(String), value: { color: 'gold', unused: 1 } });
    expect(await renown(owner)).toBe(50);
    expect((await ownerLooks(owner)).dyes).toEqual({ unused: { gold: 1 }, running: {} });
    expect(await sql`select money_delta::int as money,renown_delta::int as renown,reason from public.wallet_ledger
      where receipt_id=${first.receiptId}`).toEqual([{ money: 0, renown: -DYE_RENOWN, reason: 'dye' }]);
    expect(await sql`select color,source,status,granted_receipt_id,order_id,redemption_id from public.dye_stock where owner_id=${owner.id}`)
      .toEqual([{ color: 'gold', source: 'renown', status: 'unused', granted_receipt_id: first.receiptId, order_id: null, redemption_id: null }]);
    expect(await rpc('buy_dye', owner, command)).toEqual({ ok: false, code: 'insufficient-funds' });
    expect(await rpc('buy_dye', owner, command, operationId)).toEqual(first);
    expect(await rpc('buy_dye', owner, { kind: 'buy-dye', color: 'silver' }, operationId)).toEqual(conflict);
    expect(await renown(owner)).toBe(50);
    // Held reservations are not available renown.
    await sql`update public.wallets set renown=450 where gladiator_id=${owner.gid}`;
    await sql`insert into public.reservations(gladiator_id,operation_id,money,renown,status) values(${owner.gid},${randomUUID()},0,300,'held')`;
    expect(await rpc('buy_dye', owner, command)).toEqual({ ok: false, code: 'insufficient-funds' });
    expect(await sql`select count(*)::int as n from public.dye_stock where owner_id=${owner.id}`).toEqual([{ n: 1 }]);
  });

  it('use-dye starts a color for 30 days and the same color again adds 30 days to its end', async () => {
    const owner = await fighter();
    await grantUnits(owner, 'gold', 2);
    const before = await dbNow();
    const first = await rpc('use_dye', owner, { kind: 'use-dye', color: 'gold' });
    const after = await dbNow();
    expect(first).toEqual({ ok: true, receiptId: expect.any(String), value: { color: 'gold', endsAtMs: expect.any(Number), unused: 1 } });
    expect(first.value.endsAtMs).toBeGreaterThanOrEqual(before + DYE_MS);
    expect(first.value.endsAtMs).toBeLessThanOrEqual(after + DYE_MS);
    const second = await rpc('use_dye', owner, { kind: 'use-dye', color: 'gold' });
    expect(second.value).toEqual({ color: 'gold', endsAtMs: first.value.endsAtMs + DYE_MS, unused: 0 });
    expect((await ownerLooks(owner)).dyes).toEqual({ unused: {}, running: { gold: first.value.endsAtMs + DYE_MS } });
    expect(await sql`select status,used_receipt_id from public.dye_stock where owner_id=${owner.id} order by used_at_ms,id`)
      .toEqual([{ status: 'used', used_receipt_id: first.receiptId }, { status: 'used', used_receipt_id: second.receiptId }]);
  });

  it('use-dye at or after the end starts the color fresh from now', async () => {
    const owner = await fighter();
    await grantUnits(owner, 'gold', 2);
    await sql`insert into public.dye_colors values(${owner.id},'gold',${await dbNow()})`;
    let before = await dbNow();
    const atEnd = await rpc('use_dye', owner, { kind: 'use-dye', color: 'gold' });
    expect(atEnd.value.endsAtMs).toBeGreaterThanOrEqual(before + DYE_MS);
    const ended = (await dbNow()) - DAY;
    await sql`update public.dye_colors set ends_at_ms=${ended} where owner_id=${owner.id} and color='gold'`;
    before = await dbNow();
    const afterEnd = await rpc('use_dye', owner, { kind: 'use-dye', color: 'gold' });
    expect(afterEnd.value.endsAtMs).toBeGreaterThanOrEqual(before + DYE_MS);
    expect(afterEnd.value.endsAtMs).toBeGreaterThan(ended + DYE_MS);
    // At the exact end (a fixed clock, rolled back): the color is over, so Use starts from now.
    await grantUnits(owner, 'violet', 1);
    await rollback(async tx => {
      await fixClock(tx, 1_900_000_000_000);
      await tx`insert into public.dye_colors values(${owner.id},'violet',1900000000000)`;
      const operationId = randomUUID();
      const [{ result }] = await tx`select public.use_dye(${owner.id}::uuid,${operationId}::uuid,
        ${tx.json({ command: { kind: 'use-dye', color: 'violet', operationId } })}) as result`;
      expect(result.value).toEqual({ color: 'violet', endsAtMs: 1_900_000_000_000 + DYE_MS, unused: 0 });
    });
  });

  it('use-dye with no unused dye of that color is refused as not-found and a retry returns the first result', async () => {
    const owner = await fighter();
    const command = { kind: 'use-dye', color: 'gold' };
    expect(await rpc('use_dye', owner, command)).toEqual(notFound);
    for (const shape of [{ kind: 'use-dye', color: 'teal' }, { kind: 'use-dye' }, { kind: 'use-dye', color: 'gold', count: 2 },
      { kind: 'buy-dye', color: 'gold' }, { kind: 'use-dye', color: null }]) {
      expect(await rpc('use_dye', owner, shape), JSON.stringify(shape)).toEqual(invalid);
    }
    await grantUnits(owner, 'gold', 2);
    const operationId = randomUUID();
    const first = await rpc('use_dye', owner, command, operationId);
    expect(first).toMatchObject({ ok: true, value: { color: 'gold', unused: 1 } });
    expect(await rpc('use_dye', owner, command, operationId)).toEqual(first);
    expect(await rpc('use_dye', owner, { kind: 'use-dye', color: 'silver' }, operationId)).toEqual(conflict);
    expect((await ownerLooks(owner)).dyes).toEqual({ unused: { gold: 1 }, running: { gold: first.value.endsAtMs } });
    expect(await rpc('use_dye', owner, { kind: 'use-dye', color: 'silver' })).toEqual(notFound);
  });

  it('use-dye samples time after the color lock: a color that ends during the wait starts fresh', async () => {
    // AGENTS.md "Postgres concurrency": the contender starts while the color runs, is seen waiting on the held color lock before
    // the color's end, and the end passes before the lock is released. Without the wait seen in time, a late call could pass here
    // even if use_dye sampled the time before its locks.
    const owner = await fighter();
    await grantUnits(owner, 'gold', 1);                                   // via a dye:gold code (coupon path)
    const end = await dbNow() + 3000;
    await sql`insert into public.dye_colors values(${owner.id}, 'gold', ${end})`;   // running for 3 s
    let release!: () => void;
    let holder = 0;
    const held = sql.begin(async tx => {
      [{ pid: holder }] = await tx`select pg_backend_pid() as pid from public.dye_colors
        where owner_id=${owner.id} and color='gold' for update`;
      await new Promise<void>(resolve => { release = resolve; });
    });
    await waitFor(() => release !== undefined);
    // The calls the holder's lock blocks, each with its wait kind and whether it is use_dye, and the database time of the look.
    const blocked = async () => (await sql`select private.planning_now_ms()::float8 as now,
      coalesce(jsonb_agg(jsonb_build_object('waitsOnLock',a.wait_event_type='Lock','useDye',a.query ilike '%use_dye%')),'[]'::jsonb) as calls
      from pg_stat_activity a where ${holder}::int = any(pg_blocking_pids(a.pid))`)[0] as { now: number; calls: unknown[] };
    let pending: ReturnType<typeof rpc> | undefined;
    let releasedAt = 0;
    try {
      pending = rpc('use_dye', owner, { kind: 'use-dye', color: 'gold' }); // starts while the color runs, then blocks
      let seen = await blocked();
      while (seen.calls.length === 0 && seen.now < end) { await sleep(20); seen = await blocked(); }
      expect(seen.calls).toEqual([{ waitsOnLock: true, useDye: true }]);  // use_dye waits on the color's lock ...
      expect(seen.now).toBeLessThan(end);                                 // ... before the color ends
      while (await dbNow() <= end) await sleep(50);                       // the color ends while use_dye waits
      seen = await blocked();
      expect(seen.calls).toEqual([{ waitsOnLock: true, useDye: true }]);  // still waiting after the end
      releasedAt = seen.now;
    } finally {
      release(); await held;
    }
    const result = await pending;
    expect(result.ok).toBe(true);
    expect(result.value.endsAtMs).toBeGreaterThanOrEqual(releasedAt + 2_592_000_000); // not end + DYE_MS
  });

  it('set-looks wears an owned weapon skin and one running color on armor and weapon, using one change', async () => {
    const owner = await fighter();
    await buy(owner, 'weapon-skin:firebird-sword');
    await grantUnits(owner, 'gold', 1);
    const used = await rpc('use_dye', owner, { kind: 'use-dye', color: 'gold' });
    const gold = { color: 'gold', endsAtMs: used.value.endsAtMs };
    expect(await usedChanges(owner)).toEqual([]);
    const result = await setLooks(owner, { weaponSkin: 'firebird-sword', armorDye: 'gold', weaponDye: 'gold' });
    expect(result).toEqual({ ok: true, receiptId: expect.any(String), value: { banner: 'none', pet: 'none',
      weaponSkin: 'firebird-sword', armorDye: gold, weaponDye: gold, showWeapon: false, showShield: false } });
    expect(await usedChanges(owner)).toEqual([{ used: 1 }]);
    expect(await worn(owner)).toEqual([{ look_weapon_skin: 'firebird-sword', look_armor_dye: 'gold', look_weapon_dye: 'gold',
      look_show_weapon: false, look_show_shield: false }]);
    expect(await ownerLooks(owner)).toMatchObject({ weaponSkin: 'firebird-sword', armorDye: gold, weaponDye: gold,
      showWeapon: false, showShield: false, owned: ['weapon-skin:firebird-sword'] });
    // The same choice again writes nothing and spends nothing.
    expect(await setLooks(owner, { weaponSkin: 'firebird-sword', armorDye: 'gold' })).toEqual({ ok: true, value: result.value });
    expect(await usedChanges(owner)).toEqual([{ used: 1 }]);
  });

  it('set-looks refuses an unowned weapon skin and a color that is not running as not-found', async () => {
    const owner = await fighter();
    expect(await setLooks(owner, { weaponSkin: 'frostglass-bow' })).toEqual(notFound);
    await grantUnits(owner, 'jade', 1);                                    // in stock, never used
    expect(await setLooks(owner, { armorDye: 'jade' })).toEqual(notFound);
    expect(await setLooks(owner, { weaponDye: 'jade' })).toEqual(notFound);
    await sql`insert into public.dye_colors values(${owner.id},'gold',${await dbNow() - 1})`;
    expect(await setLooks(owner, { armorDye: 'gold', showWeapon: true })).toEqual(notFound);
    // At the exact end (a fixed clock, rolled back) the color no longer counts as running.
    await rollback(async tx => {
      await fixClock(tx, 1_900_000_000_000);
      await tx`insert into public.dye_colors values(${owner.id},'violet',1900000000000)`;
      const operationId = randomUUID();
      const [{ result }] = await tx`select public.set_looks(${owner.id}::uuid,${operationId}::uuid,
        ${tx.json({ command: { kind: 'set-looks', operationId, weaponDye: 'violet' } })}) as result`;
      expect(result).toEqual(notFound);
    });
    expect(await worn(owner)).toEqual([{ look_weapon_skin: null, look_armor_dye: null, look_weapon_dye: null,
      look_show_weapon: false, look_show_shield: false }]);
    expect(await usedChanges(owner)).toEqual([]);
  });

  it('set-looks refuses a non-boolean eye and an unknown color as invalid', async () => {
    const owner = await fighter();
    for (const slots of [{ showWeapon: 'yes' }, { showShield: 1 }, { showWeapon: null }, { armorDye: 'teal' }, { weaponDye: 5 },
      { weaponSkin: 'firebird-hammer' }, { weaponSkin: 'weapon-skin:firebird-sword' }, { weaponSkin: false }, {},
      { armorDye: 'gold', price: 0 }]) {
      expect(await setLooks(owner, slots), JSON.stringify(slots)).toEqual(invalid);
    }
    expect(await usedChanges(owner)).toEqual([]);
  });

  it('set-looks clears a worn dye that has ended, and clearing it alone does not use a change', async () => {
    const owner = await fighter();
    await grantUnits(owner, 'gold', 1);
    await grantUnits(owner, 'blue', 1);
    await rpc('use_dye', owner, { kind: 'use-dye', color: 'gold' });
    await rpc('use_dye', owner, { kind: 'use-dye', color: 'blue' });
    expect(await setLooks(owner, { armorDye: 'gold', weaponDye: 'blue' })).toMatchObject({ ok: true, receiptId: expect.any(String) });
    expect(await usedChanges(owner)).toEqual([{ used: 1 }]);
    await sql`update public.dye_colors set ends_at_ms=private.planning_now_ms()-1 where owner_id=${owner.id} and color='gold'`;
    const receipts = await lookReceipts(owner);
    const blue = { color: 'blue', endsAtMs: await endsOf(owner, 'blue') };
    expect(await setLooks(owner, { armorDye: null })).toEqual({ ok: true,
      value: { banner: 'none', pet: 'none', ...NO_EXTRAS, weaponDye: blue } });
    expect(await worn(owner)).toMatchObject([{ look_armor_dye: null, look_weapon_dye: 'blue' }]);
    expect(await usedChanges(owner)).toEqual([{ used: 1 }]);
    expect(await lookReceipts(owner)).toBe(receipts);
    // The next real change also clears a dye that has ended since, and spends one change.
    await sql`update public.dye_colors set ends_at_ms=private.planning_now_ms()-1 where owner_id=${owner.id} and color='blue'`;
    expect(await setLooks(owner, { showShield: true })).toEqual({ ok: true, receiptId: expect.any(String),
      value: { banner: 'none', pet: 'none', weaponSkin: null, showWeapon: false, showShield: true } });
    expect(await worn(owner)).toEqual([{ look_weapon_skin: null, look_armor_dye: null, look_weapon_dye: null,
      look_show_weapon: false, look_show_shield: true }]);
    expect(await usedChanges(owner)).toEqual([{ used: 2 }]);
  });

  it('the public look carries each worn dye with its end time and the eyes for everyone', async () => {
    const owner = await fighter();
    await buy(owner, 'weapon-skin:wildthorn-axe');
    await grantUnits(owner, 'gold', 1);
    await grantUnits(owner, 'violet', 1);
    const gold = (await rpc('use_dye', owner, { kind: 'use-dye', color: 'gold' })).value.endsAtMs;
    const violet = (await rpc('use_dye', owner, { kind: 'use-dye', color: 'violet' })).value.endsAtMs;
    expect(await publicLooks(owner)).toEqual({ banner: null, pet: null, skin: null, ...NO_EXTRAS });
    expect(await setLooks(owner, { weaponSkin: 'wildthorn-axe', armorDye: 'gold', weaponDye: 'violet', showWeapon: true }))
      .toMatchObject({ ok: true });
    expect(await publicLooks(owner)).toEqual({ banner: null, pet: null, skin: null, weaponSkin: 'wildthorn-axe',
      armorDye: { color: 'gold', endsAtMs: gold }, weaponDye: { color: 'violet', endsAtMs: violet }, showWeapon: true, showShield: false });
  });

  it('the public look drops a dye once it has ended at the next projection', async () => {
    const owner = await fighter();
    await grantUnits(owner, 'crimson', 1);
    await rpc('use_dye', owner, { kind: 'use-dye', color: 'crimson' });
    expect(await setLooks(owner, { armorDye: 'crimson' })).toMatchObject({ ok: true });
    const soon = await dbNow() + 1000;
    await sql`update public.dye_colors set ends_at_ms=${soon} where owner_id=${owner.id} and color='crimson'`;
    // Published while it still runs, with its end, so every screen stops drawing it then.
    expect(await publicLooks(owner)).toEqual({ banner: null, pet: null, skin: null, ...NO_EXTRAS,
      armorDye: { color: 'crimson', endsAtMs: soon } });
    await sleep(1500);
    await sql`select private.project_character(${owner.gid}::uuid)`;
    expect(await publicLooks(owner)).toEqual({ banner: null, pet: null, skin: null, ...NO_EXTRAS });
    expect(await ownerLooks(owner)).not.toHaveProperty('armorDye');
  });

  it("a refunded pack revokes only its own units: shared Silver keeps the other pack's unit", async () => {
    const owner = await fighter();
    const metals = await buy(owner, 'dye-pack:metals');
    const nightAndDay = await buy(owner, 'dye-pack:night-and-day');
    expect((await ownerLooks(owner)).dyes.unused).toEqual({ bronze: 1, silver: 2, gold: 1, black: 1, white: 1 });
    const first = await rpc('use_dye', owner, { kind: 'use-dye', color: 'silver' });
    const second = await rpc('use_dye', owner, { kind: 'use-dye', color: 'silver' });
    expect(second.value).toEqual({ color: 'silver', endsAtMs: first.value.endsAtMs + DYE_MS, unused: 0 });   // 60 days
    expect(await refund(metals)).toEqual({ ok: true, orderId: metals.orderId, status: 'refunded' });
    expect(await endsOf(owner, 'silver')).toBe(second.value.endsAtMs - DYE_MS);
    expect((await ownerLooks(owner)).dyes).toEqual({ unused: { black: 1, white: 1 }, running: { silver: second.value.endsAtMs - DYE_MS } });
    expect(await sql`select color,status,revoke_reason,used_at_ms is not null as was_used from public.dye_stock
      where order_id=${metals.orderId} order by color`).toEqual([
      { color: 'bronze', status: 'revoked', revoke_reason: 'refund', was_used: false },
      { color: 'gold', status: 'revoked', revoke_reason: 'refund', was_used: false },
      { color: 'silver', status: 'revoked', revoke_reason: 'refund', was_used: true }]);
    expect(await sql`select color,status from public.dye_stock where order_id=${nightAndDay.orderId} order by color`).toEqual([
      { color: 'black', status: 'unused' }, { color: 'silver', status: 'used' }, { color: 'white', status: 'unused' }]);
    // A second refund report for the same order changes nothing.
    expect(await refund(metals)).toEqual({ ok: true, orderId: metals.orderId, status: 'refunded' });
    expect(await endsOf(owner, 'silver')).toBe(second.value.endsAtMs - DYE_MS);
  });

  it('a refunded dye order ends a color now when nothing else extended it', async () => {
    const owner = await fighter();
    const order = await buy(owner, 'dye:crimson');
    await rpc('use_dye', owner, { kind: 'use-dye', color: 'crimson' });
    expect(await setLooks(owner, { weaponDye: 'crimson' })).toMatchObject({ ok: true });
    expect(await store.apply({ ...order, kind: 'reversal' })).toEqual({ ok: true, orderId: order.orderId, status: 'reversed' });
    const [unit] = await sql`select status,revoke_reason,revoked_at_ms::float8 as revoked from public.dye_stock where order_id=${order.orderId}`;
    expect(unit).toMatchObject({ status: 'revoked', revoke_reason: 'reversal' });
    expect(await endsOf(owner, 'crimson')).toBe(unit.revoked);
    const looks = await ownerLooks(owner);
    expect(looks.dyes).toEqual({ unused: {}, running: {} });
    expect(looks).not.toHaveProperty('weaponDye');
    expect(await publicLooks(owner)).toEqual({ banner: null, pet: null, skin: null, ...NO_EXTRAS });
  });

  it('a refunded weapon skin comes off the gladiator', async () => {
    const owner = await fighter();
    const order = await buy(owner, 'weapon-skin:frostglass-spear');
    const operationId = randomUUID();
    const saved = await setLooks(owner, { weaponSkin: 'frostglass-spear' }, operationId);
    expect(saved).toMatchObject({ ok: true, value: { weaponSkin: 'frostglass-spear' } });
    expect((await publicLooks(owner)).weaponSkin).toBe('frostglass-spear');
    expect(await refund(order)).toEqual({ ok: true, orderId: order.orderId, status: 'refunded' });
    expect(await worn(owner)).toMatchObject([{ look_weapon_skin: null }]);
    expect(await ownerLooks(owner)).toMatchObject({ weaponSkin: null, owned: [] });
    expect((await publicLooks(owner)).weaponSkin).toBeNull();
    expect(await setLooks(owner, { weaponSkin: 'frostglass-spear' }, operationId)).toEqual(saved);
    expect(await setLooks(owner, { weaponSkin: 'frostglass-spear' })).toEqual(notFound);
  });

  it('a code gives a weapon skin, one dye or a pack, and its dyes go into the stock unused', async () => {
    const owner = await fighter();
    const redeem = (code: string) => database.redeemCoupon({ userId: owner.id }, { kind: 'redeem-coupon', operationId: randomUUID(), code });
    expect(await redeem(await issue('weapon-skin:firebird-bow'))).toEqual({ ok: true, receiptId: expect.any(String),
      value: { sku: 'weapon-skin:firebird-bow', bagSlotsBought: 0, capacity: 60 } });
    expect(await sql`select source,status from public.entitlements where owner_id=${owner.id}`).toEqual([{ source: 'coupon', status: 'active' }]);
    expect(await redeem(await issue('weapon-skin:firebird-bow'))).toEqual({ ok: false, code: 'owned' });
    // A dye code never closes an open PayPal order for that dye: dyes repeat.
    const reservation = await store.reserve(owner.id, 'dye:violet');
    if (!reservation.ok) throw Error('reservation refused');
    await store.attach(reservation.order.id, randomUUID(), 'http://127.0.0.1:54399/checkoutnow?token=open');
    expect(await redeem(await issue('dye:violet'))).toMatchObject({ ok: true, value: { sku: 'dye:violet' } });
    expect(await redeem(await issue('dye:violet'))).toMatchObject({ ok: true, value: { sku: 'dye:violet' } });
    expect(await store.facts(reservation.order.id)).toMatchObject({ status: 'open' });
    expect(await redeem(await issue('dye-pack:nature'))).toMatchObject({ ok: true, value: { sku: 'dye-pack:nature' } });
    expect((await ownerLooks(owner)).dyes).toEqual({ unused: { violet: 2, jade: 1, emerald: 1, blue: 1 }, running: {} });
    expect(await sql`select count(*)::int as n from public.dye_stock s join private.coupon_redemptions r on r.id=s.redemption_id
      where s.owner_id=${owner.id} and s.source='coupon' and s.order_id is null and s.granted_receipt_id is null`).toEqual([{ n: 5 }]);
    expect(await sql`select count(*)::int as n from public.entitlements where owner_id=${owner.id}`).toEqual([{ n: 1 }]);
    expect(DYE_PACKS.nature.dyes).toEqual(['jade', 'emerald', 'blue']);
  });

  it('supporter_shop_v2 hides the new items and supporter_shop_v3 lists them with their orders', async () => {
    const owner = await fighter();
    const dye = await buy(owner, 'dye:gold');
    const skin = await buy(owner, 'weapon-skin:firebird-axe');
    const legacy = await buy(owner, 'camp-dog');
    const args = { actor_id: owner.id };
    const [v2, v3, caller, visitor] = await Promise.all([admin.rpc('supporter_shop_v2', args), admin.rpc('supporter_shop_v3', args),
      owner.client.rpc('supporter_shop_v3', args), anonymous.rpc('supporter_shop_v3', args)]);
    expect([v2.error, v3.error]).toEqual([null, null]);
    expect(caller.error).not.toBeNull();
    expect(visitor.error).not.toBeNull();
    const isNew = (sku: string) => /^(weapon-skin|dye|dye-pack):/.test(sku);
    const skus = (rows: { sku: string }[]) => rows.map(row => row.sku);
    expect(skus(v2.data.catalog).filter(isNew)).toEqual([]);
    expect(skus(v2.data.orders)).toEqual(['camp-dog']);
    expect(v3.data.catalog).toHaveLength(v2.data.catalog.length + 27);
    expect(skus(v3.data.catalog).filter(sku => !isNew(sku))).toEqual(skus(v2.data.catalog));
    expect(v3.data.catalog).toContainEqual({ sku: 'dye:gold', amount_minor: 99, currency: 'USD', renown_price: 200, max_per_account: 1 });
    expect(v3.data.orders.map((order: { id: string }) => order.id).sort()).toEqual([dye.orderId, skin.orderId, legacy.orderId].sort());
    expect(Object.keys(v3.data).sort()).toEqual(Object.keys(v2.data).sort());
    expect(v3.data.checkout_enabled).toBe(true);
  });

  it('dye stock rows are never deleted, used once and revoked once', async () => {
    const owner = await fighter();
    await grantUnits(owner, 'gold', 2);
    await rpc('use_dye', owner, { kind: 'use-dye', color: 'gold' });
    const [used] = await sql`select id from public.dye_stock where owner_id=${owner.id} and status='used'`;
    const [unused] = await sql`select id from public.dye_stock where owner_id=${owner.id} and status='unused'`;
    const refused = { code: 'P0001' };
    await expect(sql`delete from public.dye_stock where id=${used.id}`).rejects.toMatchObject(refused);
    await expect(sql`update public.dye_stock set status='unused',used_at_ms=null,used_receipt_id=null where id=${used.id}`)
      .rejects.toMatchObject(refused);
    await expect(sql`update public.dye_stock set used_at_ms=used_at_ms+1 where id=${used.id}`).rejects.toMatchObject(refused);
    await expect(sql`update public.dye_stock set color='silver' where id=${unused.id}`).rejects.toMatchObject(refused);
    await expect(sql`update public.dye_stock set granted_at_ms=0 where id=${unused.id}`).rejects.toMatchObject(refused);
    await expect(sql`update public.dye_stock set used_at_ms=1 where id=${unused.id}`).rejects.toMatchObject(refused);
    await sql`update public.dye_stock set status='revoked',revoked_at_ms=granted_at_ms,revoke_reason='refund' where id=${used.id}`;
    await expect(sql`update public.dye_stock set revoke_reason='reversal' where id=${used.id}`).rejects.toMatchObject(refused);
    await expect(sql`update public.dye_stock set status='used',used_at_ms=1 where id=${used.id}`).rejects.toMatchObject(refused);
    await expect(sql`update public.dye_stock set status='unused',revoked_at_ms=null,revoke_reason=null where id=${used.id}`)
      .rejects.toMatchObject(refused);
    // The row's own checks: a source names its origin, a revocation its time and reason, a use its time, a color one of the 11.
    const insert = (columns: Record<string, unknown>) => sql`insert into public.dye_stock ${sql({ owner_id: owner.id, color: 'gold',
      source: 'renown', granted_receipt_id: randomUUID(), granted_at_ms: 1, ...columns })}`;
    for (const columns of [{ granted_receipt_id: null }, { source: 'coupon' }, { source: 'paypal' }, { color: 'teal' },
      { status: 'revoked' }, { status: 'revoked', revoked_at_ms: 2 }, { revoke_reason: 'refund' }, { status: 'used' }]) {
      await expect(insert(columns), JSON.stringify(columns)).rejects.toMatchObject({ code: '23514' });
    }
  });

  it('entitlements never hold a dye', async () => {
    const owner = await fighter();
    for (const sku of ['dye:gold', 'dye-pack:metals']) {
      await expect(sql`insert into public.entitlements(owner_id,sku,slot,source,granted_at_ms) values(${owner.id},${sku},1,'renown',0)`)
        .rejects.toMatchObject({ code: '23514', constraint_name: 'entitlements_no_dye_check' });
    }
    // A weapon skin is never bought with renown either (the same sources as a full-body skin).
    await expect(sql`insert into public.entitlements(owner_id,sku,slot,source,granted_at_ms)
      values(${owner.id},'weapon-skin:firebird-sword',1,'renown',0)`).rejects.toMatchObject({ code: '23514' });
  });

  it('set-looks changes only look columns', async () => {
    const owner = await fighter();
    await buy(owner, 'weapon-skin:frostglass-sword');
    await grantUnits(owner, 'platinum', 1);
    await rpc('use_dye', owner, { kind: 'use-dye', color: 'platinum' });
    const gameplay = async () => (await sql`select to_jsonb(g)-array['look_banner','look_pet','look_skin','look_skin_refund',
        'look_weapon_skin','look_armor_dye','look_weapon_dye','look_show_weapon','look_show_shield'] as gladiator,
      (select to_jsonb(b) from public.builds b where b.gladiator_id=g.id) as build,
      (select to_jsonb(w) from public.wallets w where w.gladiator_id=g.id) as wallet,
      (select jsonb_agg(to_jsonb(i) order by i.id) from public.item_instances i where i.gladiator_id=g.id) as inventory,
      (select jsonb_agg(to_jsonb(s) order by s.id) from public.dye_stock s where s.owner_id=g.owner_id) as stock,
      (select jsonb_agg(to_jsonb(d) order by d.color) from public.dye_colors d where d.owner_id=g.owner_id) as colors
      from public.gladiators g where g.id=${owner.gid}`)[0];
    const before = await gameplay();
    expect(await setLooks(owner, { weaponSkin: 'frostglass-sword', armorDye: 'platinum', weaponDye: 'platinum',
      showWeapon: true, showShield: true })).toMatchObject({ ok: true });
    expect(await gameplay()).toEqual(before);
    expect(await worn(owner)).toEqual([{ look_weapon_skin: 'frostglass-sword', look_armor_dye: 'platinum', look_weapon_dye: 'platinum',
      look_show_weapon: true, look_show_shield: true }]);
  });
});

describe('M61', () => {
  it('ships M61 generated by db pull and completed from 70-weapon-skins-dyes.sql, verbatim, then the reload', () => {
    // Would catch: a migration that drifts from the tested source (or names another), loses an ACL, a policy, the replay block or
    // the constraint trigger, drops and re-creates owner_state (its grants), adds any other statement, or loses its place after M60.
    const dir = new URL('../../supabase/migrations/', import.meta.url);
    const all = readdirSync(dir).filter(name => name.endsWith('.sql')).sort();
    const files = all.filter(name => name.endsWith('_weapon_skins_dyes.sql'));
    expect(files).toHaveLength(1);
    expect(files[0]).toMatch(/^\d{14}_weapon_skins_dyes\.sql$/);
    expect(all[59]).toBe('20261217052112_level_17_armor.sql');
    expect(all[60]).toBe(files[0]);
    const m61 = readFileSync(new URL(files[0], dir), 'utf8');
    expect(m61).not.toContain('\r');
    const source = readFileSync(new URL('../../supabase/sql/70-weapon-skins-dyes.sql', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
    const header = m61.match(/^(?:--[^\n]*\n)+/)?.[0] ?? '';
    for (const token of ['Supabase CLI 2.120.0', 'db pull weapon_skins_dyes --local --schema public,private --diff-engine pg-delta --yes',
      'supabase/sql/70-weapon-skins-dyes.sql', `SHA-256 ${createHash('sha256').update(source).digest('hex')}`, 'M01-M60'])
      expect(header, token).toContain(token);
    const sections = source.match(/\nbegin;\n\n(-- 1\. The dye stock and the running colors\.\n[^]*?\n)\nnotify pgrst, 'reload schema';\ncommit;\n$/)![1];
    for (const token of ['-- BEGIN SQL70 RESTATEMENTS\n', '-- END SQL70 RESTATEMENTS\n',
      'create policy owner_read on public.dye_stock for select to authenticated using (owner_id = (select auth.uid()));',
      'grant select (owner_id,color,ends_at_ms) on public.dye_colors to authenticated;',
      'grant execute on function public.use_dye(uuid,uuid,jsonb) to service_role;',
      'create or replace view public.owner_state with (security_invoker=true) as',
      'create constraint trigger project_dye_colors after insert or update on public.dye_colors',
    ]) expect(sections, token).toContain(token);
    expect(m61).not.toMatch(/drop view|drop function/i);
    expect(m61.slice(header.length)).toBe("\nSET local check_function_bodies = off;\n\n"
      + "-- Completion 2: 70-weapon-skins-dyes.sql's sections 1-8, verbatim.\n" + sections
      + "\n-- Completion 3.\nnotify pgrst, 'reload schema';\n");
  });
});
