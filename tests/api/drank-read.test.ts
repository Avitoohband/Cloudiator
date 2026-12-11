import { afterEach, expect, test, vi } from 'vitest';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { readDrank } from '../../src/lib/api/reads';
afterEach(() => { vi.restoreAllMocks(); });

// 2.0.3 Potions place: how many stamina potions the switch drank before the owner's own activities, from the owner-only `activities` rows
// (`stamina_potions_drunk`), by id for one Results page.
const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
function api(rows: unknown[]): { client: SupabaseClient; requests: { table: string; query: URLSearchParams }[] } {
  const requests: { table: string; query: URLSearchParams }[] = [];
  const client = createClient('http://127.0.0.1:54321', 'test-key', { auth: { persistSession: false }, global: { fetch: async input => {
    const url = new URL(String(input));
    requests.push({ table: url.pathname.split('/').at(-1)!, query: url.searchParams });
    return json(rows);
  } } });
  return { client, requests };
}

test('reads the potions drunk before the asked activities, only where some were', async () => {
  const { client, requests } = api([{ id: uuid(1), stamina_potions_drunk: 1 }, { id: uuid(2), stamina_potions_drunk: 2 },
    // Nothing drunk, a count out of range and a malformed row are left out.
    { id: uuid(3), stamina_potions_drunk: 0 }, { id: uuid(4), stamina_potions_drunk: 3 }, { id: 7, stamina_potions_drunk: 1 }]);
  const drank = await readDrank(client, [uuid(1), uuid(2).toUpperCase(), uuid(2), uuid(3)]);
  expect(requests.map(r => r.table)).toEqual(['activities']);
  const query = requests[0].query;
  expect(query.get('select')).toBe('id,stamina_potions_drunk');
  expect(query.get('id')).toBe(`in.(${uuid(1)},${uuid(2)},${uuid(3)})`);
  expect(query.get('stamina_potions_drunk')).toBe('gt.0');
  expect(drank).toEqual([{ activityId: uuid(1), potions: 1 }, { activityId: uuid(2), potions: 2 }]);
});

test('asks nothing for no ids, and refuses a malformed or overlong list before any request', async () => {
  const { client, requests } = api([]);
  expect(await readDrank(client, [])).toEqual([]);
  await expect(readDrank(client, ['not-an-id'])).rejects.toMatchObject({ code: 'unavailable' });
  await expect(readDrank(client, Array.from({ length: 51 }, (_, n) => uuid(n + 1)))).rejects.toMatchObject({ code: 'unavailable' });
  expect(requests).toEqual([]);
});
