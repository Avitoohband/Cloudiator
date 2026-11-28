import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const location = new URL('../supabase/sql/49-crossovers.sql', import.meta.url);
const source = existsSync(location) ? readFileSync(location, 'utf8') : '';

describe('SQL49 crossover source guard', () => {
  it('adds an isolated post-settlement evaluator without replacing the gameplay settlement', () => {
    expect(source).toMatch(/create trigger titles_on_crossover_activity[\s\S]*?old\.status is distinct from 'completed' and new\.status='completed'/i);
    expect(source).not.toMatch(/create (?:or replace )?function private\.settle_activity_core\(/i);
    expect(source).toMatch(/private\.settled_slots[\s\S]*?receipt_id\s*=\s*new\.receipt_id/i);
  });

  it('uses a service-only invoker RPC with an explicit actor, independent of public announcement visibility', () => {
    expect(source).toMatch(/function public\.crossovers_read\(actor_id uuid[\s\S]*?security invoker/i);
    expect(source).toMatch(/revoke all on function public\.crossovers_read\(uuid,bigint,uuid,uuid\) from public,anon,authenticated,service_role/i);
    expect(source).toMatch(/grant execute on function public\.crossovers_read\(uuid,bigint,uuid,uuid\) to service_role/i);
    expect(source).not.toMatch(/\bsecurity definer\b/i);
  });
});
