import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import test from 'node:test';

const path = new URL('../../supabase/sql/48-rotations.sql', import.meta.url);
const bodyOf = (source, name) => source.match(new RegExp(`create or replace function ${name}\\([^]*?\\bas \\$\\$([^]*?)\\$\\$;`, 'i'))?.[1] ?? '';

test('installs the owner RPCs and uses the same resolver for the preview and the frozen boundary', () => {
  assert.equal(existsSync(path), true, 'SQL48 rotations source is missing');
  const source = readFileSync(path, 'utf8');
  const body = name => bodyOf(source, name);
  assert.match(body('public.rotation_command'), /operation_receipts/);
  assert.match(body('public.schedule_rotations_read'), /private\.rotation_calendar_value\(/);
  assert.match(body('private.rotation_calendar_value'), /private\.resolve_schedule_slot\(/);
  assert.match(body('private.boundary_snapshot'), /private\.resolve_schedule_slot\(/);
  assert.match(body('public.advance_boundary'), /rotations_enabled/);
  assert.match(body('private.receipted_command_kinds'), /'save-rotation'/);
  assert.match(source, /revoke all on function[^;]*public\.schedule_rotations_read\(uuid\)[^;]*from public,\s*anon,\s*authenticated/i);
  assert.match(body('private.boundary_check_stamina'), /rest_reason=r\.rest_reason/);
  assert.match(body('private.cleanup_tick'), /schedule_day_overrides[^;]*limit 500/);
  assert.match(source, /-- BEGIN SQL48 RESTATEMENTS[\s\S]+-- END SQL48 RESTATEMENTS[\s\S]+commit;/);
});

test('freezes source separately from combat inputs and retains the current rules stamp, role and Battle plan', () => {
  const source = readFileSync(path, 'utf8');
  const snapshot = bodyOf(source, 'private.boundary_snapshot');
  assert.match(snapshot, /private\.activity_snapshots\(activity_id,snapshot,seed,rules_version,plan_origin\)/);
  assert.match(snapshot, /encode\(extensions\.gen_random_bytes\(32\),'hex'\),b\.rules_version,plan_origin\)/);
  for (const kept of ['frozen_health_potion', 'healthPotion', 'botArena', 'dungeonPartyLeader', 'deepWeekStartMs', 'pve_snapshot', 'dungeonTargetingVersion', 'targetPriority']) {
    assert.ok(snapshot.includes(kept), `SQL46 snapshot field or resolver ${kept} is missing`);
  }
  const advance = bodyOf(source, 'public.advance_boundary');
  assert.match(advance, /dungeon_targeting_version,pve_version,rotations_enabled/);
  assert.match(advance, /rotations_off_from_slot[^;]*on conflict do nothing/);
});

test('pins backend routines and adds only the three rotation kinds to SQL46 receipts', () => {
  const source = readFileSync(path, 'utf8');
  const older = readFileSync(new URL('../../supabase/sql/46-roles.sql', import.meta.url), 'utf8');
  const list = text => bodyOf(text, 'private.receipted_command_kinds').match(/'[a-z-]+'/g);
  const baseline = list(older);
  assert.ok(baseline?.length);
  assert.deepEqual(list(source), [...baseline, "'save-rotation'", "'set-day-override'", "'set-rotation-enabled'"].sort());
  const audit = readFileSync(new URL('../db/access-matrix.test.ts', import.meta.url), 'utf8');
  for (const name of ['private.rotation_choice_reason', 'private.rotation_entry_reason', 'private.rotation_plan_for_slot',
    'private.resolve_schedule_slot', 'private.rotation_calendar_value', 'public.schedule_rotations_read', 'public.rotation_command']) {
    assert.ok(audit.includes(`'function ${name}(`), `${name} is missing from the access audit pin`);
  }
});
