import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import type { Sql, TransactionSql } from 'postgres';
import { sql, account, resetIdentity, admin, anonymous, creation, request } from '../fixtures/db.ts';
import { makeVerifier } from '../../supabase/functions/_shared/backend/auth.ts';
import { createDatabase } from '../../supabase/functions/_shared/backend/database.ts';
import { handleCommand } from '../../supabase/functions/_shared/backend/commands.ts';
import type { GameCommand } from '../../supabase/functions/_shared/contracts/commands.ts';
import type { ItemInstance, OwnerState } from '../../supabase/functions/_shared/contracts/reads.ts';
import { CATALOG_V1 } from '../../supabase/functions/_shared/domain/catalog-v1.ts';
import { historicalGearScore } from '../../supabase/functions/_shared/domain/inventory.ts';
import { RULES_V1 } from '../../supabase/functions/_shared/domain/rules-v1.ts';

// 2.0.9 (SQL76 section 3, M66; Avi, 25 Dec 2026: "90 days", a sold row showing "Both" prices): public.market_history keeps one row per
// closed listing of the seller's (sold, cancelled or expired): the item as it was listed, the price, what the seller received (sold
// only) and the listing and closing times, never the buyer. private.record_market_close writes it when a listing closes (the market
// command as the backend, the sweep as its cron role); the seller reads the last 90 days on the database clock (ruling R5); the
// listing's 90-day purge removes it (the foreign key's cascade). A backfill writes the listings closed before M66.
const SLOT = 4_800_000;
const WEEK = RULES_V1.marketplace.expiryMs;
const NINETY_DAYS = 7_776_000_000;
const database = createDatabase(admin);
const deps = { database, verifyActor: makeVerifier(anonymous), allowedOrigins: ['http://127.0.0.1:3000'] };
type Outcome = { ok: boolean; code?: string; receiptId?: string; value?: Record<string, unknown> };
const send = async (token: string, body: GameCommand): Promise<Outcome> => (await handleCommand(request(token, body), deps)).json();

/** Real creation through the handler; the operator then funds the wallet and sets level 3 (the first that may buy, S-04). */
async function fighter(options: { money?: number } = {}) {
  const owner = await account();
  const created = await send(owner.token, creation('Hist ' + randomUUID().slice(0, 8)));
  expect(created.ok).toBe(true);
  const gid = created.value!.gladiatorId as string;
  await sql`update public.wallets set money=${String(options.money ?? 1000)} where gladiator_id=${gid}`;
  await sql`update public.gladiators set level=3 where id=${gid}`;
  const state = async (): Promise<OwnerState> => {
    const { data, error } = await owner.client.from('owner_state').select('state').single();
    expect(error).toBeNull();
    return data!.state;
  };
  /** Operator inventory setup only; player paths go through the commands. */
  async function add(catalogId: string, overrides: Partial<ItemInstance> = {}) {
    // Equipment from the catalog's items; a health potion from its potions, as the Healer sells it.
    const entry = (CATALOG_V1.items[catalogId] ?? CATALOG_V1.potions[catalogId as keyof typeof CATALOG_V1.potions]) as
      { tier: number; rarity: string; stats: unknown; binding: string; renownPrice?: number | null }, id = randomUUID();
    const item = { id, ownerId: gid, catalogId, catalogVersion: 'v1', tier: entry.tier, rarity: entry.rarity, stats: entry.stats, quantity: 1,
      origin: entry.renownPrice ? 'renown' : 'shop', binding: entry.binding, reservation: null, ...overrides };
    await sql`insert into public.item_instances values(${id},${gid},${sql.json(item as never)})`;
    return item as ItemInstance;
  }
  return { ...owner, gid, state, add };
}
type Fighter = Awaited<ReturnType<typeof fighter>>;

async function rpc(name: 'create_listing' | 'cancel_listing' | 'buy_listing', actor: string, operationId: string, input: unknown): Promise<Outcome> {
  const { data, error } = await admin.rpc(name, { actor_id: actor, operation_id: operationId, input });
  if (error) throw new Error(`${name}: ${error.message}`);
  return data as Outcome;
}
const listingId = (result: Outcome) => { expect(result, JSON.stringify(result)).toMatchObject({ ok: true }); return result.value!.listingId as string; };
async function list(seller: Fighter, itemId: string, price: number) {
  const command = { kind: 'create-listing', operationId: randomUUID(), itemId, price };
  return listingId(await rpc('create_listing', seller.id, command.operationId, { command, prepared: null }));
}
const cancel = (seller: Fighter, id: string) => {
  const command = { kind: 'cancel-listing', operationId: randomUUID(), listingId: id };
  return rpc('cancel_listing', seller.id, command.operationId, { command, prepared: null });
};
async function prepare(buyer: Fighter, id: string) {
  const state = await buyer.state();
  const [row] = await sql`select i.item from private.market_listings l join public.item_instances i on i.id=l.item_id where l.id=${id}`;
  const items = row ? [...state.inventory, row.item as ItemInstance] : state.inventory;
  return { baselinePeakStrength: state.progression.peakStrength, nextPeakStrength: historicalGearScore(items, state.progression.peakStrength) };
}
const buyCommand = (id: string) => ({ kind: 'buy-listing', operationId: randomUUID(), listingId: id });
async function purchase(buyer: Fighter, id: string, prepared?: unknown) {
  const command = buyCommand(id);
  return rpc('buy_listing', buyer.id, command.operationId, { command, prepared: prepared ?? await prepare(buyer, id) });
}
/**
 * Operator listing as create-listing writes one (the listing, the item's reservation and the public offer), for a price below the
 * command's minimum of 2 that a listing from before launch feedback may hold.
 */
async function listDirect(seller: Fighter, itemId: string, price: number) {
  const id = randomUUID(), now = await nowMs();
  await sql.begin(async tx => {
    await tx`insert into private.market_listings(id,seller_gladiator_id,item_id,price,listed_at_ms,expires_at_ms,status)
      values(${id},${seller.gid},${itemId},${price},${now},${now + WEEK},'open')`;
    await tx`update public.item_instances set item=jsonb_set(item,'{reservation}',${tx.json({ kind: 'listing', referenceId: id } as never)}) where id=${itemId}`;
    await tx`insert into public.market_offers(id,seller_gladiator_id,seller_name,item,price,listed_at_ms,expires_at_ms)
      select ${id},g.id,g.name,jsonb_build_object('catalogId',i.item->'catalogId','catalogVersion',i.item->'catalogVersion','tier',i.item->'tier',
        'rarity',i.item->'rarity','stats',i.item->'stats','quantity',i.item->'quantity'),${price},${now},${now + WEEK}
      from public.gladiators g join public.item_instances i on i.id=${itemId} where g.id=${seller.gid}`;
  });
  return id;
}
const nowMs = async () => Number((await sql`select private.planning_now_ms()::text as now`)[0].now);
const listingRow = async (id: string) => (await sql`select status, listed_at_ms::float8 as listed, expires_at_ms::float8 as expires
  from private.market_listings where id=${id}`).map(row => ({ ...row }))[0] as { status: string; listed: number; expires: number };
type History = { listing_id: string; owner_id: string; seller_gladiator_id: string; item: Record<string, unknown> | null; price: number;
  received: number | null; status: string; listed_at_ms: number; closed_at_ms: number };
const history = async (q: Sql | TransactionSql, ids: string[]): Promise<History[]> =>
  (await q`select listing_id::text, owner_id::text, seller_gladiator_id::text, item, price::float8 as price, received::float8 as received, status,
    listed_at_ms::float8 as listed_at_ms, closed_at_ms::float8 as closed_at_ms from public.market_history where listing_id = any(${ids}::uuid[])
    order by array_position(${ids}::uuid[], listing_id)`).map(row => ({ ...row })) as History[];
const SELLER_COLUMNS = 'listing_id,item,price,received,status,listed_at_ms,closed_at_ms';
/** Polls until some session waits for an advisory lock. */
async function advisoryWait() {
  for (let n = 0; n < 300; n++) {
    if ((await sql`select count(*)::int as n from pg_locks where locktype='advisory' and not granted`)[0].n > 0) return true;
    await new Promise(resolve => setTimeout(resolve, 10));
  }
  return false;
}
const ledgerCredit = async (id: string) => Number((await sql`select l.money_delta::text as money from public.wallet_ledger l
  join public.operation_receipts r on r.receipt_id=l.receipt_id where l.reason='market-sale' and r.request->>'listingId'=${id}`)[0].money);
class RolledBack extends Error {}
async function rolledBack(run: (tx: TransactionSql) => Promise<void>) {
  await sql.begin(async tx => { await run(tx); throw new RolledBack(); }).catch(error => { if (!(error instanceof RolledBack)) throw error; });
}

describe('the Marketplace history', () => {
  beforeAll(async () => {
    await resetIdentity();
    await sql`update private.scheduler set enabled=false where singleton`;
    // Commands return processing across a slot boundary; do not start a run in a slot's final three minutes (as market.test.ts).
    const remaining = SLOT - (Date.now() % SLOT);
    if (remaining < 180_000) await new Promise(resolve => setTimeout(resolve, remaining + 1_000));
  }, 181_000 + 30_000);
  afterAll(() => sql.end());

  it('a sale, a cancel and an expiry each write one row', async () => {
    const seller = await fighter(), buyer = await fighter({ money: 5000 });
    const sold = await list(seller, (await seller.add('axe:1:common')).id, 40);
    const cancelled = await list(seller, (await seller.add('bow:1:common')).id, 55);
    const expired = await list(seller, (await seller.add('sword:1:common')).id, 70);
    expect(await history(sql, [sold, cancelled, expired])).toEqual([]);
    const from = await nowMs();
    expect(await purchase(buyer, sold)).toMatchObject({ ok: true });
    expect(await cancel(seller, cancelled)).toMatchObject({ ok: true });
    const to = await nowMs();
    // The sweep at the listing's expiry closes it.
    const due = await listingRow(expired);
    expect((await sql`select private.expire_listings(${due.expires}) as n`)[0].n).toBe(1);
    const rows = await history(sql, [sold, cancelled, expired]);
    const listed = await Promise.all([sold, cancelled, expired].map(listingRow));
    expect(rows.map(r => [r.status, r.price, r.received, r.owner_id, r.seller_gladiator_id])).toEqual([['sold', 40, 38, seller.id, seller.gid],
      ['cancelled', 55, null, seller.id, seller.gid], ['expired', 70, null, seller.id, seller.gid]]);
    expect(rows.map(r => r.listed_at_ms)).toEqual(listed.map(l => l.listed));
    for (const row of rows.slice(0, 2)) {
      expect(row.closed_at_ms).toBeGreaterThanOrEqual(from);
      expect(row.closed_at_ms).toBeLessThanOrEqual(to);
    }
    expect(rows[2].closed_at_ms).toBe(due.expires);
    // The seller reads all three.
    const read = await seller.client.from('market_history').select(SELLER_COLUMNS).order('listed_at_ms');
    expect(read.error).toBeNull();
    expect(read.data!.map(r => r.listing_id).sort()).toEqual([sold, cancelled, expired].sort());
  });

  it("received equals the seller's ledger credit", async () => {
    const seller = await fighter(), buyer = await fighter({ money: 2_000_000 });
    for (const price of [1, 19, 20, 999, 1_000_000]) {
      const item = await seller.add('axe:1:common');
      const id = price < RULES_V1.marketplace.minimumPrice ? await listDirect(seller, item.id, price) : await list(seller, item.id, price);
      expect(await purchase(buyer, id), String(price)).toMatchObject({ ok: true });
      const [row] = await history(sql, [id]);
      const fee = Math.max(1, Math.floor(price * 5 / 100));
      expect([row.status, row.price, row.received], String(price)).toEqual(['sold', price, price - fee]);
      expect(row.received, String(price)).toBe(await ledgerCredit(id));
    }
    expect((await sql`select private.market_fee(${19}) as a, private.market_fee(${20}) as b, private.market_fee(${999}) as c,
      private.market_fee(${1_000_000}) as d`)[0]).toEqual({ a: '1', b: '1', c: '49', d: '50000' });
  });

  it('the item is the listed item', async () => {
    const seller = await fighter(), buyer = await fighter({ money: 5000 });
    // A weapon listed at +2 keeps upgrade 2 after its buyer forges it to +3.
    const spear = await seller.add('spear:1:common', { upgrade: 2 } as Partial<ItemInstance>);
    const weapon = await list(seller, spear.id, 60);
    expect(await purchase(buyer, weapon)).toMatchObject({ ok: true });
    await sql`update public.item_instances set item=jsonb_set(item,'{upgrade}','3') where id=${spear.id}`;
    // A potion stack keeps its quantity.
    const stack = await seller.add('health-potion', { quantity: 7 });
    const potions = await list(seller, stack.id, 30);
    expect(await cancel(seller, potions)).toMatchObject({ ok: true });
    const [forged, stacked] = await history(sql, [weapon, potions]);
    expect(forged.item).toEqual({ catalogId: 'spear:1:common', catalogVersion: 'v1', tier: spear.tier, rarity: spear.rarity, quantity: 1, upgrade: 2 });
    expect(stacked.item).toEqual({ catalogId: 'health-potion', catalogVersion: 'v1', tier: stack.tier, rarity: stack.rarity, quantity: 7 });
  });

  it('no buyer reaches the seller', async () => {
    const seller = await fighter(), buyer = await fighter({ money: 5000 });
    const sold = await list(seller, (await seller.add('axe:1:common')).id, 45);
    expect(await purchase(buyer, sold)).toMatchObject({ ok: true });
    expect((await sql`select column_name from information_schema.columns where table_schema='public' and table_name='market_history'
      order by ordinal_position`).map(r => r.column_name)).toEqual(['listing_id', 'owner_id', 'seller_gladiator_id', 'item', 'price', 'received', 'status',
      'listed_at_ms', 'closed_at_ms']);
    // The seller: every column is refused, the listed ones read, and nothing of the buyer's is in them.
    expect((await seller.client.from('market_history').select('*')).error?.code).toBe('42501');
    for (const column of ['owner_id', 'seller_gladiator_id']) expect((await seller.client.from('market_history').select(column)).error?.code, column).toBe('42501');
    const read = await seller.client.from('market_history').select(SELLER_COLUMNS);
    expect(read.error).toBeNull();
    expect(read.data).toHaveLength(1);
    const [{ name: buyerName }] = await sql`select name from public.gladiators where id=${buyer.gid}`;
    for (const secret of [buyer.gid, buyer.id, buyerName as string]) expect(JSON.stringify(read.data)).not.toContain(secret);
    // The buyer sees no row; a visitor none.
    expect((await buyer.client.from('market_history').select(SELLER_COLUMNS)).data).toEqual([]);
    expect((await anonymous.from('market_history').select('listing_id')).data ?? []).toEqual([]);
    // No client writes it.
    expect((await seller.client.from('market_history').update({ price: 1 }).eq('listing_id', sold)).error?.code).toBe('42501');
    expect((await seller.client.from('market_history').delete().eq('listing_id', sold)).error?.code).toBe('42501');
    expect((await history(sql, [sold]))[0].price).toBe(45);
  });

  it('the window is 90 days on the database clock', async () => {
    const seller = await fighter();
    // Two expired listings written by the operator with their history rows, closed 90 days less and more one second ago.
    const inside = randomUUID(), outside = randomUUID();
    const now = await nowMs();
    for (const [id, closed] of [[inside, now - NINETY_DAYS + 1_000], [outside, now - NINETY_DAYS - 1_000]] as const) {
      await sql`insert into private.market_listings(id,seller_gladiator_id,item_id,price,listed_at_ms,expires_at_ms,status)
        values(${id},${seller.gid},${randomUUID()},${20},${closed - WEEK},${closed},'expired')`;
      await sql`insert into public.market_history(listing_id,owner_id,seller_gladiator_id,item,price,received,status,listed_at_ms,closed_at_ms)
        values(${id},${seller.id},${seller.gid},null,${20},null,'expired',${closed - WEEK},${closed})`;
    }
    const read = await seller.client.from('market_history').select('listing_id');
    expect(read.error).toBeNull();
    expect(read.data!.map(r => r.listing_id)).toEqual([inside]);
  });

  it('a buy racing the sweep writes one history row', async () => {
    const seller = await fighter(), buyer = await fighter({ money: 5000 });
    // The sweep first: it holds the seller's account lock while the buy waits for it; the buy then finds the listing expired.
    const swept = await list(seller, (await seller.add('axe:1:common')).id, 40);
    const prepared = await prepare(buyer, swept);
    {
      let closed!: (n: number) => void, release!: () => void;
      const ready = new Promise<number>(resolve => { closed = resolve; });
      const held = new Promise<void>(resolve => { release = resolve; });
      const expires = (await listingRow(swept)).expires;
      const sweeper = sql.begin(async tx => {
        const [{ n }] = await tx`select private.expire_listings(${expires}) as n`;
        closed(n); await held;
      });
      sweeper.catch(() => closed(-1));
      let swept1 = 0, waited = false, buying: Promise<Outcome> | undefined;
      try {
        swept1 = await ready;
        buying = purchase(buyer, swept, prepared);
        waited = await advisoryWait();
      } finally { release(); await sweeper; }
      expect([swept1, waited]).toEqual([1, true]);
      expect(await buying).toMatchObject({ ok: false, code: 'expired' });
    }
    expect((await history(sql, [swept])).map(r => r.status)).toEqual(['expired']);
    // The buy first: the sweep skips the busy seller, and the listing is sold.
    const bought = await list(seller, (await seller.add('bow:1:common')).id, 40);
    const command = buyCommand(bought), ready2 = await prepare(buyer, bought);
    {
      let done!: (result: Outcome) => void, release!: () => void;
      const ready = new Promise<Outcome>(resolve => { done = resolve; });
      const held = new Promise<void>(resolve => { release = resolve; });
      const buyer2 = sql.begin(async tx => {
        const [{ r }] = await tx`select public.buy_listing(${buyer.id},${command.operationId},${tx.json({ command, prepared: ready2 } as never)}) as r`;
        done(r as Outcome); await held;
      });
      buyer2.catch(error => done({ ok: false, code: String(error) }));
      let bought1: Outcome | undefined, swept2 = -1;
      try {
        bought1 = await ready;
        swept2 = (await sql`select private.expire_listings(${(await listingRow(bought)).expires}) as n`)[0].n;
      } finally { release(); await buyer2; }
      expect([bought1, swept2]).toEqual([expect.objectContaining({ ok: true }), 0]);
    }
    expect((await sql`select private.expire_listings(${(await listingRow(bought)).expires}) as n`)[0].n).toBe(0);
    expect((await history(sql, [bought])).map(r => r.status)).toEqual(['sold']);
    expect(await sql`select count(*)::int as n from public.market_history where listing_id = any(${[swept, bought]}::uuid[])`).toEqual([{ n: 2 }]);
  });

  it('the purge removes the history with the listing', async () => {
    const seller = await fighter();
    const now = await nowMs();
    await rolledBack(async tx => {
      // An expired listing (through the close trigger) whose expiry was more than 90 days ago, and one inside the window.
      const old = randomUUID(), recent = randomUUID();
      for (const [id, expires] of [[old, now - NINETY_DAYS - 60_000], [recent, now - NINETY_DAYS + 3_600_000]] as const) {
        await tx`insert into private.market_listings(id,seller_gladiator_id,item_id,price,listed_at_ms,expires_at_ms,status)
          values(${id},${seller.gid},${randomUUID()},${25},${expires - WEEK},${expires},'open')`;
        await tx`update private.market_listings set status='expired' where id=${id}`;
      }
      expect((await history(tx, [old, recent])).map(r => [r.status, r.closed_at_ms, r.item])).toEqual([['expired', now - NINETY_DAYS - 60_000, null],
        ['expired', now - NINETY_DAYS + 3_600_000, null]]);
      const [{ result }] = await tx`select private.cleanup_history(${now}) as result`;
      expect(result.market.listings).toBeGreaterThanOrEqual(1);
      expect((await history(tx, [old, recent])).map(r => r.listing_id)).toEqual([recent]);
    });
  });

  it('the backfill covers listings closed before M66', async () => {
    const seller = await fighter(), buyer = await fighter({ money: 5000 });
    const sold = await list(seller, (await seller.add('spear:1:common', { upgrade: 1 } as Partial<ItemInstance>)).id, 999);
    expect(await purchase(buyer, sold)).toMatchObject({ ok: true });
    const bow = await seller.add('bow:1:common');
    const cancelled = await list(seller, bow.id, 55);
    expect(await cancel(seller, cancelled)).toMatchObject({ ok: true });
    const sword = await seller.add('sword:1:common');
    const expired = await list(seller, sword.id, 70);
    expect((await sql`select private.expire_listings(${(await listingRow(expired)).expires}) as n`)[0].n).toBe(1);
    const written = await history(sql, [sold, cancelled, expired]);
    const source = readFileSync(new URL('../../supabase/sql/76-small-requests.sql', import.meta.url), 'utf8');
    const backfill = source.match(/\n-- 3e\. The listings closed before M66[^\n]*\n(?:--[^\n]*\n)*(insert into public\.market_history\([^]+?;)\n/)?.[1];
    expect(backfill).toBeDefined();
    const receiptMs = async (q: TransactionSql, id: string) => Number((await q`select floor(extract(epoch from r.created_at)*1000)::text as at
      from private.market_listings l join public.operation_receipts r on r.receipt_id=l.terminal_receipt_id where l.id=${id}`)[0].at);
    await rolledBack(async tx => {
      // As before M66: no history rows, and the cancelled listing's item since gone (sold to an NPC or discarded).
      await tx`delete from public.market_history where listing_id = any(${[sold, cancelled, expired]}::uuid[])`;
      await tx`delete from public.item_instances where id=${bow.id}`;
      await tx.unsafe(backfill!);
      const rows = await history(tx, [sold, cancelled, expired]);
      expect(rows).toEqual([
        { ...written[0], item: { catalogId: 'spear:1:common', catalogVersion: 'v1', tier: 1, rarity: 'common' }, closed_at_ms: await receiptMs(tx, sold) },
        { ...written[1], item: null, closed_at_ms: await receiptMs(tx, cancelled) },
        { ...written[2], item: { catalogId: 'sword:1:common', catalogVersion: 'v1', tier: 1, rarity: 'common' } }]);
      expect(rows[0].received).toBe(await ledgerCredit(sold));
      // Every closed listing has exactly one row, and a second run adds none.
      const missing = async () => (await tx`select count(*)::int as n from private.market_listings l where l.status<>'open'
        and not exists(select 1 from public.market_history h where h.listing_id=l.id)`)[0].n;
      expect(await missing()).toBe(0);
      const count = async () => (await tx`select count(*)::int as n from public.market_history`)[0].n;
      const before = await count();
      await tx.unsafe(backfill!);
      expect(await count()).toBe(before);
    });
  });
});
