import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const sources = ['42-pve30.sql', '43-strategy.sql', '44-homes.sql'].map(file => ({
  file,
  functions: [...readFileSync(new URL('../supabase/sql/' + file, import.meta.url), 'utf8').matchAll(
    /^create or replace function ([\w.]+)\s*\([\s\S]+?\blanguage\s+\w+\b([^$]*?)\bas\s+\$\$([\s\S]*?)\$\$;/gim,
  )].map(([, name, options, body]) => ({
    name,
    volatility: options.match(/\b(immutable|stable|volatile)\b/i)?.[1].toLowerCase() ?? 'volatile',
    body,
  })),
}));

describe('PvE rollout SQL review', () => {
  it.each([
    ['private.pve30_apply_xp', 'stable'],
    ['private.pve30_dungeon_reward_valid', 'stable'],
    ['private.pve30_grant_valid', 'stable'],
    ['private.pve30_valid_loot', 'stable'],
    ['public.deep_read', 'volatile'],
  ])('declares %s %s', (name, volatility) => {
    const definitions = sources.flatMap(({ functions }) => functions.filter(routine => routine.name === name));
    expect(definitions.map(routine => routine.volatility)).toEqual([volatility]);
  });

  it.each(sources)('declares direct clock calls and table reads appropriately in $file', ({ functions }) => {
    expect(functions.length).toBeGreaterThan(0);
    for (const { name, volatility, body } of functions) {
      if (volatility === 'volatile') continue;
      // Inspect direct calls in these rollout sources. PostgreSQL lint checks indirect calls and expression volatility.
      const sql = body.replace(/--[^\r\n]*|\/\*[\s\S]*?\*\/|'(?:''|[^'])*'/g, ' ').replace(/\s+/g, ' ');
      expect(sql.match(/\b(?:clock_timestamp|timeofday|planning_now_ms|season_pass_now)\s*\(/i)?.[0], name).toBeUndefined();
      if (volatility === 'immutable') {
        expect(sql.match(/\b(?:(?<!distinct )from|join)\s+(?:public|private)\.\w+\b(?!\s*\()/i)?.[0], name).toBeUndefined();
        expect(sql.match(/\b(?:now|statement_timestamp|transaction_timestamp)\s*\(|\bcurrent_(?:date|time|timestamp)\b/i)?.[0], name).toBeUndefined();
      }
    }
  });

  it.each(sources.slice(0, 2))('extracts the schedule choice before deleting keys in $file', ({ functions }) => {
    const planning = functions.find(routine => routine.name === 'private.planning_command');
    expect(planning).toBeDefined();
    expect(planning!.body.match(/->\s*'choice'\s*-\s*array\s*\[/i)?.[0]).toBeUndefined();
  });
});
