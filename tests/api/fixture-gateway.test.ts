import { readFileSync } from 'node:fs';
import { expect, test, vi } from 'vitest';
import { createFixtureGateway, FIXTURE_ARENA } from '../../src/lib/api/fixture-gateway';
import { PATCH } from '../../src/lib/patch';
import { worldFixture } from '../fixtures/domain';

test.each([
  ['supporter', { banner: 'supporter', pet: 'camp-dog' }],
  ['none', { banner: null, pet: null }],
  ['arena', { banner: 'arena', pet: null }],
  ['camp-dog', { banner: null, pet: 'camp-dog' }],
] as const)('the %s Looks preview agrees across owner, world and public profile, retaining earned Arena ownership', async (looks, expected) => {
  const gateway = createFixtureGateway({ looks });
  const owner = await gateway.owner(), world = await gateway.world(), profile = await gateway.profile(owner.gladiatorId);
  expect(owner.looks).toEqual({ banner: expected.banner ?? 'none', pet: expected.pet, owned: ['supporter-banner', 'camp-dog'], bagSlotsBought: 0, dyes: { unused: { gold: 2, silver: 1 }, running: {} } });
  expect(world.actors.find(actor => actor.gladiatorId === owner.gladiatorId)!.looks).toEqual(expected);
  expect(profile.actor.looks).toEqual(expected); expect(profile.banner).toBe(true);
  expect(owner.ownedCosmetics.some(item => item.catalogId === 'banner')).toBe(true);
  expect(Object.keys(profile.actor.looks!)).toEqual(['banner', 'pet']);
  const legacy = createFixtureGateway();
  expect((await legacy.owner()).looks).toBeUndefined();
  expect((await legacy.profile(owner.gladiatorId)).actor.looks).toBeUndefined();
});

test('the demo bag holds three stamina and two health potions and a game-day allowance (potions)', async () => {
  const gateway = createFixtureGateway({ bag: 'demo' });
  const owner = await gateway.owner();
  expect(owner.inventory.filter(item => item.catalogId === 'stamina-potion').map(item => item.quantity)).toEqual([3]);
  expect(owner.inventory.filter(item => item.catalogId === 'health-potion').map(item => item.quantity)).toEqual([2]);
  expect(owner.staminaPotions).toEqual({ drunkToday: 0, nextGameDayAtMs: (Math.floor(worldFixture.serverNowMs / 14_400_000) + 1) * 14_400_000 });
  expect(await gateway.command({ kind: 'drink-stamina-potion', operationId: 'd43f7844-52e0-4302-b8e4-740035047765' })).toEqual({ ok: false, code: 'unavailable' });
  expect(await gateway.owner()).toEqual(owner);
});

test('the fixture owner has Day 3 ready until the next 00:00 UTC (daily reward)', async () => {
  const gateway = createFixtureGateway();
  const dailyReward = { day: 3, missed: false, nextDayAtMs: (Math.floor(worldFixture.serverNowMs / 86_400_000) + 1) * 86_400_000, claimed: null };
  expect((await gateway.owner()).dailyReward).toEqual(dailyReward);
  expect(await gateway.command({ kind: 'claim-daily-reward', operationId: 'd43f7844-52e0-4302-b8e4-740035047765' })).toEqual({ ok: false, code: 'unavailable' });
  expect((await gateway.owner()).dailyReward).toEqual(dailyReward);
});

test('fixture commands cannot mutate even the local owner preview', async () => {
  const gateway = createFixtureGateway();
  const before = await gateway.owner();
  const result = await gateway.command({
    kind: 'edit-schedule', operationId: 'd43f7844-52e0-4302-b8e4-740035047765',
    expectedVersion: 1, phase: 'morning', choice: { kind: 'arena' },
  });
  expect(result).toEqual({ ok: false, code: 'unavailable' });
  expect((await gateway.owner()).schedule).toEqual(before.schedule);
  // Task 23.9: the preview answers the owner's presence (no receipt), which changes nothing it shows.
  expect(await gateway.sendPresence()).toEqual({ ok: true });
  expect(await gateway.owner()).toEqual(before);
});

test('away variants supply a stable bounded owner read and mark only their own sample notifications', async () => {
  const big = createFixtureGateway({ away: 'big' }), other = createFixtureGateway({ away: 'big' });
  const owner = await big.owner(), { serverNowMs } = await big.revision();
  const since = serverNowMs - 1_180 * 60_000;
  const results = await big.resultsSince!(owner.gladiatorId, since);
  expect(results).toMatchObject({ serverNowMs, progression: { level: 7, xp: 168 } });
  expect(results.items).toHaveLength(12);
  expect(results.items.filter(item => item.levelAfter !== null)).toMatchObject([{ levelAfter: 7, summary: { rewards: { items: [{ catalogId: 'iron-helmet:5:uncommon' }] } } }]);
  expect(results.items.every(item => item.settledAtMs > since && item.settledAtMs <= serverNowMs)).toBe(true);
  expect(results.items.map(item => item.settledAtMs)).toEqual(results.items.map(item => item.settledAtMs).sort((a, b) => b - a));
  expect(await other.resultsSince!(owner.gladiatorId, since)).toEqual(results);
  expect(await big.resultsSince!(owner.gladiatorId, results.newestSettledMs!)).toMatchObject({ items: [], newestSettledMs: null });
  const anotherId = '9fce3cd5-e831-4a66-8ca1-16b4576b1499';
  expect(await big.resultsSince!(anotherId, since)).toMatchObject({ items: [], progression: null });
  await expect(big.resultsSince!(owner.gladiatorId, Number.NaN)).rejects.toMatchObject({ code: 'unavailable' });
  const tournament = results.items.find(item => item.kind === 'tournament')!;
  expect((await big.history!(owner.gladiatorId, 'tournament')).rows).toContainEqual(expect.objectContaining({ activityId: tournament.activityId, league: 'silver', place: 3 }));
  expect(await big.rested!()).toContainEqual(expect.objectContaining({ planned: 'expedition', destination: 'Ruined Outpost', reason: 'stamina' }));
  expect(await big.messages()).toContainEqual(expect.objectContaining({ kind: 'team-reply' }));
  const command = { kind: 'see-notifications' as const, operationId: anotherId, upToMs: results.newestSettledMs! };
  expect(await big.command(command)).toMatchObject({ ok: true, value: { seenMs: results.newestSettledMs } });
  expect((await big.owner()).inbox).toMatchObject({ unread: 2, newNotifications: 0, notificationsSeenMs: results.newestSettledMs });
  expect((await other.owner()).inbox.newNotifications).toBeGreaterThan(0);
  expect(await createFixtureGateway().command(command)).toEqual({ ok: false, code: 'unavailable' });

  const small = createFixtureGateway({ away: 'small' }), empty = createFixtureGateway({ away: 'empty' });
  expect(await small.resultsSince!(owner.gladiatorId, serverNowMs - 125 * 60_000)).toMatchObject({ items: [{ kind: 'expedition', destination: 'Ruined Outpost' }], progression: { level: 6, xp: 495 } });
  expect((await small.owner()).inbox.unread).toBe(0);
  expect(await empty.resultsSince!(owner.gladiatorId, since)).toMatchObject({ items: [], newestSettledMs: null });
  expect((await empty.owner()).inbox.unread).toBe(2);
  expect((await empty.owner()).titles).toEqual([]);
  expect(await empty.rested!()).toEqual([]);
});

test('fixture preview: a gladiator resting at home, and with ?as=resting the owner resting until its presence', async () => {
  const { RESTING_ACTOR, RESTING_PROFILE } = await import('../fixtures/resting');
  // Otho rests at home in the default preview's world: public, with no activity (Task 23.8's PublicActor.resting).
  const world = await createFixtureGateway().world();
  const otho = world.actors.find(a => a.resting)!;
  expect(otho).toEqual(RESTING_ACTOR);
  expect(otho).toMatchObject({ name: 'Otho', location: 'camp', activityId: null, activityStatus: 'idle', startsAtMs: null, endsAtMs: null, visibleStage: null });
  expect(world.actors.filter(a => a.resting)).toHaveLength(1);
  // With the card's sample data (Task 11c).
  const othoCard = await createFixtureGateway().profile(otho.gladiatorId);
  expect(othoCard).toMatchObject(RESTING_PROFILE);
  expect(othoCard.build).not.toBeNull();
  // The resting preview: Aster rests at home in the current slot. Before its first presence the owner state cannot say
  // when it returns; after it, the next slot's boundary (OwnerState.restingUntilSlot, processedSlotIndex + 1).
  const resting = createFixtureGateway({ resting: true });
  const restingWorld = await resting.world();
  const aster = restingWorld.actors.find(a => a.name === 'Aster')!;
  expect(aster).toMatchObject({ resting: true, location: 'camp', activityId: null, activityStatus: 'idle', startsAtMs: null, endsAtMs: null, visibleStage: null });
  expect(restingWorld.actors.filter(a => a.resting)).toHaveLength(2);
  const before = await resting.owner();
  expect(before).toMatchObject({ currentActivity: null, processedSlotIndex: restingWorld.slotIndex, restingUntilSlot: null });
  expect(await resting.sendPresence()).toEqual({ ok: true });
  const after = await resting.owner();
  expect(after.restingUntilSlot).toBe(restingWorld.slotIndex + 1);
  expect({ ...after, restingUntilSlot: null }).toEqual(before);
  // Each preview keeps its own owner: a new one starts with no presence yet, and the default preview never rests.
  expect((await createFixtureGateway({ resting: true }).owner()).restingUntilSlot).toBeNull();
  const plain = createFixtureGateway();
  await plain.sendPresence();
  expect(await plain.owner()).toMatchObject({ restingUntilSlot: null, currentActivity: { kind: 'training' } });
});

test('fixture owner reads cannot share mutable state with callers', async () => {
  const gateway = createFixtureGateway();
  const owner = await gateway.owner();
  owner.wallets.money = 99999;
  owner.currentBuild.allocations.strength = 99999;
  expect((await gateway.owner()).wallets.money).toBe(100);
  expect((await gateway.owner()).currentBuild.allocations.strength).toBe(2);
});

test('fixture public actors omit private owner management state', async () => {
  const gateway = createFixtureGateway();
  const world = await gateway.world();
  // The owner, the current slot's Arena entrants (Task 17), a gladiator resting at home (Task 23.9) and two women in armor (2.0.8).
  expect(world.actors).toHaveLength(17);
  const actor = world.actors[0];
  expect(actor.name).toBe('Aster');
  expect(actor.location).toBe('training');
  for (const a of world.actors) {
    for (const field of ['ownerId', 'wallets', 'inventory', 'schedule', 'seed', 'encounterPlan']) expect(a).not.toHaveProperty(field);
    // The camp projection never carries a battle log.
    expect(a.visibleStage?.battleLog).toBeUndefined();
  }
  expect(world.actors.slice(1, 14).every(a => a.location === 'arena' && a.visibleStage?.kind === 'staging')).toBe(true);
  expect(world.actors[14]).toMatchObject({ name: 'Otho', resting: true });
  const revision = await gateway.revision();
  // The fixture world's slot is published (Task 23.2's published slot; Task 23.4, C5).
  expect(world.publishedSlotIndex).toBe(world.slotIndex);
  // The preview is up to date with this build's patch (Patch A, "Patch numbers and the changelog"), and words its texts with the 1.6
  // economy (Patch 1.6: the fixture world answers rules version v2).
  expect(revision).toStrictEqual({
    revision: world.revision, serverNowMs: world.serverNowMs, slotIndex: world.slotIndex,
    publishedSlotIndex: world.slotIndex, latestPatch: PATCH, rulesVersion: 'v2', notices: [],
  });
  expect(world).not.toHaveProperty('rulesVersion');
});

test('unimplemented fixture reads reject explicitly as unavailable', async () => {
  const gateway = createFixtureGateway();
  await expect(gateway.timeline('9fce3cd5-e831-4a66-8ca1-16b4576b1499')).rejects.toMatchObject({ code: 'unavailable' });
  await expect(gateway.profile('1f205d8f-cd7b-4631-9b4d-a22ef6614e70')).rejects.toMatchObject({ code: 'unavailable' });
  await expect(gateway.tournament('1f205d8f-cd7b-4631-9b4d-a22ef6614e70')).rejects.toMatchObject({ code: 'unavailable' });
});

test('fixture timelines reveal the sample battle logs and their saved summaries', async () => {
  const { REPLAY_FIXTURES, FIXTURE_BATTLE_LOGS } = await import('../fixtures/battles');
  const gateway = createFixtureGateway();
  const battles = async (id: string) => (await gateway.timeline(id)).stages.filter(s => s.battleLog).map(s => s.battleLog!.battleId);
  expect(await battles(REPLAY_FIXTURES.pvp.activityId)).toEqual(['fixture-bout-pvp']);
  expect(await battles(REPLAY_FIXTURES.npc.activityId)).toEqual(['fixture-bout-npc']);
  expect(await battles(REPLAY_FIXTURES.tie.activityId)).toEqual(['fixture-bout-tie']);
  expect(await battles(REPLAY_FIXTURES.expedition.activityId)).toEqual([...REPLAY_FIXTURES.expedition.battleIds]);
  const pvp = await gateway.timeline(REPLAY_FIXTURES.pvp.activityId);
  expect(pvp.activityId).toBe(REPLAY_FIXTURES.pvp.activityId);
  expect(pvp.stages.find(s => s.battleLog)!.battleLog).toEqual(FIXTURE_BATTLE_LOGS.pvp);
  expect(pvp.summary).toMatchObject({ resolvedKind: 'arena', result: 'victory', rewards: { renown: 10 }, replayExpiry: { state: 'available' } });
  // A revealed bout whose rewards are not yet credited carries no summary.
  expect((await gateway.timeline(REPLAY_FIXTURES.tie.activityId)).summary).toBeUndefined();
  const expired = await gateway.timeline(REPLAY_FIXTURES.expired.activityId);
  expect(expired.stages.some(s => s.battleLog)).toBe(false);
  expect(expired.summary).toMatchObject({ result: 'defeat', replayExpiry: { state: 'expired' }, rewards: { renown: 2 } });
});

test('fixture summaries agree with the logged winners', async () => {
  const { REPLAY_FIXTURES } = await import('../fixtures/battles');
  const gateway = createFixtureGateway();
  for (const key of ['pvp', 'npc', 'expedition'] as const) {
    const timeline = await gateway.timeline(REPLAY_FIXTURES[key].activityId);
    const won = timeline.stages.filter(s => s.battleLog).every(s => s.battleLog!.winnerId === s.battleLog!.participants[0].id);
    expect(timeline.summary!.success, key).toBe(won);
  }
});

test('fixture timelines cannot share mutable state with callers', async () => {
  const { REPLAY_FIXTURES } = await import('../fixtures/battles');
  const gateway = createFixtureGateway();
  const first = await gateway.timeline(REPLAY_FIXTURES.pvp.activityId);
  (first.stages[1].battleLog!.finalHp as unknown as number[])[0] = 999;
  first.summary!.rewards.renown = 999;
  const again = await gateway.timeline(REPLAY_FIXTURES.pvp.activityId);
  expect(again.stages[1].battleLog!.finalHp[0]).not.toBe(999);
  expect(again.summary!.rewards.renown).toBe(10);
});

test('fixture expedition timelines resolve by activity id, and unknown ids stay unavailable', async () => {
  const { EXPEDITION_FIXTURES, EXPEDITION_FIXTURE_TIMELINES, EXPEDITION_SAMPLES } = await import('../fixtures/expeditions');
  const { FIXTURE_EXPEDITIONS } = await import('../../src/lib/api/fixture-gateway');
  const gateway = createFixtureGateway();
  for (const [key, fixture] of Object.entries(EXPEDITION_FIXTURES)) {
    const timeline = await gateway.timeline(fixture.activityId);
    expect(timeline, key).toEqual(EXPEDITION_FIXTURE_TIMELINES[key as keyof typeof EXPEDITION_FIXTURES]);
    // Callers get their own copy.
    timeline.stages.length = 0;
    expect((await gateway.timeline(fixture.activityId)).stages.length, key).toBeGreaterThan(0);
  }
  expect(FIXTURE_EXPEDITIONS).toEqual(EXPEDITION_SAMPLES);
  expect(FIXTURE_EXPEDITIONS.map(e => e.activityId)).toEqual(Object.values(EXPEDITION_FIXTURES).map(e => e.activityId));
  await expect(gateway.timeline('0b1c2d3e-4f5a-4b6c-8d7e-9f0a1b2c3d4e')).rejects.toMatchObject({ code: 'unavailable' });
  // The replay samples are still served alongside.
  const { REPLAY_FIXTURES } = await import('../fixtures/battles');
  expect((await gateway.timeline(REPLAY_FIXTURES.pvp.activityId)).activityId).toBe(REPLAY_FIXTURES.pvp.activityId);
});

test('fixture expedition timelines hold every stage; the display clock reveals only those due', async () => {
  const { EXPEDITION_FIXTURES } = await import('../fixtures/expeditions');
  const { renderExpeditionStage } = await import('../../src/game/expedition-stage');
  const gateway = createFixtureGateway();
  // The gateway has no clock: the outpost run (server time minute 65) already holds its arrival stage.
  const outpost = await gateway.timeline(EXPEDITION_FIXTURES.outpost.activityId);
  expect(outpost.stages.some(s => s.revealedAtMs > outpost.serverNowMs)).toBe(true);
  for (const fixture of Object.values(EXPEDITION_FIXTURES)) {
    const timeline = await gateway.timeline(fixture.activityId);
    const state = renderExpeditionStage(timeline, timeline.serverNowMs);
    const due = timeline.stages.filter(s => s.revealedAtMs <= timeline.serverNowMs).map(s => s.id);
    expect(state.stages.map(s => s.id), fixture.label).toEqual(due);
    if (!fixture.owner) expect(timeline.summary, fixture.label).toBeUndefined();
  }
  expect(renderExpeditionStage(outpost, outpost.serverNowMs).phase).toBe('safe-return');
});

test('fixture Arena timelines pair both entrants of a bout and keep spectators free of rewards', async () => {
  const { ARENA_TIMELINES, ARENA_WORLD_ACTORS, arenaActivityId, arenaBattleId } = await import('../fixtures/arena');
  const gateway = createFixtureGateway();
  const [bellator, corvina] = ['bellator', 'corvina'].map(name => ARENA_WORLD_ACTORS.find(a => a.name.toLowerCase() === name)!);
  const timelines = await Promise.all([bellator, corvina].map(a => gateway.timeline(a.activityId!)));
  expect(timelines.map(t => t.stages.find(s => s.kind === 'bout')!.battleLog!.battleId)).toEqual([arenaBattleId('campOne'), arenaBattleId('campOne')]);
  expect(timelines.every(t => t.summary === undefined)).toBe(true);
  expect(await gateway.timeline(arenaActivityId('ownerHumanWin'))).toEqual(ARENA_TIMELINES[arenaActivityId('ownerHumanWin')]);
  expect(FIXTURE_ARENA.map(s => s.activityId)).toContain(arenaActivityId('ownerNpcWin'));
  // Callers get copies.
  const first = await gateway.timeline(arenaActivityId('ownerHumanWin'));
  first.summary!.rewards.renown = 999;
  expect((await gateway.timeline(arenaActivityId('ownerHumanWin'))).summary!.rewards.renown).toBe(10);
});

test('fixture standings page each league at most 50 rows, and profiles carry the standings rating', async () => {
  const gateway = createFixtureGateway();
  const first = await gateway.standings('bronze');
  expect(first).toMatchObject({ league: 'bronze', seasonId: '1', archived: false, nextCursor: '1:50' });
  expect(first.rows).toHaveLength(50);
  const second = await gateway.standings('bronze', first.nextCursor!);
  expect(second.rows[0].rank).toBe(51);
  expect(second.nextCursor).toBeNull();
  expect((await gateway.standings('champion')).rows).toEqual([]);
  const aster = await gateway.profile('0d5f8471-d919-428f-9ab7-058c95821757');
  expect(aster).toMatchObject({ actor: { name: 'Aster' }, rating: 1015 });
  expect(first.rows.find(r => r.name === 'Aster')!.rating).toBe(aster.rating);
  // The owner's rating and renown include the credited sample bouts (latest: +13 rating, +10 renown).
  const owner = await gateway.owner();
  expect([owner.progression.rating, owner.wallets.renown]).toEqual([aster.rating, 25]);
  first.rows[0].rating = -1;
  expect((await gateway.standings('bronze')).rows[0].rating).not.toBe(-1);
});

// Task 21.3: the fixture seasons, read as the live `seasons` and `standings` reads serve them.
test('serves the fixture seasons, archive and Aster prestige', async () => {
  const { FIXTURE_EPOCH_SLOT, FIXTURE_SEASONS } = await import('../fixtures/seasons');
  const { ARENA_GLADIATORS, ARENA_PROFILES, ARENA_STANDINGS } = await import('../fixtures/arena');
  const { worldFixture } = await import('../fixtures/domain');
  const { seasonAt } = await import('../../supabase/functions/_shared/domain/season');
  const { RULES_V1 } = await import('../../supabase/functions/_shared/domain/rules-v1');
  const { GatewayReadError } = await import('../../src/lib/api/gateway');
  const gateway = createFixtureGateway();
  type League = 'bronze' | 'silver' | 'gold' | 'champion';
  const LEAGUES: League[] = ['bronze', 'silver', 'gold', 'champion'];

  // Two seasons, newest first, built with seasonAt from one fixture epoch: season '1' is current and holds the fixture world's slot.
  const seasons = await gateway.seasons();
  // Patch 1.6: the current sample season was opened under the economy's rules v2 (its prizes by league), the closed one under v1.
  const versioned = FIXTURE_SEASONS.map(s => ({ ...s, rulesVersion: s.closedAtMs === null ? 'v2' : 'v1' }));
  expect(seasons).toEqual(versioned);
  expect(seasons.map(s => [s.seasonId, s.rulesVersion])).toEqual([['1', 'v2'], ['0', 'v1']]);
  const [current, previous] = [seasonAt(worldFixture.slotIndex, FIXTURE_EPOCH_SLOT), seasonAt(FIXTURE_EPOCH_SLOT, FIXTURE_EPOCH_SLOT)];
  expect([current.index, previous.index]).toEqual([1, 0]);
  expect(seasons[0]).toEqual({ seasonId: '1', startsAtMs: current.startsAtMs, endsAtMs: current.endsAtMs, closedAtMs: null, rulesVersion: 'v2' });
  expect(seasons[1]).toMatchObject({ seasonId: '0', startsAtMs: previous.startsAtMs, endsAtMs: previous.endsAtMs });
  // Season 0 closed at its end (the coordinator closes it just after the boundary); season 1 begins where it ends.
  expect(seasons[1].closedAtMs!).toBeGreaterThanOrEqual(seasons[1].endsAtMs);
  expect(seasons[1].closedAtMs!).toBeLessThan(seasons[1].endsAtMs + 60_000);
  expect(seasons[1].endsAtMs).toBe(seasons[0].startsAtMs);
  for (const s of seasons) expect(s.endsAtMs - s.startsAtMs).toBe(RULES_V1.seasons.durationMs);
  // The fixture world's own time is inside the current season, away from both edges (its Arena bouts are all in season 1).
  expect(worldFixture.serverNowMs).toBeGreaterThanOrEqual(seasons[0].startsAtMs);
  expect(worldFixture.serverNowMs).toBeLessThan(seasons[0].endsAtMs);
  expect(worldFixture.serverNowMs - seasons[0].startsAtMs).toBeGreaterThan(10 * RULES_V1.clock.slotMs);
  expect(seasons[0].endsAtMs - worldFixture.serverNowMs).toBeGreaterThan(10 * RULES_V1.clock.slotMs);
  // Callers get copies.
  seasons[0].closedAtMs = 1;
  seasons.length = 0;
  expect(await gateway.seasons()).toEqual(versioned);

  // The current season is the default and season '1': the rows the fixture world shows, open, with no award places.
  for (const league of LEAGUES) {
    const page = await gateway.standings(league);
    expect(page, league).toMatchObject({ league, seasonId: '1', archived: false });
    expect(page.rows, league).toEqual(ARENA_STANDINGS[league].slice(0, 50));
    expect(await gateway.standings(league, undefined, '1'), league).toEqual(page);
    expect(page.rows.every(r => r.awardPlace === null), league).toBe(true);
  }

  // The closed season's archive: all four leagues, paged at most 50 rows, in the live ranking order, flagged as the close flags it.
  const archive: Record<League, Awaited<ReturnType<typeof gateway.standings>>['rows']> = { bronze: [], silver: [], gold: [], champion: [] };
  for (const league of LEAGUES) {
    let page = await gateway.standings(league, undefined, '0');
    expect(page, league).toMatchObject({ league, seasonId: '0', archived: true });
    for (let pages = 1; ; pages++) {
      expect(page.rows.length, league).toBeLessThanOrEqual(50);
      archive[league].push(...page.rows);
      if (!page.nextCursor) break;
      expect(page.nextCursor, league).toBe(`0:${page.rows.at(-1)!.rank}`);
      // The cursor keeps its season, even beside another season id.
      page = await gateway.standings(league, page.nextCursor, '1');
      expect(page, league).toMatchObject({ league, seasonId: '0', archived: true });
      expect(pages).toBeLessThan(5);
    }
  }
  expect(archive.bronze.length).toBeGreaterThan(50);
  expect(archive.champion).toEqual([]);
  expect((await gateway.standings('bronze', undefined, '0')).nextCursor).toBe('0:50');
  for (const league of LEAGUES) {
    const rows = archive[league];
    rows.forEach((row, i) => expect(row.rank, league).toBe(i + 1));
    for (let i = 1; i < rows.length; i++) {
      const [p, q] = [rows[i - 1], rows[i]];
      expect(q.rating - p.rating || q.humanWins - p.humanWins || p.humanLosses - q.humanLosses || p.gladiatorId.localeCompare(q.gladiatorId),
        `${league} ${p.name} before ${q.name}`).toBeLessThan(0);
    }
    // Eligible rows have the minimum bouts; inactive rows have none; places 1-3 go to the first eligible rows of the league, in order.
    const eligible = rows.filter(r => r.rewardEligible);
    for (const r of rows) {
      expect(r.inactive, `${league} ${r.name}`).toBe(r.humanWins + r.humanLosses === 0);
      if (r.rewardEligible) expect(r.humanWins + r.humanLosses, `${league} ${r.name}`).toBeGreaterThanOrEqual(RULES_V1.seasons.minimumHumanBouts);
      if (r.promoted) expect(r.inactive).toBe(false);
    }
    expect(rows.filter(r => r.awardPlace !== null).map(r => r.awardPlace), league).toEqual(eligible.slice(0, 3).map((_, i) => i + 1));
    expect(eligible.slice(0, 3).map(r => r.awardPlace), league).toEqual(eligible.slice(0, 3).map((_, i) => i + 1));
    expect(eligible.slice(3).every(r => r.awardPlace === null), league).toBe(true);
  }
  // A character is eligible in only one league of the season, and no character holds two medals.
  const eligibleIds = LEAGUES.flatMap(l => archive[l].filter(r => r.rewardEligible).map(r => r.gladiatorId));
  expect(new Set(eligibleIds).size).toBe(eligibleIds.length);

  // Medals by name. Bronze: Lucilla ranks first but was promoted to Silver and is rewarded there, so the three Bronze places go to the
  // next eligible rows (ranks 2 to 4); Aster is third. Silver has three medals, Gold only two eligible rows.
  const named = (league: League, place: number) => archive[league].find(r => r.awardPlace === place);
  const nameOf = (league: League, place: number) => named(league, place)?.name;
  expect([1, 2, 3].map(p => nameOf('bronze', p))).toEqual(['Severus', 'Nerva', 'Aster']);
  expect([1, 2, 3].map(p => named('bronze', p)!.rank)).toEqual([2, 3, 4]);
  expect([1, 2].map(p => nameOf('silver', p))).toEqual(['Lucilla', 'Marcellus']);
  expect(named('silver', 3)).toBeDefined();
  expect(nameOf('gold', 1)).toBe('Valeria');
  expect(named('gold', 2)).toBeDefined();
  expect(named('gold', 3)).toBeUndefined();
  expect(archive.gold.filter(r => r.rewardEligible)).toHaveLength(2);
  const lucillaBronze = archive.bronze.find(r => r.name === 'Lucilla')!;
  expect(lucillaBronze).toMatchObject({ rank: 1, promoted: true, rewardEligible: false, awardPlace: null });
  expect(lucillaBronze.humanWins + lucillaBronze.humanLosses).toBeGreaterThanOrEqual(RULES_V1.seasons.minimumHumanBouts);
  expect(archive.silver.find(r => r.name === 'Lucilla')).toMatchObject({ promoted: false, rewardEligible: true, awardPlace: 1 });
  expect(archive.silver.find(r => r.name === 'Valeria')).toMatchObject({ promoted: true, rewardEligible: false, awardPlace: null });
  // Inactive rows: no human bout, never eligible.
  expect(archive.bronze.filter(r => r.inactive).length).toBeGreaterThan(0);
  expect(archive.bronze.filter(r => r.inactive).every(r => !r.rewardEligible && !r.promoted && r.awardPlace === null)).toBe(true);
  // A qualifying row below the medals is eligible with no place; a row below the minimum is neither.
  expect(archive.bronze.some(r => r.rewardEligible && r.awardPlace === null)).toBe(true);
  expect(archive.bronze.some(r => !r.inactive && !r.rewardEligible)).toBe(true);

  // Prestige: Aster holds the bronze badge of season '0', which her archive row earned; the champions hold the title.
  const aster = await gateway.profile(ARENA_GLADIATORS.aster.id);
  // Patch 1.6: Aster owns the Arena banner (her owner state's cosmetic, the shop's Owned line); nobody else in the preview does.
  expect(aster.banner).toBe(true);
  for (const g of Object.values(ARENA_GLADIATORS)) if (g.id !== aster.actor.gladiatorId) expect((await gateway.profile(g.id)).banner, g.name).toBe(false);
  expect((await gateway.owner()).ownedCosmetics).toEqual([{ catalogId: 'banner', catalogVersion: 'v1', binding: 'bound' }]);
  expect(aster.prestige).toEqual([{ seasonId: '0', league: 'bronze', place: 3, badge: 'bronze', title: null }]);
  expect(archive.bronze.find(r => r.gladiatorId === ARENA_GLADIATORS.aster.id)).toMatchObject({ awardPlace: 3, rewardEligible: true, name: 'Aster' });
  const placed = LEAGUES.flatMap(league => archive[league].filter(r => r.awardPlace !== null).map(r => ({ league, row: r })));
  for (const { league, row } of placed) {
    const placement = RULES_V1.seasons.placements[row.awardPlace! - 1];
    const profile = Object.values(ARENA_PROFILES).find(p => p.actor.gladiatorId === row.gladiatorId);
    // Medals held by the named fixture gladiators show on their profiles, with the rule's badge and title.
    if (profile) expect(profile.prestige, row.name).toEqual([{ seasonId: '0', league, place: row.awardPlace, badge: placement.badge, title: placement.title }]);
    else expect(Object.values(ARENA_GLADIATORS).some(g => g.id === row.gladiatorId)).toBe(false);
  }
  // And only they: every other named gladiator has none.
  const medalists = new Set(placed.map(p => p.row.gladiatorId));
  for (const g of Object.values(ARENA_GLADIATORS)) {
    const profile = await gateway.profile(g.id);
    if (!medalists.has(g.id)) expect(profile.prestige, g.name).toEqual([]);
    else expect(profile.prestige, g.name).toHaveLength(1);
  }
  expect((await gateway.profile(ARENA_GLADIATORS.severus.id)).prestige).toEqual([{ seasonId: '0', league: 'bronze', place: 1, badge: 'gold', title: 'champion' }]);
  // Callers get copies.
  aster.prestige.length = 0;
  (await gateway.standings('bronze', undefined, '0')).rows[0].name = 'Changed';
  expect((await gateway.profile(ARENA_GLADIATORS.aster.id)).prestige).toHaveLength(1);
  expect((await gateway.standings('bronze', undefined, '0')).rows[0].name).toBe('Lucilla');

  // The live read's rules: a malformed or unknown season id, or a malformed cursor, is unavailable (as the live read throws it);
  // a well-formed cursor that no page issued ends the list.
  for (const [cursor, seasonId] of [[undefined, '7'], [undefined, 'fixture-season-1'], [undefined, '01'], [undefined, ''], [undefined, '-1'], ['bad,filter', undefined],
    ['0', undefined], ['0:', undefined], ['x:1', undefined], ['', undefined], ['0:50', 'x'], ['99999999999999999:1', undefined]] as const) {
    const read = gateway.standings('bronze', cursor, seasonId);
    await expect(read, `${cursor} ${seasonId}`).rejects.toBeInstanceOf(GatewayReadError);
    await expect(read, `${cursor} ${seasonId}`).rejects.toMatchObject({ code: 'unavailable' });
  }
  await expect(gateway.standings('mithril' as never)).rejects.toMatchObject({ code: 'unavailable' });
  expect(await gateway.standings('bronze', '9:50')).toEqual({ league: 'bronze', seasonId: '9', archived: false, rows: [], nextCursor: null });
  expect(await gateway.standings('silver', '1:50')).toEqual({ league: 'silver', seasonId: '1', archived: false, rows: [], nextCursor: null });
});

// Task 21.4: one gladiator's row of the current season, as the live one-row read serves it.
test('serves a gladiator’s own current-season row, or none, with the live read’s rules', async () => {
  const { ARENA_GLADIATORS, ARENA_STANDINGS } = await import('../fixtures/arena');
  const gateway = createFixtureGateway();
  const aster = ARENA_GLADIATORS.aster.id;
  const row = await gateway.standingOf('bronze', aster);
  expect(row).toEqual(ARENA_STANDINGS.bronze.find(r => r.gladiatorId === aster));
  expect(row).toMatchObject({ name: 'Aster', rating: 1015, humanWins: 2, humanLosses: 1, awardPlace: null });
  // Ranked beyond the first page: its own rank in the whole league.
  const last = ARENA_STANDINGS.bronze.at(-1)!;
  expect(last.rank).toBeGreaterThan(50);
  expect(await gateway.standingOf('bronze', last.gladiatorId)).toEqual(last);
  // No row in that league this season, or an unknown gladiator: none.
  expect(await gateway.standingOf('silver', aster)).toBeNull();
  expect(await gateway.standingOf('bronze', '00000000-0000-4000-8000-000000000000')).toBeNull();
  // A malformed league or gladiator id is unavailable, as the live read refuses it.
  for (const bad of ['', 'aster', `${aster},rating.lt.0`]) await expect(gateway.standingOf('bronze', bad), bad).rejects.toMatchObject({ code: 'unavailable' });
  await expect(gateway.standingOf('mithril' as never, aster)).rejects.toMatchObject({ code: 'unavailable' });
  // Callers get copies.
  row!.rank = -1;
  expect((await gateway.standingOf('bronze', aster))!.rank).not.toBe(-1);
});

test('fixture tournaments serve each sample view by id as a copy, without logs as the live read does, and each log on demand; unknown ids stay unavailable', async () => {
  const { TOURNAMENT_SAMPLES, TOURNAMENT_VIEWS, tournamentId } = await import('../fixtures/tournaments');
  const { FIXTURE_TOURNAMENTS } = await import('../../src/lib/api/fixture-gateway');
  const { withoutTournamentLogs } = await import('../../src/game/tournament-stage');
  const gateway = createFixtureGateway();
  expect(FIXTURE_TOURNAMENTS).toEqual(TOURNAMENT_SAMPLES);
  for (const [key, view] of Object.entries(TOURNAMENT_VIEWS)) {
    const read = await gateway.tournament(tournamentId(key as keyof typeof TOURNAMENT_VIEWS));
    // The polled view carries each fought bout's fight summary, never its battle log.
    expect(read, key).toEqual(withoutTournamentLogs(view));
    expect(JSON.stringify(read), key).not.toContain('battleLog');
    // Callers get their own copy.
    read.entrants.length = 0;
    read.placements.length = 0;
    expect(await gateway.tournament(view.id), key).toEqual(withoutTournamentLogs(view));
    // Each revealed fought bout's log loads on demand, as a copy; a bye or an unrevealed bout has none.
    for (const bout of view.bouts) {
      const log = bout.revealedResult?.battleLog;
      if (log) {
        const loaded = await gateway.tournamentLog(bout.id);
        expect(loaded, bout.id).toEqual(log);
        expect(loaded).not.toBe(log);
      } else await expect(gateway.tournamentLog(bout.id), bout.id).rejects.toMatchObject({ code: 'not-found' });
    }
  }
  await expect(gateway.tournament('tournament:1:bronze')).rejects.toMatchObject({ code: 'unavailable' });
  await expect(gateway.tournamentLog('tournament:1:bronze:1:0')).rejects.toMatchObject({ code: 'unavailable' });
  // The owner's own settled tournament activity: its timeline carries its credited summary, which no public view carries.
  const { TOURNAMENT_OWNER_TIMELINES, tournamentActivityId } = await import('../fixtures/tournaments');
  const own = tournamentActivityId('completed', 'aster');
  expect(await gateway.timeline(own)).toEqual(TOURNAMENT_OWNER_TIMELINES[own]);
  expect((await gateway.timeline(own)).summary).toMatchObject({ resolvedKind: 'tournament', rewards: { money: 0, renown: 7 } });
  expect((await gateway.tournament(tournamentId('completed'))).placements.find(p => p.completion.activityId === own)).toBeTruthy();
  // The opt-in command is refused like every fixture command, and the owner's flag stays off.
  const result = await gateway.command({ kind: 'set-tournament-opt-in', operationId: '5d1f0b9e-8a43-4b55-9c7e-2f6a1d3c4b5e', enabled: true });
  expect(result).toEqual({ ok: false, code: 'unavailable' });
  expect((await gateway.owner()).tournamentOptIn).toBe(false);
});

test('fixture recent results list public completions of every kind, newest first, and no owner reward detail', async () => {
  const { RESULTS_FIXTURE } = await import('../fixtures/results');
  const { ARENA_GLADIATORS, ARENA_TIMELINES, arenaActivityId } = await import('../fixtures/arena');
  const { TOURNAMENT_OWNER_TIMELINES } = await import('../fixtures/tournaments');
  const gateway = createFixtureGateway();
  const page = await gateway.recent();
  expect(page).toEqual(RESULTS_FIXTURE[0]);
  expect(page.nextCursor).toBeNull();
  const kinds = new Set(page.rows.map(row => row.summary.resolvedKind));
  for (const kind of ['arena', 'expedition', 'tournament', 'training', 'rest'] as const) expect(kinds, kind).toContain(kind);
  // Each row names a fixture gladiator, and only the six public completion fields appear.
  const names = new Map(Object.values(ARENA_GLADIATORS).map(g => [g.id, g.name]));
  for (const row of page.rows) {
    expect(row.name, row.summary.activityId).toBe(names.get(row.gladiatorId));
    expect(Object.keys(row.summary).sort()).toEqual(['activityId', 'replayExpiry', 'resolvedKind', 'result', 'settledAtMs', 'success']);
  }
  expect(JSON.stringify(page)).not.toMatch(/rewards|receiptId|ratingDelta|overflow/);
  // The order of the live read: newest result first, then by activity id; every activity once.
  const keys = page.rows.map(row => [row.summary.settledAtMs, row.summary.activityId] as const);
  expect(keys).toEqual([...keys].sort((a, b) => b[0] - a[0] || (a[1] < b[1] ? -1 : 1)));
  expect(new Set(keys.map(k => k[1])).size).toBe(keys.length);
  // A row is the public part of its timeline: a settled Arena bout by its summary, a tournament by its own completion.
  const { REPLAY_FIXTURES, REPLAY_TIMELINES } = await import('../fixtures/battles');
  const bout = page.rows.find(row => row.summary.activityId === REPLAY_FIXTURES.pvp.activityId)!;
  const { activityId, resolvedKind, result, success, settledAtMs, replayExpiry } = REPLAY_TIMELINES[REPLAY_FIXTURES.pvp.activityId].summary!;
  expect(bout).toEqual({ gladiatorId: ARENA_GLADIATORS.aster.id, name: 'Aster', summary: { activityId, resolvedKind, result, success, settledAtMs, replayExpiry } });
  // The Arena sample that says the same at the same time ("Aster won an Arena bout") is listed once (13.7 review).
  expect(ARENA_TIMELINES[arenaActivityId('ownerHumanWin')].summary).toMatchObject({ resolvedKind, result, settledAtMs });
  expect(page.rows.some(row => row.summary.activityId === arenaActivityId('ownerHumanWin'))).toBe(false);
  for (const timeline of Object.values(TOURNAMENT_OWNER_TIMELINES)) {
    expect(page.rows.find(row => row.summary.activityId === timeline.activityId)?.summary).toEqual(timeline.completion);
  }
  // A bout whose rewards are not yet credited has no result yet.
  expect(page.rows.some(row => row.summary.activityId === REPLAY_FIXTURES.tie.activityId)).toBe(false);
});

test('fixture Training and Rest results fall in slots where their gladiators did nothing else (13.2 review)', async () => {
  const { RESULTS_FIXTURE } = await import('../fixtures/results');
  const { worldFixture } = await import('../fixtures/domain');
  const { ARENA_ACTIVITIES, ARENA_GLADIATORS, ARENA_TIMELINES, arenaActivityId } = await import('../fixtures/arena');
  const { REPLAY_TIMELINES } = await import('../fixtures/battles');
  const { EXPEDITION_FIXTURE_TIMELINES } = await import('../fixtures/expeditions');
  const { EXPEDITION_FIXTURES, EXPEDITION_GLADIATORS } = await import('../fixtures/expedition-ids');
  const { TOURNAMENT_OWNER_TIMELINES } = await import('../fixtures/tournaments');
  const SLOT_MS = 4_800_000;
  // Every slot each gladiator spends on a fixture activity: its own timelines, and every bout it fights in.
  const busy = new Map<string, Set<number>>();
  const mark = (id: string | null | undefined, slot: number | null) => {
    if (!id || slot === null) return;
    busy.set(id, (busy.get(id) ?? new Set()).add(slot));
  };
  const slotOf = (t: { stages: { startedAtMs: number }[]; summary?: { settledAtMs: number }; completion?: { settledAtMs: number } }) => {
    if (t.stages.length) return Math.floor(t.stages[0].startedAtMs / SLOT_MS);
    const settled = t.summary?.settledAtMs ?? t.completion?.settledAtMs;
    return settled === undefined ? null : Math.floor(settled / SLOT_MS) - 1;
  };
  for (const key of Object.keys(ARENA_ACTIVITIES) as (keyof typeof ARENA_ACTIVITIES)[]) {
    mark(ARENA_GLADIATORS[ARENA_ACTIVITIES[key].gladiator].id, slotOf(ARENA_TIMELINES[arenaActivityId(key)]));
  }
  for (const key of Object.keys(EXPEDITION_FIXTURES) as (keyof typeof EXPEDITION_FIXTURES)[]) {
    mark((EXPEDITION_FIXTURES[key].owner ? EXPEDITION_GLADIATORS.aster : EXPEDITION_GLADIATORS.varro).id, slotOf(EXPEDITION_FIXTURE_TIMELINES[key]));
  }
  const timelines = [...Object.values(ARENA_TIMELINES), ...Object.values(REPLAY_TIMELINES), ...Object.values(EXPEDITION_FIXTURE_TIMELINES), ...Object.values(TOURNAMENT_OWNER_TIMELINES)];
  for (const t of timelines) for (const stage of t.stages) for (const p of stage.battleLog?.participants ?? []) mark(p.gladiatorId, slotOf(t));
  const rows = RESULTS_FIXTURE[0].rows;
  const plain = rows.filter(r => r.summary.resolvedKind === 'training' || r.summary.resolvedKind === 'rest');
  expect(plain.map(r => r.summary.resolvedKind).sort()).toEqual(['rest', 'training']);
  for (const row of plain) {
    const slot = Math.floor(row.summary.settledAtMs / SLOT_MS) - 1;
    const label = `${row.name} ${row.summary.resolvedKind} in slot ${slot - worldFixture.slotIndex}`;
    expect(busy.get(row.gladiatorId)?.has(slot) ?? false, label).toBe(false);
    expect(rows.filter(r => r.gladiatorId === row.gladiatorId && Math.floor(r.summary.settledAtMs / SLOT_MS) - 1 === slot), label).toEqual([row]);
    // A settled slot before the current one, at its end, as the live settlement records it.
    expect(row.summary.settledAtMs % SLOT_MS, label).toBe(0);
    expect(slot, label).toBeLessThan(worldFixture.slotIndex);
  }
});

test('fixture recent results show each gladiator at most once a slot and never the same row twice (13.7 review)', async () => {
  const { RESULTS_FIXTURE } = await import('../fixtures/results');
  const SLOT_MS = 4_800_000;
  const rows = RESULTS_FIXTURE[0].rows;
  // A result settles at its slot's end or shortly after it (an expedition's return), so the latest slot boundary at or
  // before its settlement names its slot.
  const slots = new Map<string, number[]>();
  for (const row of rows) slots.set(row.gladiatorId, [...(slots.get(row.gladiatorId) ?? []), Math.floor(row.summary.settledAtMs / SLOT_MS)]);
  for (const [gladiator, held] of slots) expect(new Set(held).size, `${rows.find(r => r.gladiatorId === gladiator)!.name}: ${held}`).toBe(held.length);
  const shown = rows.map(r => `${r.name} ${r.summary.resolvedKind} ${r.summary.result} at ${r.summary.settledAtMs}`);
  expect(new Set(shown).size, shown.join('\n')).toBe(shown.length);
  // Still one or more of every kind.
  for (const kind of ['arena', 'expedition', 'tournament', 'training', 'rest'] as const) expect(rows.some(r => r.summary.resolvedKind === kind), kind).toBe(true);
});

test('fixture recent results follow the live cursor rules, and callers get copies', async () => {
  const { RESULTS_FIXTURE, resultPages } = await import('../fixtures/results');
  const { GatewayReadError } = await import('../../src/lib/api/gateway');
  const gateway = createFixtureGateway();
  const recent = gateway.recent as (cursor?: string | null) => ReturnType<typeof gateway.recent>;
  // A well-formed cursor that no page issued ends the list with an empty page.
  expect(await gateway.recent('1791592800000:0d5f8471-d919-428f-9ab7-058c95821757')).toEqual({ rows: [], nextCursor: null });
  // A malformed one is refused with the error `readRecent` throws, whatever its type.
  for (const bad of ['not a cursor', 'bad,filter', '1791592800000', '1791592800000:not-a-uuid', '1:0d5f8471-d919-428f-9ab7-058c95821757:2',
    '99999999999999999:0d5f8471-d919-428f-9ab7-058c95821757', '9999999999999999:0d5f8471-d919-428f-9ab7-058c95821757', 42]) {
    const read = recent(bad as string);
    await expect(read, String(bad)).rejects.toMatchObject({ code: 'unavailable' });
    await expect(read, String(bad)).rejects.toBeInstanceOf(GatewayReadError);
  }
  // No cursor, null or an empty one starts the list.
  for (const none of [undefined, null, '']) expect(await recent(none), String(none)).toEqual(RESULTS_FIXTURE[0]);
  const first = await gateway.recent();
  first.rows[0].name = 'Changed';
  first.rows.length = 1;
  expect(await gateway.recent()).toEqual(RESULTS_FIXTURE[0]);
  expect(RESULTS_FIXTURE[0].rows[0].name).not.toBe('Changed');
  // The pager: a full page's cursor is `settledAtMs:activityId` of its last row, and an exact multiple ends with an empty page.
  const rows = RESULTS_FIXTURE[0].rows;
  const pages = resultPages(rows.slice(0, 4), 2);
  const last = (i: number) => `${pages[i].rows.at(-1)!.summary.settledAtMs}:${pages[i].rows.at(-1)!.summary.activityId}`;
  expect(pages.map(p => p.rows.length)).toEqual([2, 2, 0]);
  expect(pages.map(p => p.nextCursor)).toEqual([last(0), last(1), null]);
  expect(resultPages(rows.slice(0, 3), 2).map(p => [p.rows.length, p.nextCursor === null])).toEqual([[2, false], [1, true]]);
  expect(resultPages([], 2)).toEqual([{ rows: [], nextCursor: null }]);
});

// Task 18.2: the fixture marketplace, read as the live `market` read pages it.
test('fixture market pages open offers newest first, 50 at a time, and filters by seller', async () => {
  const { FIXTURE_MARKET, marketPages } = await import('../fixtures/market');
  const { CATALOG_V1 } = await import('../../supabase/functions/_shared/domain/catalog-v1');
  const { worldFixture } = await import('../fixtures/domain');
  const { GatewayReadError } = await import('../../src/lib/api/gateway');
  const gateway = createFixtureGateway();
  const owner = await gateway.owner();
  const page = await gateway.market();
  // Task 26: each offer carries its seller's class, league and level from the seller's public profile, as the live market read does
  // from the `market_offer_reads` view since M37 (a row without them shows the seller's name only).
  const withSeller = async (row: (typeof FIXTURE_MARKET)[number]['rows'][number]) => {
    const { actor } = await gateway.profile(row.seller.gladiatorId);
    return { ...row, sellerClassId: actor.classId, sellerLeague: actor.league, sellerLevel: actor.level };
  };
  const expected = { ...FIXTURE_MARKET[0], rows: await Promise.all(FIXTURE_MARKET[0].rows.map(withSeller)) };
  expect(page).toEqual(expected);
  expect(page.nextCursor).toBeNull();
  const rows = [...page.rows];
  // At least six offers, across tiers, rarities and sellers, one of them the fixture owner's.
  expect(rows.length).toBeGreaterThanOrEqual(6);
  expect(new Set(rows.map(r => r.item.tier))).toEqual(new Set([1, 5, 10]));
  expect(new Set(rows.map(r => r.item.rarity))).toEqual(new Set(['common', 'uncommon', 'rare']));
  expect(new Set(rows.map(r => r.seller.gladiatorId)).size).toBeGreaterThanOrEqual(3);
  expect(rows.filter(r => r.seller.gladiatorId === owner.gladiatorId).map(r => r.seller.name)).toEqual([owner.name]);
  // The live read's order (newest listing first, then by id), one row per listing.
  const keys = rows.map(r => [r.listedAtMs, r.listingId] as const);
  expect(keys).toEqual([...keys].sort((a, b) => b[0] - a[0] || (a[1] < b[1] ? -1 : 1)));
  expect(new Set(keys.map(k => k[1])).size).toBe(rows.length);
  // Each offer is open at the fixture time, lasts seven days, is priced within the market's range, and carries exactly the
  // sanitized projection's fields: its catalog entry's tier, rarity and stats, never an item id, owner, origin or reservation.
  for (const row of rows) {
    expect(row.listedAtMs, row.listingId).toBeLessThanOrEqual(worldFixture.serverNowMs);
    expect(row.expiresAtMs - row.listedAtMs, row.listingId).toBe(604_800_000);
    expect(row.expiresAtMs, row.listingId).toBeGreaterThan(worldFixture.serverNowMs);
    expect(Number.isSafeInteger(row.price) && row.price >= 1 && row.price <= 1_000_000_000, row.listingId).toBe(true);
    const entry = CATALOG_V1.items[row.item.catalogId];
    expect(row.item, row.listingId).toEqual({ catalogId: entry.id, catalogVersion: 'v1', tier: entry.tier, rarity: entry.rarity, stats: entry.stats, quantity: 1 });
    expect(entry.binding, row.listingId).toBe('tradable');
    expect(row.price, row.listingId).toBeGreaterThan(entry.npcSellValue!);
    expect(Object.keys(row).sort()).toEqual(['expiresAtMs', 'item', 'listedAtMs', 'listingId', 'price', 'seller', 'sellerClassId', 'sellerLeague', 'sellerLevel']);
  }
  // One seller's offers only, as the live read filters them.
  const own = await gateway.market(undefined, owner.gladiatorId);
  expect(own).toEqual({ rows: rows.filter(r => r.seller.gladiatorId === owner.gladiatorId), nextCursor: null });
  // The fixture owner and the fixture market agree (18.2 review): each of the owner's offers sells an item in the owner's
  // inventory, reserved by that listing and with the offer's catalog fields, and each listing-reserved item has its offer.
  expect(own.rows.length).toBeGreaterThan(0);
  const listed = owner.inventory.filter(item => item.reservation?.kind === 'listing');
  expect(listed.map(item => item.reservation!.referenceId).sort()).toEqual(own.rows.map(r => r.listingId).sort());
  for (const offer of own.rows) {
    const held = listed.find(item => item.reservation!.referenceId === offer.listingId)!;
    const { catalogId, catalogVersion, tier, rarity, stats, quantity } = held;
    expect({ catalogId, catalogVersion, tier, rarity, stats, quantity }, offer.listingId).toEqual(offer.item);
    expect(held, offer.listingId).toMatchObject({ ownerId: owner.gladiatorId, binding: 'tradable', origin: 'shop' });
  }
  expect(await gateway.market(undefined, '1f205d8f-cd7b-4631-9b4d-a22ef6614e70')).toEqual({ rows: [], nextCursor: null });
  // The live cursor rules: a well-formed cursor that no page issued ends the list; a malformed cursor or seller is refused.
  expect(await gateway.market(`${worldFixture.serverNowMs}:${rows[0].listingId}`)).toEqual({ rows: [], nextCursor: null });
  for (const [cursor, seller] of [['bad,filter', undefined], ['1:not-a-uuid', undefined], [undefined, 'g1'], [undefined, '']] as const) {
    const read = gateway.market(cursor, seller);
    await expect(read, `${cursor} ${seller}`).rejects.toBeInstanceOf(GatewayReadError);
    await expect(read, `${cursor} ${seller}`).rejects.toMatchObject({ code: 'unavailable' });
  }
  // Callers get copies.
  page.rows[0].price = -1;
  page.rows.length = 0;
  expect(await gateway.market()).toEqual(expected);
  expect(FIXTURE_MARKET[0].rows[0].price).not.toBe(-1);
  // The pager: a full page names its last row as `listedAtMs:listingId`, and the next page follows it.
  const pages = marketPages(rows.slice(0, 5), 2);
  expect(pages.map(p => p.rows.length)).toEqual([2, 2, 1]);
  expect(pages.map(p => p.nextCursor)).toEqual([`${rows[1].listedAtMs}:${rows[1].listingId}`, `${rows[3].listedAtMs}:${rows[3].listingId}`, null]);
  // Fixture commands still never trade.
  expect(await gateway.command({ kind: 'buy-listing', operationId: 'd43f7844-52e0-4302-b8e4-740035047765', listingId: rows[0].listingId }))
    .toEqual({ ok: false, code: 'unavailable' });
});

test('fixture preview: the next slot was a Rest only for the Woodland sample (its gladiator at its trip end), with no network', async () => {
  const { EXPEDITION_FIXTURES, EXPEDITION_TIMELINES } = await import('../fixtures/expeditions');
  const { EXPEDITION_GLADIATORS } = await import('../fixtures/expedition-ids');
  const fetchSpy = vi.fn();
  vi.stubGlobal('fetch', fetchSpy);
  try {
    const gateway = createFixtureGateway();
    const aster = EXPEDITION_GLADIATORS.aster.id, varro = EXPEDITION_GLADIATORS.varro.id;
    const endOf = (key: keyof typeof EXPEDITION_FIXTURES) => EXPEDITION_TIMELINES[EXPEDITION_FIXTURES[key].activityId].stages.at(-1)!.endsAtMs;
    expect(await gateway.restAfter(aster, endOf('woodland'))).toBe(true);
    expect(await gateway.restAfter(aster.toUpperCase(), endOf('woodland'))).toBe(true);
    // The Mountain sample is followed by an expedition, not a Rest; another gladiator or another time is no Rest either.
    expect(await gateway.restAfter(aster, endOf('mountain'))).toBe(false);
    expect(await gateway.restAfter(aster, endOf('outpost'))).toBe(false);
    expect(await gateway.restAfter(varro, endOf('woodland'))).toBe(false);
    expect(await gateway.restAfter(aster, endOf('woodland') + 1)).toBe(false);
    // As the live read, a malformed argument is unavailable.
    await expect(gateway.restAfter('not-an-id', endOf('woodland'))).rejects.toMatchObject({ code: 'unavailable' });
    await expect(gateway.restAfter(aster, Number.NaN)).rejects.toMatchObject({ code: 'unavailable' });
    expect(fetchSpy).not.toHaveBeenCalled();
  } finally { vi.unstubAllGlobals(); }
});

test('fixture preview: my bouts are the owner’s eight Arena and tournament bouts, newest first, as the live read gives them', async () => {
  const fetchSpy = vi.fn();
  vi.stubGlobal('fetch', fetchSpy);
  try {
    const gateway = createFixtureGateway();
    const page = await gateway.bouts('all');
    expect(page.nextCursor).toBeNull();
    // Varro, Cassia, two NPC bouts and Severus's tie-break (the five Arena samples), then the expired Arena bout and the two tournament runs.
    // An expired replay names nobody, even though the fixture still holds its stages.
    expect(page.rows.map(r => r.opponent?.name ?? null)).toEqual(['Varro', 'Cassia', 'Iron Warden', 'Bronze Sentinel', 'Severus', null, null, null]);
    expect(page.rows.map(r => r.opponent?.npc ?? null)).toEqual([false, false, true, true, false, null, null, null]);
    expect(page.rows.map(r => r.kind)).toEqual(['arena', 'arena', 'arena', 'arena', 'arena', 'arena', 'tournament', 'tournament']);
    expect(page.rows.map(r => r.result)).toEqual(['victory', 'defeat', 'victory', 'defeat', 'victory', 'defeat', 'defeat', 'victory']);
    expect(page.rows.map(r => r.renown)).toEqual([10, 2, 3, 0, 10, 2, 7, 60]);
    expect(page.rows.map(r => r.ratingDelta)).toEqual([13, -13, null, null, 15, -9, -12, 16]);
    expect(page.rows.map(r => r.tieBreak)).toEqual([false, false, false, false, true, false, false, false]);
    expect(page.rows.map(r => r.round)).toEqual(Array(8).fill(null));
    expect(page.rows.map(r => r.replayExpiry.state === 'available' && r.replayExpiry.expiresAtMs > 1_791_592_800_000)).toEqual([true, true, true, true, true, false, false, false]);
    // When each was fought: an Arena bout at its minute 60, a tournament at its slot's start (UTC; Aster's day is the viewer's).
    expect(page.rows.map(r => r.foughtAtMs)).toEqual([Date.UTC(2026, 9, 9, 23, 40), Date.UTC(2026, 9, 9, 22, 20), Date.UTC(2026, 9, 9, 21, 0), Date.UTC(2026, 9, 9, 19, 40),
      Date.UTC(2026, 9, 9, 18, 20), Date.UTC(2026, 8, 30, 1, 0), Date.UTC(2026, 8, 26, 18, 40), Date.UTC(2026, 8, 23, 18, 40)]);
    // Newest first by slot, one slot each, settled at the slot's end.
    expect(page.rows.map(r => r.slotIndex)).toEqual([...page.rows.map(r => r.slotIndex)].sort((a, b) => b - a));
    expect(new Set(page.rows.map(r => r.slotIndex)).size).toBe(8);
    expect(page.rows.every(r => r.settledAtMs === (r.slotIndex + 1) * 4_800_000)).toBe(true);
    expect(new Set(page.rows.map(r => r.activityId)).size).toBe(8);
    // Won and Lost are four each, in the same order; the filter changes nothing else.
    const won = await gateway.bouts('won'), lost = await gateway.bouts('lost');
    expect(won.rows.map(r => r.opponent?.name ?? null)).toEqual(['Varro', 'Iron Warden', 'Severus', null]);
    expect(won.rows.map(r => r.result)).toEqual(Array(4).fill('victory'));
    expect(lost.rows.map(r => r.opponent?.name ?? null)).toEqual(['Cassia', 'Bronze Sentinel', null, null]);
    expect(lost.rows.map(r => r.result)).toEqual(Array(4).fill('defeat'));
    expect([won.nextCursor, lost.nextCursor]).toEqual([null, null]);
    expect([...won.rows, ...lost.rows].map(r => r.activityId).sort()).toEqual(page.rows.map(r => r.activityId).sort());
    // The live read's cursor rules: a slot index, the next page starting below it; a well-formed one below every bout ends the list.
    expect((await gateway.bouts('all', String(page.rows[2].slotIndex))).rows.map(r => r.activityId)).toEqual(page.rows.slice(3).map(r => r.activityId));
    expect((await gateway.bouts('lost', String(page.rows[2].slotIndex))).rows.map(r => r.opponent?.name ?? null)).toEqual(['Bronze Sentinel', null, null]);
    expect(await gateway.bouts('all', '0')).toEqual({ rows: [], nextCursor: null });
    for (const bad of ['x', '', '-1', '1.5', '01', 'lt.5']) await expect(gateway.bouts('all', bad), JSON.stringify(bad)).rejects.toMatchObject({ code: 'unavailable' });
    await expect(gateway.bouts('drawn' as never)).rejects.toMatchObject({ code: 'unavailable' });
    // A copy each time: a caller that edits one changes nothing for the next, and no network is used.
    page.rows[0].opponent!.name = 'Edited';
    page.rows[0].replayExpiry = { state: 'expired' };
    expect((await gateway.bouts('all')).rows[0]).toMatchObject({ opponent: { name: 'Varro' }, replayExpiry: { state: 'available' } });
    expect(fetchSpy).not.toHaveBeenCalled();
  } finally { vi.unstubAllGlobals(); }
});

test('fixture preview: the owner’s bouts are the fixtures’ own timelines, each holding the summary its row shows', async () => {
  const { MY_BOUT_IDS, myBoutTimelines } = await import('../fixtures/my-bouts');
  const { ARENA_TIMELINES, arenaActivityId } = await import('../fixtures/arena');
  const { REPLAY_FIXTURES, REPLAY_TIMELINES } = await import('../fixtures/battles');
  const { TOURNAMENT_OWNER_TIMELINES } = await import('../fixtures/tournaments');
  const gateway = createFixtureGateway();
  // The five credited Arena samples, the expired Arena bout and the two tournament runs, newest first; not the delayed bout (no summary),
  // a spectator's side or the older replay samples.
  expect(MY_BOUT_IDS).toEqual([...(['ownerHumanWin', 'ownerHumanLoss', 'ownerNpcWin', 'ownerNpcLoss', 'ownerTieBreak'] as const).map(arenaActivityId),
    REPLAY_FIXTURES.expired.activityId, ...Object.keys(TOURNAMENT_OWNER_TIMELINES).sort((a, b) =>
      TOURNAMENT_OWNER_TIMELINES[b].summary!.settledAtMs - TOURNAMENT_OWNER_TIMELINES[a].summary!.settledAtMs)]);
  // The ids are built without JSON (browser specs use them), and name timelines the committed fixtures hold, each with its summary; a pool that lacks one is an error.
  const MY_BOUT_TIMELINES = myBoutTimelines({ ...ARENA_TIMELINES, ...REPLAY_TIMELINES, ...TOURNAMENT_OWNER_TIMELINES });
  expect(MY_BOUT_TIMELINES.map(t => t.activityId)).toEqual([...MY_BOUT_IDS]);
  expect(MY_BOUT_TIMELINES.every(t => t.summary !== undefined)).toBe(true);
  expect(() => myBoutTimelines({})).toThrow(/not in the pool/);
  // A browser spec's loader cannot import JSON: the module reaches only the id modules and the contract types.
  const imported = [...readFileSync('tests/fixtures/my-bouts.ts', 'utf8').matchAll(/^import[^;]*?from '([^']+)'/gm)].map(m => m[1]);
  expect(imported.filter(from => !/(-ids\.ts|contracts\/events\.ts)$/.test(from))).toEqual([]);
  expect(imported).toHaveLength(4);
  expect(() => myBoutTimelines({ ...ARENA_TIMELINES, ...REPLAY_TIMELINES, ...TOURNAMENT_OWNER_TIMELINES, [MY_BOUT_IDS[0]]: { ...ARENA_TIMELINES[MY_BOUT_IDS[0]], summary: undefined } })).toThrow(/no summary/);
  // Each row is its timeline's summary: the gateway's timeline read of the same id agrees with it.
  const rows = (await gateway.bouts('all')).rows;
  for (const [i, t] of MY_BOUT_TIMELINES.entries()) {
    expect(rows[i].activityId).toBe(t.activityId);
    expect((await gateway.timeline(t.activityId)).summary).toMatchObject({ result: rows[i].result, settledAtMs: rows[i].settledAtMs });
  }
});

test('fixture demo bag: bag=demo gives Aster 18 extra gear items, two potion stacks and five sales to buy back; the default bag is unchanged', async () => {
  const plain = await createFixtureGateway().owner();
  const demo = await createFixtureGateway({ bag: 'demo' }).owner();
  expect(demo.inventory).toHaveLength(plain.inventory.length + 20);
  expect(demo.inventory.slice(0, plain.inventory.length)).toEqual(plain.inventory);
  const added = demo.inventory.slice(plain.inventory.length);
  expect(new Set(added.map(i => i.id)).size).toBe(20);
  expect(added.filter(i => i.catalogId === 'light-boots:1:common')).toHaveLength(3);
  // Patch 1.9: the mockup's five sales of this game day, newest first, at the prices they were sold for; the plain fixture has none.
  expect(plain.buyBack).toEqual([]);
  expect(demo.buyBack.map(sale => [sale.item.catalogId, sale.price])).toEqual([['sword:5:rare', 39], ['iron-helmet:5:uncommon', 34],
    ['round-shield:1:common', 7], ['round-shield:1:common', 7], ['heavy-boots:1:common', 10]]);
  expect(new Set(demo.buyBack.map(sale => sale.saleId)).size).toBe(5);
  // Fix round 1: every sale is from the fixture clock's own game day (it began at 00:00 UTC, 40 minutes before), as the server lists them.
  const { worldFixture } = await import('../fixtures/domain');
  const gameDay = (ms: number) => Math.floor(ms / 14_400_000);
  for (const sale of demo.buyBack) {
    expect(gameDay(sale.soldAtMs), sale.item.catalogId).toBe(gameDay(worldFixture.serverNowMs));
    expect(sale.soldAtMs).toBeLessThanOrEqual(worldFixture.serverNowMs);
    expect(sale.expiresAtMs).toBe((gameDay(worldFixture.serverNowMs) + 1) * 14_400_000);
  }
  expect(demo.buyBack.map(sale => sale.soldAtMs)).toEqual([...demo.buyBack.map(sale => sale.soldAtMs)].sort((a, b) => b - a));
  expect({ ...demo, inventory: plain.inventory, buyBack: plain.buyBack }).toEqual(plain);
});

test('the fixture answers buy-dye, use-dye and the set-looks extras from an in-memory stock of 2 gold and 1 silver', async () => {
  const gateway = createFixtureGateway({ looks: 'supporter' });
  const op = () => crypto.randomUUID();
  expect((await gateway.owner()).looks?.dyes).toEqual({ unused: { gold: 2, silver: 1 }, running: {} });
  expect(await gateway.command({ kind: 'buy-dye', operationId: op(), color: 'gold' })).toMatchObject({ ok: true, value: { color: 'gold', unused: 3 } });
  const used = await gateway.command({ kind: 'use-dye', operationId: op(), color: 'silver' });
  expect(used).toMatchObject({ ok: true, value: { color: 'silver', unused: 0 } });
  expect(await gateway.command({ kind: 'use-dye', operationId: op(), color: 'silver' })).toEqual({ ok: false, code: 'not-found' });
  // A running color extends by 30 days from its existing end, using one more unit.
  const first = await gateway.command({ kind: 'use-dye', operationId: op(), color: 'gold' }) as { value: { endsAtMs: number; unused: number } };
  const second = await gateway.command({ kind: 'use-dye', operationId: op(), color: 'gold' }) as { value: { endsAtMs: number; unused: number } };
  expect(second).toMatchObject({ ok: true, value: { color: 'gold', unused: first.value.unused - 1 } });
  expect(second.value.endsAtMs).toBe(first.value.endsAtMs + 2_592_000_000);
  expect(await gateway.command({ kind: 'use-dye', operationId: op(), color: 'gold' })).toMatchObject({ ok: true, value: { unused: 0 } });
  expect(await gateway.command({ kind: 'use-dye', operationId: op(), color: 'gold' })).toEqual({ ok: false, code: 'not-found' });
  await gateway.command({ kind: 'buy-dye', operationId: op(), color: 'gold' });
  expect(await gateway.command({ kind: 'set-looks', operationId: op(), weaponSkin: 'firebird-sword', showShield: false })).toMatchObject({ ok: true });
  const looks = (await gateway.owner()).looks!;
  expect(looks).toMatchObject({ weaponSkin: 'firebird-sword', showShield: false });
  expect(looks.dyes!.unused).toEqual({ gold: 1, silver: 0 });
  expect(Object.keys(looks.dyes!.running).sort()).toEqual(['gold', 'silver']);
});
