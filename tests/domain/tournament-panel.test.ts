import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/features/shell/menu-prefs', () => ({ useMenuPrefs: () => [{ lists: 'pages' }, () => {}] }));
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { TournamentView } from '@contracts/reads';
import { TOURNAMENT_PREPARE_GRACE_MS, latestTournament, renderTournament, tournamentPreparing, withoutTournamentLogs } from '@/game/tournament-stage';
import { createDisplayClock } from '@/game/display-clock';
import {
  RegistrationView, TournamentBracketView, TournamentCardNotice, TournamentNotice, TournamentPanel, TournamentScheduleView, readTournamentCard,
  type BracketModel, type RegistrationModel,
} from '@/features/tournaments/TournamentPanel';
import {
  creditedText, cutoffUtc, dateButtonText, entryRules, entryStamina, keptUntilText, prizeRule, registrationNote, roundNote, statusDetail, timeWithUtc, tournamentTimeText, viewerText,
} from '@/features/tournaments/tournament-text';
import { CATALOG_V1 } from '@domain/catalog-v1';
import { makeFighter } from '@domain/combat';
import { RULES_V1 } from '@domain/rules-v1';
import { RULES_V2 } from '@domain/rules-v2';
import { buildBracket, readyBouts, recordBout, runBout, tournamentOutcomes } from '@domain/tournament';
import type { BuildSnapshot } from '@domain/types';
import { BattleReplay } from '@/features/arena/BattleReplay';
import { titleLookupOf, type TitleLookup } from '@/features/titles/title-text';
import { ARENA_GLADIATORS } from '../fixtures/arena-ids';
import { pinDeviceClock } from '../fixtures/clock';
import { itemFixture, ownerFixture, worldFixture } from '../fixtures/domain';
import { ownerTimeline, projectTournament } from '../fixtures/tournament-build';
import {
  TOURNAMENT_OWNER_TIMELINES, TOURNAMENT_SAMPLE_KEYS, TOURNAMENT_SAMPLES, TOURNAMENT_VIEWS, TOURNAMENTS, tournamentActivityId, tournamentAsOf, tournamentId,
  tournamentSlotIndex, type TournamentKey,
} from '../fixtures/tournaments';

const MIN = 60_000;
const noop = () => {};
const text = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/&#x27;/g, '\'').replace(/&amp;/g, '&').replace(/\s+/g, ' ');
const count = (haystack: string, needle: string) => haystack.split(needle).length - 1;
const ASTER = ARENA_GLADIATORS.aster.id;

// Patch A, item 7: every time of day follows the clock setting. The device's setting is pinned to 24-hour (the form these tests
// were written in) unless a case says otherwise.
beforeEach(() => { pinDeviceClock('24'); });
afterEach(() => { vi.restoreAllMocks(); });

function bracket(key: TournamentKey, minute: number, overrides: Partial<BracketModel> = {}, view: TournamentView = TOURNAMENT_VIEWS[key]): string {
  const state = renderTournament(view, TOURNAMENTS[key].startsAtMs + minute * MIN, { viewerId: ASTER });
  const model: BracketModel = { state, round: state.currentRound, viewerId: ASTER, timeZone: 'UTC', ...overrides };
  return renderToStaticMarkup(createElement(TournamentBracketView, { model, onRound: noop, onWatch: noop }));
}
/** The registration's entry rules, as its list shows them. */
const rulesOf = (html: string) => [...html.matchAll(/<li>([^<]*)<\/li>/g)].map(m => m[1].replace(/&#x27;/g, '\'').replace(/&amp;/g, '&'));
const V1_PRIZES = 'Gold prizes for 1st · 2nd · semifinal: 100 · 60 · 30 in every league. Renown: 50, 30, 15, and 5 for the others, plus 10 a won bout and 2 a lost one.';
const V2_PRIZES = 'Gold prizes by league, for 1st · 2nd · semifinal: Bronze 40 · 24 · 12, Silver 60 · 36 · 18, Gold 80 · 48 · 24, Champion 100 · 60 · 30. '
  + 'Renown in every league: 50, 30, 15, and 5 for the others, plus 10 a won bout and 2 a lost one.';
const V2_ENTRY = 'Tournament entry costs 0 stamina. Choose Arena and opt in before the cutoff; a bracket needs at least two entrants in your league. '
  + 'If no bracket forms, regular Arena still costs 25 stamina and needs enough stamina.';
function registration(now: number, overrides: Partial<RegistrationModel> = {}): string {
  const model: RegistrationModel = { optIn: ownerFixture.tournamentOptIn, busy: false, message: null, displayNowMs: now, timeZone: 'UTC',
    owner: { evening: ownerFixture.schedule.evening, stamina: ownerFixture.stamina.current }, ...overrides };
  return renderToStaticMarkup(createElement(RegistrationView, { model, onToggle: noop }));
}

describe('earlier tournaments words', () => {
  it('names each date Latest or Earlier with the day in the viewer’s zone (earlier tournaments)', () => {
    const date = latestTournament(Date.UTC(2026, 10, 16, 12));
    expect(dateButtonText(date, 0, 'UTC')).toEqual({ lead: 'Latest', day: 'Sat 14 Nov' });
    expect(dateButtonText(date, 0, 'Asia/Tokyo')).toEqual({ lead: 'Latest', day: 'Sun 15 Nov' });
    expect(dateButtonText(date, 1, 'UTC')).toEqual({ lead: 'Earlier', day: 'Sat 14 Nov' });
  });

  it('says until when a finished tournament keeps its bout replays, in local time with UTC (earlier tournaments)', () => {
    // The shared 12-hour formatter keeps AM/PM with its time using a no-break space.
    expect(keptUntilText(Date.UTC(2026, 10, 14, 20), '12', 'Asia/Jerusalem').replace(/\xA0/g, ' '))
      .toBe('Bout replays are kept until Sat 21 Nov, 10:00 PM GMT+2 (Sat 21 Nov, 8:00 PM UTC).');
  });

  it('shortens the own spectator line once the tournament has ended (earlier tournaments)', () => {
    const ended = text(bracket('completed', 85));
    expect(ended).toContain('You were eliminated in the Quarterfinals.');
    expect(ended).not.toContain('You stay in the tournament');
    expect(text(bracket('completed', 30))).toContain('You were eliminated in the Quarterfinals. You stay in the tournament as a spectator until it ends at Sat 26 Sep, 20:00 UTC; this slot has no other activity for you.');
  });
});

describe('earlier tournaments in the panel', () => {
  it('shows the replays-kept line only on a finished bracket whose replays are kept (earlier tournaments)', () => {
    expect(text(bracket('completed', 85))).toContain('Placements and rewards were credited at minute 80. Bout replays are kept until Sat 3 Oct, 20:00 UTC.');
    const aged = bracket('aged', (tournamentAsOf('aged') - TOURNAMENTS.aged.startsAtMs) / MIN);
    for (const html of [bracket('completed', 30), bracket('insufficient', 85), aged]) {
      expect(text(html)).not.toContain('Bout replays are kept until');
    }
    expect(text(aged)).toContain('These bout replays are no longer kept.');
  });

  it('renders the date row under the league buttons with Latest pressed and the seven-day note, for a visitor (earlier tournaments)', () => {
    const clock = createDisplayClock();
    clock.freeze(Date.UTC(2026, 8, 28, 12));
    const render = (fixture: boolean) => renderToStaticMarkup(createElement(TournamentPanel, {
      reads: { tournament: async () => TOURNAMENT_VIEWS.completed }, viewer: 'visitor', owner: null,
      fixture, clock, timeZone: 'UTC', syncError: null,
    }));
    const html = render(false);
    const dates = /<div[^>]*role="group" aria-label="Earlier tournaments"[^>]*>(.*?)<\/div>/.exec(html)?.[1];
    expect(dates).toBeDefined();
    expect(html.indexOf('aria-label="Earlier tournaments"')).toBeGreaterThan(html.indexOf('aria-label="League"'));
    expect(dates).toMatch(/aria-pressed="true"[^>]*><b>Latest<\/b><span> · Sat 26 Sep<\/span>/);
    expect(dates).toMatch(/aria-pressed="false"[^>]*><b>Earlier<\/b><span> · Wed 23 Sep<\/span>/);
    expect(text(html)).toContain('Latest · Sat 26 Sep Earlier · Wed 23 Sep Each tournament stays here for seven days.');
    expect(render(true)).not.toContain('aria-label="Earlier tournaments"');
  });

  it('says an earlier date without a tournament is missing, never being prepared (earlier tournaments)', () => {
    const words = text(renderToStaticMarkup(createElement(TournamentCardNotice, {
      id: `tournament:${tournamentSlotIndex('pair')}:gold`, failure: 'not-found',
      now: Date.UTC(2026, 8, 28, 12), processedSlotIndex: null,
    })));
    expect(words).toContain('No tournament matches this selection.');
    expect(words).not.toContain('being prepared');
    expect(words).not.toContain('no longer kept');
  });
});

it('Watch replay asks for the full-screen bout, never an inline replay', () => {
  const html = bracket('completed', 85, { round: 1 });
  expect(count(html, '>Watch replay<')).toBe(4);
  for (const old of ['Close replay', 'Replay · ', 'Combat log']) expect(text(html)).not.toContain(old);
});

describe('titles in the bracket cells (patch 1.7, the approved mockup)', () => {
  const CASSIA = ARENA_GLADIATORS.cassia.id;

  it('shows a title under the name with the accessible text "{name}, {title}"', () => {
    const html = bracket('completed', 85, { round: 1, titles: titleLookupOf({ [CASSIA]: 'lion' }) });
    expect(html).toContain('role="group" aria-label="Cassia, Lion of the Arena"');
    expect(html).toMatch(/<span class="[^"]*">Cassia<\/span><span class="[^"]*" title="Lion of the Arena">Lion of the Arena<\/span>/);
    expect(count(html, 'Lion of the Arena</span>')).toBe(1);
  });

  it('keeps the bout card as it is: "A vs B" for the text, the winner line, the defeated line and the replay button', () => {
    const plain = bracket('completed', 85, { round: 1 });
    const titled = bracket('completed', 85, { round: 1, titles: titleLookupOf({ [CASSIA]: 'lion' }) });
    expect(text(titled)).toBe(text(plain).replace('Aurelia vs Cassia', 'Aurelia vs Cassia Lion of the Arena'));
    expect(count(titled, '>Watch replay<')).toBe(4);
  });

  // R4 regression guards (they pass before the code: no title was ever rendered).
  it('shows the name only for no prop, no title, an unknown id, junk or a lookup that throws, and never throws', () => {
    const base = text(bracket('completed', 85, { round: 1 }));
    const throwing: TitleLookup = () => { throw new Error('bad'); };
    for (const titles of [undefined, titleLookupOf({}), titleLookupOf({ [CASSIA]: null }), titleLookupOf({ [CASSIA]: 'newer-server-title' }),
      titleLookupOf({ [CASSIA]: 7 }), throwing]) {
      const html = bracket('completed', 85, { round: 1, titles });
      expect(html).not.toContain('role="group"');
      expect(text(html)).toBe(base);
    }
  });
});

describe('tournament registration', () => {
  it('shows the owner’s opt-in, the entry rules and what a change applies to before the cutoff', () => {
    const html = registration(worldFixture.serverNowMs);
    expect(html).toMatch(/<input[^>]*type="checkbox"[^>]*>/);
    expect(/<input[^>]*type="checkbox"[^>]*>/.exec(html)![0]).not.toContain('checked');
    const words = text(html);
    expect(words).toContain('Automatically enter tournaments');
    for (const rule of ['automatic entry switched on', 'Arena scheduled for the evening', 'at least 25 stamina at the cutoff',
      'With automatic entry off, an Arena evening stays a normal Arena bout', 'A change made after a tournament’s cutoff applies from the next tournament']) {
      expect(words).toContain(rule);
    }
    expect(words).toContain('A change now applies to the next tournament, Sat 10 Oct, 18:40 UTC, if it is saved before that cutoff.');
    // The owner's own checklist: off, a Rest evening (the fixture's), stamina now; an Arena evening reads plain "Arena".
    expect(words).toContain('Automatic entry Off');
    expect(words).toContain('Evening schedule Rest (not Arena)');
    expect(text(registration(worldFixture.serverNowMs, { owner: { evening: { kind: 'arena' }, stamina: 104 } }))).toContain('Evening schedule Arena Stamina now');
    expect(text(registration(worldFixture.serverNowMs, { owner: { evening: { kind: 'expedition', expeditionId: 'woodland' }, stamina: 104 } })))
      .toContain('Evening schedule Expedition: Woodland Path (not Arena)');
    expect(words).not.toContain('Afternoon');
    expect(words).toContain('Stamina now 104 (25 needed at the cutoff)');
    expect(/<input[^>]*checked/.test(registration(worldFixture.serverNowMs, { optIn: true }))).toBe(true);
    // Patch 1.6: the v1 list (the default) keeps its six rules and ends with the v1 prize rule.
    expect(rulesOf(registration(worldFixture.serverNowMs))).toEqual(entryRules('24', RULES_V1));
    expect(rulesOf(registration(worldFixture.serverNowMs)).at(-1)).toBe(V1_PRIZES);
  });

  it('says a toggle during a running tournament applies only from the next one', () => {
    const running = TOURNAMENTS.opening.startsAtMs + 5 * MIN;
    const words = text(registration(running));
    expect(words).toContain('Entries for the tournament running now were fixed at its 18:40 UTC cutoff.');
    expect(words).toContain('A change now applies from the next tournament, Sat 10 Oct, 18:40 UTC.');
  });

  it('shows a result message and disables the box while a change is being sent or without a gladiator', () => {
    const html = registration(worldFixture.serverNowMs, { busy: true, message: { kind: 'status', text: 'Registration changes are unavailable in this preview. Your setting is unchanged.' } });
    expect(/<input[^>]*type="checkbox"[^>]*>/.exec(html)![0]).toContain('disabled');
    expect(html).toContain('role="status"');
    expect(text(html)).toContain('unavailable in this preview');
    const signedOut = registration(worldFixture.serverNowMs, { optIn: null, owner: null });
    expect(/<input[^>]*type="checkbox"[^>]*>/.exec(signedOut)![0]).toContain('disabled');
    expect(text(signedOut)).toContain('Create a gladiator to register');
  });
});

describe('tournament schedule', () => {
  it('counts down to the next tournament in local time with the UTC time beside it', () => {
    const words = text(renderToStaticMarkup(createElement(TournamentScheduleView, { now: worldFixture.serverNowMs, timeZone: 'Europe/Berlin' })));
    expect(words).toContain('Next tournament Sat 10 Oct, 20:40 GMT+2 (Sat 10 Oct, 18:40 UTC) Starts in 18 h 0 min');
    const running = text(renderToStaticMarkup(createElement(TournamentScheduleView, { now: TOURNAMENTS.opening.startsAtMs + 5 * MIN, timeZone: 'Europe/Berlin' })));
    expect(running).toContain('A tournament is running now: it started Wed 7 Oct, 20:40 GMT+2 (Wed 7 Oct, 18:40 UTC) and settles at minute 80.');
    expect(running).toContain('Next tournament Sat 10 Oct, 20:40 GMT+2');
  });
});

describe('tournament times follow the clock setting (Patch A, item 7)', () => {
  const evening = Date.UTC(2026, 9, 28, 18, 40);
  const nbsp = (value: string) => value.replaceAll(' PM', '\xA0PM').replaceAll(' AM', '\xA0AM');

  it('writes the local and the UTC time in the zone\'s words, in 12-hour or 24-hour form', () => {
    expect(tournamentTimeText(evening, '12', 'Europe/Paris')).toEqual({ local: nbsp('Wed 28 Oct, 7:40 PM GMT+1'), utc: nbsp('Wed 28 Oct, 6:40 PM UTC') });
    expect(tournamentTimeText(evening, '24', 'Europe/Paris')).toEqual({ local: 'Wed 28 Oct, 19:40 GMT+1', utc: 'Wed 28 Oct, 18:40 UTC' });
    expect(timeWithUtc(evening, '12', 'Europe/Paris')).toBe(nbsp('Wed 28 Oct, 7:40 PM GMT+1 (Wed 28 Oct, 6:40 PM UTC)'));
    expect(timeWithUtc(evening, '24', 'Europe/Paris')).toBe('Wed 28 Oct, 19:40 GMT+1 (Wed 28 Oct, 18:40 UTC)');
  });

  it('reads a zone at UTC+0 as UTC, and says the time once', () => {
    const winter = Date.UTC(2026, 10, 14, 18, 40);
    expect(tournamentTimeText(winter, '12', 'Europe/London')).toEqual({ local: nbsp('Sat 14 Nov, 6:40 PM UTC'), utc: nbsp('Sat 14 Nov, 6:40 PM UTC') });
    expect(timeWithUtc(winter, '12', 'Europe/London')).toBe(nbsp('Sat 14 Nov, 6:40 PM UTC'));
    expect(timeWithUtc(winter, '24', 'UTC')).toBe('Sat 14 Nov, 18:40 UTC');
  });

  it('names the zone from its offset, half hours and negative offsets included', () => {
    expect(tournamentTimeText(evening, '24', 'Asia/Kolkata').local).toBe('Thu 29 Oct, 00:10 GMT+5:30');
    expect(tournamentTimeText(evening, '12', 'America/New_York').local).toBe(nbsp('Wed 28 Oct, 2:40 PM GMT-4'));
  });

  it('writes the fixed tournament hour in UTC in the same form, in the rules and the notes', () => {
    expect(cutoffUtc('24')).toBe('18:40 UTC');
    expect(cutoffUtc('12')).toBe('6:40\xA0PM UTC');
    expect(entryRules('12')[0]).toContain('the tournament’s 6:40\xA0PM UTC start.');
    expect(entryRules('12')[1]).toContain('Wednesdays and Saturdays at 6:40\xA0PM UTC for one 80-minute evening slot.');
    expect(entryRules('24')[1]).toContain('Wednesdays and Saturdays at 18:40 UTC for one 80-minute evening slot.');
    const during = TOURNAMENTS.opening.startsAtMs + 5 * MIN;
    expect(registrationNote(during, '12', 'UTC')).toEqual({ fixed: 'Entries for the tournament running now were fixed at its 6:40\xA0PM UTC cutoff.',
      applies: nbsp('A change now applies from the next tournament, Sat 10 Oct, 6:40 PM UTC.') });
    expect(registrationNote(worldFixture.serverNowMs, '12', 'UTC').applies).toBe(nbsp('A change now applies to the next tournament, Sat 10 Oct, 6:40 PM UTC, if it is saved before that cutoff.'));
  });

  it('ends a saved message with the note on which tournament the change applies to, written as the page shows it now', () => {
    const message = { kind: 'status' as const, text: 'Saved.', applies: true };
    expect(text(registration(worldFixture.serverNowMs, { message })))
      .toContain('Saved. A change now applies to the next tournament, Sat 10 Oct, 18:40 UTC, if it is saved before that cutoff.');
    // The same message after the setting changes: its time moves with it, and a message without the note is unchanged.
    pinDeviceClock('12');
    expect(text(registration(worldFixture.serverNowMs, { message })))
      .toContain('Saved. A change now applies to the next tournament, Sat 10 Oct, 6:40 PM UTC, if it is saved before that cutoff.');
    expect(text(registration(worldFixture.serverNowMs, { message: { kind: 'status', text: 'Saved.' } }))).not.toContain('Saved. A change now applies');
  });

  it('writes a bracket\'s reveal times the same way', () => {
    const state = renderTournament(TOURNAMENT_VIEWS.opening, TOURNAMENTS.opening.startsAtMs + 5 * MIN, { viewerId: ASTER });
    expect(statusDetail(state, '12', 'UTC')).toContain('PM UTC');
    expect(statusDetail(state, '24', 'UTC')).toMatch(/\d{2}:\d{2} UTC/);
    expect(roundNote(state.rounds[1], '12', 'UTC')).toMatch(/\d{1,2}:\d{2}\xA0[AP]M UTC/);
    expect(viewerText(state, true, '12', 'UTC')).toBe('You are entered. Your first bout is revealed at Wed 7 Oct, 7:00\xA0PM UTC.');
  });

  it('moves every time on the schedule, the registration and the panel\'s tag when the setting does', () => {
    pinDeviceClock('12');
    const schedule = text(renderToStaticMarkup(createElement(TournamentScheduleView, { now: worldFixture.serverNowMs, timeZone: 'Europe/Berlin' })));
    expect(schedule).toContain('Next tournament Sat 10 Oct, 8:40 PM GMT+2 (Sat 10 Oct, 6:40 PM UTC) Starts in 18 h 0 min');
    expect(schedule).toContain('Every Wednesday and Saturday at 6:40 PM UTC, for one 80-minute evening slot.');
    expect(schedule).not.toMatch(/\d{2}:\d{2} UTC/);
    const words = text(registration(worldFixture.serverNowMs));
    expect(words).toContain('A change now applies to the next tournament, Sat 10 Oct, 6:40 PM UTC, if it is saved before that cutoff.');
    expect(words).toContain('the tournament’s 6:40 PM UTC start.');
    expect(words).not.toMatch(/\b\d{2}:\d{2} UTC/);
    const clock = createDisplayClock(() => 0, () => TOURNAMENTS.completed.startsAtMs + 10 * MIN);
    const panel = text(renderToStaticMarkup(createElement(TournamentPanel, { reads: null, owner: null, clock, fixture: false, syncError: null, viewer: 'visitor' })));
    expect(panel).toContain('Wed & Sat · 6:40 PM UTC');
    expect(panel).not.toMatch(/\b\d{2}:\d{2} UTC/);
    pinDeviceClock('24');
    const twentyFour = text(renderToStaticMarkup(createElement(TournamentPanel, { reads: null, owner: null, clock, fixture: false, syncError: null, viewer: 'visitor' })));
    expect(twentyFour).toContain('Wed & Sat · 18:40 UTC');
    expect(twentyFour).toContain('Every Wednesday and Saturday at 18:40 UTC, for one 80-minute evening slot.');
  });
});

describe('tournament bracket', () => {
  it('shows entrants and the bracket shape at the start, with one Result preparing and no winner before round 1', () => {
    const html = bracket('opening', 5);
    const words = text(html);
    expect(count(words, 'Result preparing')).toBe(1);
    expect(html).not.toContain('data-winner-id');
    expect(words).toContain('8-slot bracket · 3 rounds · 0 byes');
    expect(words).toContain('Entrants (8)');
    for (const name of ['Aster', 'Bellator', 'Cassia', 'Corvina', 'Nerva', 'Severus', 'Titus', 'Varro']) expect(words).toContain(name);
    // The seeded first round is public from the start: every bout names its pair, with no result.
    const named = (id: string | null) => TOURNAMENT_VIEWS.opening.entrants.find(e => e.gladiatorId === id)!.name;
    const slots = TOURNAMENT_VIEWS.opening.bracket!.slots;
    for (let p = 0; p < 4; p += 1) expect(words).toContain(`Bout ${p + 1} ${named(slots[2 * p])} vs ${named(slots[2 * p + 1])}`);
    expect(words).not.toMatch(/To be revealed|Pairings are revealed/);
    expect(words).toContain('You are entered. Your first bout is revealed at Wed 7 Oct, 19:00 UTC.');
    // Rounds are tabs; the round in play is selected.
    expect(html).toContain('role="tablist"');
    expect(count(html, 'role="tab"')).toBe(3);
    expect(html).toMatch(/aria-selected="true"[^>]*>Quarterfinals</);
    expect(html).not.toContain('Watch replay');
  });

  it('marks a due round whose results are not published as preparing, never inventing one', () => {
    const words = text(bracket('midway', 65));
    expect(words).toContain('Processing results');
    expect(count(words, 'Result preparing')).toBe(1);
    expect(words).toContain('These results were due at Sat 3 Oct, 19:40 UTC but are not published yet. They appear here as soon as they are revealed.');
    expect(words).toContain('You are not entered in this tournament.');
  });

  it('says the viewer advances only after a shown win or bye, and that a due but unpublished result is not published yet', () => {
    // The opening view was read at minute 5: by minute 25 round 1 is due, but Aster's result is not published.
    const words = text(bracket('opening', 25));
    expect(words).toContain('Processing results');
    expect(words).toContain('Your Quarterfinals result is not published yet. It appears here as soon as it is revealed.');
    expect(words).not.toContain('You advance');
    const own = (key: TournamentKey, minute: number, name: keyof typeof ARENA_GLADIATORS) =>
      viewerText(renderTournament(TOURNAMENT_VIEWS[key], TOURNAMENTS[key].startsAtMs + minute * MIN, { viewerId: ARENA_GLADIATORS[name].id }), true, '24', 'UTC');
    // A shown win or a bye in every due round: the viewer advances.
    expect(own('completed', 30, 'varro')).toBe('You advance. Your next bout is revealed at Sat 26 Sep, 19:20 UTC.');
    expect(own('midway', 30, 'gallus')).toBe('You advance. Your next bout is revealed at Sat 3 Oct, 19:20 UTC.');
    // The mid-way final is due at minute 60 but unpublished: both finalists wait for it, and nobody advances.
    expect(own('midway', 65, 'decimus')).toBe('Your Final result is not published yet. It appears here as soon as it is revealed.');
    expect(own('midway', 65, 'aurelia')).toBe('Your Final result is not published yet. It appears here as soon as it is revealed.');
    // A round 1 bout is revealed but still being fought: no advance yet.
    expect(own('completed', 20.1, 'varro')).toBe('Your bout is being fought now.');
    // A bye receiver knows from the start that its first bout comes in round 2.
    const bye = TOURNAMENT_VIEWS.midway.bracket!.slots.find((id, i, all) => id !== null && all[i ^ 1] === null)!;
    expect(viewerText(renderTournament(TOURNAMENT_VIEWS.midway, TOURNAMENTS.midway.startsAtMs + 5 * MIN, { viewerId: bye }), true, '24', 'UTC'))
      .toBe('You are entered with a bye in the Quarterfinals. Your first bout is revealed at Sat 3 Oct, 19:20 UTC.');
  });

  it('shows byes, revealed winners by winnerId and the bouts in progress', () => {
    const r1 = bracket('midway', 30, { round: 1 });
    expect(count(r1, 'advances on a bye')).toBe(3);
    expect(count(r1, 'data-winner-id')).toBe(4);
    expect(text(r1)).toContain('8-slot bracket · 3 rounds · 3 byes');
    const liveHtml = bracket('completed', 20.1, { round: 1 });
    const live = text(liveHtml);
    expect(count(live, 'Bout in progress')).toBe(4);
    // A bout being fought names no winner and offers no replay until it has ended.
    expect(liveHtml).not.toContain('data-winner-id');
    expect(liveHtml).not.toContain('Watch replay');
    expect(live).toContain('Your bout is being fought now.');
    const tie = bracket('pair', 79);
    expect(text(tie)).toContain('Both fell at 0 HP; a seeded tie-break decided it.');
    expect(tie).toContain(`data-winner-id="${ASTER}"`);
    expect(text(tie)).toContain('You are the champion of this tournament!');
  });

  it('shows the owner’s loss and spectating, and offers full-screen replays only for completed bouts', () => {
    const html = bracket('completed', 30, { round: 1 });
    const words = text(html);
    expect(words).toContain('You were eliminated in the Quarterfinals. You stay in the tournament as a spectator until it ends at Sat 26 Sep, 20:00 UTC; this slot has no other activity for you.');
    expect(count(html, '>Watch replay<')).toBe(4);
    expect(html).not.toMatch(/href="[^"]*replay/);
    expect(words).toMatch(/Eliminated in the Quarterfinals · spectating/);
  });


  it('places entrants after settlement and shows rewards only for the viewer’s own placement, from its own timeline', () => {
    // No credited summary yet (the owner's timeline is read separately): the place only.
    expect(text(bracket('completed', 85))).toContain('Your placement: 5th.');
    expect(text(bracket('completed', 85))).not.toContain('Credited');
    const credited = TOURNAMENT_OWNER_TIMELINES[tournamentActivityId('completed', 'aster')].summary!;
    const words = text(bracket('completed', 85, { credited }));
    expect(words).toContain('Completed');
    expect(words).toContain('Champion: Varro');
    // Task 31 fix round 1: the placements are paged, 6 a page: page 1 holds the first six; Bellator and Corvina (5th) are on page 2.
    expect(words).toMatch(/Place Gladiator 1 Varro 2 Severus 3 Cassia 3 Decimus 5 Aster 5 Aurelia ‹ Back Page 1 of 2/);
    expect(words).not.toContain('Bellator Corvina');
    // Page 2 (Bellator and Corvina) is asserted in the browser: tournament.spec.ts "pages the settled bracket placements, page 2 holding the rest".
    expect(words).toContain('Your placement: 5th. Credited: +7 renown.');
    expect(count(words, 'renown')).toBe(1);
    expect(words).not.toMatch(/gold|money|\+80|\+52/);
    expect(text(bracket('completed', 79))).not.toMatch(/Your placement|Place Gladiator/);
  });

  it('explains a slot with too few entrants: regular Arena this slot', () => {
    const words = text(bracket('insufficient', 30));
    expect(words).toContain('Not held: too few entrants');
    expect(words).toContain('Only 1 gladiator qualified in the Gold league, so no bracket was held: that entrant fought regular Arena this slot (with an NPC opponent where needed).');
    expect(words).not.toContain('Result preparing');
  });

  it('renders names as text', () => {
    const view = structuredClone(TOURNAMENT_VIEWS.opening);
    view.entrants[1].name = '<img src=x onerror=alert(1)>';
    const html = bracket('opening', 5, {}, view);
    expect(html).not.toContain('<img');
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;');
  });
});

describe('fixture samples', () => {
  it('carry the server time each view was projected at, where each shows what its label says', () => {
    expect(TOURNAMENT_SAMPLES.map(s => [s.id, s.asOfMs])).toEqual(TOURNAMENT_SAMPLE_KEYS.map(key => [tournamentId(key), tournamentAsOf(key)]));
    const shown = (key: TournamentKey) => {
      const sample = TOURNAMENT_SAMPLES.find(s => s.id === tournamentId(key))!;
      return renderTournament(TOURNAMENT_VIEWS[key], sample.asOfMs, { viewerId: ASTER });
    };
    // 'started, before round 1'
    expect([shown('opening').status, shown('opening').rounds.map(r => r.due)]).toEqual(['active', [false, false, false]]);
    // 'five entrants with byes, mid-way'
    expect([shown('midway').status, shown('midway').shape?.byes, shown('midway').rounds.map(r => r.due)]).toEqual(['active', 3, [true, true, false]]);
    // 'final revealed, placements pending'
    const late = shown('late');
    expect([late.status, late.rounds.map(r => r.due && !r.delayed), late.championId !== null, late.placements]).toEqual(['active', [true, true, true], true, []]);
    // 'completed; you lost in the first round'
    expect([shown('completed').status, shown('completed').viewer.entrant?.eliminatedInRound, shown('completed').placements.length]).toEqual(['completed', 1, 8]);
    // 'two entrants, a 0 HP tie-break final', 'one qualifier, regular Arena instead', 'scheduled, entries not yet fixed'
    expect([shown('pair').status, shown('pair').championId]).toEqual(['completed', ASTER]);
    expect(shown('insufficient').status).toBe('insufficient-entrants');
    expect([shown('upcoming').status, shown('upcoming').entrants]).toEqual(['scheduled', []]);
  });
});

describe('replays load on demand (2b review I1)', () => {
  const polled = (key: TournamentKey) => withoutTournamentLogs(TOURNAMENT_VIEWS[key]);
  const final = TOURNAMENT_VIEWS.completed.bouts.find(b => b.round === 3)!;

  it('offers a replay of every completed bout of a polled view, which carries no log', () => {
    const html = bracket('completed', 30, { round: 1 }, polled('completed'));
    expect(count(html, '>Watch replay<')).toBe(4);
    // Bouts in progress still name no winner and offer no replay; their timing comes from the fight summary.
    const live = bracket('completed', 20.1, { round: 1 }, polled('completed'));
    expect(count(text(live), 'Bout in progress')).toBe(4);
    expect(live).not.toContain('Watch replay');
    // How the winner won comes from the summary too.
    expect(text(bracket('pair', 79, {}, polled('pair')))).toContain('Both fell at 0 HP; a seeded tie-break decided it.');
  });

});

describe('the tournament being prepared (2b review M4; Task 19 R3 and R5)', () => {
  const slot = TOURNAMENTS.completed.startsAtMs / 4_800_000;
  const tid = tournamentId('completed');
  const start = TOURNAMENTS.completed.startsAtMs;
  const GRACE = 300_000;

  it('treats a missing view as being prepared for five minutes after the cutoff, for every viewer', () => {
    expect(TOURNAMENT_PREPARE_GRACE_MS).toBe(GRACE);
    // R3: within the grace a missing view reads as being prepared whatever the viewer: a visitor (no processed slot), a
    // gladiator created after the cutoff (processed slot already the tournament's) and a player whose slot lags.
    for (const processed of [null, slot, slot - 1]) {
      expect(tournamentPreparing(tid, start, processed), `${processed} at the cutoff`).toBe(true);
      expect(tournamentPreparing(tid, start + MIN, processed), `${processed} at +1 min`).toBe(true);
      expect(tournamentPreparing(tid, start + GRACE - 1, processed), `${processed} just before the grace ends`).toBe(true);
    }
    // From the end of the grace only an unprocessed owner slot still tells that the slot is being prepared.
    expect(tournamentPreparing(tid, start + GRACE, null)).toBe(false);
    expect(tournamentPreparing(tid, start + GRACE, slot)).toBe(false);
    expect(tournamentPreparing(tid, start + GRACE, slot - 1)).toBe(true);
    expect(tournamentPreparing(tid, start + 80 * MIN - 1, slot - 1)).toBe(true);
    // Never before the cutoff or after the slot, for another slot's tournament or for a malformed id.
    for (const processed of [null, slot, slot - 1]) {
      expect(tournamentPreparing(tid, start - 1, processed)).toBe(false);
      expect(tournamentPreparing(tid, start + 80 * MIN, processed)).toBe(false);
      expect(tournamentPreparing(tournamentId('pair'), start + MIN, processed)).toBe(false);
      expect(tournamentPreparing('tournament:x:bronze', start + MIN, processed)).toBe(false);
    }
  });

  it('renders the card with a not-found gateway and a lagging processed slot', async () => {
    const asked: string[] = [];
    const gateway = { tournament: async (id: string) => { asked.push(id); throw Object.assign(new Error('missing'), { code: 'not-found' as const }); } };
    const read = await readTournamentCard(gateway, tid);
    expect(read).toEqual({ view: null, failure: 'not-found' });
    expect(asked).toEqual([tid]);
    const card = (failure: 'not-found' | 'unavailable', processedSlotIndex: number | null, now: number) =>
      text(renderToStaticMarkup(createElement(TournamentCardNotice, { id: tid, failure, now, processedSlotIndex })));
    // Six minutes after the cutoff, past the grace, the owner's processed slot still lags: still being prepared.
    expect(card(read.failure!, slot - 1, start + 6 * MIN)).toContain('Tournament being prepared');
    expect(card(read.failure!, slot - 1, start + 6 * MIN)).not.toContain('No tournament matches');
    // Once the owner's slot is published, a missing view means no tournament in this league.
    expect(card(read.failure!, slot, start + 6 * MIN)).toContain('No tournament matches this selection.');
    // A visitor and a gladiator created after the cutoff: being prepared a minute after the cutoff, and not from +300 s.
    for (const processed of [null, slot]) {
      expect(card(read.failure!, processed, start + MIN), `${processed} at +1 min`).toContain('Tournament being prepared');
      expect(card(read.failure!, processed, start + GRACE), `${processed} at +300 s`).toContain('No tournament matches this selection.');
      expect(card(read.failure!, processed, start + GRACE + MIN), `${processed} at +360 s`).toContain('No tournament matches this selection.');
    }
    // Never before the cutoff, and a failed read is never "being prepared".
    expect(card(read.failure!, slot - 1, start - 1)).toContain('No tournament matches this selection.');
    expect(card('unavailable', slot - 1, start + MIN)).toContain('Tournament brackets cannot be loaded right now.');
    // Any other failure of the gateway reads as unavailable.
    const broken = await readTournamentCard({ tournament: async () => { throw new Error('network'); } }, tid);
    expect(broken).toEqual({ view: null, failure: 'unavailable' });
    const view = await readTournamentCard({ tournament: async () => TOURNAMENT_VIEWS.completed }, tid);
    expect(view).toEqual({ view: TOURNAMENT_VIEWS.completed, failure: null });
  });

  it('says “Tournament being prepared” in place of “No tournament matches” in that window', () => {
    const notice = (failure: 'not-found' | 'unavailable', preparing: boolean) =>
      text(renderToStaticMarkup(createElement(TournamentNotice, { failure, preparing })));
    expect(notice('not-found', true)).toContain('Tournament being prepared');
    expect(notice('not-found', true)).toContain('Entrants and the bracket appear here once this slot’s entries are processed, usually within about two minutes of the start.');
    expect(notice('not-found', true)).not.toContain('No tournament matches');
    expect(notice('not-found', false)).toContain('No tournament matches this selection.');
    expect(notice('unavailable', true)).toContain('Tournament brackets cannot be loaded right now.');
    expect(renderToStaticMarkup(createElement(TournamentNotice, { failure: 'not-found', preparing: true }))).toContain('role="status"');
  });
});

describe('uses the published slot instead of the five-minute grace (Task 23.2, Task 23.4 C5)', () => {
  const slot = TOURNAMENTS.completed.startsAtMs / 4_800_000;
  const tid = tournamentId('completed');
  const start = TOURNAMENTS.completed.startsAtMs;

  it('treats a missing view as being prepared exactly while its slot is unpublished, for every viewer', () => {
    for (const processed of [null, slot, slot - 1]) {
      // Not published yet: being prepared however long it takes, within the slot.
      for (const minute of [0, 1, 4, 6, 30, 79]) expect(tournamentPreparing(tid, start + minute * MIN, processed, slot - 1), `${processed}, +${minute} min, unpublished`).toBe(true);
      // Published: a missing view means no tournament in this league, from the first minute.
      for (const minute of [0, 1, 6]) expect(tournamentPreparing(tid, start + minute * MIN, processed, slot), `${processed}, +${minute} min, published`).toBe(false);
      // Never outside the slot, published or not.
      expect(tournamentPreparing(tid, start - 1, processed, slot - 1)).toBe(false);
      expect(tournamentPreparing(tid, start + 80 * MIN, processed, slot - 1)).toBe(false);
    }
    // No published slot on the revision (before the first coordination): the five-minute bound and the owner's
    // processed slot decide, as before.
    expect(tournamentPreparing(tid, start + MIN, null, null)).toBe(true);
    expect(tournamentPreparing(tid, start + 300_000, null, null)).toBe(false);
    expect(tournamentPreparing(tid, start + 300_000, slot - 1, null)).toBe(true);
    expect(tournamentPreparing(tid, start + 300_000, slot, undefined)).toBe(false);
  });

  it('renders the card notice from the published slot', () => {
    const card = (published: number | null, now: number) =>
      text(renderToStaticMarkup(createElement(TournamentCardNotice, { id: tid, failure: 'not-found', now, processedSlotIndex: slot, publishedSlotIndex: published })));
    expect(card(slot - 1, start + 6 * MIN)).toContain('Tournament being prepared');
    expect(card(slot, start + MIN)).toContain('No tournament matches this selection.');
    expect(card(null, start + MIN)).toContain('Tournament being prepared');
    expect(card(null, start + 6 * MIN)).toContain('No tournament matches this selection.');
  });
});

describe('“being prepared” re-reads back off after three minutes (Task 19 review, Task 23.4 C11)', () => {
  it('re-reads every 30 s for the first three minutes after the cutoff, then after 60 s, 120 s, 240 s and every 5 minutes', async () => {
    const { TOURNAMENT_PREPARE_FAST_MS, preparingRetryDelay } = await import('@/game/tournament-stage');
    expect(TOURNAMENT_PREPARE_FAST_MS).toBe(180_000);
    // Publication usually comes 61–121 s after the cutoff, so the first three minutes keep the 30 s pace.
    for (const since of [0, 30_000, 120_000, 179_999]) expect(preparingRetryDelay(since, 0), `${since} ms`).toBe(30_000);
    // From then on each re-read waits longer, like a stuck settlement's processing re-reads.
    expect([0, 1, 2, 3, 4, 10].map(late => preparingRetryDelay(180_000 + late * 60_000, late))).toEqual([60_000, 120_000, 240_000, 300_000, 300_000, 300_000]);
    // A malformed elapsed time keeps the fast pace rather than stalling.
    expect(preparingRetryDelay(Number.NaN, 0)).toBe(30_000);
  });
});

describe('the live Tournaments panel before the shared clock has the server’s time (Task 13.4 review M1)', () => {
  const start = TOURNAMENTS.completed.startsAtMs;
  const reads = { tournament: async () => TOURNAMENT_VIEWS.completed };
  const unsynced = () => createDisplayClock(() => 0, () => start + 10 * MIN);
  type PanelProps = Parameters<typeof TournamentPanel>[0];
  const panel = (props: Partial<PanelProps>) => text(renderToStaticMarkup(createElement(TournamentPanel,
    { reads, owner: null, clock: unsynced(), fixture: false, syncError: null, viewer: 'visitor', ...props } as PanelProps)));

  it('offers the league buttons to a visitor, a viewer without a gladiator and (Task 37) a player with their own league marked, never while a player’s owner loads (13.4 M4)', () => {
    const clock = unsynced();
    clock.sync(start + 10 * MIN);
    const html = (props: Partial<PanelProps>) => renderToStaticMarkup(createElement(TournamentPanel,
      { reads, owner: null, clock, fixture: false, syncError: null, ...props } as PanelProps));
    for (const viewer of ['visitor', 'no-gladiator'] as const) expect(html({ viewer }), viewer).toContain('aria-label="League"');
    // A signed-in player whose owner is still loading: no picker, and no Bronze card read before the owner's league is known.
    const loading = html({ viewer: 'loading' });
    expect(loading).not.toContain('aria-label="League"');
    expect(text(loading)).toContain('Loading your gladiator’s tournament…');
    expect(text(loading)).not.toContain('Loading the tournament…');
    // Task 37: a player gets the buttons too, on their own league, marked "(yours)" and pressed.
    const player = html({ viewer: 'player', owner: ownerFixture });
    expect(player).toContain('aria-label="League"');
    // 2.0: each league button starts with its badge (decorative, aria-hidden).
    expect(player).toMatch(/aria-pressed="true"[^>]*><span aria-hidden="true" data-league-badge="bronze"[^>]*><\/span>Bronze \(yours\)</);
    expect(text(player)).not.toContain('Viewing the');
  });

  it('shows Registration to a player only: everyone else sees the countdown and brackets (13.4 review M5)', () => {
    const clock = unsynced();
    clock.sync(start + 10 * MIN);
    const html = (props: Partial<PanelProps>) => renderToStaticMarkup(createElement(TournamentPanel,
      { reads, owner: null, clock, fixture: false, syncError: null, ...props } as PanelProps));
    for (const viewer of ['visitor', 'no-gladiator', 'loading', 'unavailable'] as const) {
      const markup = html({ viewer });
      expect(markup, viewer).not.toContain('>Registration</h3>');
      expect(text(markup), viewer).not.toContain('Automatically enter tournaments');
      expect(text(markup), viewer).toContain('Next tournament');
      expect(markup, viewer).toContain('>Brackets</h3>');
    }
    const player = html({ viewer: 'player', owner: ownerFixture });
    expect(player).toContain('>Registration</h3>');
    expect(text(player)).toContain('Automatically enter tournaments');
  });

  it('says brackets cannot be shown without a reader, whatever the clock and the sync', () => {
    for (const syncError of [null, 'unavailable'] as const) {
      const words = panel({ reads: null, syncError });
      expect(words).toContain('Tournament brackets cannot be shown in this build yet.');
      expect(words).not.toContain('Loading the tournament');
    }
  });

  it('says brackets cannot be loaded while the revision read fails, and waits for the clock otherwise', () => {
    const failed = panel({ syncError: 'unavailable' });
    expect(failed).toContain('Tournament brackets cannot be loaded right now.');
    expect(failed).not.toContain('Loading the tournament');
    expect(panel({ syncError: 'unauthenticated' })).toContain('Tournament brackets cannot be loaded right now.');
    // No failure yet: the panel waits for the server's time before it names a slot's tournament.
    const waiting = panel({});
    expect(waiting).toContain('Loading the tournament…');
    expect(waiting).not.toMatch(/cannot be (loaded|shown)/);
    // Once the clock has the server's time, the card reads its tournament even if a later revision read failed.
    const clock = unsynced();
    clock.sync(start + 10 * MIN);
    const synced = panel({ clock, syncError: 'unavailable' });
    expect(synced).not.toContain('cannot be loaded');
    expect(synced).toContain('Loading the tournament…');
  });
});

describe('bout replays older than seven days (Task 22.5)', () => {
  const DAY = 86_400_000;
  /** Minutes from the start of `key` to the end of its replays: the end of its slot plus seven days. */
  const expiryMinute = (key: TournamentKey) => (TOURNAMENT_VIEWS[key].endsAtMs + 7 * DAY - TOURNAMENTS[key].startsAtMs) / MIN;
  const polled = (key: TournamentKey) => withoutTournamentLogs(TOURNAMENT_VIEWS[key]);
  const final = TOURNAMENT_VIEWS.completed.bouts.find(b => b.round === 3)!;
  const NOTE = 'These bout replays are no longer kept. Detailed replays are kept for seven days; the results stay.';

  it('offers each decided bout’s replay until seven days after the tournament ends, by display time', () => {
    const kept = bracket('completed', expiryMinute('completed') - 1 / MIN, { round: 1 }, polled('completed'));
    expect(count(kept, '>Watch replay<')).toBe(4);
    expect(text(kept)).not.toContain('no longer kept');
    const gone = bracket('completed', expiryMinute('completed'), { round: 1 }, polled('completed'));
    expect(gone).not.toContain('Watch replay');
    expect(count(text(gone), 'Replay no longer kept')).toBe(4);
    expect(text(gone)).toContain(NOTE);
    // The winners and how they won stay: they come from the result and its fight summary, not from the log.
    expect(count(text(gone), 'Winner:')).toBe(4);
  });

  it('shows a tournament older than seven days from its compacted bouts: fight summaries, results and placements, no replay', () => {
    const view = TOURNAMENT_VIEWS.aged;
    const fought = view.bouts.filter(b => b.revealedResult && !b.revealedResult.bye);
    expect(fought.length).toBeGreaterThan(0);
    for (const bout of fought) {
      expect(bout.revealedResult!.battleLog, bout.id).toBeUndefined();
      expect(bout.revealedResult!.fight, bout.id).toMatchObject({ durationMs: expect.any(Number), victoryReason: expect.any(String) });
    }
    const sample = TOURNAMENT_SAMPLES.find(s => s.id === tournamentId('aged'))!;
    expect(sample.asOfMs).toBeGreaterThanOrEqual(view.endsAtMs + 7 * DAY);
    const html = bracket('aged', (sample.asOfMs - TOURNAMENTS.aged.startsAtMs) / MIN, { round: 1 }, polled('aged'));
    expect(html).not.toContain('Watch replay');
    expect(text(html)).toContain('Replay no longer kept');
    expect(text(html)).toContain(NOTE);
    expect(text(html)).toMatch(/was defeated\.|tie-break decided it\.|larger share of health\./);
    expect(text(html)).toContain('Placements');
    // Its public completions were flipped by the same cleanup that compacted the logs.
    expect(view.placements.every(p => p.completion.replayExpiry.state === 'expired')).toBe(true);
  });


  it('says an old tournament link is no longer kept instead of a missing tournament, by the slot its id carries', () => {
    const tid = tournamentId('completed');
    const end = TOURNAMENT_VIEWS.completed.endsAtMs;
    const card = (failure: 'not-found' | 'unavailable', now: number) =>
      text(renderToStaticMarkup(createElement(TournamentCardNotice, { id: tid, failure, now, processedSlotIndex: null })));
    expect(card('not-found', end + 7 * DAY)).toContain('This tournament is no longer kept');
    expect(card('not-found', end + 7 * DAY)).toContain('Detailed replays are kept for seven days, and results stay in the recent results for 90 days.');
    expect(card('not-found', end + 100 * DAY)).toContain('This tournament is no longer kept');
    // Within seven days a missing view still means no tournament in that league; a failed read stays a failed read.
    expect(card('not-found', end + 7 * DAY - 1)).toContain('No tournament matches this selection.');
    expect(card('unavailable', end + 7 * DAY)).toContain('Tournament brackets cannot be loaded right now.');
    expect(card('unavailable', end + 7 * DAY)).not.toContain('no longer kept');
  });
});

// Patch 1.6 (spec "Tournaments", "Tournament entry stamina" and "Tournament prizes"): Registration words entry and the league prizes with
// the active rules (the revision read's version); a settled tournament's credit stays its own summary's.
describe('Registration under the active rules (Patch 1.6)', () => {
  it('writes the spec’s two prize rules from the rules, word for word', () => {
    expect(prizeRule(RULES_V1)).toBe(V1_PRIZES);
    expect(prizeRule(RULES_V2)).toBe(V2_PRIZES);
  });

  it('says what entry costs: v1 the larger of Arena and the tournament, v2 nothing', () => {
    expect(entryStamina(RULES_V1)).toBe(25);
    expect(entryStamina(RULES_V2)).toBe(0);
  });

  it('keeps seven entry rules: the six v1 rules then the v1 prize rule, and under v2 the free entry and the league prizes', () => {
    const v1 = entryRules('24', RULES_V1);
    expect(v1).toHaveLength(7);
    expect(entryRules('24')).toEqual(v1);
    expect(v1[0]).toBe('Entry needs automatic entry switched on, Arena scheduled for the evening (the tournament phase) and at least 25 stamina at the cutoff, the tournament’s 18:40 UTC start.');
    expect(v1[5]).toBe('The whole tournament costs stamina once. Every bout starts at full health, and an eliminated gladiator stays to spectate until the tournament ends.');
    expect(v1[6]).toBe(V1_PRIZES);
    expect(entryRules('24', RULES_V2)).toEqual([
      V2_ENTRY,
      'Tournaments run on Wednesdays and Saturdays at 18:40 UTC for one 80-minute evening slot. Entry works without an open browser.',
      'With automatic entry off, an Arena evening stays a normal Arena bout.',
      'A change made after a tournament’s cutoff applies from the next tournament.',
      'Each league holds its own bracket when at least 2 gladiators qualify; otherwise they fight regular Arena that slot.',
      'Tournament entry costs 0 stamina. Every bout starts at full health, and an eliminated gladiator stays to spectate until the tournament ends.',
      V2_PRIZES,
    ]);
    // The cutoff follows the clock setting under v2 too.
    expect(entryRules('12', RULES_V2)[1]).toContain('Wednesdays and Saturdays at 6:40\xA0PM UTC for one 80-minute evening slot.');
  });

  it('at 0 stamina under v2 asks for no stamina to enter, and keeps paid regular Arena', () => {
    const html = registration(worldFixture.serverNowMs, { rules: RULES_V2, optIn: true, owner: { evening: { kind: 'arena' }, stamina: 0 } });
    const words = text(html);
    expect(words).toContain('Stamina now 0 · 0 stamina for tournament entry');
    expect(words).not.toMatch(/needed at the cutoff|at least 25 stamina|costs stamina once/);
    expect(words).toContain('If no bracket forms, regular Arena still costs 25 stamina and needs enough stamina.');
    expect(rulesOf(html)).toEqual(entryRules('24', RULES_V2));
    expect(rulesOf(html).at(-1)).toBe(V2_PRIZES);
  });

  // The plan's regression: an old tournament's credit is its settled summary's, never today's rules.
  const ASTER_BUILD: BuildSnapshot = { rulesVersion: 'v2', classId: 'guardian', stance: 'balanced',
    allocations: { strength: 3, agility: 2, vitality: 3, endurance: 1, precision: 1 },
    equipment: { weapon: itemFixture(CATALOG_V1.items['sword:1:common']), offHand: itemFixture(CATALOG_V1.items['round-shield:1:common']),
      head: itemFixture(CATALOG_V1.items['iron-helmet:1:common']), body: itemFixture(CATALOG_V1.items['light-armor:1:common']), feet: null } };
  /** The `pair` tournament played again with its builds and seeds, its entrants frozen under the retained v2 rules. */
  function pairUnderV2() {
    const entrants = (['aster', 'severus'] as const).map(g => ({ gladiatorId: ARENA_GLADIATORS[g].id, activityId: tournamentActivityId('pair', g),
      seasonId: 'fixture-season-1', league: TOURNAMENTS.pair.league, slotIndex: tournamentSlotIndex('pair'), rating: 1000,
      fighter: makeFighter(ASTER_BUILD, 'arena', RULES_V2) }));
    let graph = buildBracket(entrants, 'fixture-pair-placement');
    for (let jobs = readyBouts(graph); jobs.length; jobs = readyBouts(graph)) {
      for (const job of jobs) graph = recordBout(graph, job.boutId, runBout(job, `fixture-pair-${job.boutId}-25`));
    }
    return graph;
  }

  it('keeps actual v1 credit beside active v2 registration', () => {
    const v1Summary = TOURNAMENT_OWNER_TIMELINES[tournamentActivityId('pair', 'aster')].summary!;
    expect(v1Summary.rewards).toMatchObject({ money: 100, renown: 60 });
    const registered = registration(worldFixture.serverNowMs, { rules: RULES_V2 });
    expect(rulesOf(registered).at(-1)).toBe(V2_PRIZES);
    expect(creditedText(v1Summary)).toBe('+100 gold, +60 renown');
    expect(text(bracket('pair', 85, { credited: v1Summary }))).toContain('Your placement: 1st. Credited: +100 gold, +60 renown.');

    // The Bronze v2 control: the same pair under v2 pays its Bronze winner 40 gold, and 50 + 10 renown.
    const graph = pairUnderV2();
    expect(graph.rulesVersion).toBe('v2');
    const winner = tournamentOutcomes(graph).find(o => o.place === 1)!;
    const asOf = tournamentAsOf('pair');
    const v2Summary = ownerTimeline(graph, winner, asOf).summary!;
    expect(v2Summary.rewards).toMatchObject({ money: 40, renown: 60 });
    const state = renderTournament(projectTournament(graph, tournamentOutcomes(graph), asOf), asOf, { viewerId: winner.gladiatorId });
    const html = renderToStaticMarkup(createElement(TournamentBracketView, { model: { state, round: state.currentRound, viewerId: winner.gladiatorId,
      credited: v2Summary, timeZone: 'UTC' }, onRound: noop, onWatch: noop }));
    expect(text(html)).toContain('Your placement: 1st. Credited: +40 gold, +60 renown.');
  });
});
