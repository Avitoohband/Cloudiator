import { expect, test } from 'vitest';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { readMarketHistory } from '../../src/lib/api/reads';

// 2.0.9 (SQL76): the seller's own closed listings from public.market_history, newest first, 50 a page, read defensively.
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
function api(rows: unknown) {
  const requests: { table: string; query: URLSearchParams }[] = [];
  const client: SupabaseClient = createClient('http://127.0.0.1:54321', 'test-key', { auth: { persistSession: false }, global: { fetch: async input => {
    const url = new URL(String(input));
    requests.push({ table: url.pathname.split('/').at(-1)!, query: url.searchParams });
    return json(rows);
  } } });
  return { client, requests };
}
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const item = { catalogId: 'iron-spear', catalogVersion: 'v2', tier: 10, rarity: 'rare', quantity: 1, upgrade: 2 };
const row = (n: number, over: Record<string, unknown> = {}) => ({ listing_id: uuid(n), item, price: 200, received: 190, status: 'sold',
  listed_at_ms: 1_000, closed_at_ms: 9_000 - n, ...over });
const read = (n: number, over: Record<string, unknown> = {}) => ({ listingId: uuid(n), item, price: 200, received: 190, status: 'sold',
  listedAtMs: 1_000, closedAtMs: 9_000 - n, ...over });

test('reads the seven columns newest first, 50 a page, from a cursor', async () => {
  const { client, requests } = api([row(1), row(2, { status: 'cancelled', received: null, price: '75', closed_at_ms: '8998' })]);
  expect(await readMarketHistory(client)).toEqual([read(1), read(2, { status: 'cancelled', received: null, price: 75 })]);
  expect(requests[0].table).toBe('market_history');
  expect(requests[0].query.get('select')).toBe('listing_id,item,price,received,status,listed_at_ms,closed_at_ms');
  expect(requests[0].query.get('order')).toBe('closed_at_ms.desc,listing_id.asc');
  expect(requests[0].query.get('limit')).toBe('50');
  expect(requests[0].query.get('or')).toBeNull();
  await readMarketHistory(client, { closedAtMs: 8_998, listingId: uuid(2) });
  expect(requests[1].query.get('or')).toBe(`(closed_at_ms.lt.8998,and(closed_at_ms.eq.8998,listing_id.gt.${uuid(2)}))`);
  // A malformed cursor is refused before any request.
  for (const before of [{ closedAtMs: -1, listingId: uuid(2) }, { closedAtMs: 1.5, listingId: uuid(2) }, { closedAtMs: 5, listingId: 'x),id.gt.0' }]) {
    await expect(readMarketHistory(client, before)).rejects.toMatchObject({ code: 'unavailable' });
  }
  expect(requests).toHaveLength(2);
});

test('a row with item null is kept', async () => {
  // Listings closed before M66: the item may be gone, or carry no quantity and no upgrade.
  const { client } = api([row(1, { item: null }), row(2, { item: { catalogId: 'iron-spear', catalogVersion: 'v2', tier: 5, rarity: 'common' } })]);
  expect(await readMarketHistory(client)).toEqual([read(1, { item: null }),
    read(2, { item: { catalogId: 'iron-spear', catalogVersion: 'v2', tier: 5, rarity: 'common', quantity: null, upgrade: null } })]);
});

test('a malformed row is dropped', async () => {
  const { client } = api([null, row(1, { listing_id: 'nope' }), row(2, { item: 'spear' }), row(3, { item: { ...item, rarity: 'mythic' } }),
    row(4, { item: { ...item, tier: 0 } }), row(5, { item: { ...item, catalogId: 7 } }), row(6, { price: 0 }), row(7, { received: -1 }),
    row(8, { status: 'open' }), row(9, { listed_at_ms: null }), row(10, { closed_at_ms: 1.5 }), row(11, { item: { ...item, quantity: 'two' } }), row(12)]);
  expect(await readMarketHistory(client)).toEqual([read(12)]);
});
