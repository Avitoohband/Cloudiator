import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const read = file => readFileSync(new URL(file, import.meta.url), 'utf8');
const source = file => read(`../../supabase/sql/${file}`);

function definition(sql, type, name) {
  const prefix = `create or replace ${type} ${name}`;
  const start = sql.indexOf(prefix);
  assert.notEqual(start, -1, `${prefix} is missing`);
  const next = sql.indexOf('create or replace ', start + prefix.length);
  return sql.slice(start, next === -1 ? undefined : next);
}

test('SQL50 carries over SQL48 rotation scheduling, stamina, receipts and owner state', () => {
  const raids = source('50-raids.sql');
  const rotations = source('48-rotations.sql');
  const advance = definition(raids, 'function', 'public.advance_boundary(');
  assert.match(advance, /rotations_enabled[^;]*raid_recipe_version|raid_recipe_version[^;]*rotations_enabled/);
  assert.match(advance, /rotations_from_slot/);
  assert.match(advance, /rotations_off_from_slot/);
  assert.match(advance, /raids_from_slot/);

  const snapshot = definition(raids, 'function', 'private.boundary_snapshot(');
  assert.match(snapshot, /private\.resolve_schedule_slot\(/);
  assert.match(snapshot, /snapshot,seed,rules_version,plan_origin/);
  for (const field of ['deepBookingId', 'dungeonPartyLeader', 'pve_snapshot', 'targetPriority', 'healthPotion']) {
    assert.ok(snapshot.includes(field), `missing frozen field ${field}`);
  }
  const stamina = definition(raids, 'function', 'private.boundary_check_stamina(');
  assert.match(stamina, /rest_reason=r\.rest_reason/);
  assert.match(stamina, /private\.raid_ready/);
  assert.match(stamina, /private\.raid_continuing/);
  const owner = definition(raids, 'view', 'public.owner_state ');
  for (const field of ['rotationVersion', 'restReason', 'deepRested', 'healthPotionsSetAside', 'progressionCapAdjustment', 'currentActivity', 'raid']) {
    assert.ok(owner.includes(field), `missing owner state field ${field}`);
  }

  const kinds = sql => definition(sql, 'function', 'private.receipted_command_kinds(')
    .split('$$')[1].match(/'[a-z-]+'/g);
  assert.deepEqual(kinds(raids), [...kinds(rotations), "'accept-quest'", "'cancel-raid'", "'finish-quest'", "'plan-solo-raid'"].sort());
});

test('SQL50 resolves dated raids in the shared calendar and replays before Hard mode and clock volatility', () => {
  const raids = source('50-raids.sql');
  const slot = definition(raids, 'function', 'private.resolve_schedule_slot(');
  for (const token of ['schedule_day_overrides', 'rotation_plan_for_slot', 'dungeon_part', 'deep_bookings', 'raid']) {
    assert.ok(slot.includes(token), `missing a schedule source matching ${token}`);
  }
  const calendar = definition(raids, 'function', 'private.rotation_calendar_value(');
  assert.match(calendar, /private\.resolve_schedule_slot\(/);
  assert.match(calendar, /'raid'/);
  assert.match(definition(raids, 'function', 'public.rotation_command('), /'raid'/);
  const restatements = raids.match(/-- BEGIN SQL50 RESTATEMENTS([\s\S]+?)-- END SQL50 RESTATEMENTS[\s\S]+commit;/);
  assert.ok(restatements, 'missing SQL50 replay block');
  assert.match(restatements[1], /add constraint activities_resolved_kind_check[^;]+'raid'/);
  assert.match(restatements[1], /create or replace function private\.title_measures\([\s\S]+?"prince-tavin-rescued":0/);
  const economy = read('../db/economy.test.ts');
  assert.match(economy, /\[46, 'roles'\],\s*\[48, 'rotations'\],\s*\[49, 'crossovers'\],\s*\[50, 'raids'\],\s*\[51, 'hard-mode'\],\s*\[52, 'clock-volatility'\],\s*'pve30-weapon-retune\.sql',\s*\[53, 'security-2'\],\s*\[54, 'quality-title'\],\s*\[55, 'pve30-in-flight'\]\]/);
});
