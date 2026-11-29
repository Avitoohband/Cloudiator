import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const sourceFile = new URL('../supabase/sql/49-crossovers.sql', import.meta.url);
const source = () => existsSync(sourceFile) ? readFileSync(sourceFile, 'utf8') : '';

function routine(name: string): string {
  const sql = source();
  const start = sql.search(new RegExp(`create (?:or replace )?function public\\.${name}\\(`));
  const finish = sql.indexOf('$$;', start);
  return start < 0 || finish < 0 ? '' : sql.slice(start, finish);
}

describe('Event skin checkout SQL contract', () => {
  it('adds a distinct timed product and keeps dormant event SKUs out of both legacy shop lists', () => {
    expect(source()).toMatch(/'skin:copper-lantern'\s*,\s*'event-skin'/);
    const shop = routine('supporter_shop_v2');
    expect(shop).toMatch(/from public\.payment_orders (\w+)[\s\S]+not private\.is_event_skin_sku\(\1\.sku\)/);
    expect(shop).toMatch(/from public\.paid_catalog (\w+)\s+where not private\.is_event_skin_sku\(\1\.sku\)/);
  });

  it('extends the legacy skin-slot validation to include the approved event skin', () => {
    expect(source()).toMatch(/check\s*\(look_skin in\s*\([^)]*'copper-lantern'/);
    expect(routine('set_looks')).toMatch(/c->>'skin' not in\s*\([^)]*'copper-lantern'/);
  });

  it('persists timed authorization during capture admission and consults it during settlement', () => {
    expect(routine('begin_payment_capture')).toMatch(/pg_advisory_xact_lock_shared[\s\S]+clock_timestamp\(\)[\s\S]+event_capture_authorized_at_ms/);
    expect(routine('apply_payment_outcome')).toMatch(/event_capture_authorized_at_ms/);
  });
});
