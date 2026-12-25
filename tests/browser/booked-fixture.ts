import { randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import type { ActivityChoice } from '@contracts/commands';
import type { DungeonParty } from '@contracts/parties';
import type { RaidBooking } from '@contracts/raids';
import type { DeepRead, OwnerState } from '@contracts/reads';
import { ownerFixture, worldFixture } from '../fixtures/domain';
import { expect, type BrowserContext, type Locator, type Page } from './fixtures';
import { routeLiveReads, seedSession, SLOT_MS } from './live-routes';
import { expectOwnerShown, quietArrivals } from './shell-helpers';

// 2.0.6 Tasks 22 and 23 (spec goal 18): the booked afternoon's live transport, shared by the booked-afternoon and leave-everywhere specs.
// A booking (a dungeon or raid party, a solo raid, The Deep) replaces the Regular schedule's afternoon for one trip. Live transport: the
// owner, the reads and the exit commands are routed here, as in `party-bar.spec.ts`.

export const SLOT = 373_249; // the next afternoon (373_248 is a morning, the slot running)
export const NOW = SLOT * SLOT_MS - 40 * 60_000;
export const WEEK = Date.UTC(2026, 9, 5);
export const HEADERS = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };
export const VARRO = { gladiatorId: randomUUID(), name: 'Varro', level: 30 };
export const CASSIA = { gladiatorId: randomUUID(), name: 'Cassia', level: 30 };
export const production = process.env.PLAYWRIGHT_STATIC === 'true';
export const shots = process.env.TASK_SHOTS;

export type DeepState = { booking: DeepRead['booking'] } | 'failing';
export type State = { party?: DungeonParty | null; raid?: RaidBooking | null; deep?: DeepState; afternoon?: ActivityChoice; level?: number };
export const me = { inviteId: randomUUID(), gladiatorId: ownerFixture.gladiatorId, name: ownerFixture.name };
export const seat = (friend: typeof VARRO, status: 'leader' | 'pending' | 'accepted') => ({ inviteId: `i-${friend.gladiatorId}`, gladiatorId: friend.gladiatorId, name: friend.name, status });
/** Varro leads a Cinder Aerie party; the owner has accepted. */
export const joined = (): DungeonParty => ({ id: 'party-joined', dungeonId: 'cinder-aerie', slotIndex: SLOT, version: 4, dungeonMode: 'standard',
  members: [seat(VARRO, 'leader'), { ...me, status: 'accepted' }] });
/** The owner leads a Cinder Aerie party: Varro has joined, Cassia is invited. */
export const led = (): DungeonParty => ({ id: 'party-led', dungeonId: 'cinder-aerie', slotIndex: SLOT, version: 2, dungeonMode: 'standard',
  members: [{ ...me, status: 'leader' }, seat(VARRO, 'accepted'), seat(CASSIA, 'pending')] });
export const aerie = (version = 1): RaidBooking => ({ content: 'cinder-aerie', mode: 'standard', slotIndex: SLOT, version });
export const ironwake: RaidBooking = { content: 'ironwake-redoubt', mode: 'solo', slotIndex: SLOT, version: 3 };
export const deepBooking = (): NonNullable<DeepRead['booking']> => ({ depth: 20, slotIndex: SLOT, version: 5, status: 'planned' });

/** A signed-in owner on the Regular schedule while the morning runs, with the party, raid and Deep reads and their exit commands routed. */
export async function player(context: BrowserContext, page: Page, initial: State = {}) {
  const user = await seedSession(context);
  await quietArrivals(context);
  const owner: OwnerState = { ...ownerFixture, currentActivity: null, processedSlotIndex: SLOT - 1,
    schedule: initial.afternoon ? { ...ownerFixture.schedule, afternoon: initial.afternoon } : ownerFixture.schedule,
    progression: { ...ownerFixture.progression, level: initial.level ?? 30, earnedAttributePoints: 10, unspentAttributePoints: 0 } };
  const world = { ...worldFixture, serverNowMs: NOW, slotIndex: SLOT - 1 };
  const live = await routeLiveReads(context, { owner, ownerAccountId: user.id, world, rulesVersion: 'v4', serverNowMs: () => NOW });
  const state = { party: initial.party ?? null, raid: initial.raid ?? null, deep: initial.deep ?? { booking: null } as DeepState };
  const sent: Record<string, unknown>[] = [];
  /** The next exit command is answered with this refusal (status, code), unapplied. */
  let refuse: { status: number; code: string } | null = null;
  const reads = { deep: 0, parties: 0, raids: 0 };
  /** A held Deep read waits for `release`; a failing one answers 503. */
  let deepGate: Promise<void> | null = null, failDeep = false;
  await page.route('**/functions/v1/game-command', async route => {
    if (route.request().method() !== 'POST') return route.fallback();
    const command = route.request().postDataJSON() as Record<string, unknown>;
    const reply = (value: unknown, status = 200) => route.fulfill({ status, json: value, headers: HEADERS }).catch(() => {});
    const exit = () => {
      sent.push(command);
      if (refuse) { const { status, code } = refuse; refuse = null; return reply({ ok: false, code }, status); }
      return null;
    };
    switch (command.kind) {
      case 'read-hard-mode':
        return reply({ ok: true, value: { unlockedDepths: [15, 20], unlockedDungeons: ['siltgate-cistern'], dungeonBonusWeekStartMs: null } });
      case 'see-notifications': return reply({ ok: true, value: { seenMs: Number(command.upToMs) } });
      case 'read-pve-roles':
        return reply({ ok: true, value: { revision: 0, level: 30, roleId: null, effectiveSlotIndex: null, presets: {},
          progress: { tank: { xp: 0, level: 1 }, summoner: { xp: 0, level: 1 }, buffer: { xp: 0, level: 1 }, ranger: { xp: 0, level: 1 } } } });
      case 'read-deep':
        reads.deep++;
        if (deepGate) await deepGate;
        if (state.deep === 'failing' || failDeep) return reply({ ok: false, code: 'unavailable' }, 503);
        return reply({ ok: true, value: { slotIndex: SLOT, weekStartMs: WEEK, attemptUsed: false, booking: state.deep.booking } });
      case 'read-raids':
        reads.raids++;
        return reply({ ok: true, value: { slotIndex: SLOT, weekStartMs: WEEK, resetAtMs: WEEK + 7 * 86_400_000, raid: { startsUsed: 0, cleared: false },
          aerie: { chestTaken: false }, booking: state.raid, questStep: 0, activeActivityId: null, results: [] } });
      case 'read-dungeon-parties':
        reads.parties++;
        return reply({ ok: true, value: { slotIndex: SLOT, party: state.party, departure: null, friends: [VARRO, CASSIA], invites: [] } });
      case 'create-dungeon-party': {
        const friend = [VARRO, CASSIA].find(one => one.gladiatorId === command.targetGladiatorId)!;
        sent.push(command);
        state.party = { id: 'party-made', dungeonId: command.dungeonId as DungeonParty['dungeonId'], slotIndex: SLOT, version: 1,
          dungeonMode: command.dungeonMode ?? 'standard', members: [{ ...me, status: 'leader' }, seat(friend, 'pending')] } as DungeonParty;
        return reply({ ok: true, receiptId: randomUUID(), value: state.party });
      }
      case 'leave-dungeon-party': case 'cancel-dungeon-party': {
        const refused = exit();
        if (refused) return refused;
        state.party = null; state.raid = null;
        return reply({ ok: true, receiptId: randomUUID(), value: { id: String(command.partyId), status: 'cancelled' } });
      }
      case 'cancel-raid': {
        const refused = exit();
        if (refused) return refused;
        state.raid = null;
        return reply({ ok: true, receiptId: randomUUID(), value: null });
      }
      case 'cancel-deep': {
        const refused = exit();
        if (refused) return refused;
        state.deep = { booking: null };
        return reply({ ok: true, receiptId: randomUUID(), value: { depth: 20, slotIndex: SLOT, version: 6, status: 'cancelled' } });
      }
    }
    return route.fallback();
  });
  await page.goto('/game/');
  await expectOwnerShown(page, owner.name);
  return { owner, live, world, sent, reads, refuseNext(status: number, code: string) { refuse = { status, code }; },
    /** From now on every Deep read waits; the returned function lets them go. */
    holdDeep() { let release = () => {}; deepGate = new Promise<void>(resolve => { release = resolve; }); return () => { deepGate = null; release(); }; },
    failDeepReads(on: boolean) { failDeep = on; },
    setParty(party: DungeonParty | null) { state.party = party; },
    setRaid(raid: RaidBooking | null) { state.raid = raid; },
    /** The page reads the party again (its poll listens for the tab's return), and the answer has arrived. */
    async pollParty() {
      const before = reads.parties;
      await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
      await expect.poll(() => reads.parties).toBeGreaterThan(before);
    } };
}

export const afternoonCard = (menu: Locator) => menu.locator('[data-slot="afternoon"]');
export const eveningCard = (menu: Locator) => menu.locator('[data-slot="evening"]');
export const asking = (page: Page) => page.getByRole('alertdialog');
export const change = (card: Locator, part = 'afternoon') => card.getByRole('button', { name: `Change your usual ${part}, locked by your booking`, exact: true });
export const edit = (menu: Locator, part: 'Afternoon' | 'Evening') => menu.getByRole('button', { name: `Edit ${part} activity`, exact: true });
export const shot = async (page: Page, name: string, project: string) => {
  if (!shots) return;
  mkdirSync(shots, { recursive: true });
  await page.waitForTimeout(600);
  await page.screenshot({ path: `${shots}/booked-${name}-${project}.png` });
};
