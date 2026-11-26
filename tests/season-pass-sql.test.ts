import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const source = readFileSync(new URL('../supabase/sql/40-season-pass.sql', import.meta.url), 'utf8');
const runtimeCases = readFileSync(new URL('./db/season-pass.test.ts', import.meta.url), 'utf8');
const accessMatrix = readFileSync(new URL('./db/access-matrix.test.ts', import.meta.url), 'utf8');

function routine(name: string): string {
  const start = source.indexOf(`function public.${name}(`);
  const finish = source.indexOf('end $$;', start);
  return start < 0 || finish < 0 ? '' : source.slice(start, finish);
}

describe('Season pass offline SQL review', () => {
  it('keeps the season state volatility pin in sync with the SQL40 declaration', () => {
    const declaration = /\blanguage plpgsql (immutable|stable|volatile)\b/i.exec(routine('season_pass_state'))?.[1];
    const pin = /\['public\.season_pass_state\(uuid\)', '([isv])', true\]/.exec(accessMatrix)?.[1];
    expect(declaration).toBeDefined();
    expect(pin).toBe(declaration?.[0].toLowerCase());
  });

  it('contains a seasonal price guard before resuming, attaching, or initiating a capture', () => {
    const reserve = routine('reserve_payment_order');
    expect(reserve).toMatch(/o\.status in \('created','open'\)[\s\S]+seasonal and \(o\.amount_minor,o\.currency\) is distinct from \(c\.amount_minor,c\.currency\)/);
    expect(routine('attach_payment_order')).toMatch(/o\.status in \('created','open'\)[\s\S]+catalog_row\.amount_minor=o\.amount_minor[\s\S]+return jsonb_build_object\('ok',false,'code','conflict'\)/);
    expect(routine('begin_payment_capture')).toMatch(/o\.status='open'[\s\S]+not exists\([\s\S]+catalog_row\.amount_minor=o\.amount_minor[\s\S]+return jsonb_build_object\('status','cancelled'\)/);
    expect(reserve).toMatch(/'approvalUrl',case when not seasonal or x\.status='open' then p\.approval_url end/);
  });

  it('keeps fresh denied purchase and earned reward attempts in the runtime cutoff cases', () => {
    const beforeStart = runtimeCases.split('await clock(q, 0, -1);')[1]?.split('await clock(q, 0);')[0];
    expect(beforeStart).toContain('expect(await reserve(q, owner.id)).toEqual(invalid)');
    const afterGrace = runtimeCases.split("it('refuses a fresh earned reward after grace")[1]?.split("\n  it('")[0];
    expect(afterGrace).toMatch(/earnDays\(q, owner, seasonId, 21\)[\s\S]+clock\(q, 35\)[\s\S]+command\(q, owner\.id, fresh\)\)\.toEqual\(invalid\)/);
  });
});
