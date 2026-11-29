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
});
