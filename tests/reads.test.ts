import { describe, expect, it } from 'vitest';
import { createClient } from '@supabase/supabase-js';
import { HISTORY_PAGE, parseDungeonFightRef, readHistory, readHistoryCounts, readMarket, readOwnRewards, readProfile, readRecent, readResultsSince, readSeasons, readStandingOf, readStandings, readTimeline, readTournament, readDungeonFight,
  readTournamentLog, readWorld } from '../src/lib/api/reads';
import { tournamentLookupId } from '../src/lib/tournament-id';

it('accepts the four dungeon replay formats with an exact site and safe numeric index', () => {
  for (const mode of ['', ':challenge', ':hard', ':hard:challenge']) {
    const runId = `dungeon:373249:siltgate-cistern${mode}:2`;
    expect(parseDungeonFightRef(runId, 4)).toEqual({ runId, ordinal: 4 });
  }
  expect(parseDungeonFightRef('dungeon:373249:siltgate-cistern:challenge:hard:2', 4)).toBeNull();
  expect(parseDungeonFightRef('dungeon:373249:unknown:hard:2', 4)).toBeNull();
  expect(parseDungeonFightRef('dungeon:373249:siltgate-cistern:hard:9007199254740992', 4)).toBeNull();
});

function transport(rows: Record<string, unknown>, calls: string[]) {
  return createClient('http://127.0.0.1:54321', 'test-key', { auth: { persistSession: false }, global: { fetch: async (input) => {
    const url = new URL(String(input)); calls.push(url.pathname + url.search);
    const answer = rows[url.pathname.split('/').at(-1)!];
    const body = typeof answer === 'function' ? answer(url) : answer;
    return new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
  } } });
}

describe('owner results since a visit', () => {
  const NOW = 1_791_592_800_000, SINCE = NOW - 7_200_000;
  const GLADIATOR = '0d5f8471-d919-428f-9ab7-058c95821757';
  const OTHER = '9fce3cd5-e831-4a66-8ca1-16b4576b1499';
  const kinds = ['training', 'expedition', 'arena', 'tournament', 'dungeon'] as const;
  const revision = { revision: '1', server_now_ms: NOW, slot_index: Math.floor(NOW / 4_800_000) };
  const resultId = (index: number) => `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`;
  function result(index: number, kind: typeof kinds[number] | 'rest' = 'training', settled = NOW - 60_000) {
    return { id: resultId(index), gladiator_id: GLADIATOR, slot_index: index, settled_at_ms: settled, status: 'completed', resolved_kind: kind,
      destination: kind === 'expedition' ? 'outpost' : null, gladiators: { level: 2, xp: 50, newer: [{ count: 0 }] },
      summary: { activityId: resultId(index), resolvedKind: kind, result: 'completed', success: true, settledAtMs: settled,
        rewards: { xp: kind === 'expedition' ? 75 : 0, money: 0, renown: 0, attributePoints: 0, items: [], overflowMoney: 0 },
        ...(kind === 'dungeon' ? { dungeon: { id: 'wolf-den', terminalFight: 4, partyWon: true } } : {}) } };
  }
  function serveRows(rows: ReturnType<typeof result>[], url: URL) {
    const params = url.searchParams;
    const before = /settled_at_ms\.lt\.(\d+).*slot_index\.lt\.(\d+)/.exec(params.get('or') ?? '');
    const lower = Number(params.getAll('settled_at_ms').find(bound => bound.startsWith('gt.'))?.slice(3));
    const upper = Number(params.getAll('settled_at_ms').find(bound => bound.startsWith('lte.'))?.slice(4));
    return rows.filter(row => params.get('gladiator_id') === `eq.${row.gladiator_id}` && params.get('status') === `eq.${row.status}`
      && params.get('resolved_kind')?.slice(4, -1).split(',').includes(row.resolved_kind)
      && row.settled_at_ms > lower && row.settled_at_ms <= upper && (!before || row.settled_at_ms < Number(before[1])
        || (row.settled_at_ms === Number(before[1]) && row.slot_index < Number(before[2]))))
      .sort((a, b) => b.settled_at_ms - a.settled_at_ms || b.slot_index - a.slot_index).slice(0, Number(params.get('limit')));
  }
  const queries = (calls: string[]) => calls.filter(path => path.startsWith('/rest/v1/activities?')).map(path => new URL(`http://local${path}`).searchParams);

  it('requests only the owner’s five completed, settled result kinds within the server-time bounds', async () => {
    const calls: string[] = [];
    const sameTime = NOW - 1;
    const rows = [...kinds.map((kind, index) => result(index + 1, kind, sameTime)),
      result(8, 'arena', SINCE), result(9, 'arena', NOW + 1), result(10, 'rest'),
      { ...result(11, 'arena'), gladiator_id: OTHER }, { ...result(12, 'arena'), status: 'active' }];
    const client = transport({ world_revision: revision, activities: (url: URL) => serveRows(rows, url) }, calls);
    const read = await readResultsSince(client, GLADIATOR.toUpperCase(), SINCE);
    expect(read).toMatchObject({ serverNowMs: NOW, newestSettledMs: sameTime, progression: { level: 2, xp: 50 } });
    expect(read.items.map((row) => [row.kind, row.destination, row.levelAfter])).toEqual([
      ['dungeon', 'Wolf Den', null], ['tournament', null, null], ['arena', null, null], ['expedition', 'Ruined Outpost', 2], ['training', null, null],
    ]);
    const [query, ...extra] = queries(calls);
    expect(extra).toHaveLength(0);
    expect(query.get('select')).toBe('id,slot_index,settled_at_ms,summary,destination:requested->>expeditionId,stamina_potions_drunk,gladiators(level,xp,newer:activities(count))');
    expect(query.get('order')).toBe('settled_at_ms.desc,slot_index.desc');
    expect(query.get('limit')).toBe('50');
    expect(query.getAll('settled_at_ms')).toEqual([`gt.${SINCE}`, `lte.${NOW}`]);
    expect(query.get('gladiators.newer.settled_at_ms')).toBe(`gt.${NOW}`);
  });

  it('uses the last fetched slot as tie-break and stops at 150, with no unproved progression arrow', async () => {
    const calls: string[] = [];
    const rows = Array.from({ length: 160 }, (_, index) => result(index + 1));
    const client = transport({ world_revision: revision, activities: (url: URL) => serveRows(rows, url) }, calls);
    const read = await readResultsSince(client, GLADIATOR, SINCE);
    const pageQueries = queries(calls);
    expect(pageQueries).toHaveLength(3);
    expect(pageQueries.every(query => query.get('limit') === '50')).toBe(true);
    expect(pageQueries[0].get('or')).toBeNull();
    expect(pageQueries[1].get('or')).toBe(`(settled_at_ms.lt.${NOW - 60_000},and(settled_at_ms.eq.${NOW - 60_000},slot_index.lt.111))`);
    expect(pageQueries[2].get('or')).toBe(`(settled_at_ms.lt.${NOW - 60_000},and(settled_at_ms.eq.${NOW - 60_000},slot_index.lt.61))`);
    expect(read.items.map(row => row.activityId)).toEqual(Array.from({ length: 150 }, (_, index) => resultId(160 - index)));
    expect(read.progression).toBeNull();
  });

  it('retains valid results while withholding an untrusted level change', async () => {
    const expedition = result(1, 'expedition');
    const unreadable = { ...result(3, 'expedition', NOW - 1), summary: null };
    for (const rows of [
      [{ ...expedition, gladiators: { ...expedition.gladiators, newer: [{ count: 1 }] } }],
      [unreadable, expedition],
      [{ ...expedition, gladiators: { level: 2, xp: 200, newer: [{ count: 0 }] } }],
      [{ ...expedition, gladiators: { level: 1, xp: 0, newer: [{ count: 0 }] } }],
    ]) {
      const read = await readResultsSince(transport({ world_revision: revision, activities: rows }, []), GLADIATOR, SINCE);
      expect(read).toMatchObject({ progression: null, items: [{ activityId: expedition.id, levelAfter: null }] });
    }
    const changed = Array.from({ length: 51 }, (_, index) => result(index + 1));
    changed[0].gladiators.xp = 51;
    const read = await readResultsSince(transport({ world_revision: revision, activities: (url: URL) => serveRows(changed, url) }, []), GLADIATOR, SINCE);
    expect(read.progression).toBeNull();
    expect(read.items).toHaveLength(51);
  });

  it('refuses a malformed visit time or gladiator before querying anything', async () => {
    const calls: string[] = [];
    const client = transport({ world_revision: revision }, calls);
    for (const malformed of [NaN, Infinity, -1, 1.5, '100' as unknown as number]) {
      await expect(readResultsSince(client, GLADIATOR, malformed)).rejects.toMatchObject({ code: 'unavailable' });
    }
    await expect(readResultsSince(client, 'not-an-id', SINCE)).rejects.toMatchObject({ code: 'unavailable' });
    expect(calls).toEqual([]);
  });
});
describe('protected Data API adapters', () => {
  it('loads safe world pages with a stable revision and no eager owner/log/profile query', async () => {
    const calls: string[] = [], revision = { revision: '7:20', server_now_ms: 99_000_000, slot_index: 20 };
    const client = transport({ world_revision: revision, world_actor_reads: [{ gladiator_id: 'g', actor: { gladiatorId: 'g' } }] }, calls);
    expect(await readWorld(client)).toMatchObject({ revision: '7:20', serverNowMs: 99_000_000, actors: [{ gladiatorId: 'g' }] });
    expect(calls.filter(c => c.includes('world_actor_reads'))).toHaveLength(1);
    expect(calls.every(c => /world_revision|world_actor_reads/.test(c))).toBe(true);
    expect(calls.find(c => c.includes('world_actor_reads'))).toContain('limit=50');
  });
  it('keeps spectator completion separate from an absent RLS owner summary', async () => {
    const calls: string[] = [], summary = { activityId: 'a', resolvedKind: 'rest', result: 'completed', success: true, settledAtMs: 10, replayExpiry: { state: 'expired' } };
    const client = transport({ world_revision: { revision: '1', server_now_ms: 20, slot_index: 0 }, visible_events: [], recent_results: { summary }, activities: null }, calls);
    expect(await readTimeline(client, 'a', { ownerSummary: true })).toEqual({ activityId: 'a', serverNowMs: 20, visibleThroughMs: 20, stages: [], completion: summary });
    expect(calls.find(c => c.includes('visible_events'))).toContain('limit=50');
    expect(calls.some(c => c.includes('/activities'))).toBe(true);
  });
  it('never asks the owner-only activities table for a timeline read without the owner summary', async () => {
    const calls: string[] = [], summary = { activityId: 'a', resolvedKind: 'rest', result: 'completed', success: true, settledAtMs: 10, replayExpiry: { state: 'expired' } };
    const client = transport({ world_revision: { revision: '1', server_now_ms: 20, slot_index: 0 }, visible_events: [], recent_results: { summary } }, calls);
    expect(await readTimeline(client, 'a', { ownerSummary: false })).toEqual({ activityId: 'a', serverNowMs: 20, visibleThroughMs: 20, stages: [], completion: summary });
    expect(calls.some(c => c.includes('/activities'))).toBe(false);
  });
  it('rejects malformed cursors before issuing a query and bounds recent pages', async () => {
    const calls: string[] = [], client = transport({ recent_results: [] }, calls);
    await expect(readRecent(client, 'bad,filter')).rejects.toMatchObject({ code: 'unavailable' }); expect(calls).toHaveLength(0);
    expect(await readRecent(client)).toEqual({ rows: [], nextCursor: null }); expect(calls[0]).toContain('limit=50');
    // An empty cursor is no cursor: the first page, with no cursor filter.
    expect(await readRecent(client, '')).toEqual({ rows: [], nextCursor: null }); expect(calls[1]).not.toContain('reveal_at_ms.lt');
  });
  it('pages open offers newest first, 50 at a time, and filters by seller', async () => {
    const SELLER = '0d5f8471-d919-428f-9ab7-058c95821757', WEEK = 604_800_000;
    const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
    const stats = { damage: 6, armor: 0, weight: 4, intervalMs: 1000, attributes: { strength: 0, agility: 0, vitality: 0, endurance: 0, precision: 0 } };
    // The view's row (M37: the offer with its seller's class, league and level); an unexpected item field never crosses into the listing.
    const row = (n: number) => ({ id: id(n), seller_gladiator_id: SELLER, seller_name: 'Aster', price: 10 + n, listed_at_ms: 1_000_000 - n, expires_at_ms: 1_000_000 - n + WEEK,
      item: { catalogId: 'sword:1:common', catalogVersion: 'v1', tier: 1, rarity: 'common', stats, quantity: 1, origin: 'shop' },
      seller_class_id: 'duelist', seller_league: 'silver', seller_level: 12 });
    const calls: string[] = [];
    const offers = (rows: unknown[]) => createClient('http://127.0.0.1:54321', 'test-key', { auth: { persistSession: false }, global: { fetch: async (input) => {
      const url = new URL(String(input)); calls.push(decodeURIComponent(url.pathname + url.search));
      return new Response(JSON.stringify(rows), { status: 200, headers: { 'Content-Type': 'application/json' } });
    } } });
    // A full page of 50 names its last row as the cursor `listedAtMs:listingId`; a server answering more is still cut to 50.
    const first = await readMarket(offers(Array.from({ length: 51 }, (_, n) => row(n))));
    expect(first.rows).toHaveLength(50);
    expect(first.nextCursor).toBe(`${1_000_000 - 49}:${id(49)}`);
    expect(first.rows[0]).toEqual({ listingId: id(0), seller: { gladiatorId: SELLER, name: 'Aster' }, price: 10, listedAtMs: 1_000_000, expiresAtMs: 1_000_000 + WEEK,
      item: { catalogId: 'sword:1:common', catalogVersion: 'v1', tier: 1, rarity: 'common', stats, quantity: 1 }, sellerClassId: 'duelist', sellerLeague: 'silver', sellerLevel: 12 });
    // Newest first, then by id; only the sanitized projection's columns and the seller's three (M37); at most 50 rows; no seller filter by default.
    const query = new URL(`http://local${calls[0]}`);
    expect(query.pathname).toBe('/rest/v1/market_offer_reads');
    expect(query.searchParams.get('select')).toBe('id,seller_gladiator_id,seller_name,item,price,listed_at_ms,expires_at_ms,seller_class_id,seller_league,seller_level');
    expect(query.searchParams.get('order')).toBe('listed_at_ms.desc,id.asc');
    expect(query.searchParams.get('limit')).toBe('50');
    expect([query.searchParams.has('or'), query.searchParams.has('seller_gladiator_id')]).toEqual([false, false]);
    // The next page starts strictly after the cursor's row; a short page ends the list.
    expect(await readMarket(offers([row(50)]), first.nextCursor!)).toEqual({ rows: [expect.objectContaining({ listingId: id(50) })], nextCursor: null });
    expect(calls[1]).toContain(`or=(listed_at_ms.lt.${1_000_000 - 49},and(listed_at_ms.eq.${1_000_000 - 49},id.gt.${id(49)}))`);
    // One seller's open listings only (a gladiator id in any letter case), and its own pages.
    expect(await readMarket(offers([row(1)]), undefined, SELLER.toUpperCase())).toMatchObject({ rows: [{ listingId: id(1) }], nextCursor: null });
    expect(calls[2]).toContain(`seller_gladiator_id=eq.${SELLER}`);
    await readMarket(offers([]), first.nextCursor!, SELLER);
    expect(calls[3]).toContain(`seller_gladiator_id=eq.${SELLER}`);
    expect(calls[3]).toContain(`id.gt.${id(49)}`);
    // An empty cursor is no cursor.
    expect(await readMarket(offers([]), '')).toEqual({ rows: [], nextCursor: null });
    expect(calls[4]).not.toContain('or=');
    // A seller the view cannot name (no projection: nulls), or a value this client does not know, reads as null.
    const unknown = await readMarket(offers([{ ...row(1), seller_class_id: null, seller_league: null, seller_level: null },
      { ...row(2), seller_class_id: 'wizard', seller_league: 'mithril', seller_level: 0 }, { ...row(3), seller_class_id: undefined, seller_league: undefined, seller_level: '7' }]));
    expect(unknown.rows.map(r => [r.sellerClassId, r.sellerLeague, r.sellerLevel])).toEqual([[null, null, null], [null, null, null], [null, null, null]]);
    // A malformed cursor or seller is refused before any query.
    calls.length = 0;
    for (const cursor of ['bad,filter', `1:${id(1)},id.neq.x`, '1:not-a-uuid', `99999999999999999:${id(1)}`, `x:${id(1)}`]) {
      await expect(readMarket(offers([]), cursor), cursor).rejects.toMatchObject({ code: 'unavailable' });
    }
    for (const seller of ['', 'g1', `${SELLER},id.neq.x`, `${SELLER})`]) {
      await expect(readMarket(offers([]), undefined, seller), seller).rejects.toMatchObject({ code: 'unavailable' });
    }
    expect(calls).toEqual([]);
  });
  // Patch 1.9 (M37): any gladiator's public history, by kind, 20 a page, newest first, and its chip counts. Since S-02 (2.0) through
  // the two bounded functions gladiator_history_page and gladiator_history_tally (GET), never the views.
  describe('a gladiator\'s history', () => {
    const GID = '6f1e0a52-3b4c-4d5e-8f90-a1b2c3d4e5f6', ACT = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
    const TID = 'tournament:4000:gold';
    const arenaRow = (n: number, over: Record<string, unknown> = {}) => ({ entry_id: ACT(n), kind: 'arena', activity_id: ACT(n), fought_at_ms: 9_000_000 - n * 1000,
      settled_at_ms: 9_500_000 - n * 1000, result: n % 2 ? 'defeat' : 'victory', success: n % 2 === 0, replay_expires_at_ms: 99_000_000, arena_mode: null, league: 'silver',
      tournament_id: null, round: null, place: null, expedition_id: null, opponent: { name: `Foe ${n}`, npc: false }, ...over });
    function api(bodies: Record<string, unknown>, calls: string[], methods: string[] = []) {
      return createClient('http://127.0.0.1:54321', 'test-key', { auth: { persistSession: false }, global: { fetch: async (input, init) => {
        const url = new URL(String(input)); calls.push(decodeURIComponent(url.pathname + url.search)); methods.push(init?.method ?? 'GET');
        return new Response(JSON.stringify(bodies[url.pathname.split('/').at(-1)!] ?? []), { status: 200, headers: { 'Content-Type': 'application/json' } });
      } } });
    }
    it('reads one kind newest first, 20 at a time, with the last fetched row as the cursor', async () => {
      const calls: string[] = [], methods: string[] = [];
      const rows = Array.from({ length: 21 }, (_, n) => arenaRow(n));
      const page = await readHistory(api({ gladiator_history_page: rows }, calls, methods), GID.toUpperCase(), 'arena');
      expect(page.rows).toHaveLength(HISTORY_PAGE);
      expect(page.rows[0]).toEqual({ entryId: ACT(0), kind: 'arena', activityId: ACT(0), foughtAtMs: 9_000_000, settledAtMs: 9_500_000, result: 'victory', success: true,
        replayExpiry: { state: 'available', expiresAtMs: 99_000_000 }, league: 'silver', tournamentId: null, round: null, place: null, expeditionId: null,
        opponent: { name: 'Foe 0', npc: false } });
      expect(page.nextCursor).toBe(`${9_000_000 - 19_000}:${ACT(19)}`);
      // S-02: a GET of the bounded function with the gladiator id (lowercased) and the kind as its only arguments; the function
      // orders and caps the page (20) itself.
      const query = new URL(`http://local${calls[0]}`);
      expect([methods[0], query.pathname]).toEqual(['GET', '/rest/v1/rpc/gladiator_history_page']);
      expect([...query.searchParams]).toEqual([['gladiator_id', GID], ['history_kind', 'arena']]);
      // The next page starts strictly after the cursor's row: its time and its id (a tournament bout id holds colons) as two arguments.
      await readHistory(api({}, calls, methods), GID, 'tournament', `5000:${TID}:2:0`);
      expect([methods[1], [...new URL(`http://local${calls[1]}`).searchParams]]).toEqual(['GET',
        [['gladiator_id', GID], ['history_kind', 'tournament'], ['after_ms', '5000'], ['after_entry', `${TID}:2:0`]]]);
      // A short page ends the list; an empty cursor is no cursor.
      expect(await readHistory(api({ gladiator_history_page: rows.slice(0, 3) }, calls), GID, 'arena', '')).toMatchObject({ nextCursor: null });
      expect([...new URL(`http://local${calls[2]}`).searchParams.keys()]).toEqual(['gladiator_id', 'history_kind']);
      // A server that answered more than a page is still cut to 20, the cursor naming the 20th row.
      expect(await readHistory(api({ gladiator_history_page: [...rows, arenaRow(21)] }, calls), GID, 'arena')).toMatchObject({ nextCursor: `${9_000_000 - 19_000}:${ACT(19)}` });
    });
    it('reads each kind\'s own fields, as of the read, and leaves out a row it cannot show without breaking the cursor', async () => {
      const calls: string[] = [];
      const tournament = { entry_id: `${TID}:3:0`, kind: 'tournament', activity_id: ACT(7), fought_at_ms: 8_000, settled_at_ms: 9_000, result: 'defeat', success: false,
        replay_expires_at_ms: null, arena_mode: null, league: 'gold', tournament_id: TID, round: 'Final', place: 2, expedition_id: null, opponent: null };
      expect((await readHistory(api({ gladiator_history_page: [tournament] }, calls), GID, 'tournament')).rows).toEqual([{ entryId: `${TID}:3:0`, kind: 'tournament',
        activityId: ACT(7), foughtAtMs: 8_000, settledAtMs: 9_000, result: 'defeat', success: false, replayExpiry: { state: 'expired' }, league: 'gold', tournamentId: TID,
        round: 'Final', place: 2, expeditionId: null, opponent: null }]);
      const trip = { ...arenaRow(1), kind: 'expedition', league: null, opponent: null, expedition_id: 'woodland', result: 'victory', success: true };
      expect((await readHistory(api({ gladiator_history_page: [trip] }, calls), GID, 'expedition')).rows).toEqual([expect.objectContaining({ kind: 'expedition',
        expeditionId: 'woodland', league: null, opponent: null })]);
      // An unranked bout names its bot; an NPC has no gladiator; a bot team elsewhere is dropped.
      const bouts = [arenaRow(2, { arena_mode: 'unranked', opponent: { name: 'Nimbus Kael', npc: false, botTeam: 'ludus-nimbus' } }),
        arenaRow(3, { opponent: { name: 'Iron Warden', npc: true } }), arenaRow(4, { opponent: { name: 'Varro', npc: false, botTeam: 'ludus-nimbus' } })];
      expect((await readHistory(api({ gladiator_history_page: bouts }, calls), GID, 'arena')).rows.map(r => [r.arenaMode, r.opponent])).toEqual([
        ['unranked', { name: 'Nimbus Kael', npc: false, botTeam: 'ludus-nimbus' }], [undefined, { name: 'Iron Warden', npc: true }], [undefined, { name: 'Varro', npc: false }]]);
      // Rows this client cannot show are left out: another kind, an unknown result or league, a fractional time, a tournament row without its round.
      const bad = [arenaRow(5, { kind: 'tournament' }), arenaRow(6, { result: 'draw' }), arenaRow(7, { league: 'mithril' }), arenaRow(8, { fought_at_ms: 1.5 }),
        arenaRow(9, { opponent: { name: '', npc: false } }), arenaRow(10, { place: 1 }), arenaRow(11, { entry_id: 'x' }), arenaRow(12, { arena_mode: 'ranked' }), arenaRow(13)];
      expect((await readHistory(api({ gladiator_history_page: bad }, calls), GID, 'arena')).rows.map(r => r.entryId)).toEqual([ACT(13)]);
      expect((await readHistory(api({ gladiator_history_page: [{ ...tournament, round: 'Last' }] }, calls), GID, 'tournament')).rows).toEqual([]);
      // A full page whose last row cannot name a cursor fails the read rather than ending the list early.
      await expect(readHistory(api({ gladiator_history_page: Array.from({ length: 20 }, (_, n) => arenaRow(n, n === 19 ? { fought_at_ms: null } : {})) }, calls), GID, 'arena'))
        .rejects.toMatchObject({ code: 'unavailable' });
    });
    it('refuses a malformed gladiator, kind or cursor before any request, and reads the counts', async () => {
      const calls: string[] = [];
      for (const [gid, kind, cursor] of [['g1', 'arena'], [`${GID},id.neq.x`, 'arena'], [GID, 'dungeon'], [GID, 'arena', 'bad'], [GID, 'arena', `1:${ACT(1)},x`],
        [GID, 'arena', `01:${ACT(1)}`], [GID, 'arena', `99999999999999999:${ACT(1)}`], [GID, 'tournament', '1:tournament:1:gold:1:0")'], [GID, 'arena', `1:${ACT(1)}"`]] as const) {
        await expect(readHistory(api({}, calls), gid, kind as 'arena', cursor), `${gid} ${kind} ${cursor}`).rejects.toMatchObject({ code: 'unavailable' });
      }
      await expect(readHistoryCounts(api({}, calls), 'g1')).rejects.toMatchObject({ code: 'unavailable' });
      expect(calls).toEqual([]);
      const counts = { gladiator_history_tally: [{ arena: 24, arena_won: 21, tournament: 4, tournament_won: 3, expedition: 12, expedition_won: 9 }] };
      const methods: string[] = [];
      expect(await readHistoryCounts(api(counts, calls, methods), GID.toUpperCase())).toEqual({ arena: { total: 24, won: 21 }, tournament: { total: 4, won: 3 }, expedition: { total: 12, won: 9 } });
      expect([methods[0], calls[0]]).toEqual(['GET', `/rest/v1/rpc/gladiator_history_tally?gladiator_id=${GID}`]);
      // No history yet: the function's one row of zeros (or no row at all), every count 0. A count that is not whole (or more won than
      // fought) fails the read.
      for (const none of [[{ arena: 0, arena_won: 0, tournament: 0, tournament_won: 0, expedition: 0, expedition_won: 0 }], []]) {
        expect(await readHistoryCounts(api({ gladiator_history_tally: none }, calls), GID)).toEqual({ arena: { total: 0, won: 0 }, tournament: { total: 0, won: 0 }, expedition: { total: 0, won: 0 } });
      }
      for (const broken of [{ ...counts.gladiator_history_tally[0], arena: 1.5 }, { ...counts.gladiator_history_tally[0], tournament_won: 5 }]) {
        await expect(readHistoryCounts(api({ gladiator_history_tally: [broken] }, calls), GID)).rejects.toMatchObject({ code: 'unavailable' });
      }
    });
    // 2.0 balance Task 13 (SQL35 section 4): a v3 Arena evening is one history row a bout, keyed `<activity id>:<round>` (round 1-3),
    // each with its own result, mode and opponent; the cursor may end on one.
    it('reads a v3 evening\'s three bout rows, keyed by activity and round, and a cursor on one', async () => {
      const calls: string[] = [], methods: string[] = [];
      const bout = (round: number, over: Record<string, unknown> = {}) => arenaRow(1, { entry_id: `${ACT(1)}:${round}`, fought_at_ms: 9_000_000,
        result: round === 2 ? 'defeat' : 'victory', success: round !== 2, ...over });
      const evening = [bout(1, { opponent: { name: 'Varro', npc: false } }), bout(2, { opponent: { name: 'Silver Sentinel', npc: true } }),
        bout(3, { arena_mode: 'unranked', opponent: { name: 'Nimbus Kael', npc: false, botTeam: 'ludus-nimbus' } })];
      const page = await readHistory(api({ gladiator_history_page: [arenaRow(0), ...evening] }, calls, methods), GID, 'arena');
      expect(page.rows.map(row => [row.entryId, row.activityId, row.foughtAtMs, row.result, row.success, row.arenaMode, row.opponent])).toEqual([
        [ACT(0), ACT(0), 9_000_000, 'victory', true, undefined, { name: 'Foe 0', npc: false }],
        [`${ACT(1)}:1`, ACT(1), 9_000_000, 'victory', true, undefined, { name: 'Varro', npc: false }],
        [`${ACT(1)}:2`, ACT(1), 9_000_000, 'defeat', false, undefined, { name: 'Silver Sentinel', npc: true }],
        [`${ACT(1)}:3`, ACT(1), 9_000_000, 'victory', true, 'unranked', { name: 'Nimbus Kael', npc: false, botTeam: 'ludus-nimbus' }]]);
      // A full page ending on a bout row: its key (the activity id and round) is the cursor, sent as the after_entry argument.
      const full = await readHistory(api({ gladiator_history_page: [...Array.from({ length: 17 }, (_, n) => arenaRow(n + 2)), ...evening] }, calls), GID, 'arena');
      expect(full.nextCursor).toBe(`9000000:${ACT(1)}:3`);
      await readHistory(api({}, calls, methods), GID, 'arena', full.nextCursor!);
      expect([...new URL(`http://local${calls.at(-1)}`).searchParams]).toEqual([['gladiator_id', GID], ['history_kind', 'arena'], ['after_ms', '9000000'],
        ['after_entry', `${ACT(1)}:3`]]);
      // A bout key of another activity, a round outside 1-3, a padded round or a bout key outside the Arena is not a row this client shows.
      const bad = [bout(1, { entry_id: `${ACT(2)}:1` }), bout(1, { entry_id: `${ACT(1)}:4` }), bout(1, { entry_id: `${ACT(1)}:0` }), bout(1, { entry_id: `${ACT(1)}:01` })];
      expect((await readHistory(api({ gladiator_history_page: bad }, calls), GID, 'arena')).rows).toEqual([]);
      const trip = { ...bout(1), kind: 'expedition', league: null, opponent: null, expedition_id: 'woodland' };
      expect((await readHistory(api({ gladiator_history_page: [trip] }, calls), GID, 'expedition')).rows).toEqual([]);
      for (const cursor of [`1:${ACT(1)}:4`, `1:${ACT(1)}:1:2`, `1:${ACT(1)}:`]) {
        await expect(readHistory(api({}, calls), GID, 'arena', cursor), cursor).rejects.toMatchObject({ code: 'unavailable' });
      }
    });
    // Review Focus 4 (S-02): the functions refuse a malformed call with SQLSTATE 22023 (HTTP 400); the client shows it as `unavailable`.
    it('reads a refused call (22023, HTTP 400) as unavailable', async () => {
      const refusing = createClient('http://127.0.0.1:54321', 'test-key', { auth: { persistSession: false }, global: { fetch: async () =>
        new Response(JSON.stringify({ code: '22023', message: 'history: a cursor needs both after_ms and after_entry', details: null, hint: null }),
          { status: 400, headers: { 'Content-Type': 'application/json' } }) } });
      await expect(readHistory(refusing, GID, 'tournament', `5000:${TID}:2:0`)).rejects.toMatchObject({ code: 'unavailable' });
      await expect(readHistoryCounts(refusing, GID)).rejects.toMatchObject({ code: 'unavailable' });
    });
    // Patch 1.9 Task 27: the owner's own card shows its own rewards beside its history rows, from its own `activities` (owner-only
    // under RLS): one read per page, for the page's activities only, never a receipt or anything but the summary's rewards.
    it('reads the owner’s own rewards for the rows on its own card from its own activities', async () => {
      const calls: string[] = [];
      const summary = (n: number, over: Record<string, unknown> = {}) => ({ activityId: ACT(n), resolvedKind: 'arena', result: 'victory', success: true, receiptId: 'secret-receipt',
        settledAtMs: 9_000_000, replayExpiry: { state: 'expired' }, ratingDelta: 13,
        rewards: { money: 0, renown: 10, xp: 0, attributePoints: 0, items: [], overflowMoney: 0 }, ...over });
      const rows = [
        { id: ACT(1), summary: summary(1) },
        { id: ACT(2), summary: summary(2, { resolvedKind: 'expedition', ratingDelta: undefined,
          rewards: { money: 85, renown: 0, xp: 100, attributePoints: 0, items: [{ catalogId: 'iron-helmet:1:common', catalogVersion: 'v1', tier: 1, rarity: 'common', quantity: 1 }], overflowMoney: 0 } }) },
        { id: ACT(3), summary: summary(3, { arenaMode: 'unranked', ratingDelta: undefined, rewards: { money: 0, renown: 4, xp: 0, attributePoints: 0, items: [], overflowMoney: 0 } }) },
        // A row this client cannot read is left out, never shown half-read.
        { id: ACT(4), summary: summary(4, { rewards: { renown: -1 } }) },
        { id: 'not-a-uuid', summary: summary(5) },
      ];
      const rewards = await readOwnRewards(api({ activities: rows }, calls), [ACT(1), ACT(2), ACT(3), ACT(4)]);
      expect([...rewards]).toEqual([
        [ACT(1), { renown: 10, money: 0, ratingDelta: 13, unranked: false, items: [] }],
        [ACT(2), { renown: 0, money: 85, ratingDelta: null, unranked: false, items: [{ catalogId: 'iron-helmet:1:common', quantity: 1 }] }],
        [ACT(3), { renown: 4, money: 0, ratingDelta: null, unranked: true, items: [] }],
      ]);
      const query = new URL(`http://local${calls[0]}`);
      expect(query.pathname).toBe('/rest/v1/activities');
      expect(query.searchParams.get('select')).toBe('id,summary');
      expect(query.searchParams.get('id')).toBe(`in.(${[1, 2, 3, 4].map(ACT).join(',')})`);
      expect(query.searchParams.get('status')).toBe('eq.completed');
      // Nothing to ask: no request. A malformed id, or more than a page of them, is refused before any request.
      calls.length = 0;
      expect((await readOwnRewards(api({}, calls), [])).size).toBe(0);
      await expect(readOwnRewards(api({}, calls), [ACT(1), `${ACT(2)},id.neq.x`])).rejects.toMatchObject({ code: 'unavailable' });
      await expect(readOwnRewards(api({}, calls), Array.from({ length: 21 }, (_, n) => ACT(n)))).rejects.toMatchObject({ code: 'unavailable' });
      expect(calls).toEqual([]);
    });

    it('carries only bounded PvE role XP in the owner’s rewards', async () => {
      const roleXp = { roleId: 'tank', amount: 4, level: 3, leveledUp: true };
      const rewards = { renown: 0, money: 25, items: [] };
      const rows = [
        { id: ACT(1), summary: { resolvedKind: 'dungeon', rewards, roleXp } },
        { id: ACT(2), summary: { resolvedKind: 'expedition', rewards, roleXp: { ...roleXp, amount: 11 } } },
        { id: ACT(3), summary: { resolvedKind: 'arena', rewards, roleXp } },
        { id: ACT(4), summary: { resolvedKind: 'dungeon', rewards, roleXp: { ...roleXp, roleId: 'unknown' } } },
      ];
      const read = await readOwnRewards(api({ activities: rows }, []), rows.map(row => row.id));
      expect(read.get(ACT(1))).toMatchObject({ roleXp });
      for (const index of [2, 3, 4]) {
        expect(read.get(ACT(index))).toEqual({ ...rewards, ratingDelta: null, unranked: false });
      }
    });
  });
  /**
   * A Data API over fixed bodies by table (the seasons rows, the open `arena_standing_reads` view, the archived
   * `season_standings`, the legacy `arena_standings` probe and the profile view); `calls` records each decoded request.
   */
  function seasonApi(bodies: Record<string, unknown>, calls: string[]) {
    return createClient('http://127.0.0.1:54321', 'test-key', { auth: { persistSession: false }, global: { fetch: async (input) => {
      const url = new URL(String(input)); calls.push(decodeURIComponent(url.pathname + url.search));
      return new Response(JSON.stringify(bodies[url.pathname.split('/').at(-1)!] ?? []), { status: 200, headers: { 'Content-Type': 'application/json' } });
    } } });
  }
  const SEASON_MS = 2_419_200_000;
  const season = (index: number, closed: number | null = null) => ({ season_index: index, starts_at_ms: index * SEASON_MS, ends_at_ms: (index + 1) * SEASON_MS, closed_at_ms: closed });
  const openRow = (i: number) => ({ gladiator_id: `g${i}`, name: `N${i}`, rating: 1100 - i, human_wins: i % 6, human_losses: i % 2 ? 1 : 0, rank: i + 1,
    promoted: i === 3, reward_eligible: i % 6 + (i % 2 ? 1 : 0) >= 5 && i !== 11 });
  const archivedRow = (i: number) => ({ gladiator_id: `g${i}`, name: `N${i}`, rating: 1100 - i, human_wins: i % 6, human_losses: i % 2 ? 1 : 0, rank: i + 1,
    promoted: i === 0, inactive: i === 7, reward_eligible: i !== 0 && i !== 7, award_place: i >= 1 && i <= 3 ? i : null });
  it.each(['platinum', 'diamond'] as const)('reads %s standings', async league => {
    const page = await readStandings(seasonApi({ seasons: [season(4)], arena_standing_reads: [openRow(0)] }, []), league);
    expect(page.league).toBe(league);
    expect(page.rows).toHaveLength(1);
  });
  it('reads seasons newest first, without a session', async () => {
    const calls: string[] = [];
    // A server that answered more than 50 rows is still cut to 50, newest first as ordered.
    const rows = Array.from({ length: 51 }, (_, i) => season(50 - i, i === 0 ? null : (51 - i) * SEASON_MS + 5_000));
    const seasons = await readSeasons(seasonApi({ seasons: rows }, calls));
    expect(seasons).toHaveLength(50);
    expect(seasons[0]).toEqual({ seasonId: '50', startsAtMs: 50 * SEASON_MS, endsAtMs: 51 * SEASON_MS, closedAtMs: null });
    expect(seasons[1]).toEqual({ seasonId: '49', startsAtMs: 49 * SEASON_MS, endsAtMs: 50 * SEASON_MS, closedAtMs: 50 * SEASON_MS + 5_000 });
    expect(seasons.map(s => s.seasonId)).toEqual(Array.from({ length: 50 }, (_, i) => String(50 - i)));
    // One request to the public seasons table: its four columns and the rules version that opened it (M27), newest first, at most 50 rows.
    expect(calls).toHaveLength(1);
    const query = new URL(`http://local${calls[0]}`);
    expect(query.pathname).toBe('/rest/v1/seasons');
    expect(query.searchParams.get('select')).toBe('season_index,starts_at_ms,ends_at_ms,closed_at_ms,rules_version');
    expect(query.searchParams.get('order')).toBe('season_index.desc');
    expect(query.searchParams.get('limit')).toBe('50');
    // No season yet: an empty list, not an error.
    expect(await readSeasons(seasonApi({ seasons: [] }, []))).toEqual([]);
  });
  it('keeps each season’s rules version as text, and none when the row names none (Patch 1.6)', async () => {
    const seasons = await readSeasons(seasonApi({ seasons: [{ ...season(2), rules_version: 'v2' }, { ...season(1, 2 * SEASON_MS), rules_version: 'v1' },
      { ...season(0, SEASON_MS), rules_version: 2 }] }, []));
    expect(seasons.map(s => s.rulesVersion)).toEqual(['v2', 'v1', undefined]);
    expect(seasons[2]).not.toHaveProperty('rulesVersion');
    expect((await readSeasons(seasonApi({ seasons: [season(3)] }, [])))[0]).toEqual({ seasonId: '3', startsAtMs: 3 * SEASON_MS, endsAtMs: 4 * SEASON_MS, closedAtMs: null });
  });
  it('reads the latest season when no season is named, and the archive with awardPlace for a closed one', async () => {
    const calls: string[] = [], rows = Array.from({ length: 51 }, (_, i) => openRow(i));
    // The latest season is open: its ranked view, with the reward eligibility the view computes (not the bout count).
    const open = await readStandings(seasonApi({ seasons: [season(4)], arena_standing_reads: rows }, calls), 'silver');
    expect(open).toMatchObject({ league: 'silver', seasonId: '4', archived: false, nextCursor: '4:50' });
    expect(open.rows).toHaveLength(50);
    expect(open.rows[0]).toEqual({ rank: 1, gladiatorId: 'g0', name: 'N0', rating: 1100, humanWins: 0, humanLosses: 0, promoted: false, inactive: true,
      rewardEligible: false, awardPlace: null });
    expect(open.rows[3]).toMatchObject({ promoted: true, inactive: false, rewardEligible: false, awardPlace: null });
    // g5 has five human bouts and the view says eligible; g11 also has five but the view says it is not (a higher league row).
    expect(open.rows[5]).toMatchObject({ humanWins: 5, humanLosses: 1, rewardEligible: true });
    expect(open.rows[11]).toMatchObject({ humanWins: 5, humanLosses: 1, rewardEligible: false });
    expect(open.rows.every(row => row.awardPlace === null)).toBe(true);
    expect(calls).toHaveLength(2);
    // The latest season is the newest public.seasons row; the open page reads the ranked view for it.
    const latest = new URL(`http://local${calls[0]}`);
    expect([latest.pathname, latest.searchParams.get('select'), latest.searchParams.get('order'), latest.searchParams.get('limit')])
      .toEqual(['/rest/v1/seasons', 'season_index,closed_at_ms', 'season_index.desc', '1']);
    expect(calls[1]).toContain('/arena_standing_reads?');
    expect(new URL(`http://local${calls[1]}`).searchParams.get('select')).toBe('gladiator_id,name,rating,human_wins,human_losses,rank,promoted,reward_eligible');
    expect(calls[1]).toMatch(/league=eq\.silver/);
    expect(calls[1]).toMatch(/season_index=eq\.4/);
    expect(calls[1]).toMatch(/rank=gt\.0/);
    // The Data API caps responses at 50 rows, so a full page of 50 is what yields the next cursor.
    expect(calls[1]).toContain('limit=50');
    // A closed latest season reads the frozen archive: archived, with award places, the frozen flags and no live view.
    calls.length = 0;
    const archived = await readStandings(seasonApi({ seasons: [season(3, 3 * SEASON_MS + 9_000)], season_standings: Array.from({ length: 8 }, (_, i) => archivedRow(i)),
      arena_standing_reads: [{ gladiator_id: 'live' }] }, calls), 'silver');
    expect(archived).toMatchObject({ league: 'silver', seasonId: '3', archived: true, nextCursor: null });
    expect(archived.rows.map(r => r.awardPlace)).toEqual([null, 1, 2, 3, null, null, null, null]);
    expect(archived.rows[0]).toEqual({ rank: 1, gladiatorId: 'g0', name: 'N0', rating: 1100, humanWins: 0, humanLosses: 0, promoted: true, inactive: false,
      rewardEligible: false, awardPlace: null });
    expect(archived.rows[1]).toMatchObject({ rewardEligible: true, awardPlace: 1, promoted: false, inactive: false });
    // The frozen inactive flag is read as stored.
    expect(archived.rows[7]).toMatchObject({ inactive: true, rewardEligible: false, awardPlace: null });
    expect(calls).toHaveLength(2);
    expect(calls[1]).toContain('/season_standings?');
    expect(new URL(`http://local${calls[1]}`).searchParams.get('select'))
      .toBe('gladiator_id,name,rating,human_wins,human_losses,rank,promoted,inactive,reward_eligible,award_place');
    expect(calls[1]).toMatch(/league=eq\.silver/);
    expect(calls[1]).toMatch(/season_index=eq\.3/);
    expect(calls[1]).toMatch(/rank=gt\.0/);
    expect(calls[1]).toContain('limit=50');
    expect(calls.some(c => c.includes('arena_standing_reads'))).toBe(false);
    // A full archived page names its last rank in the same season:rank cursor.
    const full = await readStandings(seasonApi({ seasons: [season(3, 1)], season_standings: Array.from({ length: 50 }, (_, i) => archivedRow(i)) }, []), 'bronze');
    expect(full).toMatchObject({ seasonId: '3', archived: true, nextCursor: '3:50' });
    // With no public.seasons row yet, the latest season is the maximum of the projection table, which is open.
    calls.length = 0;
    const legacy = await readStandings(seasonApi({ seasons: [], arena_standings: [{ season_index: 6 }], arena_standing_reads: [openRow(0)] }, calls), 'bronze');
    expect(legacy).toMatchObject({ seasonId: '6', archived: false, rows: [{ rank: 1, gladiatorId: 'g0', awardPlace: null }] });
    expect(calls).toHaveLength(3);
    expect(calls[0]).toContain('/seasons?select=season_index,closed_at_ms&order=season_index.desc&limit=1');
    expect(calls[1]).toContain('/arena_standings?select=season_index&order=season_index.desc&limit=1');
    expect(calls[2]).toContain('/arena_standing_reads?');
    expect(calls[2]).toMatch(/season_index=eq\.6/);
  });
  it('keeps a cursor inside its season and rejects an unknown or malformed season id', async () => {
    const rows = Array.from({ length: 51 }, (_, i) => openRow(i)).slice(50);
    // A later page stays in the cursor's season and starts after its rank; the cursor wins over a named season and over the latest.
    const calls: string[] = [];
    const later = await readStandings(seasonApi({ seasons: [season(4), season(9)], arena_standing_reads: rows }, calls), 'silver', '4:50', '9');
    expect(later).toMatchObject({ seasonId: '4', archived: false, nextCursor: null, rows: [{ rank: 51, gladiatorId: 'g50', awardPlace: null }] });
    expect(calls).toHaveLength(2);
    const lookup = new URL(`http://local${calls[0]}`);
    expect([lookup.pathname, lookup.searchParams.get('select'), lookup.searchParams.get('season_index'), lookup.searchParams.get('limit')])
      .toEqual(['/rest/v1/seasons', 'season_index,closed_at_ms', 'eq.4', '1']);
    expect(lookup.searchParams.has('order')).toBe(false);
    expect(calls[1]).toMatch(/season_index=eq\.4/);
    expect(calls[1]).toMatch(/rank=gt\.50/);
    // A cursor into a closed season keeps reading the archive.
    calls.length = 0;
    const archived = await readStandings(seasonApi({ seasons: [season(3, 1)], season_standings: [archivedRow(50)] }, calls), 'bronze', '3:50');
    expect(archived).toMatchObject({ seasonId: '3', archived: true, nextCursor: null, rows: [{ rank: 51, awardPlace: null }] });
    expect(calls[1]).toContain('/season_standings?');
    expect(calls[1]).toMatch(/season_index=eq\.3/);
    expect(calls[1]).toMatch(/rank=gt\.50/);
    // A cursor was issued by this read for a season it served: with no season row at all (a world before the seasons table
    // was filled) it still reads that season, open, as the first page did.
    calls.length = 0;
    expect(await readStandings(seasonApi({ seasons: [], arena_standing_reads: [] }, calls), 'bronze', '1:50'))
      .toEqual({ league: 'bronze', seasonId: '1', archived: false, rows: [], nextCursor: null });
    expect(calls.map(c => c.split('?')[0].split('/').at(-1))).toEqual(['seasons', 'arena_standing_reads']);
    // A named season, closed or open, with no cursor: its own lookup and its own source.
    calls.length = 0;
    const named = await readStandings(seasonApi({ seasons: [season(2, 1)], season_standings: [archivedRow(0)] }, calls), 'gold', undefined, '2');
    expect(named).toMatchObject({ seasonId: '2', archived: true });
    expect(new URL(`http://local${calls[0]}`).searchParams.get('season_index')).toBe('eq.2');
    calls.length = 0;
    expect(await readStandings(seasonApi({ seasons: [season(0)], arena_standing_reads: [openRow(0)] }, calls), 'gold', undefined, '0'))
      .toMatchObject({ seasonId: '0', archived: false });
    expect(new URL(`http://local${calls[0]}`).searchParams.get('season_index')).toBe('eq.0');
    // A season id that names no public.seasons row is unavailable, after exactly one lookup and no standings query.
    calls.length = 0;
    await expect(readStandings(seasonApi({ seasons: [] }, calls), 'bronze', undefined, '7')).rejects.toMatchObject({ code: 'unavailable' });
    expect(calls).toHaveLength(1);
    // A malformed season id, whatever else is given, is refused before any query. Only a canonical non-negative integer counts.
    calls.length = 0;
    const client = seasonApi({ seasons: [season(4)] }, calls);
    for (const bad of ['', '-1', '01', '1.5', '1e3', 'x', ' 1', '1 ', '99999999999999999', '4,rating.lt.0', 'fixture-season-1', '4)', 4 as never, null as never]) {
      await expect(readStandings(client, 'bronze', undefined, bad), String(bad)).rejects.toMatchObject({ code: 'unavailable' });
      await expect(readStandings(client, 'bronze', '4:50', bad), String(bad)).rejects.toMatchObject({ code: 'unavailable' });
    }
    expect(calls).toHaveLength(0);
  });
  it('rejects malformed standings cursors and leagues before any query and reports a world with no season yet', async () => {
    const calls: string[] = [], client = seasonApi({ seasons: [], arena_standings: [] }, calls);
    for (const cursor of ['4:50,rating.lt.0', '4', 'x:1', '99999999999999999:1', '']) {
      await expect(readStandings(client, 'bronze', cursor)).rejects.toMatchObject({ code: 'unavailable' });
    }
    await expect(readStandings(client, 'mithril' as never)).rejects.toMatchObject({ code: 'unavailable' });
    expect(calls).toHaveLength(0);
    // No public.seasons row and no projection row: no season yet.
    expect(await readStandings(client, 'gold')).toEqual({ league: 'gold', seasonId: '', archived: false, rows: [], nextCursor: null });
    expect(calls).toHaveLength(2);
  });
  // Task 21.4: one gladiator's own row of the current season (the owner's "Your standing" when it is outside the loaded page).
  it('reads one gladiator’s row of the current season from the ranked view, keeping its rank in the whole league', async () => {
    const G = '0d5f8471-d919-428f-9ab7-058c95821757';
    const row = { ...openRow(56), gladiator_id: G };
    const calls: string[] = [];
    expect(await readStandingOf(seasonApi({ seasons: [season(4)], arena_standing_reads: [row] }, calls), 'silver', G)).toEqual({
      rank: 57, gladiatorId: G, name: 'N56', rating: 1044, humanWins: 2, humanLosses: 0, promoted: false, inactive: false, rewardEligible: false, awardPlace: null });
    // The latest season, chosen as the standings read chooses it, then one row of its ranked view (the rank is the view's).
    expect(calls).toHaveLength(2);
    expect(calls[0]).toContain('/seasons?select=season_index,closed_at_ms&order=season_index.desc&limit=1');
    const query = new URL(`http://local${calls[1]}`);
    expect([query.pathname, query.searchParams.get('select'), query.searchParams.get('league'), query.searchParams.get('season_index'),
      query.searchParams.get('gladiator_id'), query.searchParams.get('limit')]).toEqual(['/rest/v1/arena_standing_reads',
      'gladiator_id,name,rating,human_wins,human_losses,rank,promoted,reward_eligible', 'eq.silver', 'eq.4', `eq.${G}`, '1']);
    expect(query.searchParams.has('rank')).toBe(false);
    // No rating row in the current season: not ranked.
    expect(await readStandingOf(seasonApi({ seasons: [season(4)], arena_standing_reads: [] }, []), 'silver', G)).toBeNull();
    // The latest season is closed (no current season): nothing, without reading the view.
    calls.length = 0;
    expect(await readStandingOf(seasonApi({ seasons: [season(3, 1)], arena_standing_reads: [row] }, calls), 'silver', G)).toBeNull();
    expect(calls).toHaveLength(1);
    // With no public.seasons row yet, the latest season of the projection table, as the standings read does; with none, nothing.
    calls.length = 0;
    expect(await readStandingOf(seasonApi({ seasons: [], arena_standings: [{ season_index: 6 }], arena_standing_reads: [row] }, calls), 'bronze', G))
      .toMatchObject({ rank: 57, gladiatorId: G });
    expect(calls.map(c => c.split('?')[0].split('/').at(-1))).toEqual(['seasons', 'arena_standings', 'arena_standing_reads']);
    expect(calls[2]).toMatch(/season_index=eq\.6/);
    expect(await readStandingOf(seasonApi({ seasons: [], arena_standings: [] }, []), 'bronze', G)).toBeNull();
    // An upper-case id reads as its canonical lower-case form; a malformed league or gladiator id is refused before any query.
    calls.length = 0;
    await readStandingOf(seasonApi({ seasons: [season(4)], arena_standing_reads: [] }, calls), 'bronze', G.toUpperCase());
    expect(new URL(`http://local${calls[1]}`).searchParams.get('gladiator_id')).toBe(`eq.${G}`);
    calls.length = 0;
    const client = seasonApi({ seasons: [season(4)], arena_standing_reads: [row] }, calls);
    for (const bad of ['', 'g1', `${G},rating.lt.0`, `${G})`, ` ${G}`, 'x'.repeat(36), 4 as never, null as never]) {
      await expect(readStandingOf(client, 'bronze', bad), String(bad)).rejects.toMatchObject({ code: 'unavailable' });
    }
    await expect(readStandingOf(client, 'mithril' as never, G)).rejects.toMatchObject({ code: 'unavailable' });
    expect(calls).toHaveLength(0);
  });
  it('maps prestige into PrestigeAward with a string seasonId', async () => {
    const actor = { gladiatorId: 'g1', name: 'Aster' };
    const calls: string[] = [];
    const prestige = [{ seasonIndex: 0, league: 'bronze', place: 3, badge: 'bronze', title: null },
      { seasonIndex: 12, league: 'silver', place: 1, badge: 'gold', title: 'champion' }];
    const profile = await readProfile(seasonApi({ public_profile_reads: { profile: { actor, combatStrength: 410, rating: 1012, prestige } } }, calls), 'g1');
    expect(profile).toEqual({ actor: { ...actor, title: null }, combatStrength: 410, rating: 1012, prestige: [
      { seasonId: '0', league: 'bronze', place: 3, badge: 'bronze', title: null },
      { seasonId: '12', league: 'silver', place: 1, badge: 'gold', title: 'champion' }],
      // A profile from before M26: the card's three keys (Task 11c) read as null.
        build: null, joinedAtMs: null, arenaRecord: null, banner: false, titlesEarned: 0, titles: [], achievements: null });
    expect(calls[0]).toContain('/public_profile_reads?select=profile&gladiator_id=eq.g1');
    // No award is an empty list.
    expect((await readProfile(seasonApi({ public_profile_reads: { profile: { actor, combatStrength: null, rating: 1000, prestige: [] } } }, []), 'g1')).prestige).toEqual([]);
    // Anything that is not the projection's award list (the earlier string badges, a missing or malformed entry) is unavailable.
    const bad: unknown[] = [['gold'], null, undefined, 'gold', [{ seasonIndex: '0', league: 'bronze', place: 3, badge: 'bronze', title: null }],
      [{ seasonIndex: -1, league: 'bronze', place: 3, badge: 'bronze', title: null }], [{ seasonIndex: 0, league: 'mithril', place: 3, badge: 'bronze', title: null }],
      [{ seasonIndex: 0, league: 'bronze', place: 4, badge: 'bronze', title: null }], [{ seasonIndex: 0, league: 'bronze', place: 3, badge: 'copper', title: null }],
      [{ seasonIndex: 0, league: 'bronze', place: 3, badge: 'bronze', title: 'king' }], [{ seasonIndex: 0, league: 'bronze', place: 3, badge: 'bronze' }], [null]];
    for (const value of bad) {
      await expect(readProfile(seasonApi({ public_profile_reads: { profile: { actor, combatStrength: 1, rating: 1, prestige: value } } }, []), 'g1'), JSON.stringify(value))
        .rejects.toMatchObject({ code: 'unavailable' });
    }
  });
  /** The public tournament rows of one view: the frame row, due results, placements and their public completions. */
  function tournament(tables: Record<string, unknown>, calls: string[], now: number) {
    return createClient('http://127.0.0.1:54321', 'test-key', { auth: { persistSession: false }, global: { fetch: async (input) => {
      const url = new URL(String(input)); calls.push(decodeURIComponent(url.pathname + url.search));
      const table = url.pathname.split('/').at(-1)!;
      const body = table === 'world_revision' ? { revision: '3', server_now_ms: now, slot_index: 301 } : tables[table];
      return new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
    } } });
  }
  const S = 301 * 4_800_000;
  const entrant = (id: string, name: string) => ({ gladiatorId: id, name, classId: 'guardian' });
  const view = { id: 'tournament:301:bronze', slot_index: 301, league: 'bronze', starts_at_ms: S, ends_at_ms: S + 4_800_000, status: 'active',
    entrants: [entrant('g2', 'Varro'), entrant('g1', 'Aster')], bracket: { size: 2, rounds: 1, slots: ['g1', 'g2'] },
    bouts: [{ id: 'tournament:301:bronze:1:0', round: 1, position: 0, parentBoutIds: [] }], reveal_at_ms: [S + 2_400_000] };
  const result = { participants: [entrant('g1', 'Aster'), entrant('g2', 'Varro')], winnerId: 'g1', bye: false };
  it.each(['platinum', 'diamond'] as const)('reads a %s tournament and its result row', async league => {
    const id = `tournament:301:${league}`, bout = `${id}:1:0`;
    const adapted = { ...view, id, league, bouts: [{ ...view.bouts[0], id: bout }] };
    const due = [{ bout_id: bout, ordinal: 0, ...result, durationMs: null, victoryReason: null, tieBreakReason: null }];
    const read = await readTournament(tournament({ tournament_views: adapted, tournament_bout_results: due, tournament_placements: [] }, [], S + 2400000), id);
    expect(read.league).toBe(league);
    expect(read.bouts[0].revealedResult?.winnerId).toBe('g1');
  });
  const completion = (activity: string, outcome: string) => ({ activityId: activity, resolvedKind: 'tournament', result: outcome,
    success: outcome === 'victory', settledAtMs: S + 4_800_000, replayExpiry: { state: 'expired' } });
  // Polled rows carry only the result fields the view needs (JSON-path selection), never the battle log.
  const due = [{ bout_id: view.bouts[0].id, ordinal: 0, participants: result.participants, winnerId: 'g1', bye: false,
    durationMs: null, victoryReason: null, tieBreakReason: null }];
  it('reads a tournament from its public rows: the seeded first round, due results only, and placements once every entrant settled', async () => {
    const calls: string[] = [];
    // Before round one is due: the bracket and no result; active.
    const early = await readTournament(tournament({ tournament_views: view, tournament_bout_results: [], tournament_placements: [] }, calls, S + 1_000), view.id);
    expect(early).toEqual({ id: view.id, league: 'bronze', slotIndex: 301, startsAtMs: S, endsAtMs: S + 4_800_000, status: 'active',
      bracket: view.bracket, entrants: [entrant('g1', 'Aster'), entrant('g2', 'Varro')],
      bouts: [{ id: 'tournament:301:bronze:1:0', round: 1, position: 0, parentBoutIds: [], revealedResult: null }], placements: [] });
    // Results come only from due rows, filtered by the sampled server time as well as by RLS, in pages of at most 50.
    const results = calls.find(c => c.includes('tournament_bout_results'))!;
    expect(results).toContain(`reveal_at_ms=lte.${S + 1_000}`);
    expect(results).toContain('limit=50');
    // Only the fields the view needs cross: participants, winner, bye and the fight summary, never the battle log itself.
    expect(new URL(`http://local${results}`).searchParams.get('select')!.split(',')).toEqual(['bout_id', 'ordinal',
      'participants:result->participants', 'winnerId:result->>winnerId', 'bye:result->bye', 'fight:result->fight', 'durationMs:result->battleLog->durationMs',
      'victoryReason:result->battleLog->>victoryReason', 'tieBreakReason:result->battleLog->>tieBreakReason']);
    // A due round without its result is processing, never invented.
    const late = await readTournament(tournament({ tournament_views: view, tournament_bout_results: [], tournament_placements: [] }, [], S + 2_400_000), view.id);
    expect(late.status).toBe('processing');
    const shown = await readTournament(tournament({ tournament_views: view, tournament_bout_results: due, tournament_placements: [] }, [], S + 2_400_000), view.id);
    expect([shown.status, shown.bouts[0].revealedResult]).toEqual(['active', result]);
    // A fought result carries its fight summary (duration, victory and tie-break reasons) in place of the log.
    const fought = [{ ...due[0], durationMs: 9_000, victoryReason: 'tie-break', tieBreakReason: 'simultaneous-defeat' }];
    const summarized = await readTournament(tournament({ tournament_views: view, tournament_bout_results: fought, tournament_placements: [] }, [], S + 2_400_000), view.id);
    expect(summarized.bouts[0].revealedResult).toEqual({ ...result, fight: { durationMs: 9_000, victoryReason: 'tie-break', tieBreakReason: 'simultaneous-defeat' } });
    expect(JSON.stringify(summarized)).not.toContain('battleLog');
    // Task 22.5: seven days after the tournament, cleanup compacts the log to `result.fight`; the read keeps showing it
    // (only its three fields cross), and prefers it to anything read through a log.
    const compacted = [{ ...due[0], fight: { durationMs: 12_000, victoryReason: 'defeat', tieBreakReason: null, extra: 'never shown' } }];
    const aged = await readTournament(tournament({ tournament_views: view, tournament_bout_results: compacted, tournament_placements: [] }, [], S + 4_800_000 + 8 * 86_400_000), view.id);
    expect(aged.bouts[0].revealedResult).toEqual({ ...result, fight: { durationMs: 12_000, victoryReason: 'defeat', tieBreakReason: null } });
    const both = [{ ...fought[0], fight: { durationMs: 12_000, victoryReason: 'defeat', tieBreakReason: null } }];
    expect((await readTournament(tournament({ tournament_views: view, tournament_bout_results: both, tournament_placements: [] }, [], S + 2_400_000), view.id))
      .bouts[0].revealedResult!.fight).toEqual({ durationMs: 12_000, victoryReason: 'defeat', tieBreakReason: null });
    // One entrant settled: no placement yet, and processing after minute 80.
    const one = await readTournament(tournament({ tournament_views: view, tournament_bout_results: due,
      tournament_placements: [{ gladiator_id: 'g1', activity_id: 'a1', place: 1 }], recent_results: [{ activity_id: 'a1', summary: completion('a1', 'victory') }] },
      [], S + 4_800_000), view.id);
    expect([one.status, one.placements]).toEqual(['processing', []]);
    // Every entrant settled: public place and completion only, by place.
    const done = await readTournament(tournament({ tournament_views: view, tournament_bout_results: due,
      tournament_placements: [{ gladiator_id: 'g2', activity_id: 'a2', place: 2 }, { gladiator_id: 'g1', activity_id: 'a1', place: 1 }],
      recent_results: [{ activity_id: 'a1', summary: completion('a1', 'victory') }, { activity_id: 'a2', summary: completion('a2', 'defeat') }] }, [], S + 4_800_000), view.id);
    expect([done.status, done.placements]).toEqual(['completed', [{ gladiatorId: 'g1', place: 1, completion: completion('a1', 'victory') },
      { gladiatorId: 'g2', place: 2, completion: completion('a2', 'defeat') }]]);
    // A league below the minimum.
    const insufficient = await readTournament(tournament({ tournament_views: { ...view, status: 'insufficient-entrants', bracket: null, bouts: [], reveal_at_ms: [],
      entrants: [entrant('g9', 'Valeria')] }, tournament_bout_results: [], tournament_placements: [] }, [], S + 4_900_000), view.id);
    expect(insufficient).toMatchObject({ status: 'insufficient-entrants', bracket: null, bouts: [], placements: [], entrants: [entrant('g9', 'Valeria')] });
  });
  it('builds the lookup id of a league tournament and rejects malformed ids before any query', async () => {
    expect(tournamentLookupId(301, 'gold')).toBe('tournament:301:gold');
    expect(() => tournamentLookupId(-1, 'gold')).toThrow();
    expect(() => tournamentLookupId(301, 'mithril' as never)).toThrow();
    const calls: string[] = [], client = tournament({}, calls, 0);
    for (const id of ['tournament:301:mithril', 'tournament:x:bronze', 'tournament:301:bronze:1:0', 'tournament:301:bronze,id.neq.x', '']) {
      await expect(readTournament(client, id), id).rejects.toMatchObject({ code: 'not-found' });
    }
    expect(calls).toHaveLength(0);
    await expect(readTournament(tournament({ tournament_views: null }, calls, 0), 'tournament:301:bronze')).rejects.toMatchObject({ code: 'not-found' });
  });
  it('loads one revealed bout’s log on demand, filtered by the sampled server time as well as by RLS', async () => {
    const id = 'tournament:301:bronze:1:0', log = { battleId: id, durationMs: 9_000, winnerId: 'g1', participants: [], events: [] };
    const calls: string[] = [];
    expect(await readTournamentLog(tournament({ tournament_bout_results: { battleLog: log } }, calls, S + 2_400_000), id)).toEqual(log);
    const query = calls.find(c => c.includes('tournament_bout_results'))!;
    expect(new URL(`http://local${query}`).searchParams.get('select')).toBe('battleLog:result->battleLog');
    expect(query).toContain(`bout_id=eq.${id}`);
    expect(query).toContain(`reveal_at_ms=lte.${S + 2_400_000}`);
    // Not due (no row under RLS) or a bye (no log): not found.
    for (const row of [null, { battleLog: null }]) {
      await expect(readTournamentLog(tournament({ tournament_bout_results: row }, [], S), id)).rejects.toMatchObject({ code: 'not-found' });
    }
    // Task 22.5: from seven days after the tournament's end (its slot's end) the log is no longer kept, by the sampled server
    // time: not-found without asking for it, whether or not cleanup has compacted it yet.
    const end = S + 4_800_000, week = 604_800_000;
    expect(await readTournamentLog(tournament({ tournament_bout_results: { battleLog: log } }, [], end + week - 1), id)).toEqual(log);
    const expired: string[] = [];
    await expect(readTournamentLog(tournament({ tournament_bout_results: { battleLog: log } }, expired, end + week), id)).rejects.toMatchObject({ code: 'not-found' });
    expect(expired.map(c => c.split('?')[0].split('/').at(-1))).toEqual(['world_revision']);
    // Malformed bout ids never reach a query.
    const none: string[] = [], client = tournament({}, none, 0);
    for (const bad of ['tournament:301:bronze', 'tournament:301:bronze:1:0,bout_id.neq.x', 'tournament:301:mithril:1:0', 'x', '']) {
      await expect(readTournamentLog(client, bad), bad).rejects.toMatchObject({ code: 'not-found' });
    }
    expect(none).toHaveLength(0);
  });
});

// 2.0 balance Task 11: a v3 log carries each participant's Arena aim (arenaHitBonus, a finite nonnegative fraction; absent before
// v3). The battle-log readers pass a revealed log through as the server projected it; the party-log reader checks the field when
// it is present and keeps it.
describe('v3 logs keep the Arena aim', () => {
  const NOW = 302 * 4_800_000;
  function serve(tables: Record<string, unknown>) {
    return createClient('http://127.0.0.1:54321', 'test-key', { auth: { persistSession: false }, global: { fetch: async (input) => {
      const table = new URL(String(input)).pathname.split('/').at(-1)!;
      const body = table === 'world_revision' ? { revision: '3', server_now_ms: NOW, slot_index: 302 } : tables[table];
      return new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
    } } });
  }
  const combatant = (id: string, arenaHitBonus: number) => ({ id, gladiatorId: id, name: id, classId: 'duelist', stance: 'balanced',
    attributes: { strength: 3, agility: 3, vitality: 3, endurance: 3, precision: 3 }, maxHealth: 145, initialHealth: 145, armor: 12,
    weaponDamage: 6, attackIntervalMs: 950, efficiencyBasisPoints: 10_000, equipmentSilhouettes: ['bow:1:renown'], arenaHitBonus });
  const duel = (battleId: string) => ({ battleId, rulesVersion: 'v3', participants: [combatant('g1', 0.0165), combatant('g2', 0)],
    events: [{ kind: 'victory', sequence: 0, elapsedMs: 9_000, winnerId: 'g1', loserId: 'g2', reason: 'defeat' }], durationMs: 9_000,
    winnerId: 'g1', victoryReason: 'defeat', finalHp: [145, 0], tieBreakReason: null });
  const run = 'dungeon:301:wolf-den:1';
  const party = (arenaHitBonus: unknown) => ({ battleId: `${run}:fight:1`, rulesVersion: 'v3', durationMs: 4_000, winnerSide: 0,
    victoryReason: 'defeat', tieBreakReason: null, finalHp: [145, 0],
    participants: [{ ...combatant('g1', 0), side: 0, role: 'gladiator', seat: 0, arenaHitBonus },
      { ...combatant('creature:wolf:1:1', 0), gladiatorId: null, side: 1, role: 'monster', seat: null }],
    events: [{ kind: 'attack', sequence: 0, elapsedMs: 1_000, attackerId: 'g1', defenderId: 'creature:wolf:1:1', hit: true, critical: false,
      defend: false, evade: false, damage: 145, healthBefore: 145, healthAfter: 0, sweep: false },
    { kind: 'victory', sequence: 1, elapsedMs: 4_000, winnerSide: 0, reason: 'defeat' }] });

  it('reads one allowed v3 attack reason per human and refuses malformed or private strategy fields', async () => {
    const fight = party(0), [attack, victory] = fight.events;
    const marked = { ...attack, targetReason: 'fastest-attacker' };
    const another = { ...fight.participants[1], id: 'creature:wolf:1:2' };
    const reveal = { ...fight, finalHp: [...fight.finalHp, 0], participants: [...fight.participants, another], events: [marked, victory] };
    const read = (log: unknown) => readDungeonFight(serve({ dungeon_fights: { log } }), run, 1);
    expect(await read(reveal)).toEqual(reveal);
    for (const log of [
      { ...reveal, rulesVersion: 'v2' },
      { ...reveal, dungeonTargetingVersion: 1 },
      { ...reveal, participants: [{ ...reveal.participants[0], targetPriority: 'fastest-attacker' }, ...reveal.participants.slice(1)] },
      { ...reveal, events: [{ ...marked, targetReason: 'lowest-health' }, victory] },
      { ...reveal, events: [{ ...marked, attackerId: attack.defenderId, defenderId: attack.attackerId }, victory] },
      { ...reveal, events: [marked, { ...marked, sequence: 1 }, { ...victory, sequence: 2 }] },
      { ...reveal, events: [marked, { ...victory, targetReason: 'hardest-hitter' }] },
    ]) await expect(read(log)).rejects.toMatchObject({ code: 'unavailable' });
  });

  it('reads PvE role casts and their elemental hits only from a supported profile', async () => {
    const base = party(0), [attack, victory] = base.events;
    const participants = [{ ...base.participants[0], pveRole: { id: 'ranger', level: 1, ability: 'longshot' },
      elements: { attack: { element: 'ember', basisPoints: 2500 } } }, base.participants[1]];
    const cast = { sequence: 0, elapsedMs: 1900, kind: 'ability', casterId: 'g1', ability: 'longshot', targetId: 'creature:wolf:1:1' };
    const linked = { ...attack, sequence: 1, elapsedMs: 1900, pveAbility: { ability: 'longshot', sourceId: 'g1' },
      elemental: { element: 'ember', damage: 40 } };
    const fight = { ...base, pveVersion: 'pve-v1', participants, events: [cast, linked, { ...victory, sequence: 2 }] };
    const read = (log: unknown) => readDungeonFight(serve({ dungeon_fights: { log } }), run, 1);
    await expect(read(fight)).resolves.toEqual(fight);
    for (const invalid of [
      { ...fight, pveVersion: undefined },
      { ...fight, pveVersion: 'test-next' },
      { ...fight, rulesVersion: 'v2' },
      { ...fight, events: [{ ...cast, casterId: 'creature:wolf:1:1' }, linked, fight.events[2]] },
      { ...fight, events: [{ ...cast, ability: 'rally' }, linked, fight.events[2]] },
      { ...fight, events: [cast, { ...linked, elemental: { element: 'ember', damage: 146 } }, fight.events[2]] },
    ]) await expect(read(invalid)).rejects.toMatchObject({ code: 'unavailable' });
  });

  it('parses a v3 log with arenaHitBonus 0.0165 and keeps it', async () => {
    const id = 'tournament:301:bronze:1:0', log = duel(id);
    expect(await readTournamentLog(serve({ tournament_bout_results: { battleLog: log } }), id)).toEqual(log);
    const stage = { id: 'a:1', kind: 'bout', label: 'Bout: victory', revealedAtMs: NOW, startedAtMs: NOW, endsAtMs: NOW + 9_000, battleLog: duel('arena:302:g1:g2') };
    const timeline = await readTimeline(serve({ visible_events: [{ ordinal: 1, stage }], recent_results: null }), 'a', { ownerSummary: false });
    expect(timeline.stages).toEqual([stage]);
    expect(timeline.stages[0].battleLog!.participants.map(p => p.arenaHitBonus)).toEqual([0.0165, 0]);
    for (const bonus of [0.0165, 0, 0.05]) {
      const fight = party(bonus);
      expect(await readDungeonFight(serve({ dungeon_fights: { log: fight } }), run, 1)).toEqual(fight);
    }
    const { arenaHitBonus: _absent, ...retained } = party(0).participants[0];
    const older = { ...party(0), rulesVersion: 'v2', participants: [retained, party(0).participants[1]] };
    expect(await readDungeonFight(serve({ dungeon_fights: { log: older } }), run, 1)).toEqual(older);
  });

  // 2.0 balance Task 13 (SQL35 section 4): a v3 evening's timeline holds one bout stage a round (ordinals 1-3, revealed together at
  // minute 60), each with its own log and v3 battle id (`arena:<slot>:r<round>:<a>:<b>`, `...:npc`, `...:bot:<id>`), then its results
  // (ordinal 4). The client reads every one as it is.
  it('reads a v3 evening\'s timeline: one bout stage a round with its own battle id, then its results', async () => {
    const at = NOW - 60_000, bot = 'b0000000-0000-4000-8000-000000000001';
    const bout = (round: number, battleId: string, extra: Record<string, unknown> = {}) => ({ id: `a:${round}`, kind: 'bout', label: `Bout ${round} of 3: victory`,
      revealedAtMs: at, startedAtMs: at, endsAtMs: at + 9_000, battleLog: duel(battleId), ...extra });
    const ids = ['arena:302:r1:g1:g2', 'arena:302:r2:g1:npc', `arena:302:r3:g1:bot:${bot}`];
    const stages = [{ id: 'a:0', kind: 'staging', label: 'Warming up', revealedAtMs: at - 3_600_000, startedAtMs: at - 3_600_000, endsAtMs: at },
      bout(1, ids[0]), bout(2, ids[1]), bout(3, ids[2], { arenaMode: 'unranked' }),
      { id: 'a:4', kind: 'return', label: 'Results credited', revealedAtMs: NOW, startedAtMs: NOW, endsAtMs: NOW }];
    const timeline = await readTimeline(serve({ visible_events: stages.map((stage, ordinal) => ({ ordinal, stage })), recent_results: null }), 'a', { ownerSummary: false });
    expect(timeline.stages).toEqual(stages);
    expect(timeline.stages.filter(stage => stage.kind === 'bout').map(stage => stage.battleLog!.battleId)).toEqual(ids);
  });

  it('refuses a party log whose Arena aim is negative or not a number', async () => {
    for (const bonus of [-0.001, '0.0165', null, true, { value: 0.0165 }]) {
      await expect(readDungeonFight(serve({ dungeon_fights: { log: party(bonus) } }), run, 1), String(bonus)).rejects.toMatchObject({ code: 'unavailable' });
    }
  });
});
