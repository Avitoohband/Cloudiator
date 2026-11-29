import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const directory = new URL('../supabase/sql/', import.meta.url);
const source = readdirSync(directory).filter(name => name.endsWith('.sql')).sort()
  .map(name => readFileSync(new URL(name, directory), 'utf8')).join('\n');

function effectiveDefinition(name: string) {
  const start = source.lastIndexOf(`create or replace function ${name}(`);
  if (start === -1) return '';
  return source.slice(start, source.indexOf('$$;', source.indexOf('as $$', start)) + 3);
}

describe('2.0 database security source guards', () => {
  it('blocks live activation when active PayPal grants or unresolved orders have test provenance', () => {
    const audit = effectiveDefinition('private.live_payment_provenance_violations');
    expect(audit).toMatch(/left join public\.payment_orders[\s\S]+e\.source\s*=\s*'paypal'[\s\S]+e\.status\s*=\s*'active'[\s\S]+o\.environment is distinct from 'live'/);
    expect(audit).toMatch(/o\.environment\s*<>\s*'live'[\s\S]+o\.status in \('created','open','capturing','pending','review'\)/);
    expect(effectiveDefinition('private.guard_live_payment_settings')).toMatch(/private\.live_payment_provenance_violations\(\)\s*<>\s*0[\s\S]+raise exception/);
    expect(source).toMatch(/create trigger guard_live_payment_settings before insert or update on public\.payment_settings/);
  });

  it('freezes independent cryptographic randomness when the raid run is first created', () => {
    const start = effectiveDefinition('private.raid_start_bookings');
    expect(start).toMatch(/insert into private\.raid_runs[\s\S]+values\([^;]+encode\(extensions\.gen_random_bytes\(32\),'hex'\),seats\)/);
    expect(start).not.toContain('extensions.digest');
  });

  it('requires 16 alphanumeric characters at custom issuance and preserves the digest grammar for redemption', () => {
    const issue = effectiveDefinition('private.create_coupon');
    expect(issue).toMatch(/provided_code is not null and char_length\(replace\(candidate,'-',''\)\)\s*<\s*16[\s\S]+raise exception/);
    expect(effectiveDefinition('private.coupon_code_digest')).toContain('^[A-Z0-9][A-Z0-9-]{2,30}[A-Z0-9]$');
  });

  it('caps coupon misses at twenty in the same game day as the action cap', () => {
    const redeem = effectiveDefinition('public.redeem_coupon');
    expect(redeem).toContain("language plpgsql volatile security invoker set search_path=''");
    expect(redeem).toMatch(/pg_advisory_xact_lock\(hashtextextended\(actor_id::text,0\)\)[\s\S]*today:=private\.planning_now_ms\(\)\/14400000/);
    expect(redeem).toMatch(/on conflict \(owner_id\) do update set game_day=excluded\.game_day[\s\S]*where f\.game_day<>excluded\.game_day or f\.failures<20/);
    expect(redeem).toMatch(/if not found then\s*return jsonb_build_object\('ok',false,'code','coupon-wrong-code-limit'\)/);
    expect(source).toContain('add constraint coupon_failures_failures_check check (failures between 1 and 20)');
  });

  it('checks a valid coupon even at the miss cap, and charges a same-account repeat', () => {
    const redeem = effectiveDefinition('public.redeem_coupon');
    expect(redeem).toMatch(/where c\.code_digest=digest for update;[\s\S]*coupon\.expires_at_ms<=now_ms[\s\S]*private\.coupon_redemptions[\s\S]*wrong_code:='redeemed';[\s\S]*if wrong_code is not null then[\s\S]*insert into private\.coupon_failures[\s\S]*return jsonb_build_object\('ok',false,'code',wrong_code\);\s*end if;[\s\S]*set redemptions=c\.redemptions\+1/);
    expect(redeem).not.toContain('failures_today');
  });
});
