import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { RULES_V2 } from '@domain/rules-v2.ts';
import { RULES_V3 } from '@domain/rules-v3.ts';
import { StandingsView, type StandingsModel } from '@/features/arena/StandingsPanel';
import { seasonPrizeTable } from '@/features/seasons/season-text';
import { prizeRule } from '@/features/tournaments/tournament-text';
import { sceneOf } from '@/features/shell/scene-url';
import { tournamentLookupId, tournamentSlotOf, TOURNAMENT_BOUT_ID } from '@/lib/tournament-id';
import { leagueRules } from '@/features/arena/arena-text';
import { createFixtureGateway } from '@/lib/api/fixture-gateway';

describe('six-league client paths', () => {
  it('shows six season prizes and league filters for v3, and four for retained v2 seasons', () => {
    for (const rules of [RULES_V2, RULES_V3]) {
      const table = seasonPrizeTable(rules.version);
      if (!table.byLeague) throw new Error('Expected versioned league prizes');
      expect(table.rows).toHaveLength(rules.version === 'v3' ? 6 : 4);
      const model: StandingsModel = { league: 'gold', rows: [], nextCursor: null, seasonId: '0', archived: false,
        status: 'ready', ownerId: null, own: null, nowMs: 0, seasons: [{ seasonId: '0', startsAtMs: 0,
          endsAtMs: 2419200000, closedAtMs: null, rulesVersion: rules.version }] };
      const html = renderToStaticMarkup(createElement(StandingsView, { model, onLeague: () => {}, onMore: () => {}, onRetry: () => {} }));
      for (const name of ['Platinum', 'Diamond']) {
        expect(html.includes(`>${name}</button>`)).toBe(rules.version === 'v3');
        expect(prizeRule(rules).includes(`${name} 80`)).toBe(rules.version === 'v3');
      }
    }
  });

  it('opens tournament and replay URLs in Platinum and Diamond', () => {
    for (const league of ['platinum', 'diamond'] as const) {
      const id = tournamentLookupId(301, league), bout = `${id}:1:0`;
      expect(tournamentSlotOf(id)).toBe(301);
      expect(TOURNAMENT_BOUT_ID.test(bout)).toBe(true);
      expect(sceneOf(new URLSearchParams({ view: 'bout', tournament: id, bout }))).toMatchObject({ kind: 'bout', tournamentId: id, boutId: bout });
      const activity = '00000000-0000-4000-8000-000000000001';
      expect(sceneOf(new URLSearchParams({ view: 'replay', activity, league }))).toMatchObject({ kind: 'replay', league });
    }
  });

  it('explains all six thresholds and lets fixture reads query the new leagues', async () => {
    expect(leagueRules(RULES_V3)).toEqual([
      { league: 'bronze', range: 'below 25' }, { league: 'silver', range: '25–59' },
      { league: 'gold', range: '60–79' }, { league: 'platinum', range: '80–99' },
      { league: 'diamond', range: '100–119' }, { league: 'champion', range: '120 and above' },
    ]);
    const gateway = createFixtureGateway();
    for (const league of ['platinum', 'diamond'] as const) {
      expect((await gateway.standings!(league)).league).toBe(league);
      expect(await gateway.standingOf!(league, '00000000-0000-4000-8000-000000000001')).toBeNull();
    }
  });
});
