import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { prepareCreation } from '../../supabase/functions/_shared/backend/database.ts';
import { account, creation, sql } from '../fixtures/db.ts';
import { SLOT, resetWorld } from '../fixtures/boundary.ts';

const DAY = 86_400_000;
const systemIds: string[] = [];
const launch = async () => (await sql`select private.switch_to_rules_v3() as result`)[0].result as {
  ok: true; version: 'v3'; switchedAtMs: number; replayed: boolean;
};
const clock = async () => (await sql`select floor(extract(epoch from clock_timestamp())*1000)::float8 as at`)[0].at as number;

async function reset() {
  await sql`truncate private.rules_switches`;
  await resetWorld(null);
  await sql`insert into private.rules_versions(version,active) values('v3',false)`;
}

beforeEach(async () => {
  await reset();
  await sql.begin(async q => {
    await q`update private.rules_versions set active=false where version='v1'`;
    await q`update private.rules_versions set active=true where version='v2'`;
  });
});

afterAll(async () => {
  try {
    await reset();
    if (systemIds.length) await sql`delete from auth.users where id in ${sql(systemIds)}`;
  } finally { await sql.end(); }
});

async function rawCreate(ownerId: string, command: ReturnType<typeof creation>, sourceCode?: unknown) {
  const input = { ...prepareCreation(command), ...(sourceCode === undefined ? {} : { sourceCode }) };
  return sql.begin(async q => {
    await q`set local role service_role`;
    return (await q`select public.create_gladiator(${ownerId},${command.operationId},${q.json(input as never)}) as result`)[0].result;
  });
}

async function signedUp(code?: unknown) {
  const owner = await account();
  const command = creation('Pioneer ' + randomUUID().slice(0, 8));
  const result = await rawCreate(owner.id, command, code);
  if (!result.ok) throw Error('creation failed');
  return { owner, command, result, gid: result.value.gladiatorId as string };
}

const place = (gid: string, at: number) => sql`update public.gladiators set created_at_ms=${at},
  orientation_end_ms=${(Math.floor(at / SLOT) + 1) * SLOT},processed_slot_index=${Math.floor(at / SLOT)} where id=${gid}`;

async function bot(key: 'pip' | 'grit', benched: boolean) {
  const id = randomUUID();
  await sql`delete from auth.users where email=${`${key}@ludus-nimbus.invalid`}`;
  await sql`insert into auth.users(id,instance_id,aud,role,email,encrypted_password,raw_app_meta_data,raw_user_meta_data,
      created_at,updated_at,banned_until,confirmation_token,recovery_token,email_change,email_change_token_new)
    values(${id},'00000000-0000-0000-0000-000000000000','authenticated','authenticated',${`${key}@ludus-nimbus.invalid`},'',
      ${sql.json({ provider: 'cloudiator-bot', providers: [], bot_key: key })},'{}',now(),now(),now()+interval '100 years','','','','')`;
  systemIds.push(id);
  const [{ result }] = await sql`select private.create_bot(${key},${id}) as result`;
  expect(result).toEqual({ created: true, active: false });
  await sql`select private.activate_bot(${key})`;
  if (benched) await sql`select private.bench_bot(${key})`;
  const [{ gid, active }] = await sql`select gladiator_id as gid,active from private.bots where member_key=${key}`;
  expect(active).toBe(!benched);
  return gid as string;
}

function holdings() {
  return sql`select t.gladiator_id as gid,t.earned_at_ms::float8 as at,t.source,t.activity_id,t.detail,g.worn_title
    from public.gladiator_titles t join public.gladiators g on g.id=t.gladiator_id where t.title_id='pioneer' order by t.gladiator_id`;
}

function utcMonday(at: number): string {
  const date = new Date(at);
  date.setUTCDate(date.getUTCDate() - (date.getUTCDay() + 6) % 7);
  return date.toISOString().slice(0, 10);
}

const report = async (week: string) => (await sql`select private.signup_source_report(${week}::date) as r`)[0].r;

// Place fixed cohort receipts through SQL so the report is tested against both ends of the same elapsed time window.
async function commandAt(ownerId: string, kind: string, at: number, ok: boolean) {
  const operationId = randomUUID();
  await sql`insert into public.operation_receipts(owner_id,operation_id,request,request_digest,result,created_at)
    select ${ownerId}::uuid,${operationId}::uuid,request,sha256(convert_to(request::text,'UTF8')),
      ${sql.json(ok ? { ok: true } : { ok: false, code: 'invalid' })},to_timestamp(${at}::double precision/1000)
    from (select ${sql.json({ kind, operationId })}::jsonb as request) command`;
}

describe('Pioneer release and campaign attribution', () => {
  it('grants strictly before the release millisecond and excludes active and benched bots', async () => {
    const T = await clock();
    const [before, exact, after] = await Promise.all([signedUp(), signedUp(), signedUp()]);
    await place(before.gid, T - 1);
    await place(exact.gid, T);
    await place(after.gid, T + 1);
    const active = await bot('pip', false), benched = await bot('grit', true);
    await place(active, T - 1);
    await place(benched, T - 1);
    expect(await holdings()).toEqual([]);
    expect(await sql`select private.grant_pioneer(${T}) as n`).toEqual([{ n: 1 }]);
    expect(await holdings()).toEqual([{ gid: before.gid, at: T, source: 'release', activity_id: null, detail: null, worn_title: null }]);
    expect(await sql`select private.grant_pioneer(${T}) as n`).toEqual([{ n: 0 }]);
  });

  it('publishes the same cutoff and Pioneer grant once, preserving Founder and the current wear', async () => {
    const T = await clock();
    await sql`insert into public.seasons(season_index,starts_at_ms,ends_at_ms) values(0,${T - 27 * DAY},${T + DAY})`;
    const founder = await signedUp();
    await place(founder.gid, T - 1);
    expect(await sql`select worn_title from public.gladiators where id=${founder.gid}`).toEqual([{ worn_title: 'founder' }]);
    expect(await holdings()).toEqual([]);
    expect(await sql`select private.pioneer_launched() as ready`).toEqual([{ ready: false }]);
    const first = await launch();
    expect(await sql`select private.pioneer_launched() as ready`).toEqual([{ ready: true }]);
    expect(await holdings()).toEqual([{ gid: founder.gid, at: first.switchedAtMs, source: 'release', activity_id: null,
      detail: null, worn_title: 'founder' }]);
    expect(await sql`select titles from public.public_profiles where gladiator_id=${founder.gid}`)
      .toEqual([{ titles: ['founder', 'pioneer'] }]);
    const later = await signedUp();
    expect((await sql`select title_id from public.gladiator_titles where gladiator_id=${later.gid}`).map(row => row.title_id))
      .not.toContain('pioneer');
    expect(await launch()).toEqual({ ...first, replayed: true });
    expect(await holdings()).toHaveLength(1);
    await expect(sql`select private.grant_pioneer(${first.switchedAtMs + DAY})`)
      .rejects.toMatchObject({ code: '55000', message: 'Pioneer cutoff differs from the v3 switch' });
  });

  it('refuses to replay a v3 cutover that predates the Pioneer launch marker', async () => {
    await launch();
    await sql`truncate private.pioneer_launch`;
    await expect(launch()).rejects.toMatchObject({ code: '55000', message: 'v3 switch predates Pioneer' });
    expect(await sql`select private.pioneer_launched() as ready`).toEqual([{ ready: false }]);
  });

  it('counts the winning creation once and leaves replay requests and owner reads free of codes', async () => {
    const early = await signedUp('yt-trailer');
    const switched = await launch();
    expect(await rawCreate(early.owner.id, early.command, 'ig-bio')).toEqual(early.result);
    const joined = await signedUp('yt-trailer');
    expect(await rawCreate(joined.owner.id, joined.command, 'ig-bio')).toEqual(joined.result);
    expect(await rawCreate(joined.owner.id, creation('Second ' + randomUUID().slice(0, 8)), 'ig-bio')).toMatchObject({ ok: false });
    await signedUp('unknown-code');
    await signedUp({ invalid: 'yt-trailer' });
    await signedUp('yt-trailer\n');
    await signedUp();
    expect(await sql`select gladiator_id,code from private.signup_sources`).toEqual([{ gladiator_id: joined.gid, code: 'yt-trailer' }]);
    const [{ joinedAt }] = await sql`select created_at_ms::float8 as "joinedAt" from public.gladiators where id=${joined.gid}`;
    const week = utcMonday(joinedAt as number);
    expect(await report(week)).toMatchObject({ coverageStartMs: Math.max(Date.parse(week), switched.switchedAtMs),
      rows: [{ code: 'yt-trailer', signups: 1, matureSignups: 0, daySevenActive: 0 }] });
    const receipt = await joined.owner.client.from('operation_receipts').select('request,result').eq('operation_id', joined.command.operationId).single();
    expect(receipt.error).toBeNull();
    expect(receipt.data).toEqual({ request: joined.command, result: joined.result });
    const state = await joined.owner.client.from('owner_state').select('state').single();
    expect(state.error).toBeNull();
    expect(JSON.stringify(state.data)).not.toContain('yt-trailer');
  });

  it('uses the inclusive day-seven start and exclusive end and counts each mature signup once', async () => {
    await launch();
    const T = await clock();
    const week = utcMonday(T - 21 * DAY), joinedAt = Date.parse(week) + DAY;
    await sql`update private.rules_switches set switched_at_ms=${joinedAt - DAY} where version='v3'`;
    const players = await Promise.all(Array.from({ length: 4 }, () => signedUp('ig-bio')));
    await Promise.all(players.map(player => place(player.gid, joinedAt)));
    await commandAt(players[0].owner.id, 'edit-schedule', joinedAt + 7 * DAY, true);
    await commandAt(players[0].owner.id, 'claim-daily-reward', joinedAt + 8 * DAY - 1, true);
    await commandAt(players[1].owner.id, 'edit-schedule', joinedAt + 8 * DAY - 1, true);
    await commandAt(players[2].owner.id, 'edit-schedule', joinedAt + 7 * DAY - 1, true);
    await commandAt(players[2].owner.id, 'edit-schedule', joinedAt + 8 * DAY, true);
    await commandAt(players[3].owner.id, 'edit-schedule', joinedAt + 7 * DAY, false);
    await commandAt(players[3].owner.id, 'presence', joinedAt + 7 * DAY, true);
    expect((await report(week)).rows).toEqual([{ code: 'ig-bio', signups: 4, matureSignups: 4, daySevenActive: 2 }]);
  });

  it('prunes expired linked rows in bounded batches without removing the character or fresh data', async () => {
    await launch();
    const [old, anotherOld, fresh] = await Promise.all([signedUp('yt-trailer'), signedUp('ig-bio'), signedUp('ig-bio')]);
    const T = await clock();
    await place(old.gid, T - 91 * DAY);
    await place(anotherOld.gid, T - 90 * DAY);
    await place(fresh.gid, T - 89 * DAY);
    await sql`update private.rules_switches set switched_at_ms=${T - 100 * DAY} where version='v3'`;
    expect(await report(utcMonday(T - 90 * DAY))).toMatchObject({ coverageStartMs: null, coverageEndMs: null, rows: [] });
    expect(await sql`select private.purge_signup_sources(1) as n`).toEqual([{ n: 1 }]);
    expect(await sql`select gladiator_id from private.signup_sources order by code,gladiator_id`)
      .toHaveLength(2);
    expect(await sql`select private.purge_signup_sources(500) as n`).toEqual([{ n: 1 }]);
    expect(await sql`select gladiator_id from private.signup_sources`).toEqual([{ gladiator_id: fresh.gid }]);
    expect(await sql`select id from public.gladiators where id in ${sql([old.gid, anotherOld.gid, fresh.gid])}`).toHaveLength(3);
    expect(await sql`select private.purge_signup_sources(500) as n`).toEqual([{ n: 0 }]);
  });

  it('removes the linked code with the gladiator', async () => {
    const owner = await account(), gid = randomUUID();
    // Create a bare character and its attribution in one owner transaction so normal non-cascading game history is absent.
    await sql.begin(async q => {
      await q`insert into public.gladiators(id,owner_id,name,stamina_current,stamina_maximum,processed_slot_index,created_at_ms,orientation_end_ms)
        values(${gid},${owner.id},'Bare Pioneer',1,1,0,1,${SLOT})`;
      await q`insert into private.signup_sources(gladiator_id,code) values(${gid},'ig-bio')`;
      expect(await q`select code from private.signup_sources where gladiator_id=${gid}`).toEqual([{ code: 'ig-bio' }]);
      await q`delete from public.gladiators where id=${gid}`;
      expect(await q`select code from private.signup_sources where gladiator_id=${gid}`).toEqual([]);
    });
  });

  it('counts a character made from each ad link (SQL63: yt-ad-01, google-search-01)', async () => {
    await launch();
    const youtube = await signedUp('yt-ad-01'), search = await signedUp('google-search-01');
    expect(await sql`select gladiator_id,code from private.signup_sources order by code`).toEqual([
      { gladiator_id: search.gid, code: 'google-search-01' }, { gladiator_id: youtube.gid, code: 'yt-ad-01' }]);
    expect(await sql`select code,active from private.signup_source_codes where code in ('yt-ad-01','google-search-01') order by code`)
      .toEqual([{ code: 'google-search-01', active: true }, { code: 'yt-ad-01', active: true }]);
  });

  it('counts a character made from each new ad link (SQL64: meta-ad-01, google-games-01)', async () => {
    await launch();
    const meta = await signedUp('meta-ad-01'), games = await signedUp('google-games-01');
    expect(await sql`select gladiator_id,code from private.signup_sources order by code`).toEqual([
      { gladiator_id: games.gid, code: 'google-games-01' }, { gladiator_id: meta.gid, code: 'meta-ad-01' }]);
    expect(await sql`select code,active from private.signup_source_codes where code in ('meta-ad-01','google-games-01') order by code`)
      .toEqual([{ code: 'google-games-01', active: true }, { code: 'meta-ad-01', active: true }]);
  });
});

describe('M55 (the ad links)', () => {
  it('ships M55 created by migration new and completed verbatim from 63-ad-links.sql: the two codes only', () => {
    // Would catch: a migration that drifts from the tested source, adds a statement, or loses its place after M54.
    const dir = new URL('../../supabase/migrations/', import.meta.url);
    const all = readdirSync(dir).filter(name => name.endsWith('.sql')).sort();
    const files = all.filter(name => name.endsWith('_ad_links.sql'));
    expect(files).toHaveLength(1);
    expect(files[0]).toMatch(/^\d{14}_ad_links\.sql$/);
    expect(all[53]).toBe('20261208201504_owner_codes.sql');
    expect(all[54]).toBe(files[0]);
    expect(all).toHaveLength(55);
    const m55 = readFileSync(new URL(files[0], dir), 'utf8');
    expect(m55).not.toContain('\r');
    const header = m55.match(/^(?:--[^\n]*\n)+/)?.[0] ?? '';
    for (const token of ['Supabase CLI 2.120.0', 'migration new ad_links', 'supabase/sql/63-ad-links.sql', 'M01-M54'])
      expect(header, token).toContain(token);
    const source = readFileSync(new URL('../../supabase/sql/63-ad-links.sql', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
    const body = source.match(/\nbegin;\n\n([^]*?\n)\ncommit;\n$/)![1];
    expect(body).toBe("insert into private.signup_source_codes(code) values\n  ('yt-ad-01'),('google-search-01')\non conflict (code) do nothing;\n");
    expect(m55.slice(header.length)).toBe('\n' + body);
  });
});
