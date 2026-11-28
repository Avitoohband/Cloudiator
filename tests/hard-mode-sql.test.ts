import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const source = () => readFileSync(new URL('../supabase/sql/51-hard-mode.sql', import.meta.url), 'utf8');

describe('Hard mode SQL deployment contract', () => {
  it('freezes Hard on the authoritative Deep booking and dungeon assignment', () => {
    const sql = source();
    expect(sql).toMatch(/alter table private\.deep_bookings[\s\S]*?add column if not exists difficulty text/);
    expect(sql).toContain("snapshot->'hardModeEligible' is distinct from 'true'::jsonb");
    expect(sql).toContain("result->'difficulty' is distinct from frozen_input->'difficulty'");
    expect(sql).toContain("frozen.snapshot->'choice'->'difficulty' is distinct from frozen_input->'difficulty'");
    expect(sql).toContain("run->'difficulty' is distinct from j.input->'difficulty'");
  });

  it('derives one owner-wide claim from the scheduled UTC week and records even equal loot', () => {
    const sql = source();
    expect(sql).toContain('primary key (owner_id,week_start_ms)');
    expect(sql).toContain('private.pve30_week_start(a.slot_index)');
    expect(sql).toMatch(/applied:=private\.apply_inventory_plan[\s\S]*?if applied is null then return null; end if;[\s\S]*?insert into private\.hard_mode_dungeon_claims/);
    expect(sql).toMatch(/alter table private\.hard_mode_dungeon_claims enable row level security/);
    expect(sql).toContain('private.hard_mode_dungeon_rewards(g.owner_id,a.slot_index,member_outcome)');
  });

  it('retains rotations, cosmetics and raids while bringing their shared SQL forward', () => {
    const sql = source();
    expect(sql).toContain('private.schedule_rotations');
    expect(sql).toContain('private.cosmetic_events');
    expect(sql).toContain('private.raid_bookings');
    expect(sql).toContain('private.raid_slot_conflict');
    expect(sql).toContain('private.raid_settlement_input');
    expect(sql).toContain(`select private.raid_settlement_input(a.id)->'rewards','"v4"'::jsonb`);
    expect(sql).toContain('private.hard_mode_read');
  });

  it('keeps Deep difficulty through the settlement whitelist and shows actual published Hard departures', () => {
    const sql = source();
    expect(sql).toMatch(/function private\.safe_settlement\([\s\S]*?private\.hard_mode_field\(value->'deep'->>'difficulty'\)/);
    expect(sql).toMatch(/function private\.project_character\([\s\S]*?if not idle and a\.resolved_kind in \('deep','dungeon'\) then\s+actor:=actor\|\|private\.hard_mode_field\(a\.requested->>'difficulty'\)/);
  });

  it('requires an alternative for full Hard wins and checks retained full reward eligibility', () => {
    const sql = source();
    expect(sql).toContain('if better is null then return false; end if;');
    expect(sql).toContain(`level_limit:=case run.dungeon_id when 'wolf-den' then 8 when 'raider-stronghold' then 12 end;`);
    expect(sql).toContain(`outcome->'overLevel' is distinct from to_jsonb(coalesce(member_level>level_limit,false))`);
  });
});
