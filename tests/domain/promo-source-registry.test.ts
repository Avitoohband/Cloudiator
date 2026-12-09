import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { PROMO_SOURCES } from '../../src/features/promo/source';
import { validSignupSourceCode } from '../../supabase/functions/_shared/domain/signup-source';

it('keeps the issued browser codes, the SQL45, SQL63 and SQL64 seeds and published placements in sync', () => {
  const doc = readFileSync(new URL('../../docs/operations/promo-sources.md', import.meta.url), 'utf8');
  const rows = [...doc.matchAll(/^\|[^|]+\|\s*`([^`]+)`\s*\|\s*\[[^\]]+\]\(([^)]+)\)\s*\|/gm)];
  const documented = rows.map(([, code, url]) => {
    expect(new URL(url).pathname).toBe(`/game/p/${code}/`);
    return code;
  });

  // SQL45 seeded the 1.9.4 placements; SQL63 (M55) adds the ad test's two codes; SQL64 (M56) the Meta and Google games ads.
  const seeded = ['45-pioneer.sql', '63-ad-links.sql', '64-welcome-gift.sql'].flatMap(file => {
    const sql = readFileSync(new URL(`../../supabase/sql/${file}`, import.meta.url), 'utf8');
    const seed = sql.match(/insert into private\.signup_source_codes\(code\) values\s+([\s\S]*?)\s+on conflict \(code\) do nothing;/i);
    expect(seed, file).not.toBeNull();
    return seed![1].trim().split(/\s*,\s*/).map(row => {
      const code = /^\('([^']+)'\)$/.exec(row)?.[1];
      expect(code, `${file} source row ${row}`).toBeDefined();
      return code;
    });
  });

  expect(documented.length).toBeGreaterThan(0);
  expect(new Set(documented).size).toBe(documented.length);
  expect(documented.every(validSignupSourceCode)).toBe(true);
  const expected = documented.sort();
  expect(seeded.sort()).toEqual(expected);
  expect([...PROMO_SOURCES].sort()).toEqual(expected);
});
