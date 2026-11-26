// Revealed expedition timelines for the fixture preview. They are JSON files produced by the real Task 3
// engine and the Task 9 stage sequence (see tests/domain/expedition-fixtures.test.ts); this module only
// reads them, so the browser never runs combat. Each timeline holds every stage of its run: the fixture
// gateway has no clock, and the expedition view shows only the stages revealed by its display time.
import type { RevealedTimeline } from '../../supabase/functions/_shared/contracts/events.ts';
import woodland from './expeditions/woodland.json' with { type: 'json' };
import outpost from './expeditions/outpost.json' with { type: 'json' };
import mountain from './expeditions/mountain.json' with { type: 'json' };
import delayed from './expeditions/delayed.json' with { type: 'json' };
import expired from './expeditions/expired.json' with { type: 'json' };
import spectator from './expeditions/spectator.json' with { type: 'json' };
import tiebreak from './expeditions/tiebreak.json' with { type: 'json' };
import laststand from './expeditions/laststand.json' with { type: 'json' };
import { EXPEDITION_FIXTURES, type ExpeditionFixtureKey } from './expedition-ids.ts';

export { EXPEDITION_FIXTURES };

const timeline = (json: unknown) => json as RevealedTimeline;
export const EXPEDITION_FIXTURE_TIMELINES: Record<ExpeditionFixtureKey, RevealedTimeline> = {
  woodland: timeline(woodland), outpost: timeline(outpost), mountain: timeline(mountain), delayed: timeline(delayed),
  expired: timeline(expired), spectator: timeline(spectator), tiebreak: timeline(tiebreak), laststand: timeline(laststand),
};

/** Timelines by activity id, as gateway.timeline(id) returns them. */
export const EXPEDITION_TIMELINES: Record<string, RevealedTimeline> = Object.fromEntries(
  (Object.keys(EXPEDITION_FIXTURES) as ExpeditionFixtureKey[]).map(key => [EXPEDITION_FIXTURES[key].activityId, EXPEDITION_FIXTURE_TIMELINES[key]]));

/** Sample expeditions listed on the fixture game page. */
export const EXPEDITION_SAMPLES: { activityId: string; label: string }[] = Object.values(EXPEDITION_FIXTURES).map(({ activityId, label }) => ({ activityId, label }));
