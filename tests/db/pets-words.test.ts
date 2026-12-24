import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import type { Sql, TransactionSql } from 'postgres';
import { sql } from '../fixtures/db.ts';
import { resetWorld, fighter } from '../fixtures/boundary.ts';
import { markClass, markRanges, parseMarkClass, sqlMarkClass } from '../fixtures/mark-ranges.ts';
import { isShopPetSku, petLineOf, petNameOf, STACKED_MARKS } from '../../supabase/functions/_shared/domain/pets.ts';

// Patch 2.0.8, SQL75 (supabase/sql/75-pet-words.sql, migration M65; plan docs/superpowers/plans/2026-12-24-2-0-8-her-armor.md,
// Task 8): four or more marks (Unicode category M) in a row are refused in a pet line, in SQL as in the domain (petLineOf), so a
// letter with 59 marks stacked on it no longer towers over the camp; one to three stay (Hebrew niqqud, Thai, Devanagari). The pet
// name rule and the shop pets are each stated once in SQL (private.valid_pet_name, private.is_pet_shop_sku), and their callers use
// them. A guard stops M65 if a saved line already breaks the new rule.
beforeEach(async () => { await resetWorld(299); });
afterAll(() => sql.end());

type Q = Sql | TransactionSql;
const ROLLBACK = new Error('rollback-only');
/** Runs `run` in a transaction that always rolls back. */
async function rollback(run: (tx: TransactionSql) => Promise<void>) {
  await sql.begin(async tx => { await run(tx); throw ROLLBACK; }).catch(error => { if (error !== ROLLBACK) throw error; });
}
const source = readFileSync(new URL('../../supabase/sql/75-pet-words.sql', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const invalid = { ok: false, code: 'invalid' };
/** A look granted as a player gets one: a code the owner made, redeemed through public.redeem_coupon (as tests/db/pets.test.ts). */
async function grant(q: Q, owner: { id: string }, sku: string) {
  const code = 'WORDS-' + randomBytes(10).toString('hex').toUpperCase();
  await q`select coupon_id from private.create_coupon(${code},${sku},1,
    floor(extract(epoch from clock_timestamp())*1000)::bigint+3600000,'Pet words test code')`;
  const operationId = randomUUID();
  const [{ result }] = await q`select public.redeem_coupon(${owner.id}::uuid,${operationId}::uuid,
    ${q.json({ command: { kind: 'redeem-coupon', operationId, code } } as never)}) as result`;
  expect(result, sku).toMatchObject({ ok: true, value: { sku } });
}
/** public.set_pet with the backend's argument shape, for the camp dog. */
async function setLines(q: Q, owner: { id: string }, lines: unknown, name: string | null = null) {
  const operationId = randomUUID();
  const command = { kind: 'set-pet', operationId, pet: 'camp-dog', name, lines, coat: null, stays: false };
  const [row] = await q`select public.set_pet(${owner.id}::uuid,${operationId}::uuid,${q.json({ command } as never)}) as result`;
  return row.result;
}
// שָּׁלוֹם (shin with qamats, dagesh and the shin dot: three marks), ที่นี่ and क्षत्रिय.
const SHALOM = '\u05e9\u05b8\u05bc\u05c1\u05dc\u05d5\u05b9\u05dd', THAI = '\u0e17\u0e35\u0e48\u0e19\u0e35\u0e48';
const DEVANAGARI = '\u0915\u094d\u0937\u0924\u094d\u0930\u093f\u092f';
const STACKED = 'a\u0301\u0301\u0301\u0301';

describe('stacked marks in pet lines (SQL75)', () => {
  it('set-pet answers invalid for a line with four marks in a row and saves niqqud, Thai and Devanagari', () => rollback(async tx => {
    const owner = await fighter();
    await grant(tx, owner, 'camp-dog');
    for (const lines of [[STACKED], ['Woof!', STACKED], ['a\u0301\u05b8\u0e48\u093f']]) {
      expect(await setLines(tx, owner, lines), JSON.stringify(lines)).toEqual(invalid);
    }
    expect(await tx`select count(*)::int as n from public.pet_words where gladiator_id=${owner.gid}`).toEqual([{ n: 0 }]);
    const kept = [SHALOM, THAI, DEVANAGARI];
    expect(await setLines(tx, owner, kept)).toMatchObject({ ok: true, value: { lines: kept } });
    expect(await tx`select lines from public.pet_words where gladiator_id=${owner.gid}`).toEqual([{ lines: kept }]);
    expect(await setLines(tx, owner, ['a\u0301\u0301\u0301'])).toMatchObject({ ok: true, value: { lines: ['a\u0301\u0301\u0301'] } });
    // The CHECK holds the rule too, for any writer.
    await expect(tx.savepoint(sp => sp`update public.pet_words set lines=${sp.json([STACKED] as never)} where gladiator_id=${owner.gid}`))
      .rejects.toMatchObject({ code: '23514', constraint_name: 'pet_words_lines_check' });
    expect(await tx`select private.valid_pet_lines(${tx.json([STACKED] as never)}) as stacked,
      private.valid_pet_lines(${tx.json(kept as never)}) as kept`).toEqual([{ stacked: false, kept: true }]);
  }));

  it('private.stacked_marks agrees with the domain on every case and on each range\'s first and last code point', async () => {
    // The installed class is the source's, and both equal \p{M} under the Node in use.
    const [{ body }] = await sql`select p.prosrc as body from pg_proc p where p.oid='private.stacked_marks(text)'::regprocedure`;
    const installed = sqlMarkClass(body);
    expect(installed).toBe(sqlMarkClass(source));
    expect(installed).toBe(markClass(markRanges()));
    const cases = [STACKED, 'a\u0301\u0301\u0301', SHALOM, THAI, DEVANAGARI, `${SHALOM} ${THAI} ${DEVANAGARI}`, 'a\u0301\u05b8\u0e48\u093f',
      'Mrrow 😺', '❤\ufe0f', '1\ufe0f\u20e3', '👨\u200d👩', 'plain words', ''];
    // Each range's first and last code point, and its neighbours outside it: four in a row, three in a row, and four alone.
    for (const [first, last] of parseMarkClass(installed)) {
      for (const cp of new Set([first, last, first - 1, last + 1])) {
        const ch = String.fromCodePoint(cp);
        cases.push('x' + ch.repeat(4), 'x' + ch.repeat(3), ch.repeat(4));
      }
    }
    const rows = await sql`select private.stacked_marks(s) as stacked from unnest(${sql.array(cases)}::text[]) with ordinality u(s,n) order by n`;
    expect(rows.map(row => row.stacked)).toEqual(cases.map(text => STACKED_MARKS.test(text)));
    expect(rows.filter(row => row.stacked).length).toBeGreaterThan(600);
    // A line is kept by SQL exactly when the domain keeps it.
    const lines = cases.filter(text => text !== '');
    const kept = await sql`select private.valid_pet_lines(jsonb_build_array(s)) as kept from unnest(${sql.array(lines)}::text[]) with ordinality u(s,n)
      order by n`;
    expect(kept.map(row => row.kept)).toEqual(lines.map(text => petLineOf(text) === text));
  });

  it('the guard stops M65 when a saved line already has four marks in a row (in a rolled-back transaction)', async () => {
    const owner = await fighter();
    const guard = source.match(/\n(do \$\$\n[^]*?raise exception 'pet lines with stacked marks exist';[^]*?\nend \$\$;)\n/)?.[1];
    expect(guard).toBeDefined();
    await rollback(async tx => {
      await tx.unsafe(guard!);
      // The line CHECK set aside first (a write leaves the deferred projection trigger pending, and ALTER TABLE then refuses), as
      // before M65, when the CHECK did not have the rule.
      await tx`alter table public.pet_words drop constraint pet_words_lines_check`;
      await tx`insert into public.pet_words(gladiator_id,pet,name,lines,coat,updated_at_ms)
        values(${owner.gid},'camp-dog',null,${tx.json(['a\u0301\u0301\u0301', SHALOM] as never)},null,0)`;
      // Lines within the rule pass.
      await tx.unsafe(guard!);
      // A row saved before the rule stops it.
      await tx`update public.pet_words set lines=${tx.json(['Woof!', STACKED] as never)} where gladiator_id=${owner.gid}`;
      await expect(tx.savepoint(sp => sp.unsafe(guard!))).rejects.toMatchObject({ message: 'pet lines with stacked marks exist' });
    });
    expect(await sql`select count(*)::int as n from pg_constraint where conname='pet_words_lines_check'`).toEqual([{ n: 1 }]);
  });
});

describe('one SQL helper each for the pet name and the shop pets (SQL75)', () => {
  it('valid_pet_name and is_pet_shop_sku answer like the inline checks they replace', async () => {
    const names = ['Mochi', 'Bo', 'Bob', 'Mo  chi', 'A'.repeat(20), 'A'.repeat(21), 'Mo😺', 'Möchi', ' Mochi', 'Mochi ', 'Mo-chi_2', '-Mo-',
      '_a_', 'a b', 'a  ', 'Mo\u00a0chi', 'Mo\tchi', 'שלום', '', 'abc\n', 'ABC', '123'];
    const named = await sql`select private.valid_pet_name(n) as helper,
      n collate "C" ~ '^[A-Za-z0-9_-][A-Za-z0-9 _-]{1,18}[A-Za-z0-9_-]$' as inline
      from unnest(${sql.array(names)}::text[]) with ordinality u(n,i) order by i`;
    expect(named.map(row => row.helper)).toEqual(named.map(row => row.inline));
    expect(named.map(row => row.helper)).toEqual(names.map(name => petNameOf(name) === name));
    const skus = ['winged-cat', 'tabby-cat', 'owl', 'camp-dog', 'ember-hound', 'christmas-deer', 'Owl', 'owl ', 'coat:owl:snowy', '',
      'skin:ashroad-ronin', 'bag-slots'];
    const sold = await sql`select private.is_pet_shop_sku(s) as helper, s in ('winged-cat','tabby-cat','owl') as inline
      from unnest(${sql.array(skus)}::text[]) with ordinality u(s,i) order by i`;
    expect(sold.map(row => row.helper)).toEqual(sold.map(row => row.inline));
    expect(sold.map(row => row.helper)).toEqual(skus.map(sku => isShopPetSku(sku)));
    expect(await sql`select private.valid_pet_name(null) as name, private.is_pet_shop_sku(null) as sku`).toEqual([{ name: null, sku: null }]);
  });

  it('the name CHECK, set-pet, the price-list CHECKs, the refund trigger and the shop reads call them, and name the rules nowhere else', async () => {
    const checks = await sql`select conname, pg_get_constraintdef(oid) as definition from pg_constraint
      where conname in ('pet_words_name_check','entitlement_products_check','paid_catalog_product_check') order by conname`;
    expect(checks.map(row => row.conname)).toEqual(['entitlement_products_check', 'paid_catalog_product_check', 'pet_words_name_check']);
    const [entitlements, catalog, name] = checks.map(row => row.definition as string);
    expect(name).toBe('CHECK (((name IS NULL) OR private.valid_pet_name(name)))');
    expect(entitlements).toContain("WHEN 'shop-pet'::text THEN private.is_pet_shop_sku(sku)");
    expect(catalog).toContain('(private.is_pet_shop_sku(sku) AND (amount_minor = 399)');
    for (const definition of [entitlements, catalog]) expect(definition).not.toMatch(/'winged-cat'|'tabby-cat'|'owl'/);
    const [{ trigger }] = await sql`select pg_get_triggerdef(t.oid) as trigger from pg_trigger t
      where t.tgrelid='public.entitlements'::regclass and t.tgname='clear_revoked_pet'`;
    expect(trigger).toBe('CREATE TRIGGER clear_revoked_pet AFTER UPDATE OF status ON public.entitlements FOR EACH ROW '
      + "WHEN (((old.status = 'active'::text) AND (new.status = 'revoked'::text) AND (private.is_pet_shop_sku(new.sku) "
      + "OR starts_with(new.sku, 'coat:'::text)))) EXECUTE FUNCTION private.clear_revoked_pet()");
    const bodies = Object.fromEntries((await sql`select p.oid::regprocedure::text as fn, p.prosrc as body from pg_proc p
      where p.oid in ('public.set_pet(uuid,uuid,jsonb)'::regprocedure, 'public.supporter_shop_v2(uuid)'::regprocedure,
        'public.supporter_shop_v3(uuid)'::regprocedure)`).map(row => [row.fn, row.body as string]));
    expect(bodies['set_pet(uuid,uuid,jsonb)']).toContain("(jsonb_typeof(c->'name')='string' and not private.valid_pet_name(c->>'name'))");
    expect(bodies['set_pet(uuid,uuid,jsonb)']).not.toContain('A-Za-z0-9');
    for (const fn of ['supporter_shop_v2(uuid)', 'supporter_shop_v3(uuid)']) {
      expect(bodies[fn].match(/private\.is_pet_shop_sku\([ok]\.sku\)/g), fn).toHaveLength(2);
      expect(bodies[fn], fn).not.toMatch(/'winged-cat'|'tabby-cat'|'owl'/);
    }
  });
});

describe('M65', () => {
  it('ships M65 generated by db pull and completed verbatim from 75-pet-words.sql, its guard and replay block included, then the reload', () => {
    // Would catch: a migration that drifts from the tested source (or names another), loses an ACL, the guard (a DO block the diff
    // cannot see), the replay block, puts a CHECK before the function it calls or the guard after the restated line rule, adds any
    // other statement, or loses its place after M64.
    const dir = new URL('../../supabase/migrations/', import.meta.url);
    const all = readdirSync(dir).filter(file => file.endsWith('.sql')).sort();
    const files = all.filter(file => file.endsWith('_pet_words.sql'));
    expect(files).toHaveLength(1);
    expect(files[0]).toMatch(/^\d{14}_pet_words\.sql$/);
    expect(all[63]).toBe('20261223115039_pets_fox.sql');
    expect(all[64]).toBe(files[0]);
    const m65 = readFileSync(new URL(files[0], dir), 'utf8');
    expect(m65).not.toContain('\r');
    const header = m65.match(/^(?:--[^\n]*\n)+/)?.[0] ?? '';
    for (const token of ['Supabase CLI 2.120.0', 'db pull pet_words --local --schema public,private --diff-engine pg-delta --yes',
      'supabase/sql/75-pet-words.sql', `SHA-256 ${createHash('sha256').update(source).digest('hex')}`, 'M01-M64'])
      expect(header, token).toContain(token);
    const sections = source.match(/\nbegin;\n\n(-- 1\. The pet name rule, once[^]*?\n)\nnotify pgrst, 'reload schema';\ncommit;\n$/)![1];
    for (const token of ['-- BEGIN SQL75 RESTATEMENTS\n', '-- END SQL75 RESTATEMENTS\n', "raise exception 'pet lines with stacked marks exist';",
      'grant execute on function private.valid_pet_name(text) to service_role;', 'grant execute on function private.is_pet_shop_sku(text) to service_role;',
      'grant execute on function private.stacked_marks(text) to service_role;',
      'add constraint pet_words_name_check check (name is null or private.valid_pet_name(name));',
      'create trigger clear_revoked_pet after update of status on public.entitlements\n',
      'revoke all on function private.give_title(uuid,text) from public,anon,authenticated,service_role;',
      '{"id":"camp-advisor","measure":"award","threshold":1,"tier":null},']) expect(sections, token).toContain(token);
    const at = (token: string) => { const i = sections.indexOf(token); expect(i, token).toBeGreaterThanOrEqual(0); return i; };
    // Each CHECK, the trigger and each caller after the helper it calls; the guard after the rule it reads and before the line rule.
    for (const [first, then] of [
      ['create or replace function private.valid_pet_name(', 'add constraint pet_words_name_check'],
      ['create or replace function private.valid_pet_name(', 'create or replace function public.set_pet('],
      ['create or replace function private.is_pet_shop_sku(', 'add constraint entitlement_products_check'],
      ['create or replace function private.is_pet_shop_sku(', 'add constraint paid_catalog_product_check'],
      ['create or replace function private.is_pet_shop_sku(', 'create trigger clear_revoked_pet'],
      ['create or replace function private.is_pet_shop_sku(', 'create or replace function public.supporter_shop_v3('],
      ['create or replace function private.is_pet_shop_sku(', 'create or replace function public.supporter_shop_v2('],
      ['create or replace function private.stacked_marks(', "raise exception 'pet lines with stacked marks exist';"],
      ["raise exception 'pet lines with stacked marks exist';", 'create or replace function private.valid_pet_lines('],
    ]) expect(at(first), `${first} before ${then}`).toBeLessThan(at(then));
    expect(m65).not.toMatch(/drop view|drop function|drop table/i);
    expect(m65.slice(header.length)).toBe("\nSET local check_function_bodies = off;\n\n"
      + "-- Completion 2: 75-pet-words.sql's sections, verbatim, its guard included.\n" + sections
      + "\n-- Completion 3.\nnotify pgrst, 'reload schema';\n");
  });
});
