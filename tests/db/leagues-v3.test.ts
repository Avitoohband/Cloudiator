import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { admin, account, anonymous, creation, sql } from '../fixtures/db.ts';
import { readDemotionNotices, readSeasonDemotions } from '../../src/lib/api/reads.ts';
import { claim, coordinatorLease, fighter, resetWorld, rpc, runBoundary, settleDue, SLOT, TRAINING, type Choices } from '../fixtures/boundary.ts';
import { createDatabase, createWorkerDatabase } from '../../supabase/functions/_shared/backend/database.ts';
import { DEFAULT_EXECUTORS } from '../../supabase/functions/_shared/backend/jobs.ts';
import { leagueFor } from '../../supabase/functions/_shared/domain/arena.ts';
import { seasonPrizes, tournamentPlacements } from '../../supabase/functions/_shared/domain/economy.ts';
import { seasonDemotions, type SeasonRecord } from '../../supabase/functions/_shared/domain/league-demotion.ts';
import { leaguesFor } from '../../supabase/functions/_shared/domain/leagues.ts';
import { seededRandom } from '../../supabase/functions/_shared/domain/random.ts';
import { RULES_V1 } from '../../supabase/functions/_shared/domain/rules-v1.ts';
import { RULES_V2 } from '../../supabase/functions/_shared/domain/rules-v2.ts';
import { RULES_V3 } from '../../supabase/functions/_shared/domain/rules-v3.ts';
import { seasonAt } from '../../supabase/functions/_shared/domain/season.ts';
import type { LeagueId } from '../../supabase/functions/_shared/contracts/commands.ts';

// 2.0 balance Task 14 (plan docs/superpowers/plans/2026-11-17-2.0-balance.md, SQL35 section 5): six leagues (Avi's Option A: Silver 25,
// Gold 60, Platinum 80, Diamond 100, Champion 120) and season-close demotion. Every league column accepts Platinum and Diamond, and a
// v3 Platinum or Diamond season pays Gold's prizes. A season opened under v3 (plan decision D6) demotes, after its awards and in the
// same transaction, exactly the gladiators the domain's seasonDemotions names (league-demotion.ts, RULES_V3.leagueDemotion): per
// league above Bronze, with 20 active members and 10 eligible ones (60 regular-Arena human bouts, not promoted this season or the one
// before), the bottom tenth by exact win rate, a tie at the quota staying; one league down, a cap on the gladiator (private.league_state)
// that the boundary's recompute never passes until a later v3 close lifts it (repromotionAllowed: 60 bouts, half won, the index league
// above the cap). Only a matching, unapplied demotion record lets a league go down, by one. The records are the season's rating rows
// in each gladiator's current league: their evening counters count regular-Arena human bouts only (a tournament's do not count).

const SEASON_SLOTS = RULES_V1.seasons.durationSlots;
const SIX = ['bronze', 'silver', 'gold', 'platinum', 'diamond', 'champion'] as const;
const commands = createDatabase(admin);
const retainV3 = () => sql`insert into private.rules_versions(version,active) values('v3',false) on conflict do nothing`;
async function activate(version: 'v1' | 'v2' | 'v3') {
  await sql.begin(async tx => {
    await tx`update private.rules_versions set active=false where active`;
    expect(await tx`update private.rules_versions set active=true where version=${version} returning version`).toHaveLength(1);
  });
}

beforeEach(async () => { await resetWorld(null); await retainV3(); });
afterEach(() => activate('v1'));
// The shared reset deletes every version but v1 and v2: restore the source's inactive v3 row afterwards.
afterAll(async () => { await resetWorld(null); await retainV3(); await sql.end(); });

/** A real character (real Auth account and creation), nothing scheduled: seasons are seeded by the trusted local operator. */
async function member() {
  const owner = await account();
  const created = await commands.createGladiator({ userId: owner.id }, creation('League ' + randomUUID().slice(0, 8)));
  if (!created.ok) throw new Error('creation failed');
  return { ...owner, gid: created.value.gladiatorId };
}
type Member = Awaited<ReturnType<typeof member>>;
async function members(count: number): Promise<Member[]> {
  const made: Member[] = [];
  while (made.length < count) made.push(...await Promise.all(Array.from({ length: Math.min(20, count - made.length) }, () => member())));
  return made;
}
/** Raises a placement (the guard allows every rise). */
const place = (gid: string, league: LeagueId) => sql`update public.gladiators set league=${league} where id=${gid}`;
/** One rating row; `bouts` human bouts of which `wins` won, all of them regular-Arena bouts unless `evening` says fewer. */
async function rate(gid: string, league: LeagueId, season: number, wins: number, bouts: number,
  evening: { wins: number; bouts: number } = { wins, bouts }, rating = 1000) {
  await sql`insert into private.arena_ratings(gladiator_id,league,season_index,rating,human_wins,human_losses,evening_human_wins,evening_human_losses)
    values(${gid},${league},${season},${rating},${wins},${bouts - wins},${evening.wins},${evening.bouts - evening.wins})`;
}
const promotedIn = (gid: string, season: number) => sql`insert into private.league_state(gladiator_id,promoted_season) values(${gid},${season})
  on conflict (gladiator_id) do update set promoted_season=excluded.promoted_season`;
/** A season row with seasonAt's launch-epoch-0 bounds, as boundary phase 2 writes it, opened under `version`. */
async function openSeason(index: number, version: string) {
  const season = seasonAt(index * SEASON_SLOTS, 0);
  await sql`insert into public.seasons(season_index,starts_at_ms,ends_at_ms,rules_version) values(${season.index},${season.startsAtMs},${season.endsAtMs},${version})`;
}
const close = async (season: number, now: number): Promise<number> => (await sql`select private.close_season(${season},${now}) as awards`)[0].awards;
const leagueOf = async (gid: string) => (await sql`select league from public.gladiators where id=${gid}`)[0].league as LeagueId;
const demotedIn = async (season: number) => (await sql`select gladiator_id::text as gid from private.league_demotions where season_index=${season}
  order by gladiator_id`).map(row => row.gid as string);
const stateOf = async (gid: string) => (await sql`select capped_league as capped,demoted_season::int as demoted,promoted_season::int as promoted
  from private.league_state where gladiator_id=${gid}`).map(row => ({ ...row }))[0] ?? null;
/** Every row a close or a demotion writes, for before/after comparisons. */
async function closeState() {
  const rows = async (query: Promise<readonly Record<string, unknown>[]>) => (await query).map(row => ({ ...row }));
  return {
    seasons: await rows(sql`select season_index::int,closed_at_ms::text from public.seasons order by 1`),
    archive: await rows(sql`select season_index::int,league,rank::int,gladiator_id::text,award_place from public.season_standings order by 1,2,3`),
    awards: await rows(sql`select season_index::int,gladiator_id::text,league,place,money::text from private.season_awards order by 1,2`),
    ledger: await rows(sql`select gladiator_id::text,money_delta::text,renown_delta::text from public.wallet_ledger where reason='season' order by 1`),
    leagues: await rows(sql`select id::text,league from public.gladiators order by id`),
    demotions: await rows(sql`select gladiator_id::text,season_index::int,from_league,to_league,applied_at_ms::text from private.league_demotions order by 1,2`),
    // Task 16 fix round 1: the two demotion reads the close writes beside it.
    marks: await rows(sql`select season_index::int,league,gladiator_id::text,to_league from public.season_demotions order by 1,3`),
    notices: await rows(sql`select gladiator_id::text,season_index::int,from_league,to_league,wins::int,bouts::int,demoted_at_ms::text
      from public.league_demotion_notices order by 1,2`),
    states: await rows(sql`select gladiator_id::text,capped_league,demoted_season::int,promoted_season::int from private.league_state order by 1`),
    ratings: await rows(sql`select gladiator_id::text,league,season_index::int,rating::text,human_wins::text,human_losses::text from private.arena_ratings order by 1,2,3`),
  };
}

/** Runs the worker for `slot` until every activity of the slot is completed (all its jobs are historical, so due). */
async function drain(slot: number, token: string) {
  for (let round = 0; round < 40; round++) {
    const report = await settleDue(slot, token);
    expect(report.failed, `slot ${slot} round ${round}`).toBe(0);
    const [{ open }] = await sql`select count(*)::int as open from public.activities where slot_index=${slot} and status<>'completed'`;
    if (open === 0) return;
  }
  throw new Error(`slot ${slot} did not settle`);
}

describe('six leagues (Option A)', () => {
  /** Historical gear placing a level-1 character with 10 earned points at index 80 (Platinum) or 100 (Diamond) under v3. */
  const PEAK = { platinum: 760, diamond: 960 } as const;

  it('accepts Platinum and Diamond in every league column', async () => {
    // The rank order and the v3 index the close reads, both the domain's.
    expect(await sql`select l as league,private.league_rank(l) as rank from unnest(${sql.array([...SIX, 'mythic'])}::text[]) with ordinality u(l,n) order by n`)
      .toEqual([...SIX.map((league, i) => ({ league, rank: i + 1 })), { league: 'mythic', rank: null }]);
    expect(leaguesFor(RULES_V3)).toEqual([...SIX]);
    for (const [level, points, peak] of [[1, 10, 28], [1, 10, 229], [1, 10, 230], [1, 10, 559], [1, 10, 560], [1, 10, 759], [1, 10, 760],
      [1, 10, 959], [1, 10, 960], [1, 10, 1159], [1, 10, 1160], [30, 104, 0], [7, 39, 26.99], [12, 100, 456.5]] as const) {
      expect((await sql`select private.index_league_v3(${level},${points},${peak}::numeric) as league`)[0].league, `${level}/${points}/${peak}`)
        .toBe(leagueFor(level, points, peak, RULES_V3));
    }
    // Season prizes: a v3 season pays Platinum and Diamond Gold's table, and so does a v2 season, whose rows in those leagues can only
    // come from the switch to v3 or later during it (SQL71, 2.0.4); v1 seasons, all closed before the switch, have none.
    for (const league of ['platinum', 'diamond'] as const) {
      expect((await sql`select private.season_prizes('v3',${league}) as prizes`)[0].prizes).toEqual(seasonPrizes(RULES_V3, league));
      expect(seasonPrizes(RULES_V3, league)).toEqual(seasonPrizes(RULES_V2, 'gold'));
      expect(await sql`select private.season_prizes('v1',${league}) as v1,private.season_prizes('v2',${league}) as v2`)
        .toEqual([{ v1: null, v2: seasonPrizes(RULES_V2, 'gold') }]);
    }

    // A real v3 Saturday evening (slot 302, a tournament slot): two Platinum and two Diamond regular entrants, and two of each opted in.
    await resetWorld(301);
    await retainV3();
    await activate('v3');
    const REST = { kind: 'rest' } as const;
    const evening: Choices = { morning: REST, afternoon: REST, evening: { kind: 'arena' } };
    const entrant = async (league: 'platinum' | 'diamond', optIn: boolean) => {
      const owner = await fighter({ firstSlot: 302, schedule: evening });
      await sql`update public.gladiators set peak_strength=${PEAK[league]},tournament_opt_in=${optIn} where id=${owner.gid}`;
      return { ...owner, league };
    };
    const regular = [await entrant('platinum', false), await entrant('platinum', false), await entrant('diamond', false), await entrant('diamond', false)];
    const bracket = [await entrant('platinum', true), await entrant('platinum', true), await entrant('diamond', true), await entrant('diamond', true)];
    const everyone = [...regular, ...bracket];
    const token = await coordinatorLease();
    expect(await runBoundary(302, token)).toMatchObject({ status: 'complete' });
    // The v3 preparation placed them (index 80 and 100): the cache, the rating row and the promotion season (the rise from Bronze).
    for (const owner of everyone) {
      expect(await leagueOf(owner.gid)).toBe(owner.league);
      expect(await stateOf(owner.gid)).toEqual({ capped: null, demoted: null, promoted: 0 });
    }
    expect(await sql`select league,count(*)::int as n from private.tournaments where slot_index=302 group by league order by league`)
      .toEqual([{ league: 'diamond', n: 1 }, { league: 'platinum', n: 1 }]);
    expect(await sql`select league,round::int,kind from private.arena_assignments where slot_index=302 order by league,round,kind`).toEqual(
      ['diamond', 'platinum'].flatMap(league => [{ league, round: 1, kind: 'human' }, { league, round: 2, kind: 'npc' }, { league, round: 2, kind: 'npc' },
        { league, round: 3, kind: 'npc' }, { league, round: 3, kind: 'npc' }]));
    const worker = createWorkerDatabase(admin);
    for (let jobs = await claim('simulation'); jobs.length; jobs = await claim('simulation')) {
      for (const job of jobs) {
        const result = await DEFAULT_EXECUTORS.v3.simulation!(job, { database: worker });
        expect(await rpc('complete_job', { job_id: job.id, lease_token: job.token, result })).toMatchObject({ ok: true });
      }
    }
    await drain(302, token);

    // Every league column holds the new names: ratings (with their public standings), the tournaments and their public views, and
    // each regular entrant's public result details. The evening counters count the regular entrants' one human bout, never the bracket's.
    for (const owner of regular) {
      expect(await sql`select league,human_wins::int+human_losses::int as human,evening_human_wins::int+evening_human_losses::int as evening
        from private.arena_ratings where gladiator_id=${owner.gid}`).toEqual([{ league: owner.league, human: 1, evening: 1 }]);
      expect(await sql`select league,kind from public.result_details where gladiator_id=${owner.gid}`).toEqual([{ league: owner.league, kind: 'arena' }]);
    }
    for (const owner of bracket) {
      expect(await sql`select league,human_wins::int+human_losses::int as human,evening_human_wins::int+evening_human_losses::int as evening
        from private.arena_ratings where gladiator_id=${owner.gid}`).toEqual([{ league: owner.league, human: 1, evening: 0 }]);
    }
    expect(await sql`select league,count(*)::int as n from public.arena_standings where season_index=0 group by league order by league`)
      .toEqual([{ league: 'diamond', n: 4 }, { league: 'platinum', n: 4 }]);
    expect(await sql`select league,status from public.tournament_views where slot_index=302 order by league`)
      .toEqual([{ league: 'diamond', status: 'active' }, { league: 'platinum', status: 'active' }]);
    // A tournament in a new league pays Gold's placements (RULES_V3).
    for (const league of ['platinum', 'diamond'] as const) {
      const [winner] = await sql`select (a.summary->'rewards'->>'money')::int as money from public.tournament_placements p
        join public.activities a on a.id=p.activity_id where p.tournament_id=${`tournament:302:${league}`} and p.place=1`;
      expect(winner.money).toBe(tournamentPlacements(RULES_V3, league).winner.money);
      expect(tournamentPlacements(RULES_V3, league)).toEqual(tournamentPlacements(RULES_V2, 'gold'));
    }

    // The season award: one of each new league qualifies (five more human bouts); the v3 close archives both leagues and pays Gold's 400.
    const champions = [regular[0], regular[2]];
    for (const owner of champions) {
      await sql`update private.arena_ratings set rating=rating+100,human_wins=human_wins+5 where gladiator_id=${owner.gid}`;
    }
    expect(await sql`select rules_version from public.seasons where season_index=0`).toEqual([{ rules_version: 'v3' }]);
    expect(await close(0, 302 * SLOT + 7_200_000)).toBe(2);
    expect(await sql`select league,count(*)::int as n,count(award_place)::int as awarded from public.season_standings where season_index=0
      group by league order by league`).toEqual([{ league: 'diamond', n: 4, awarded: 1 }, { league: 'platinum', n: 4, awarded: 1 }]);
    expect((await sql`select gladiator_id::text as gid,league,place,money::int as money,renown::int as renown,title,badge from private.season_awards
      where season_index=0 order by league`).map(row => ({ ...row }))).toEqual(champions.map(owner => ({ gid: owner.gid, league: owner.league, place: 1,
      ...seasonPrizes(RULES_V3, owner.league)[0] })).sort((p, q) => p.league.localeCompare(q.league)));
    // Too few members for any demotion.
    expect(await demotedIn(0)).toEqual([]);

    // The live standings view: a Diamond row above a Platinum row of the same season flags the Platinum one promoted, and only the
    // highest qualifying league is reward-eligible.
    const climber = await member();
    await place(climber.gid, 'diamond');
    await rate(climber.gid, 'platinum', 1, 3, 5);
    await rate(climber.gid, 'diamond', 1, 3, 5);
    expect(await sql`select league,promoted,reward_eligible from public.arena_standing_reads where gladiator_id=${climber.gid} order by league`)
      .toEqual([{ league: 'diamond', promoted: false, reward_eligible: true }, { league: 'platinum', promoted: true, reward_eligible: false }]);
  }, 240_000);
});

/**
 * One seeded population entry and its domain record: `wins` of `bouts` regular-Arena human bouts (the evening counters), and its human
 * counters `human` when they also hold tournament bouts (by default the same).
 */
type Seeded = { gid: string; league: LeagueId; wins: number; bouts: number; promoted: number | null; human?: { wins: number; bouts: number } };
async function seed(season: number, entries: Seeded[]) {
  for (const entry of entries) {
    await place(entry.gid, entry.league);
    await rate(entry.gid, entry.league, season, entry.human?.wins ?? entry.wins, entry.human?.bouts ?? entry.bouts, { wins: entry.wins, bouts: entry.bouts });
    if (entry.promoted !== null) await promotedIn(entry.gid, entry.promoted);
  }
}
const recordsOf = (entries: Seeded[]): SeasonRecord[] => entries.map(entry => ({ id: entry.gid, league: entry.league, humanWins: entry.wins,
  humanBouts: entry.bouts, promotedInSeason: entry.promoted }));
/** `count` records drawn from a seed: 60, 90 or 120 bouts and k/30 of them won, so equal rates recur across bout counts. */
function drawn(seedText: string, gids: string[], league: LeagueId): Seeded[] {
  const random = seededRandom(seedText);
  return gids.map(gid => {
    const bouts = [60, 90, 120][Math.floor(random() * 3)], k = Math.floor(random() * 31);
    return { gid, league, wins: bouts * k / 30, bouts, promoted: null };
  });
}
const ids = (made: Member[]) => made.map(owner => owner.gid);

describe('season-close demotion (v3)', () => {
  it('demotes like the domain oracle', async () => {
    const NOW = 5_000_000_000_000;
    const [silver, gold, platinum, diamond, champion, bronze] = [await members(29), await members(22), await members(19), await members(20),
      await members(25), await members(20)];
    // Silver: 25 drawn, two protected (promoted in seasons 4 and 5) and one short of 60 bouts, all at 0 wins; one inactive row.
    const [protectedOld, protectedNew, short, inactive] = silver.slice(25);
    const silverEntries: Seeded[] = [...drawn('t14-silver-5', ids(silver.slice(0, 25)), 'silver'),
      { gid: protectedOld.gid, league: 'silver', wins: 0, bouts: 60, promoted: 4 }, { gid: protectedNew.gid, league: 'silver', wins: 0, bouts: 60, promoted: 5 },
      { gid: short.gid, league: 'silver', wins: 0, bouts: 59, promoted: null }, { gid: inactive.gid, league: 'silver', wins: 0, bouts: 0, promoted: null }];
    // Gold: 20 eligible, the tie 1/60 = 2/120 straddling the quota of 2 (both stay); the one below it was promoted in season 3, so no
    // longer protected, and drops. One promoted this season (protected) also holds a worse Silver row: only its current league counts.
    const [expired, tieA, tieB] = gold;
    const [climber, tourney] = gold.slice(20);
    const goldEntries: Seeded[] = [{ gid: expired.gid, league: 'gold', wins: 0, bouts: 60, promoted: 3 },
      { gid: tieA.gid, league: 'gold', wins: 1, bouts: 60, promoted: null }, { gid: tieB.gid, league: 'gold', wins: 2, bouts: 120, promoted: null },
      ...gold.slice(3, 20).map((owner, i): Seeded => ({ gid: owner.gid, league: 'gold', wins: 3 + i, bouts: 60, promoted: null })),
      { gid: climber.gid, league: 'gold', wins: 0, bouts: 60, promoted: 5 },
      // 60 human bouts but one a tournament's: 59 regular-Arena bouts, active but not eligible.
      { gid: tourney.gid, league: 'gold', wins: 0, bouts: 59, promoted: null, human: { wins: 0, bouts: 60 } }];
    // Platinum: only 19 active members. Diamond: 20 active, but only 9 with 60 bouts. Bronze: never demoted.
    const platinumEntries = platinum.map((owner, i): Seeded => ({ gid: owner.gid, league: 'platinum', wins: i, bouts: 60, promoted: null }));
    const diamondEntries = diamond.map((owner, i): Seeded => ({ gid: owner.gid, league: 'diamond', wins: i < 9 ? i : 0, bouts: i < 9 ? 60 : 59, promoted: null }));
    const championEntries = drawn('t14-champion-5', ids(champion), 'champion');
    const bronzeEntries = bronze.map((owner): Seeded => ({ gid: owner.gid, league: 'bronze', wins: 0, bouts: 60, promoted: null }));
    const all = [...silverEntries, ...goldEntries, ...platinumEntries, ...diamondEntries, ...championEntries, ...bronzeEntries];
    await openSeason(5, 'v3');
    await seed(5, all);
    await rate(climber.gid, 'silver', 5, 0, 60);
    const ratingsBefore = (await closeState()).ratings;

    const oracle = seasonDemotions(recordsOf(all), 5, RULES_V3).sort();
    await close(5, NOW);
    expect(await demotedIn(5)).toEqual(oracle);
    // The scripted leagues: Gold drops only the unprotected bottom (the tie stays); nobody in Platinum, Diamond or Bronze; the
    // protected, the short and the inactive Silver members stay.
    expect(oracle.filter(gid => goldEntries.some(entry => entry.gid === gid))).toEqual([expired.gid]);
    for (const entries of [platinumEntries, diamondEntries, bronzeEntries]) expect(oracle.filter(gid => entries.some(entry => entry.gid === gid))).toEqual([]);
    for (const owner of [protectedOld, protectedNew, short, inactive, climber, tourney]) expect(oracle).not.toContain(owner.gid);
    expect(oracle.filter(gid => silverEntries.some(entry => entry.gid === gid)).length).toBeGreaterThan(0);
    expect(oracle.filter(gid => championEntries.some(entry => entry.gid === gid)).length).toBeGreaterThan(0);
    // Each demoted gladiator: one league down, capped there since season 5, its record applied at the close's time; rating rows untouched.
    for (const entry of all) {
      const lower = SIX[SIX.indexOf(entry.league as typeof SIX[number]) - 1];
      if (oracle.includes(entry.gid)) {
        expect(await leagueOf(entry.gid)).toBe(lower);
        expect(await stateOf(entry.gid)).toEqual({ capped: lower, demoted: 5, promoted: entry.promoted });
        expect(await sql`select from_league as "from",to_league as "to",applied_at_ms::float8 as applied from private.league_demotions
          where gladiator_id=${entry.gid}`).toEqual([{ from: entry.league, to: lower, applied: NOW }]);
      } else {
        expect(await leagueOf(entry.gid)).toBe(entry.league);
      }
    }
    expect((await closeState()).ratings).toEqual(ratingsBefore);

    // A second seeded season over the leagues as they now stand (the demoted in their lower league), new draws for every member above
    // Bronze: SQL again equals the oracle (protection of season 5's promotion still holds in season 6; season 4's has lapsed).
    await openSeason(6, 'v3');
    const now = await Promise.all(all.map(async entry => ({ gid: entry.gid, league: await leagueOf(entry.gid) })));
    const random = seededRandom('t14-season-6');
    const sixth: Seeded[] = [];
    for (const { gid, league } of now.filter(entry => entry.league !== 'bronze')) {
      const bouts = [60, 90, 120][Math.floor(random() * 3)], k = Math.floor(random() * 31);
      sixth.push({ gid, league, wins: bouts * k / 30, bouts, promoted: (await stateOf(gid))?.promoted ?? null });
    }
    for (const entry of sixth) await rate(entry.gid, entry.league, 6, entry.wins, entry.bouts);
    const oracle6 = seasonDemotions(recordsOf(sixth), 6, RULES_V3).sort();
    await close(6, NOW + 1);
    expect(await demotedIn(6)).toEqual(oracle6);
    expect(oracle6.length).toBeGreaterThan(0);
    expect(oracle6).not.toContain(protectedNew.gid);
  }, 240_000);

  it('refuses a league decrease without a demotion row', async () => {
    const owner = await member(), gid = owner.gid;
    await place(gid, 'gold');
    const demote = (league: LeagueId) => sql`update public.gladiators set league=${league} where id=${gid}`;
    const record = (season: number, from: string, to: string, applied: number | null = null) =>
      sql`insert into private.league_demotions(gladiator_id,season_index,from_league,to_league,applied_at_ms) values(${gid},${season},${from},${to},${applied})`;
    await expect(demote('silver')).rejects.toThrow('league placement decrease');
    // A record from another league, or one already applied, authorizes nothing.
    await record(7, 'platinum', 'gold');
    await expect(demote('silver')).rejects.toThrow('league placement decrease');
    await record(8, 'gold', 'silver', 1);
    await expect(demote('silver')).rejects.toThrow('league placement decrease');
    // A matching unapplied record allows exactly one league down, never two.
    await record(9, 'gold', 'silver');
    await expect(demote('bronze')).rejects.toThrow('league placement decrease');
    await demote('silver');
    expect(await leagueOf(gid)).toBe('silver');
    await expect(demote('bronze')).rejects.toThrow('league placement decrease');
    // A record is applied once; its identity and leagues never change.
    await sql`update private.league_demotions set applied_at_ms=5 where gladiator_id=${gid} and season_index=9`;
    for (const change of [sql`update private.league_demotions set applied_at_ms=6 where gladiator_id=${gid} and season_index=9`,
      sql`update private.league_demotions set applied_at_ms=null where gladiator_id=${gid} and season_index=9`,
      sql`update private.league_demotions set from_league='diamond',to_league='platinum',applied_at_ms=3 where gladiator_id=${gid} and season_index=7`,
      sql`update private.league_demotions set season_index=10,applied_at_ms=3 where gladiator_id=${gid} and season_index=7`]) {
      await expect(change).rejects.toThrow('immutable league demotion');
    }
    // Only one step down between two of the six leagues; a cap below Champion, and only with its demotion season.
    for (const [from, to] of [['gold', 'bronze'], ['gold', 'gold'], ['silver', 'gold'], ['mythic', 'gold'], ['bronze', 'bronze']]) {
      await expect(record(11, from, to)).rejects.toThrow(/check constraint/);
    }
    await expect(sql`insert into private.league_state(gladiator_id,capped_league,demoted_season) values(${gid},'champion',1)`).rejects.toThrow(/check constraint/);
    await expect(sql`insert into private.league_state(gladiator_id,capped_league) values(${gid},'silver')`).rejects.toThrow(/check constraint/);
    // A rise needs no record; a rating row still never changes league.
    await place(gid, 'platinum');
    expect(await leagueOf(gid)).toBe('platinum');
    await rate(gid, 'platinum', 9, 0, 0);
    await expect(sql`update private.arena_ratings set league='gold' where gladiator_id=${gid}`).rejects.toThrow('immutable arena rating');
    await expect(sql`update private.arena_ratings set evening_human_wins=-1 where gladiator_id=${gid}`).rejects.toThrow();
  });

  it('keeps a demoted gladiator down until re-promotion is earned', async () => {
    // Season 0 (opened under v3): twenty Gold members, historical gear 560 (index 60, Gold). The two worst drop at the season-1
    // boundary's phase 2, and that boundary's recompute, whose v3 preparation still computes Gold, keeps them in Silver.
    await resetWorld(504);
    await retainV3();
    await activate('v3');
    const gold: Awaited<ReturnType<typeof fighter>>[] = [];
    for (let i = 0; i < 20; i++) gold.push(await fighter({ firstSlot: 505, schedule: TRAINING }));
    const [earner, short] = gold;
    for (const [i, owner] of gold.entries()) {
      await sql`update public.gladiators set peak_strength=560 where id=${owner.gid}`;
      await place(owner.gid, 'gold');
      await rate(owner.gid, 'gold', 0, i < 2 ? i : 28 + i, 60);
    }
    await openSeason(0, 'v3');
    const token = await coordinatorLease();
    expect(await runBoundary(505, token)).toMatchObject({ status: 'complete' });
    expect(await sql`select closed_at_ms is not null as closed from public.seasons where season_index=0`).toEqual([{ closed: true }]);
    expect(await demotedIn(0)).toEqual([earner.gid, short.gid].sort());
    for (const owner of [earner, short]) {
      const [prepared] = await sql`select result->>'league' as league from private.jobs where dedupe_key=${`prepare:505:${owner.gid}`}`;
      expect(prepared.league).toBe('gold');
      expect(await leagueOf(owner.gid)).toBe('silver');
      expect(await stateOf(owner.gid)).toEqual({ capped: 'silver', demoted: 0, promoted: null });
      expect(await sql`select league,season_index::int as season from private.arena_ratings where gladiator_id=${owner.gid} order by season_index`)
        .toEqual([{ league: 'gold', season: 0 }, { league: 'silver', season: 1 }]);
    }
    expect(await leagueOf(gold[2].gid)).toBe('gold');
    await drain(505, token);

    // Season 1 (v3): the earner fights 60 regular-Arena human bouts and wins half; the other wins 29.
    await sql`update private.arena_ratings set human_wins=30,human_losses=30,evening_human_wins=30,evening_human_losses=30
      where gladiator_id=${earner.gid} and season_index=1`;
    await sql`update private.arena_ratings set human_wins=29,human_losses=31,evening_human_wins=29,evening_human_losses=31
      where gladiator_id=${short.gid} and season_index=1`;
    // The first boundary of season 2 (slot 1009): the cohort is placed there by the operator, its owners recently signalled.
    await sql`update private.coordinator set published_slot=1008 where singleton`;
    await sql`update public.gladiators set processed_slot_index=1008`;
    for (const owner of gold) {
      await sql`insert into private.owner_signals(owner_id,last_signal_ms) values(${owner.id},${1008 * SLOT})
        on conflict (owner_id) do update set last_signal_ms=excluded.last_signal_ms`;
    }
    expect(await runBoundary(1009, token)).toMatchObject({ status: 'complete' });
    expect(await sql`select closed_at_ms is not null as closed from public.seasons where season_index=1`).toEqual([{ closed: true }]);
    expect(await demotedIn(1)).toEqual([]);
    // Phase 2 lifted the earner's cap; phase 4 then placed it in its index league, a promotion of season 2. The other stays capped.
    expect(await leagueOf(earner.gid)).toBe('gold');
    expect(await stateOf(earner.gid)).toEqual({ capped: null, demoted: 0, promoted: 2 });
    expect(await leagueOf(short.gid)).toBe('silver');
    expect(await stateOf(short.gid)).toEqual({ capped: 'silver', demoted: 0, promoted: null });

    // Season 2's close, seeded: 60 bouts and half won lift the other's cap now; 59 bouts do not, nor an index league not above the cap.
    const [fewBouts, lowIndex] = [await member(), await member()];
    for (const [owner, peak] of [[fewBouts, 560], [lowIndex, 28]] as const) {
      await sql`update public.gladiators set peak_strength=${peak} where id=${owner.gid}`;
      await place(owner.gid, 'gold');
      await sql`insert into private.league_demotions(gladiator_id,season_index,from_league,to_league) values(${owner.gid},1,'gold','silver')`;
      await sql`update public.gladiators set league='silver' where id=${owner.gid}`;
      await sql`update private.league_demotions set applied_at_ms=1 where gladiator_id=${owner.gid}`;
      await sql`insert into private.league_state(gladiator_id,capped_league,demoted_season) values(${owner.gid},'silver',1)`;
    }
    expect([leagueFor(1, 10, 560, RULES_V3), leagueFor(1, 10, 28, RULES_V3)]).toEqual(['gold', 'bronze']);
    await rate(fewBouts.gid, 'silver', 2, 30, 59);
    await rate(lowIndex.gid, 'silver', 2, 30, 60);
    await sql`update private.arena_ratings set human_wins=30,human_losses=30,evening_human_wins=30,evening_human_losses=30
      where gladiator_id=${short.gid} and season_index=2`;
    await close(2, 1009 * SLOT + 7_200_000);
    expect(await stateOf(short.gid)).toEqual({ capped: null, demoted: 0, promoted: null });
    expect(await stateOf(fewBouts.gid)).toEqual({ capped: 'silver', demoted: 1, promoted: null });
    expect(await stateOf(lowIndex.gid)).toEqual({ capped: 'silver', demoted: 1, promoted: null });
    // The close only lifts; the league rises at the gladiator's next boundary.
    for (const owner of [short, fewBouts, lowIndex]) expect(await leagueOf(owner.gid)).toBe('silver');
  }, 300_000);

  it('raises a twice-demoted gladiator one league per lift', async () => {
    // The controller's ruling on Task 14's review (Minor 4; SQL35 section 6): a lifted cap raises the league ONE step (the proposal's
    // "the next threshold"), never two at once. Demoted twice (Gold to Silver at season 0's close, Silver to Bronze at season 1's), with
    // its index still Gold (historical gear 560): each earned lift (60 regular-Arena bouts, half won) is one league, at real boundaries.
    await resetWorld(1512);
    await retainV3();
    await activate('v3');
    const owner = await fighter({ firstSlot: 1513, schedule: TRAINING });
    await sql`update public.gladiators set peak_strength=560 where id=${owner.gid}`;
    await place(owner.gid, 'gold');
    for (const [season, from, to] of [[0, 'gold', 'silver'], [1, 'silver', 'bronze']] as const) {
      await sql`insert into private.league_demotions(gladiator_id,season_index,from_league,to_league) values(${owner.gid},${season},${from},${to})`;
      await sql`update public.gladiators set league=${to} where id=${owner.gid}`;
      await sql`update private.league_demotions set applied_at_ms=1 where gladiator_id=${owner.gid} and season_index=${season}`;
    }
    await sql`insert into private.league_state(gladiator_id,capped_league,demoted_season) values(${owner.gid},'bronze',1)`;
    expect(leagueFor(1, 10, 560, RULES_V3)).toBe('gold');
    // Season 2 (opened under v3): 60 regular-Arena human bouts in Bronze, half won.
    await openSeason(2, 'v3');
    await rate(owner.gid, 'bronze', 2, 30, 60);
    const signal = (slot: number) => sql`insert into private.owner_signals(owner_id,last_signal_ms) values(${owner.id},${(slot - 1) * SLOT})
      on conflict (owner_id) do update set last_signal_ms=excluded.last_signal_ms`;
    await signal(1513);
    const token = await coordinatorLease();
    // The first boundary of season 3 (slot 1513): phase 2 closes season 2 and lifts the cap one league (Silver, below the index league);
    // phase 4 places the gladiator there, not in its index league (Gold): one league, a promotion of season 3.
    expect(await runBoundary(1513, token)).toMatchObject({ status: 'complete' });
    expect(await sql`select closed_at_ms is not null as closed from public.seasons where season_index=2`).toEqual([{ closed: true }]);
    const [prepared] = await sql`select result->>'league' as league from private.jobs where dedupe_key=${`prepare:1513:${owner.gid}`}`;
    expect(prepared.league).toBe('gold');
    expect(await leagueOf(owner.gid)).toBe('silver');
    expect(await stateOf(owner.gid)).toEqual({ capped: 'silver', demoted: 1, promoted: 3 });
    await drain(1513, token);
    // Season 3: 60 bouts in Silver, half won. The first boundary of season 4 (slot 2017) lifts again: the next league is its index
    // league, so the cap goes, and the gladiator is back in Gold, a promotion of season 4.
    await sql`update private.arena_ratings set human_wins=30,human_losses=30,evening_human_wins=30,evening_human_losses=30
      where gladiator_id=${owner.gid} and season_index=3 and league='silver'`;
    await sql`update private.coordinator set published_slot=2016 where singleton`;
    await sql`update public.gladiators set processed_slot_index=2016 where id=${owner.gid}`;
    await signal(2017);
    expect(await runBoundary(2017, token)).toMatchObject({ status: 'complete' });
    expect(await sql`select closed_at_ms is not null as closed from public.seasons where season_index=3`).toEqual([{ closed: true }]);
    expect(await leagueOf(owner.gid)).toBe('gold');
    expect(await stateOf(owner.gid)).toEqual({ capped: null, demoted: 1, promoted: 4 });
  }, 300_000);

  /** Twenty eligible Gold members at 0..19 wins of 60 (two drop under v3) and a capped Silver member that earned its lift. */
  async function demotable(season: number) {
    const gold = await members(20), capped = await member();
    const entries = gold.map((owner, i): Seeded => ({ gid: owner.gid, league: 'gold', wins: i, bouts: 60, promoted: null }));
    await seed(season, entries);
    await sql`update public.gladiators set peak_strength=560 where id=${capped.gid}`;
    await place(capped.gid, 'gold');
    await sql`insert into private.league_demotions(gladiator_id,season_index,from_league,to_league) values(${capped.gid},${season - 1},'gold','silver')`;
    await sql`update public.gladiators set league='silver' where id=${capped.gid}`;
    await sql`update private.league_demotions set applied_at_ms=1 where gladiator_id=${capped.gid}`;
    await sql`insert into private.league_state(gladiator_id,capped_league,demoted_season) values(${capped.gid},'silver',${season - 1})`;
    await rate(capped.gid, 'silver', season, 30, 60);
    return { entries, capped, gold };
  }

  it.each(['v1', 'v2'])('closes a %s season without demotion', async version => {
    const { entries, capped } = await demotable(5);
    // The same records would demote two under v3.
    expect(seasonDemotions(recordsOf(entries), 5, RULES_V3)).toHaveLength(2);
    await openSeason(5, version);
    const before = await closeState();
    // Every member qualifies for prizes (5 human bouts): Gold's first three and Silver's one are paid as before.
    expect(await close(5, 6_000_000_000_000)).toBe(4);
    const after = await closeState();
    expect(await demotedIn(5)).toEqual([]);
    expect(after.leagues).toEqual(before.leagues);
    expect(after.demotions).toEqual(before.demotions);
    // Task 16 fix round 1: nothing to mark or to tell either.
    expect([after.marks, after.notices]).toEqual([[], []]);
    expect(after.states).toEqual(before.states);
    expect(await stateOf(capped.gid)).toEqual({ capped: 'silver', demoted: 4, promoted: null });
  });

  // Task 16 fix round 1 (A1, the controller's ruling: a demoted player must be told; the approved mockup's final standings marks and notice):
  // the close projects each demotion for everyone (public.season_demotions: the season, the gladiator, its league and the one below, as the
  // standings archive beside it is read) and for its owner (public.league_demotion_notices: also the season's regular-Arena human bouts and
  // wins the rule counted, and when). Both are written once, with the demotion, and never change.
  it("projects each demotion for the final standings and its owner's notice", async () => {
    const { entries, gold } = await demotable(5);
    await openSeason(5, 'v3');
    const expected = seasonDemotions(recordsOf(entries), 5, RULES_V3).sort();
    expect(await close(5, 7_000_000_000_000)).toBe(4);
    expect(await demotedIn(5)).toEqual(expected);
    const { marks, notices } = await closeState();
    expect(marks).toEqual(expected.map(gid => ({ season_index: 5, league: 'gold', gladiator_id: gid, to_league: 'silver' })));
    const record = (gid: string) => entries.find(entry => entry.gid === gid)!;
    expect(notices).toEqual(expected.map(gid => ({ gladiator_id: gid, season_index: 5, from_league: 'gold', to_league: 'silver',
      wins: record(gid).wins, bouts: record(gid).bouts, demoted_at_ms: '7000000000000' })));
    // Through the Data API: a visitor reads the season's marks of a league (the archive's audience); an owner reads its own notice and no
    // one else's; a visitor reads no notice.
    expect((await readSeasonDemotions(anonymous, '5', 'gold')).map(mark => mark.gladiatorId).sort()).toEqual(expected);
    expect(await readSeasonDemotions(anonymous, '5', 'silver')).toEqual([]);
    const clientOf = new Map(gold.map(owner => [owner.gid, owner.client]));
    for (const gid of expected) {
      expect(await readDemotionNotices(clientOf.get(gid)!), gid).toEqual([{ gladiatorId: gid, seasonId: '5', fromLeague: 'gold', toLeague: 'silver',
        wins: record(gid).wins, bouts: record(gid).bouts, demotedAtMs: 7_000_000_000_000 }]);
    }
    const kept = gold.find(owner => !expected.includes(owner.gid))!;
    expect(await readDemotionNotices(kept.client)).toEqual([]);
    const visitor = await anonymous.from('league_demotion_notices').select('gladiator_id');
    expect(visitor.data ?? []).toEqual([]);
    // Written once: no update or delete of either (the backend's own included).
    for (const table of ['public.season_demotions', 'public.league_demotion_notices']) {
      await expect(sql.unsafe(`update ${table} set to_league=to_league where season_index=5`), table).rejects.toThrow(/immutable/);
    }
    await expect(sql`delete from public.season_demotions where season_index=5`).rejects.toThrow(/immutable/);
  });

  it('replays a close idempotently', async () => {
    const { entries, capped } = await demotable(5);
    // The stored season version decides, whichever version is active (here v1).
    await openSeason(5, 'v3');
    const expected = seasonDemotions(recordsOf(entries), 5, RULES_V3).sort();
    expect(expected).toHaveLength(2);
    // A close that fails after its archive, awards and demotions (at the cap's lift) leaves nothing behind: one transaction.
    const before = await closeState();
    await expect(sql.begin(async tx => {
      await tx`create function private.t14_refuse_lift() returns trigger language plpgsql set search_path='' as $$ begin raise exception 't14 injected'; end $$`;
      await tx`create trigger t14_refuse_lift before update on private.league_state for each row when (new.capped_league is null)
        execute function private.t14_refuse_lift()`;
      await tx`select private.close_season(5,${7_000_000_000_000})`;
    })).rejects.toThrow('t14 injected');
    expect(await closeState()).toEqual(before);
    // The close: four awards, two demotions and one lifted cap, once.
    expect(await close(5, 7_000_000_000_000)).toBe(4);
    const closed = await closeState();
    expect(await demotedIn(5)).toEqual(expected);
    expect(await stateOf(capped.gid)).toEqual({ capped: null, demoted: 4, promoted: null });
    // Replayed (as a later boundary's phase 2 would find it): nothing more.
    expect(await close(5, 7_000_000_000_001)).toBe(0);
    expect(await closeState()).toEqual(closed);
  });
});
