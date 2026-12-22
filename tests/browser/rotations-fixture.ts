import { randomUUID } from 'node:crypto';
import type { ActivityChoice, DeepDepth, GameCommand, Phase, Schedule } from '../../supabase/functions/_shared/contracts/commands';
import type { DungeonParty, DungeonPartyCommand, DungeonPartyDeparture } from '../../supabase/functions/_shared/contracts/parties';
import type { RaidCalendarChoice, RotationCommand, RotationDays, ScheduleRotationsRead } from '../../supabase/functions/_shared/contracts/rotations';
import type { RaidBooking, RaidsCommand } from '../../supabase/functions/_shared/contracts/raids';
import type { DeepRead } from '../../supabase/functions/_shared/contracts/reads';
import { ownerFixture } from '../fixtures/domain';
import { expect, type BrowserContext, type Page } from './fixtures';
import { SLOT_MS, emptyWorld, routeLiveReads, seedSession } from './live-routes';
import { sectionStrip, sectionTab } from './section-helpers';

// The live Schedule's rotation transport for the rotation and schedule-switch specs: a player's rotation read and the rotation
// commands, answered as `public.rotation_command` does (a switch the plan's state does not allow is a conflict).
export const PHASES = ['morning', 'afternoon', 'evening'] as const;
export const MORNING = 373_248;
export const NEXT_MORNING = MORNING + PHASES.length;
export const REST: ActivityChoice = { kind: 'rest' };
export const FALLBACK: Schedule = { morning: REST, afternoon: { kind: 'expedition', expeditionId: 'woodland' }, evening: REST };
export const ROTATION: RotationDays = [
  { ...FALLBACK, morning: { kind: 'training' } },
  { ...FALLBACK, evening: { kind: 'arena' } },
  { ...FALLBACK, afternoon: { kind: 'training' } },
];
/** A rotation edit, different from `ROTATION` on Day 1's evening. */
export const EDITED: RotationDays = [{ ...ROTATION[0], evening: { kind: 'arena' } }, ROTATION[1], ROTATION[2]];

export type RotationsOptions = {
  level?: number;
  /** The rotation runs today (`ROTATION`), on rotation day `todayDay`. */
  active?: boolean; todayDay?: 1 | 2 | 3;
  /** A rotation is saved, not in use (`ROTATION`); always so while one runs. */
  saved?: boolean;
  /** What waits for the next game morning: a pause, a start of the saved rotation, or an edit of the rotation in use (`EDITED`). */
  pending?: 'pause' | 'start' | 'edit';
  booked?: boolean; raid?: boolean; hard?: boolean; afternoon?: ActivityChoice;
  /** The next afternoon belongs to a Siltgate Cistern party: the player leads it alone, or ('member') Varro leads and the player has joined. */
  partyBooked?: boolean | 'member';
  /** 2.0.6 final wave: The Deep is served as the server serves it (its read, Plan and Cancel), free or booked for the next afternoon at depth 20. */
  deep?: 'free' | 'booked';
};

const cycle = (day: number) => (day - 1) % PHASES.length + 1;

export async function rotationsFixture(context: BrowserContext, { level = 25, active = false, todayDay = 1, saved: hasSaved = false, pending: waiting,
  booked = false, raid = false, hard = false, afternoon, partyBooked = false, deep: deepServed }: RotationsOptions = {}) {
  const user = await seedSession(context);
  /** The slot the calendar says is running; `setRunning` moves it (a calendar refresh after a slot started), the clock stays. */
  let runningSlot = MORNING + (booked || raid ? 1 : 0);
  const world = emptyWorld(runningSlot * SLOT_MS + 5 * 60_000);
  const owner = { ...structuredClone(ownerFixture), schedule: FALLBACK, processedSlotIndex: runningSlot, rotationVersion: 0,
    progression: { ...ownerFixture.progression, level } };
  const live = await routeLiveReads(context, { world, rulesVersion: 'v4', owner, ownerAccountId: user.id, serverNowMs: () => world.serverNowMs });
  const commands: RotationCommand[] = [];
  let version = 0;
  let current: RotationDays | null = active ? ROTATION : null;
  let saved: RotationDays | null = active || hasSaved || waiting === 'start' ? ROTATION : null;
  let pending: ScheduleRotationsRead['pending'] = waiting === 'pause' ? { effectiveSlot: NEXT_MORNING, days: null }
    : waiting === 'start' ? { effectiveSlot: NEXT_MORNING, days: ROTATION } : waiting === 'edit' ? { effectiveSlot: NEXT_MORNING, days: EDITED } : null;
  if (waiting === 'edit') saved = EDITED;
  let conflict = false;
  let loseAnswer = false;
  /** The next switch with this intent is refused with this code, unapplied (a busy or unreachable world). */
  let failing: { intent: string; code: string } | null = null;
  /** 2.0.4 part 3 (Task 5): the next day plan change is refused, unapplied: a conflict (409), the day's limit (429) or a 503 with this code. */
  let failingSlot: 'conflict' | string | null = null;
  const receipts = new Map<string, unknown>();
  const pins = new Map<number, ActivityChoice>();
  const bookedSlot = MORNING + 4;
  const cancelledRaids: Extract<RaidsCommand, { kind: 'cancel-raid' }>[] = [];
  const createdParties: Extract<DungeonPartyCommand, { kind: 'create-dungeon-party' }>[] = [];
  /** 2.0.6 Task 23: the exits of a booked party (Leave party, Cancel party); the booking ends and the slot is its usual plan again. */
  const endedParties: Extract<DungeonPartyCommand, { kind: 'leave-dungeon-party' | 'cancel-dungeon-party' }>[] = [];
  let partyShown = !!partyBooked;
  /** What the party read says of a party that ended (the leader's cancel). */
  let departure: DungeonPartyDeparture | null = null;
  let deepBooking: DeepRead['booking'] = deepServed === 'booked' ? { depth: 20, slotIndex: MORNING + 1, version: 5, status: 'planned' } : null;
  const deepCommands: Extract<GameCommand, { kind: 'plan-deep' | 'cancel-deep' }>[] = [];
  const reads = { rotations: 0, parties: 0, raids: 0, deep: 0 };
  const friend = { gladiatorId: randomUUID(), name: 'Varro', level: 25 };
  let party: DungeonParty | null = partyBooked ? { id: randomUUID(), dungeonId: 'siltgate-cistern', slotIndex: MORNING + 1, dungeonMode: 'standard', version: 1,
    members: partyBooked === 'member'
      ? [{ inviteId: randomUUID(), gladiatorId: friend.gladiatorId, name: friend.name, status: 'leader' },
        { inviteId: randomUUID(), gladiatorId: owner.gladiatorId, name: owner.name, status: 'accepted' }]
      : [{ inviteId: randomUUID(), gladiatorId: owner.gladiatorId, name: owner.name, status: 'leader' }] } : null;
  let raidBooking: RaidBooking | null = raid ? { content: 'ironwake-redoubt', mode: 'solo', slotIndex: bookedSlot, version: 1 } : null;
  if (raid) pins.set(bookedSlot + 1, REST);

  /** Each day's rotation day: today follows the rotation in use; from the next morning a waiting start begins at Day 1 and a pause ends it. */
  function rotationDayOf(offset: number): number | null {
    if (offset === 0) return current ? todayDay : null;
    if (pending) return !pending.days ? null : current ? cycle(todayDay + offset) : cycle(offset);
    return current ? cycle(todayDay + offset) : null;
  }

  function calendar(): ScheduleRotationsRead {
    const today = MORNING / PHASES.length;
    return { available: true, unlocked: level >= 5, version, dayIndex: today, nextMorningSlot: NEXT_MORNING, active: current, pending, saved,
      days: [0, 1, 2, 3].map(offset => {
        const currentPlan = offset > 0 && pending ? pending.days : current;
        const rotationDay = rotationDayOf(offset);
        return { dayIndex: today + offset, rotationDay, slots: PHASES.map((phase, index) => {
          const slotIndex = MORNING + offset * PHASES.length + index;
          const baseChoice = currentPlan && rotationDay ? currentPlan[rotationDay - 1][phase] : phase === 'afternoon' && afternoon ? afternoon : FALLBACK[phase];
          const dayChoice = pins.get(slotIndex) ?? null;
          const deep: DeepDepth | null = booked && slotIndex === bookedSlot ? 15 : deepBooking?.slotIndex === slotIndex ? deepBooking.depth : null;
          const raidChoice: RaidCalendarChoice | null = raidBooking && (slotIndex === bookedSlot || slotIndex === bookedSlot + 1)
            ? { kind: 'raid', content: 'ironwake-redoubt', mode: 'solo', segment: slotIndex === bookedSlot ? 1 : 2 } : null;
          // A booked party's slot holds its dungeon, as the server's calendar does; `baseChoice` is the plan it replaced.
          const partyChoice: ActivityChoice | null = partyShown && slotIndex === MORNING + 1
            ? { kind: 'dungeon', dungeonId: 'siltgate-cistern', dungeonMode: 'standard' } : null;
          return { slotIndex, phase, choice: raidChoice ?? (deep ? { kind: 'deep', depth: deep } : partyChoice ?? dayChoice ?? baseChoice),
            baseChoice, dayChoice, source: raidChoice ? 'raid' : deep ? 'deep' : partyShown && slotIndex === MORNING + 1 ? 'party' : dayChoice ? 'override'
              : currentPlan && rotationDay ? 'rotation' : 'daily',
            ...(raidChoice ? { editable: false } : {}),
            status: slotIndex < runningSlot ? 'ended' : slotIndex === runningSlot ? 'running' : 'future' };
        }) };
      }),
    };
  }

  /** Whether `public.rotation_command` would refuse this switch as a conflict in the plan's state. */
  function refused(command: Extract<RotationCommand, { kind: 'set-rotation-enabled' }>): boolean {
    switch (command.intent) {
      case 'pause': return !current;
      case 'restart': return !!current || !saved;
      case 'keep': return !current || !pending || !!pending.days;
      case 'cancel-start': return !!current || !pending?.days;
    }
  }

  const endpoint = 'http://127.0.0.1:54321/functions/v1/game-command';
  const intercept: Parameters<BrowserContext['route']>[1] = async route => {
    const request = route.request();
    if (request.method() !== 'POST') return route.fallback();
    const command = request.postDataJSON() as RotationCommand | RaidsCommand | DungeonPartyCommand
      | Extract<GameCommand, { kind: 'plan-deep' | 'cancel-deep' }>
      | { kind: 'read-rotations' | 'read-raids' | 'read-hard-mode' | 'read-dungeon-parties' | 'read-deep' };
    const answer = (json: unknown, status = 200) => route.fulfill({ status,
      headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' }, json });
    if (command.kind === 'read-rotations') { reads.rotations++; return answer({ ok: true, value: calendar() }); }
    if (deepServed && command.kind === 'read-deep') {
      reads.deep++;
      return answer({ ok: true, value: { slotIndex: MORNING + 1, weekStartMs: Date.UTC(2026, 9, 5), attemptUsed: false, booking: deepBooking } satisfies DeepRead });
    }
    if (deepServed && (command.kind === 'plan-deep' || command.kind === 'cancel-deep')) {
      deepCommands.push(command);
      const next = (deepBooking?.version ?? 5) + 1;
      const depth = command.kind === 'plan-deep' ? command.depth : deepBooking?.depth ?? 15;
      deepBooking = command.kind === 'plan-deep' ? { depth, slotIndex: command.slotIndex, version: next, status: 'planned' } : null;
      return answer({ ok: true, receiptId: randomUUID(),
        value: { depth, slotIndex: command.slotIndex, version: next, status: command.kind === 'plan-deep' ? 'planned' : 'cancelled' } });
    }
    if (hard && command.kind === 'read-hard-mode') {
      return answer({ ok: true, value: { unlockedDepths: [], unlockedDungeons: ['siltgate-cistern'], dungeonBonusWeekStartMs: null } });
    }
    if ((hard || afternoon || partyBooked) && command.kind === 'read-dungeon-parties') {
      reads.parties++;
      return answer({ ok: true, value: { slotIndex: MORNING + 1, party, departure, friends: [friend], invites: [] } });
    }
    if (hard && command.kind === 'create-dungeon-party' && command.dungeonId === 'siltgate-cistern') {
      createdParties.push(command);
      party = { id: randomUUID(), dungeonId: command.dungeonId, slotIndex: command.slotIndex,
        dungeonMode: command.dungeonMode, difficulty: command.difficulty, version: 1,
        members: [{ inviteId: randomUUID(), gladiatorId: owner.gladiatorId, name: owner.name, status: 'leader' }] };
      return answer({ ok: true, receiptId: randomUUID(), value: party });
    }
    if ((command.kind === 'leave-dungeon-party' || command.kind === 'cancel-dungeon-party') && party?.id === command.partyId) {
      endedParties.push(command); party = null; partyShown = false;
      return answer({ ok: true, receiptId: randomUUID(), value: { id: command.partyId, status: 'cancelled' } });
    }
    if (command.kind === 'read-raids') reads.raids++;
    if (command.kind === 'read-raids') return answer({ ok: true, value: { slotIndex: bookedSlot, weekStartMs: Date.UTC(2026, 9, 5),
      resetAtMs: Date.UTC(2026, 9, 12), raid: { startsUsed: 0, cleared: false }, aerie: { chestTaken: false },
      booking: raidBooking, questStep: 0, activeActivityId: null, results: [] } });
    if (command.kind === 'cancel-raid' && raidBooking) {
      cancelledRaids.push(command); raidBooking = null;
      return answer({ ok: true, receiptId: randomUUID(), value: null });
    }
    if (command.kind !== 'save-rotation' && command.kind !== 'set-rotation-enabled' && command.kind !== 'set-day-override') return route.fallback();
    commands.push(command);
    const prior = receipts.get(command.operationId);
    if (prior) return answer(prior);
    if (failingSlot && command.kind === 'set-day-override') {
      const code = failingSlot;
      failingSlot = null;
      return answer({ ok: false, code }, code === 'conflict' ? 409 : code === 'daily-limit' ? 429 : 503);
    }
    expect(command.expectedVersion).toBe(version);
    if (command.kind === 'set-rotation-enabled') {
      expect(command.effectiveSlot).toBe(NEXT_MORNING);
      if (failing?.intent === command.intent) {
        const { code } = failing;
        failing = null;
        return answer({ ok: false, code }, 503);
      }
      if (refused(command)) return answer({ ok: false, code: 'conflict' }, 409);
    }
    version++;
    if (conflict && command.kind === 'save-rotation') {
      conflict = false;
      current = ROTATION;
      saved = current;
      return answer({ ok: false, code: 'conflict' }, 409);
    }
    if (command.kind === 'save-rotation') {
      saved = command.days;
      pending = { effectiveSlot: command.effectiveSlot, days: saved };
    } else if (command.kind === 'set-day-override') {
      if (command.choice) pins.set(command.slotIndex, command.choice);
      else pins.delete(command.slotIndex);
    } else if (command.intent === 'pause') pending = { effectiveSlot: command.effectiveSlot, days: null };
    else if (command.intent === 'restart') pending = pending ?? { effectiveSlot: command.effectiveSlot, days: saved };
    else pending = null;
    const receipt = { ok: true, receiptId: randomUUID(), value: { version, effectiveSlot: command.kind === 'set-day-override' ? command.slotIndex : command.effectiveSlot } };
    receipts.set(command.operationId, receipt);
    if (loseAnswer) { loseAnswer = false; return route.abort('failed'); }
    return answer(receipt);
  };
  await context.route(endpoint, intercept);
  await Promise.all(context.pages().map(page => page.route(endpoint, intercept)));
  return { commands, cancelledRaids, createdParties, endedParties, friend, conflictNext: () => { conflict = true; }, loseNext: () => { loseAnswer = true; },
    failNext: (intent: Extract<RotationCommand, { kind: 'set-rotation-enabled' }>['intent'], code = 'unavailable') => { failing = { intent, code }; },
    /** The next `set-day-override` is answered 503 with `code` (`'unavailable'`), or 409 for `'conflict'`; nothing is applied. */
    failSlotNext: (code = 'unavailable') => { failingSlot = code; },
    /** The calendar's running slot from now on (the next read says so; the clock does not move). */
    setRunning: (slot: number) => { runningSlot = slot; },
    /** The party ends without this player doing anything: Varro cancels it. The next party read says so, and the slot is its usual plan again. */
    leaderCancels: () => {
      party = null; partyShown = false;
      departure = { dungeonId: 'siltgate-cistern', slotIndex: MORNING + 1, activityId: null, status: 'cancelled' };
    },
    /** The Deep's bookings and cancels sent. */
    deepCommands,
    /** How often each private read was asked for. */
    reads,
    /** The page reads the party again (its poll listens for the tab's return), and the answer has arrived. */
    pollParty: async (page: Page) => {
      const before = reads.parties;
      await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
      await expect.poll(() => reads.parties).toBeGreaterThan(before);
    },
    /** The live transport and the owner it serves, for a background owner read (`live.setOwner`, then a new world revision). */
    live, owner, world,
    /** The switch commands sent, by intent, and the saves. */
    sent: () => commands.map(command => command.kind === 'set-rotation-enabled' ? command.intent : command.kind) };
}

export const section = (page: Page, phase: Phase) => page.getByRole('article', { name: new RegExp(`^${phase}$`, 'i') });
/** 2.0.4 part 3: the Schedule's section tabs (`SectionStrip`, the `nav` named "Sections"). */
export const navigation = (page: Page) => sectionStrip(page.getByRole('dialog', { name: 'Schedule', exact: true }));
/** A Schedule section tab by its name; its mark ("In use", "From 7:00 AM", "Level 5") is the tab's accessible description. */
export const tab = (page: Page, name: 'Regular schedule' | 'Rotation' | 'Day plans' | 'Requirements') =>
  sectionTab(page.getByRole('dialog', { name: 'Schedule', exact: true }), name);
// Scoped to the Schedule window: the camp's menu rail has its own Arena button.
export const button = (page: Page, name: string) => page.getByRole('dialog', { name: 'Schedule', exact: true }).getByRole('button', { name, exact: true });

/**
 * The next game morning as the game writes it ("10 Oct · 7:00 AM", and the time alone), worked out in the page in its own time zone,
 * apart from the code under test. The spec stores the 12-hour clock (`storeClock`).
 */
export function morningText(page: Page, slot = NEXT_MORNING): Promise<{ full: string; time: string }> {
  return page.evaluate(ms => {
    const date = new Date(ms);
    const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    const hour = date.getHours();
    const time = `${hour % 12 || 12}:${String(date.getMinutes()).padStart(2, '0')} ${hour < 12 ? 'AM' : 'PM'}`;
    return { full: `${date.getDate()} ${months[date.getMonth()]} · ${time}`, time };
  }, slot * SLOT_MS);
}
