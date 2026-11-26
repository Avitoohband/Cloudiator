import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const file = new URL('../supabase/sql/46-roles.sql', import.meta.url);
const source = existsSync(file) ? readFileSync(file, 'utf8') : '';
const routines = source.split(/^create or replace function /im).slice(1);

describe('PvE roles offline SQL review', () => {
  it('keeps role command and read bodies in complete, invoker-only statements', () => {
    const endpoints = routines.filter(routine => /^public\.pve_roles_(command|read)\(/.test(routine));
    expect(endpoints.map(routine => routine.split('(')[0]).sort()).toEqual(['public.pve_roles_command', 'public.pve_roles_read']);
    for (const routine of routines) {
      const [header, , tail, extra] = routine.split('$$');
      const name = header.split('(')[0];
      expect(header, name).toMatch(/security invoker set search_path\s*=\s*''\s+as\s*$/i);
      expect(tail, name).toMatch(/^\s*;/);
      expect(extra, name).toBeUndefined();
    }
  });

  it('keeps historical replay definitions separate from rollout DDL and access grants', () => {
    const restatements = source.match(/-- BEGIN SQL46 RESTATEMENTS\r?\n([\s\S]+?)-- END SQL46 RESTATEMENTS/)?.[1] ?? '';
    for (const routine of ['public.advance_boundary', 'private.boundary_snapshot', 'private.prepare_activity_jobs',
      'private.accept_dungeon_result', 'private.accept_job_result', 'private.settle_activity_core', 'private.receipted_command_kinds']) {
      expect(restatements, routine).toContain(`function ${routine}(`);
    }
    expect(restatements).not.toMatch(/^\s*(?:alter table|create table|drop trigger|grant|insert into private\.rules_versions)\b/im);
  });
});
