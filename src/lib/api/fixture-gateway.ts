import type { CommandResult, GameCommand } from '@contracts/commands';
import type { RevealedTimeline } from '@contracts/events';
import { DYE_MS, isDyeId, type DyeId } from '@domain/dyes';
import type { WeaponSkinId } from '@domain/weapon-skins';
import type { HistoryCounts, HistoryEntry, MarketListing, MarketPage, OwnerState, PaidLooks, PublicActor, SeasonView, DyeOn, DyeStock } from '@contracts/reads';
import { foxGold, type PetWords } from '@domain/pets';
import { validAppearance } from '@domain/appearance';
import { RULES_V1 } from '@domain/rules-v1';
import { RULES_V2 } from '@domain/rules-v2';
import { RULES_V3 } from '@domain/rules-v3';
import { RULES_V4 } from '@domain/rules-v4';
import { DAY_MS } from '@domain/daily-reward';
import type { GameGateway } from './gateway';
import { wornExtrasOf } from './looks';
import { parsePartyTripsRead, parsePetWordsRead, parseTripPetsRead, petKey, type TripPet } from './pets';
import {
  AWAY_RESULTS_LIMIT, BOUTS_PAGE, GatewayReadError, HISTORY_PAGE, boutOf, historyEntryOf, nextBoutsCursor, ownRewardsOf, parseBoutsRead, parseDungeonFightRef, parseHistoryRead, parseMarketRead,
  parseOwnRewardsRead, parseResultBoutsRead, parseResultsCursor, parseResultsSince, parseRestAfter, parseStandingOf, parseStandingsRead, type LastBout,
} from './reads';
import { replayKept } from '../replay-retention';
import { worldFixture } from '../../../tests/fixtures/domain';
import { AWAY_SAMPLE_REPLY, AWAY_SAMPLE_RESTS, AWAY_SAMPLE_SEEN_MS, AWAY_SAMPLE_TITLES, AWAY_SAMPLE_TOURNAMENT, awaySampleProgression, awaySampleResults, type AwaySample } from '../../../tests/fixtures/away-summary';
import { DUNGEON_BY_ACTIVITY, DUNGEON_BY_RUN, DUNGEON_SAMPLES } from '../../../tests/fixtures/dungeons';
import { REPLAY_SAMPLES, REPLAY_TIMELINES } from '../../../tests/fixtures/battles';
import { EXPEDITION_FIXTURES, EXPEDITION_SAMPLES, EXPEDITION_TIMELINES } from '../../../tests/fixtures/expeditions';
import { EXPEDITION_GLADIATORS } from '../../../tests/fixtures/expedition-ids';
import { ARENA_BATTLE_LOGS, ARENA_OWNER, ARENA_PROFILES, ARENA_SAMPLES, ARENA_STANDINGS, ARENA_TIMELINES, ARENA_WORLD_ACTORS, arenaStandingsPage } from '../../../tests/fixtures/arena';
import { PLATINUM_STANDINGS, V3_EVENING_ID, V3_EVENING_PUBLIC_BOUTS, v3EveningResult, v3EveningTimeline, withRareSpear } from '../../../tests/fixtures/evening-v3';
import { TOURNAMENT_OWNER_TIMELINES, TOURNAMENT_SAMPLES, TOURNAMENT_VIEWS, TOURNAMENT_VIEWS_BY_ID } from '../../../tests/fixtures/tournaments';
import { buildHistoryFixtures } from '../../../tests/fixtures/history';
import { RESULTS_FIXTURE, resultPages } from '../../../tests/fixtures/results';
import { FIXTURE_MARKET, FIXTURE_MARKET_HISTORY, marketPages } from '../../../tests/fixtures/market';
import { FIXTURE_SEASONS } from '../../../tests/fixtures/seasons';
import { RESTING_ACTOR, RESTING_OWNER, RESTING_PROFILE, restingActor } from '../../../tests/fixtures/resting';
import { HER_ARMOR_ACTORS } from '../../../tests/fixtures/her-armor';
import { FIXTURE_INBOX, FIXTURE_MESSAGES, FIXTURE_NOTIFICATIONS } from '../../../tests/fixtures/messages';
import { myBoutTimelines } from '../../../tests/fixtures/my-bouts';
import { PATCH_1_4, SEED_PATCHES, linkNotes } from '../../../tests/fixtures/patches';
import { profileCards } from '../../../tests/fixtures/profile-cards';
import { ASTER_TITLES, ASTER_TITLE_PROGRESS, titleNoticeCount, withAsterTitles } from '../../../tests/fixtures/titles';
import { PATCH } from '../patch';
import { withoutTournamentLogs } from '../../game/tournament-stage';
import { demoGladiator, FIXTURE_PETS, FIXTURE_TITLES } from '../../game/demo-world';
import { CATALOG_V1 } from '@domain/catalog-v1';
import { fixtureUuid } from '../../../tests/fixtures/arena-ids';

/** Sample replays the fixture game page links to. */
export const FIXTURE_REPLAYS: readonly { activityId: string; label: string }[] = REPLAY_SAMPLES;
/** Sample party runs the fixture game page can link to. */
export const FIXTURE_DUNGEONS: readonly { activityId: string; label: string }[] = DUNGEON_SAMPLES;
/** Sample expeditions the fixture game page links to. */
export const FIXTURE_EXPEDITIONS: readonly { activityId: string; label: string }[] = EXPEDITION_SAMPLES;
/** Sample Arena activities the fixture game page opens in its Arena card, with each entrant's gladiator. */
export const FIXTURE_ARENA: readonly { activityId: string; label: string; gladiatorId: string }[] = ARENA_SAMPLES;
/**
 * Sample tournaments the fixture game page opens in its Tournaments panel (engine-generated public views), with the
 * server time each was projected at.
 */
export const FIXTURE_TOURNAMENTS: readonly { id: string; label: string; asOfMs: number }[] = TOURNAMENT_SAMPLES;
// The owner's own settled tournament activities carry its credited summary, read by the Tournaments panel (Task 19 2b).
const SAMPLE_TIMELINES = { ...REPLAY_TIMELINES, ...EXPEDITION_TIMELINES, ...ARENA_TIMELINES, ...TOURNAMENT_OWNER_TIMELINES };
/**
 * 2.0 (tests/fixtures/evening-v3.ts): Aster's last Arena evening of three bouts under rules v3, from her credited samples' logs. Its timeline
 * can be read in every preview (nothing lists it there); the rules-v3 preview (`?rules=v3`) lists it in My bouts and Everyone's results.
 */
const V3_EVENING = v3EveningTimeline({ win: ARENA_BATTLE_LOGS.ownerHumanWin, loss: ARENA_BATTLE_LOGS.ownerHumanLoss, npc: ARENA_BATTLE_LOGS.ownerNpcWin });
/**
 * Patch 1.9 Task 27: the gladiators' public history (tests/fixtures/history.ts), as the `gladiator_history_reads` view rows, and the kept
 * tournament runs' replays it adds (another gladiator's: no owner summary).
 */
const HISTORY = buildHistoryFixtures(SAMPLE_TIMELINES, TOURNAMENT_VIEWS);
const FIXTURE_TIMELINES = { ...SAMPLE_TIMELINES, ...HISTORY.timelines, [V3_EVENING_ID]: V3_EVENING };
/** The history entries by gladiator and kind, newest first by `foughtAtMs`, then by `entryId` (the live read's order), each read through `historyEntryOf`. */
const HISTORY_ENTRIES: ReadonlyMap<string, HistoryEntry[]> = (() => {
  const lists = new Map<string, HistoryEntry[]>();
  for (const row of HISTORY.rows) {
    const entry = historyEntryOf(row, row.kind);
    if (!entry) throw new Error(`The fixture history row ${row.entry_id} cannot be read`);
    const key = `${row.gladiator_id}|${row.kind}`;
    lists.set(key, [...(lists.get(key) ?? []), entry]);
  }
  for (const list of lists.values()) list.sort((p, q) => q.foughtAtMs - p.foughtAtMs || (p.entryId < q.entryId ? -1 : p.entryId > q.entryId ? 1 : 0));
  return lists;
})();
/**
 * The owner plus the current slot's Arena entrants, warming up at the fixture time (minute 40), Otho, resting at home
 * (Task 23.9: listed, not drawn in the camp), and (2.0.8) two women in armor training in the yard, so the camp draws her cut.
 */
/** A fixture actor wearing the title the preview gives its name (`FIXTURE_TITLES`: the owner, the Arena gladiators and the crowd), or none. */
const titled = (actor: PublicActor): PublicActor => (FIXTURE_TITLES[actor.name] ? { ...actor, title: FIXTURE_TITLES[actor.name] } : actor);
const FIXTURE_WORLD = { ...worldFixture, actors: [...worldFixture.actors, ...ARENA_WORLD_ACTORS, RESTING_ACTOR, ...HER_ARMOR_ACTORS].map(titled) };
const OWNER_ID = RESTING_OWNER.gladiatorId;
/**
 * The public profiles with their card data (Task 11c): sample builds, creation times and each standings row's record. Aster, the preview's
 * own gladiator, owns the Arena banner (Patch 1.6: her card shows its pill, and her shop says Owned).
 */
const BASE_PROFILES = profileCards({ ...ARENA_PROFILES, [RESTING_ACTOR.gladiatorId]: RESTING_PROFILE }, Object.values(ARENA_STANDINGS).flat(), ARENA_OWNER,
  worldFixture.serverNowMs, new Set([OWNER_ID]));
/**
 * Patch 1.7: each profile's actor wears its preview title; the card counts the titles earned: Aster's 8, Lucilla's 9 (the mockup's), and one
 * for anyone else who wears a title.
 */
const FIXTURE_PROFILES: typeof BASE_PROFILES = Object.fromEntries(Object.entries(BASE_PROFILES).map(([id, profile]) => {
  const actor = titled(profile.actor);
  return [id, { ...profile, actor, titlesEarned: id === OWNER_ID ? 8 : actor.name === 'Lucilla' ? 9 : actor.title ? 1 : 0,
    titles: id === OWNER_ID ? ASTER_TITLES.map(title => title.id) : actor.title ? [actor.title] : [],
    achievements: id === OWNER_ID ? { arenaWins: ASTER_TITLE_PROGRESS['arena-wins'], bestTournament: 2 as const, dungeonClears: 0, expeditionsWon: ASTER_TITLE_PROGRESS['expeditions-won'] } : null }];
}));
/** The owner's cosmetics: the Arena banner, bound to her account as a bought one is. */
const OWNER_COSMETICS: OwnerState['ownedCosmetics'] = [{ catalogId: 'banner', catalogVersion: 'v1', binding: 'bound' }];

/** The opt-in demo bag (`?mode=fixture&bag=demo`): 18 extra catalog items, with duplicates, for looking at a fuller inventory, and (patch 1.9) five sales to buy back. */
const DEMO_BAG = ['sword:1:common', 'sword:1:common', 'sword:1:uncommon', 'sword:5:common', 'axe:1:common', 'spear:1:rare', 'bow:5:renown',
  'round-shield:1:common', 'round-shield:1:common', 'leather-hood:1:common', 'iron-helmet:1:uncommon', 'light-armor:1:common', 'light-armor:1:common',
  'heavy-armor:5:common', 'light-boots:1:common', 'light-boots:1:common', 'light-boots:1:common', 'heavy-boots:1:rare'];
function withDemoBag(owner: OwnerState): OwnerState {
  const items = DEMO_BAG.flatMap((catalogId, index) => {
    const entry = CATALOG_V1.items[catalogId];
    return entry ? [{ id: fixtureUuid(`demo-bag-${index}`), ownerId: owner.inventory[0]?.ownerId ?? 'aster', catalogId, catalogVersion: CATALOG_V1.version,
      tier: entry.tier, rarity: entry.rarity, stats: structuredClone(entry.stats), quantity: 1, origin: 'shop' as const, binding: entry.binding, reservation: null }] : [];
  });
  const potions: OwnerState['inventory'] = (['stamina-potion', 'health-potion'] as const).map((catalogId, index) => {
    const entry = CATALOG_V1.potions[catalogId];
    return { id: fixtureUuid(`demo-${catalogId}`), ownerId: owner.inventory[0]?.ownerId ?? 'aster', catalogId, catalogVersion: CATALOG_V1.version,
      tier: entry.tier, rarity: entry.rarity, stats: structuredClone(entry.stats), quantity: index === 0 ? 3 : 2, origin: 'shop', binding: entry.binding, reservation: null };
  });
  return { ...owner, inventory: [...owner.inventory, ...items, ...potions] as OwnerState['inventory'], buyBack: demoSales(owner.inventory[0]?.ownerId ?? 'aster') };
}
/**
 * Patch 1.9: the demo bag's Buy back list, the mockup's five sales of this game day (the fixture's server time), newest first: a rare
 * Sword L5 sold for 39 gold, an uncommon Iron helmet L5 for 34, two Round shields for 7 each and Heavy boots for 10. The preview refuses
 * the `buy-back` command, as it refuses every command.
 */
function demoSales(ownerId: string): OwnerState['buyBack'] {
  const now = worldFixture.serverNowMs, gameDay = 14_400_000, expiresAtMs = (Math.floor(now / gameDay) + 1) * gameDay;
  // Minutes before the fixture's time, all inside its game day (it began at 00:00 UTC, 40 minutes before; fix round 1).
  const sales: [string, number, number][] = [['sword:5:rare', 39, 5], ['iron-helmet:5:uncommon', 34, 12], ['round-shield:1:common', 7, 24], ['round-shield:1:common', 7, 24],
    ['heavy-boots:1:common', 10, 36]];
  return sales.flatMap(([catalogId, price, minutesAgo], index) => {
    const entry = CATALOG_V1.items[catalogId];
    return entry ? [{ saleId: 5 - index, price, soldAtMs: now - minutesAgo * 60_000, expiresAtMs,
      item: { id: fixtureUuid(`demo-sale-${index}`), ownerId, catalogId, catalogVersion: CATALOG_V1.version, tier: entry.tier, rarity: entry.rarity,
        stats: structuredClone(entry.stats), quantity: 1, origin: 'shop' as const, binding: entry.binding, reservation: null } }] : [];
  });
}
/**
 * The seasons newest first, each with the rules version that opened it (Patch 1.6): the current sample season was opened under the
 * economy's v2 (its card lists every league's prizes), the closed one before it under v1.
 */
const FIXTURE_SEASON_VIEWS: readonly SeasonView[] = FIXTURE_SEASONS.map(season => ({ ...season,
  rulesVersion: season.closedAtMs === null ? RULES_V2.version : RULES_V1.version }));
/**
 * The one trip the preview says was followed by a Rest: the Woodland sample's gladiator (Aster) at the end of its trip. The
 * Mountain and Outpost samples are followed by another expedition, and nobody else's trips are in the preview.
 */
/**
 * The preview's patch history: patch 1.4 and the M26 seed, newest first, the sample patch notes linked to the patches they read like (the
 * Evening Arena note to 1.1, the look note to 1.2).
 */
const FIXTURE_PATCHES = [PATCH_1_4, ...linkNotes(SEED_PATCHES, { '1.1': 1, '1.2': 2 })];
const WOODLAND_REST = { gladiatorId: EXPEDITION_GLADIATORS.aster.id.toLowerCase(),
  tripEndMs: EXPEDITION_TIMELINES[EXPEDITION_FIXTURES.woodland.activityId].stages.at(-1)!.endsAtMs };

/**
 * 2.0.7: the preview's pets' words (the crowd's `FIXTURE_PETS`: Talia's winged cat Mochi and Dara's tabby cat), by `petKey`, and the pets of
 * two trips: Aster's Woodland Path took her camp dog in its honey coat, and Dara's expedition left her tabby cat in camp.
 */
const FIXTURE_PET_WORDS: ReadonlyMap<string, PetWords> = new Map(Object.entries(FIXTURE_PETS).map(([name, sample]) =>
  [petKey({ gladiatorId: demoGladiator(name)!.gladiatorId, pet: sample.pet }), sample.words] as const));
const FIXTURE_TRIP_PETS: ReadonlyMap<string, TripPet> = new Map<string, TripPet>([
  [EXPEDITION_FIXTURES.woodland.activityId, { gladiatorId: EXPEDITION_GLADIATORS.aster.id, pet: 'camp-dog', coat: 'honey', along: true }],
  ...Object.entries(FIXTURE_PETS).flatMap(([name, sample]): [string, TripPet][] => {
    const crowd = demoGladiator(name)!;
    return sample.stays ? [[crowd.activityId, { gladiatorId: crowd.gladiatorId, pet: sample.pet, coat: sample.words.coat, along: false }]] : [];
  }),
]);
/** The last bout stage of a fixture timeline, as the live read's names query gives it. */
function lastBoutOf(timeline: RevealedTimeline): LastBout | null {
  const stage = timeline.stages.filter(s => s.kind === 'bout' && s.battleLog).at(-1);
  const log = stage?.battleLog;
  return stage && log ? { label: stage.label, tieBreakReason: log.tieBreakReason, participants: log.participants.map(p => ({ id: p.id, gladiatorId: p.gladiatorId, name: p.name })) } : null;
}
/**
 * The owner's bouts the preview lists (tests/fixtures/my-bouts.ts, out of the timelines above), newest first, built through the live read's own `boutOf` from each
 * timeline's summary: a bout starts one slot before it settles, and its last bout's names are known only while its replay is kept at
 * the fixture's server time, as the live read asks for them only then. `result` is what the live read's Won/Lost filter looks at.
 */
function fixtureBout(timeline: RevealedTimeline) {
  const summary = timeline.summary!, slotMs = RULES_V1.clock.slotMs, slotIndex = Math.floor((summary.settledAtMs - 1) / slotMs);
  const kept = replayKept(summary.replayExpiry, worldFixture.serverNowMs);
  // A v3 evening's bouts are named from their own stages, by round, as the live read reads them (`readLastBouts`' byOrdinal).
  const boutStages = kept && summary.bouts ? new Map(timeline.stages.filter(s => s.kind === 'bout' && s.battleLog)
    .map(s => [Number(s.id.split(':').at(-1)), lastBoutOf({ ...timeline, stages: [s] })!] as const)) : null;
  const bout = boutOf({ activityId: timeline.activityId, gladiatorId: OWNER_ID, slotIndex, startsAtMs: summary.settledAtMs - slotMs,
    kind: summary.resolvedKind, summary, lastBout: kept ? lastBoutOf(timeline) : null, boutStages });
  return { slotIndex, result: summary.result, bout };
}
const FIXTURE_BOUTS = myBoutTimelines(FIXTURE_TIMELINES).map(fixtureBout);
/** The rules-v3 preview's list: the evening first (its slot is the newest), then the same bouts. */
const FIXTURE_BOUTS_V3 = [fixtureBout(V3_EVENING), ...FIXTURE_BOUTS];
/** The rules-v3 preview's Everyone results: the evening's public row first, then the same rows, paged as the live read pages them. */
const RESULTS_V3 = resultPages([v3EveningResult(V3_EVENING), ...RESULTS_FIXTURE.flatMap(page => page.rows)]);

/**
 * Pure local preview: no transport, auth session, storage, clock, or side effects. Commands are refused; the owner's
 * presence is answered (Task 23.9). `resting` (the game page's `?mode=fixture&as=resting`) previews the owner's gladiator
 * resting at home in the current slot: drawn nowhere in the camp, and with no `restingUntilSlot` until this preview has
 * answered a presence, then the next slot, as the server answers it (Task 23.8).
 */
export type LooksSample = 'supporter' | 'arena' | 'none' | 'camp-dog';
export function createFixtureGateway(options: { resting?: boolean; bag?: 'demo'; away?: AwaySample; rules?: 'v3' | 'v4'; looks?: LooksSample } = {}): GameGateway {
  const resting = options.resting === true, away = options.away;
  // 2.0 (`?mode=fixture&rules=v3`): the revision names rules v3, Aster wears the rare Spear, and her last evening, a Platinum page and the
  // seasons opened under v3 show; every other preview keeps its v2 texts and samples unchanged.
  // 2.0.3 (`?rules=v4`): the same samples as the rules-v3 preview, with the revision and the open season naming rules v4 (the Arena
  // class balance's health and armor).
  const v3 = options.rules === 'v3' || options.rules === 'v4';
  const previewVersion = options.rules === 'v4' ? RULES_V4.version : RULES_V3.version;
  const boutRows = v3 ? FIXTURE_BOUTS_V3 : FIXTURE_BOUTS, resultRows = v3 ? RESULTS_V3 : RESULTS_FIXTURE;
  const seasonViews = v3 ? FIXTURE_SEASON_VIEWS.map(season => (season.closedAtMs === null ? { ...season, rulesVersion: previewVersion } : season)) : FIXTURE_SEASON_VIEWS;
  /** The resting preview: whether a presence has been answered since the gladiator began resting. */
  let signalled = false;
  // Opt-in paid Looks samples keep the earned Arena banner, so None and Supporter exercise its override.
  const looks: PaidLooks | undefined = options.looks ? { banner: options.looks === 'supporter' ? 'supporter' : options.looks === 'arena' ? 'arena' : null,
    pet: options.looks === 'supporter' || options.looks === 'camp-dog' ? 'camp-dog' : null } : undefined;
  const sampleActor = (actor: PublicActor) => looks && actor.gladiatorId === OWNER_ID ? { ...actor, looks } : actor;
  const baseWorld = resting ? { ...FIXTURE_WORLD, actors: FIXTURE_WORLD.actors.map(a => (a.gladiatorId === OWNER_ID ? restingActor(a) : a)) } : FIXTURE_WORLD;
  const world = looks ? { ...baseWorld, actors: baseWorld.actors.map(sampleActor) } : baseWorld;
  const baseProfiles = resting ? { ...FIXTURE_PROFILES, [OWNER_ID]: { ...FIXTURE_PROFILES[OWNER_ID], actor: restingActor(FIXTURE_PROFILES[OWNER_ID].actor) } } : FIXTURE_PROFILES;
  const profiles = looks ? { ...baseProfiles, [OWNER_ID]: { ...baseProfiles[OWNER_ID], actor: sampleActor(baseProfiles[OWNER_ID].actor) } } : baseProfiles;
  // 2.0.4: the preview's dye stock (2 gold, 1 silver) and worn extras live in memory; buy-dye, use-dye and set-looks change only these.
  const dyeStock: DyeStock = { unused: { gold: 2, silver: 1 }, running: {} };
  /** 2.0.7: the pets reported in this preview (by `petKey`), as `report_pet` (SQL74 C4) keeps them: once each, five a day. */
  const reportedPets = new Set<string>();
  /** 2.0.7 Task 13: the (real) UTC days the preview's fox was found on. */
  const foxDays = new Set<number>();
  const wornExtras: { weaponSkin?: WeaponSkinId | null; armorDye?: DyeOn | null; weaponDye?: DyeOn | null; showWeapon?: boolean; showShield?: boolean } = {};
  const unavailable = async (): Promise<never> => {
    throw Object.assign(new Error('This read is unavailable in the fixture preview.'), { code: 'unavailable' as const });
  };
  let seenMs = away ? AWAY_SAMPLE_SEEN_MS : FIXTURE_INBOX.notificationsSeenMs;
  const notifications = away ? awaySampleResults(away) : FIXTURE_NOTIFICATIONS;
  const sampleMessages = away === 'big' ? [AWAY_SAMPLE_REPLY, FIXTURE_MESSAGES[0]] : FIXTURE_MESSAGES;
  const summaryProgression = away ? { ...ARENA_OWNER.progression, ...awaySampleProgression(away) } : ARENA_OWNER.progression;
  const sampleTitles = away === 'big' ? AWAY_SAMPLE_TITLES : away ? [] : ASTER_TITLES;
  return {
    supporterShop: async () => ({ checkoutOpen: true, orders: [], catalog: [
      { sku: 'supporter-banner', amountMinor: 299, currency: 'USD', renownPrice: null, maxPerAccount: 1 },
      { sku: 'camp-dog', amountMinor: 399, currency: 'USD', renownPrice: null, maxPerAccount: 1 },
      { sku: 'bag-slots', amountMinor: 199, currency: 'USD', renownPrice: 300, maxPerAccount: 3 },
    ] }),
    checkout: async () => ({ ok: false, code: 'unavailable' }),
    // Patch 2.0.3: the fixture preview shows no welcome gift (its command is refused like every other).
    welcomeGift: async () => 'none' as const,
    // Patch 2.0.5: nor any gift card.
    openGifts: async () => [],
    command: async <T,>(input: GameCommand): Promise<CommandResult<T>> => {
      if (input.kind === 'buy-dye' || input.kind === 'use-dye') {
        if (!isDyeId(input.color)) return { ok: false, code: 'invalid' };
        const stock = dyeStock.unused[input.color] ?? 0;
        if (input.kind === 'buy-dye') {
          dyeStock.unused[input.color] = stock + 1;
          return { ok: true, receiptId: crypto.randomUUID(), value: { color: input.color, unused: stock + 1 } as T };
        }
        if (stock < 1) return { ok: false, code: 'not-found' };
        // A running color (end in the future) extends by 30 days from its end; otherwise a run starts now (as SQL70 does).
        const running = dyeStock.running[input.color];
        const endsAtMs = (running !== undefined && running > worldFixture.serverNowMs ? running : worldFixture.serverNowMs) + DYE_MS;
        dyeStock.unused[input.color] = stock - 1; dyeStock.running[input.color] = endsAtMs;
        return { ok: true, receiptId: crypto.randomUUID(), value: { color: input.color, endsAtMs, unused: stock - 1 } as T };
      }
      if (input.kind === 'set-looks') {
        const on = (color: DyeId | null | undefined): DyeOn | null | undefined =>
          color === undefined ? undefined : color === null ? null : dyeStock.running[color] !== undefined ? { color, endsAtMs: dyeStock.running[color]! } : null;
        const armorDye = on(input.armorDye), weaponDye = on(input.weaponDye);
        Object.assign(wornExtras, ...[
          input.weaponSkin !== undefined ? { weaponSkin: input.weaponSkin } : {}, armorDye !== undefined ? { armorDye } : {}, weaponDye !== undefined ? { weaponDye } : {},
          input.showWeapon !== undefined ? { showWeapon: input.showWeapon } : {}, input.showShield !== undefined ? { showShield: input.showShield } : {}]);
        return { ok: true, receiptId: crypto.randomUUID(), value: { ...wornExtras } as T };
      }
      if (input.kind === 'report-pet') {
        // The preview's own gladiator is Aster (its demo crowd's pets are somebody else's); a pet without words has nothing to report.
        const key = petKey({ gladiatorId: input.gladiatorId, pet: input.pet });
        if (input.gladiatorId.toLowerCase() === ARENA_OWNER.gladiatorId.toLowerCase()) return { ok: false, code: 'own-pet' };
        const words = FIXTURE_PET_WORDS.get(key);
        if (!words || (!words.name && words.lines.length === 0)) return { ok: false, code: 'nothing-to-report' };
        if (reportedPets.has(key)) return { ok: false, code: 'already-reported' };
        if (reportedPets.size >= 5) return { ok: false, code: 'daily-limit' };
        reportedPets.add(key);
        return { ok: true, receiptId: crypto.randomUUID(), value: { reported: true } as T };
      }
      if (input.kind === 'find-fox') {
        // The preview's fox: the first find of a day drops Aster's level gold (as `find_fox`'s gold prize); later that day, already-found.
        const day = Math.floor(Date.now() / DAY_MS);
        if (foxDays.has(day)) return { ok: false, code: 'already-found' };
        foxDays.add(day);
        return { ok: true, receiptId: crypto.randomUUID(), value: { prize: 'gold', gold: foxGold(ARENA_OWNER.progression.level), soldFor: 0 } as T };
      }
      if (!away || input.kind !== 'see-notifications') return { ok: false, code: 'unavailable' };
      if (!Number.isSafeInteger(input.upToMs) || input.upToMs < 0) return { ok: false, code: 'invalid' };
      seenMs = Math.max(seenMs, Math.min(input.upToMs, worldFixture.serverNowMs));
      return { ok: true, receiptId: '', value: { seenMs } as T };
    },
    sendPresence: async () => { signalled = true; return { ok: true }; },
    // The owner fixture with the rating and renown of its credited Arena samples (resting, in the resting preview), and the inbox
    // the sample messages make (tests/fixtures/messages.ts). Patch 1.7: Aster's 8 titles and the mockup's progress, wearing Founder
    // (tests/fixtures/titles.ts); her history notice counts as new in the inbox, as the server counts it (Task 11).
    owner: async () => {
      const owner = withAsterTitles({ ...(resting ? { ...structuredClone(RESTING_OWNER), restingUntilSlot: signalled ? RESTING_OWNER.processedSlotIndex + 1 : null }
        : (options.bag === 'demo' ? withDemoBag : (o: OwnerState) => o)((v3 ? withRareSpear : (o: OwnerState) => o)(structuredClone(ARENA_OWNER)))), inbox: { ...structuredClone(FIXTURE_INBOX),
        ...(away === 'small' ? { unread: 0, readIds: sampleMessages.map(message => message.id).sort((a, b) => a - b) } : {}),
        ...(away === 'big' ? { readIds: [] } : {}),
        newNotifications: notifications.filter(note => note.settledAtMs > seenMs).length + titleNoticeCount(sampleTitles, seenMs), notificationsSeenMs: seenMs },
        ownedCosmetics: structuredClone(OWNER_COSMETICS),
        ...(looks ? { looks: { banner: looks.banner ?? 'none', pet: looks.pet, owned: ['supporter-banner', 'camp-dog'] as const, bagSlotsBought: 0,
          dyes: structuredClone(dyeStock), ...wornExtras } } : {}),
        dailyReward: { day: 3, missed: false, nextDayAtMs: (Math.floor(worldFixture.serverNowMs / DAY_MS) + 1) * DAY_MS, claimed: null },
        staminaPotions: { drunkToday: 0, nextGameDayAtMs: (Math.floor(worldFixture.serverNowMs / 14_400_000) + 1) * 14_400_000 },
        // 2.0.3 Potions place: off, as for a new gladiator (the preview refuses commands, so it stays off).
        autoStaminaPotions: false });
      if (!looks) delete owner.looks;
      return away ? { ...owner, wornTitle: null, titles: structuredClone([...sampleTitles]), progression: { ...summaryProgression } } : owner;
    },
    // The sample messages, newest first (a copy each time), each patch note with the number of the patch that links it; no network.
    messages: async () => sampleMessages.map(m => ({ ...structuredClone(m),
      patch: m.kind === 'patch-notes' ? FIXTURE_PATCHES.find(p => p.messageId === m.id)?.number ?? null : null })),
    // The preview's history, 20 at a time as the live read pages it (a copy each time); no network.
    patches: async beforeSortKey => {
      const older = FIXTURE_PATCHES.filter(p => beforeSortKey === undefined || p.sortKey < beforeSortKey);
      return { items: structuredClone(older.slice(0, 20)), more: older.length > 20 };
    },
    // The sample notifications, newest first (a copy each time); no network.
    notifications: async () => ({ items: structuredClone([...notifications]), newestSettledMs: notifications.length ? Math.max(...notifications.map(n => n.settledAtMs)) : null }),
    resultsSince: async (gladiatorId, sinceMs) => {
      const id = parseResultsSince(gladiatorId, sinceMs), serverNowMs = worldFixture.serverNowMs;
      const items = id === OWNER_ID ? notifications.filter(note => note.settledAtMs > sinceMs && note.settledAtMs <= serverNowMs).slice(0, AWAY_RESULTS_LIMIT) : [];
      const progression = items.length && items.length < AWAY_RESULTS_LIMIT ? { level: summaryProgression.level, xp: summaryProgression.xp } : null;
      return { items: structuredClone(items), newestSettledMs: items[0]?.settledAtMs ?? null, serverNowMs, progression };
    },
    ...(away ? { rested: async (ids?: readonly string[]) => away === 'big'
      ? structuredClone(AWAY_SAMPLE_RESTS.filter(rest => !ids || ids.includes(rest.activityId))) : [] } : {}),
    // The owner's own Arena and tournament bouts, newest first, paged and filtered as the live read does (a copy each time; no network):
    // a malformed cursor or filter is `unavailable`, the cursor is the last fetched row's slot, and a well-formed one below every bout
    // ends the list.
    bouts: async (filter, cursor) => {
      const options = parseBoutsRead(filter, cursor);
      // Won and Lost: every row of that result and every evening holding a bout of it, as the live read's filter (Task 16 fix round 1).
      const holds = (row: (typeof boutRows)[number]) => options.result === null || row.result === options.result
        || !!row.bout?.evening?.bouts.some(bout => bout.result === options.result);
      const fetched = boutRows.filter(row => (options.before === null || row.slotIndex < options.before) && holds(row)).slice(0, BOUTS_PAGE);
      return structuredClone({ rows: fetched.flatMap(row => (row.bout ? [row.bout] : [])), nextCursor: nextBoutsCursor(fetched.length, fetched.at(-1)?.slotIndex) });
    },
    // The fixture world's slot is published (Task 23.2's published slot, C5).
    world: async () => ({ ...structuredClone(world), publishedSlotIndex: worldFixture.slotIndex }),
    // The preview is up to date: the newest patch is this build's, and its texts are the 1.6 economy's (rules version v2, Patch 1.6).
    revision: async () => ({ revision: worldFixture.revision, serverNowMs: worldFixture.serverNowMs, slotIndex: worldFixture.slotIndex, publishedSlotIndex: worldFixture.slotIndex,
      latestPatch: PATCH, rulesVersion: v3 ? previewVersion : RULES_V2.version, notices: [] }),
    // Sample timelines with engine-generated battle logs; every other activity stays unavailable. Expedition and Arena
    // samples hold every stage of their slot (no clock here): views show only the stages revealed by their display time.
    timeline: async id => {
      const dungeon = DUNGEON_BY_ACTIVITY.get(id);
      if (dungeon) return structuredClone(dungeon.timeline);
      return Object.hasOwn(FIXTURE_TIMELINES, id) ? structuredClone(FIXTURE_TIMELINES[id]) : unavailable();
    },
    // A replay's fighters' looks, from the fixture world's own actors (no network): a gladiator the preview does not know is absent.
    looks: async (ids, onTitles) => {
      const known = world.actors.filter(a => ids.includes(a.gladiatorId));
      onTitles?.(Object.fromEntries(known.map(a => [a.gladiatorId, a.title ?? null])));
      return new Map(known.map(a => [a.gladiatorId, {
        appearance: validAppearance(a.appearance) ? a.appearance : null,
        skin: a.looks?.skin ?? null,
        // 2.0.4: the worn extras, as the live read gives them.
        ...(a.looks ? { extras: wornExtrasOf(a.looks) } : {}),
      }] as const));
    },
    // 2.0.7: the sample pets' words and trips (no network, a copy each time), with the live reads' rules: at most 16 pets, an id that is not a
    // gladiator's or an unknown pet is not asked, and a pet without words is absent; a malformed or too long trip list is `unavailable`.
    petWords: async refs => new Map(parsePetWordsRead(refs).flatMap(ref => {
      const words = FIXTURE_PET_WORDS.get(petKey(ref));
      return words ? [[petKey(ref), structuredClone(words)] as const] : [];
    })),
    tripPets: async activityIds => new Map(parseTripPetsRead(activityIds).flatMap(id => {
      const trip = FIXTURE_TRIP_PETS.get(id);
      return trip ? [[id, { ...trip }] as const] : [];
    })),
    // No other member's trip is in the preview: none, with the live read's rule for a malformed ask.
    partyTrips: async (gladiatorIds, run) => { parsePartyTripsRead(gladiatorIds, run); return new Map(); },
    // Whether a trip's next slot was a Rest (no network): true only for the Woodland sample, and a malformed argument is `unavailable`,
    // as the live read refuses it.
    restAfter: async (gladiatorId, tripEndMs) => {
      const next = parseRestAfter(gladiatorId, tripEndMs);
      return next.gladiatorId === WOODLAND_REST.gladiatorId && tripEndMs === WOODLAND_REST.tripEndMs;
    },
    profile: async id => (Object.hasOwn(profiles, id) ? structuredClone(profiles[id]) : unavailable()),
    // The seasons newest first: the current one (open, rules v2) and the closed season before it (v1), built with seasonAt.
    seasons: async () => structuredClone([...seasonViews]),
    // Pages of at most 50 rows, with the live read's rules: the season is the cursor's (`season:rank`), else the named one, else
    // the current season; a closed season serves its archive. A malformed league, cursor or season id, or a named season the
    // fixtures lack, is `unavailable`; a well-formed cursor of another season ends the list with an empty page.
    standings: async (league, cursor, seasonId) => {
      if (!['bronze', 'silver', 'gold', 'platinum', 'diamond', 'champion'].includes(league)) throw new GatewayReadError('unavailable');
      const read = parseStandingsRead(cursor, seasonId);
      if (read.cursor === null && read.seasonId !== null && !FIXTURE_SEASONS.some(s => s.seasonId === String(read.seasonId))) throw new GatewayReadError('unavailable');
      // The rules-v3 preview's current season has a Platinum page (one page: no cursor).
      const current = read.cursor === null && (read.seasonId === null || String(read.seasonId) === FIXTURE_SEASONS[0].seasonId);
      if (v3 && league === 'platinum' && current) return { league, seasonId: FIXTURE_SEASONS[0].seasonId, archived: false, rows: structuredClone(PLATINUM_STANDINGS), nextCursor: null };
      return arenaStandingsPage(league, read.cursor ? String(read.cursor.season) : read.seasonId !== null ? String(read.seasonId) : FIXTURE_SEASONS[0].seasonId,
        read.cursor?.after ?? 0);
    },
    // One gladiator's row of the current season ('1', open: ARENA_STANDINGS), with its rank in the whole league, or null; a
    // malformed league or gladiator id is `unavailable`, as the live read refuses it.
    standingOf: async (league, gladiatorId) => {
      const id = parseStandingOf(league, gladiatorId);
      const row = ARENA_STANDINGS[league].find(r => r.gladiatorId === id);
      return row ? structuredClone(row) : null;
    },
    // Public tournament views, each projected at its own server time (no clock here): the panel shows only the results
    // its display time has reached. As the live read, a view carries each fought bout's fight summary and no battle log;
    // the log of a revealed bout loads on demand. Every other tournament id stays unavailable.
    tournament: async id => (Object.hasOwn(TOURNAMENT_VIEWS_BY_ID, id) ? withoutTournamentLogs(structuredClone(TOURNAMENT_VIEWS_BY_ID[id])) : unavailable()),
    tournamentLog: async boutId => {
      const id = typeof boutId === 'string' ? boutId.split(':').slice(0, 3).join(':') : '';
      if (!Object.hasOwn(TOURNAMENT_VIEWS_BY_ID, id)) return unavailable();
      const log = TOURNAMENT_VIEWS_BY_ID[id].bouts.find(b => b.id === boutId)?.revealedResult?.battleLog;
      if (!log) throw Object.assign(new Error('This bout has no revealed log in the fixture preview.'), { code: 'not-found' as const });
      return structuredClone(log);
    },
    dungeonFight: async (runId, ordinal) => {
      const ref = parseDungeonFightRef(runId, ordinal);
      if (!ref) throw new GatewayReadError('unavailable');
      const fixture = DUNGEON_BY_RUN.get(ref.runId);
      const row = fixture?.fights.find(fight => fight.ordinal === ref.ordinal && fight.reveal_at_ms <= fixture.timeline.serverNowMs);
      if (!row) throw new GatewayReadError('not-found');
      return structuredClone(row.log);
    },
    // Settled results from the fixture timelines, newest first, paged as the live read is, with its cursor rules: none (absent,
    // null or empty) starts the list, a malformed cursor is refused as `unavailable`, and a well-formed one that no page issued
    // ends the list with an empty page.
    recent: async cursor => {
      const after = parseResultsCursor(cursor);
      const previous = after === null ? -1 : resultRows.findIndex(page => page.nextCursor === cursor);
      if (after !== null && previous < 0) return { rows: [], nextCursor: null };
      return structuredClone(resultRows[previous + 1]);
    },
    // 2.0: the public bouts of the listed evenings (the rules-v3 preview's one evening), with the live read's id rule.
    resultBouts: async activityIds => {
      const ids = parseResultBoutsRead(activityIds);
      return new Map(v3 && ids.includes(V3_EVENING_ID.toLowerCase()) ? [[V3_EVENING_ID.toLowerCase(), structuredClone(V3_EVENING_PUBLIC_BOUTS)]] : []);
    },
    // Patch 1.9 Task 27: a gladiator's public history, 20 a page, newest first, with the live read's cursor rules (a malformed id, kind or
    // cursor is `unavailable`; the cursor is the last row's `foughtAtMs:entryId`; a short page ends the list), and its counts.
    history: async (gladiatorId, kind, cursor) => {
      const read = parseHistoryRead(gladiatorId, kind, cursor);
      const list = away && read.gladiatorId === OWNER_ID && read.kind === 'tournament'
        ? away === 'big' ? [AWAY_SAMPLE_TOURNAMENT] : []
        : HISTORY_ENTRIES.get(`${read.gladiatorId}|${read.kind}`) ?? [];
      const after = read.after;
      const rows = (after ? list.filter(row => row.foughtAtMs < after.time || (row.foughtAtMs === after.time && row.entryId > after.id)) : list).slice(0, HISTORY_PAGE);
      return structuredClone({ rows, nextCursor: rows.length === HISTORY_PAGE ? `${rows[HISTORY_PAGE - 1].foughtAtMs}:${rows[HISTORY_PAGE - 1].entryId}` : null });
    },
    historyCounts: async gladiatorId => {
      const id = parseHistoryRead(gladiatorId, 'arena').gladiatorId;
      const count = (kind: 'arena' | 'tournament' | 'expedition') => {
        const list = HISTORY_ENTRIES.get(`${id}|${kind}`) ?? [];
        return { total: list.length, won: list.filter(row => row.result === 'victory').length };
      };
      return { arena: count('arena'), tournament: count('tournament'), expedition: count('expedition') } satisfies HistoryCounts;
    },
    // The owner's own rewards for its own activities (the preview's owner summaries are all Aster's; another gladiator's timeline has none).
    ownRewards: async activityIds => {
      const found = new Map<string, NonNullable<ReturnType<typeof ownRewardsOf>>>();
      for (const id of parseOwnRewardsRead(activityIds)) {
        const rewards = Object.hasOwn(FIXTURE_TIMELINES, id) ? ownRewardsOf(FIXTURE_TIMELINES[id].summary) : null;
        if (rewards) found.set(id, rewards);
      }
      return found;
    },
    // Open offers, newest first, paged as the live read is, with its cursor and seller rules: a malformed cursor or seller is
    // refused as `unavailable`, a seller keeps only its own offers, and a well-formed cursor that no page issued ends the list.
    // Patch 1.9 (Task 26): each offer carries its seller's class, league and level from the seller's public profile, as the live
    // read does from the `market_offer_reads` view since M37.
    // 2.0.9: the preview's sample sales and listings, after the cursor's row (a copy each time); no network.
    marketHistory: async before => structuredClone(FIXTURE_MARKET_HISTORY.filter(row => !before || row.closedAtMs < before.closedAtMs
      || (row.closedAtMs === before.closedAtMs && row.listingId > before.listingId))),
    market: async (cursor, seller) => {
      const read = parseMarketRead(cursor, seller);
      const pages = read.seller === null ? FIXTURE_MARKET
        : marketPages(FIXTURE_MARKET.flatMap(page => page.rows).filter(row => row.seller.gladiatorId === read.seller));
      const previous = read.after === null ? -1 : pages.findIndex(page => page.nextCursor === cursor);
      if (read.after !== null && previous < 0) return { rows: [], nextCursor: null };
      const withSeller = (row: MarketListing): MarketListing => {
        const actor = Object.hasOwn(profiles, row.seller.gladiatorId) ? profiles[row.seller.gladiatorId].actor : null;
        return actor ? { ...row, sellerClassId: actor.classId, sellerLeague: actor.league, sellerLevel: actor.level } : row;
      };
      const page: MarketPage = pages[previous + 1];
      return structuredClone({ ...page, rows: page.rows.map(withSeller) });
    },
  };
}
