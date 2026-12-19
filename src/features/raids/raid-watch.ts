// Fix E (2.0.4 fix release, Avi 19 Dec: "I cound't see what my champ does and where is he"): what the raid view shows about
// your gladiator, from the data it already reads. The owner is found by gladiator id only (a bot or hired seat has none, and
// a name never counts), like the dungeon view's owner. Lines follow the replay clock: an event shows from its own millisecond,
// as the health bars do (`reducePartyReplay`).
import type { PartyBattleLog } from '@contracts/events';

type WatchLog = Pick<PartyBattleLog, 'participants' | 'events'>;
export type RaidLine = { key: string; elapsedMs: number; text: string; own: boolean };
/** A map dot: `dx`/`dy` are steps from the room's point (party left, foes right); the component scales a step in px. */
export type RaidDot = { id: string; name: string; foe: boolean; own: boolean; fallen: boolean; dx: number; dy: number };

/** The newest action lines kept in the log; boss cues are few and all stay. */
export const RAID_LOG_LIMIT = 40;
const ROWS = 3;

export const ownIndex = (log: WatchLog, ownId: string | null) =>
  ownId ? log.participants.findIndex(unit => unit.gladiatorId === ownId) : -1;

/** Participant indices for the fighters list: the owner's first, everyone else as logged. */
export function rosterOrder(log: WatchLog, ownId: string | null): number[] {
  const own = ownIndex(log, ownId), order = log.participants.map((_, index) => index);
  return own < 0 ? order : [own, ...order.filter(index => index !== own)];
}

/** One plain line per hit, potion drunk and fall up to `throughMs` (a miss writes none). */
export function raidActionLines(log: WatchLog, throughMs: number, ownId: string | null): RaidLine[] {
  const names = new Map(log.participants.map(unit => [unit.id, unit.name]));
  const own = log.participants[ownIndex(log, ownId)]?.id;
  const name = (id: string) => names.get(id) ?? '';
  const lines: RaidLine[] = [];
  for (const event of log.events) {
    if (event.elapsedMs > throughMs) break;
    const at = { elapsedMs: event.elapsedMs };
    if (event.kind === 'potion') {
      lines.push({ ...at, key: `${event.sequence}`, own: event.drinkerId === own,
        text: `${name(event.drinkerId)} drinks a health potion, +${event.healthAfter - event.healthBefore} HP.` });
    } else if (event.kind === 'attack' && event.hit) {
      const attacker = name(event.attackerId), defender = name(event.defenderId);
      const mine = event.attackerId === own || event.defenderId === own;
      lines.push({ ...at, key: `${event.sequence}`, own: mine, text: event.critical
        ? `${attacker} lands a critical hit on ${defender} for ${event.damage} damage.`
        : `${attacker} hits ${defender} for ${event.damage} damage.` });
      if (event.healthAfter <= 0 && event.healthBefore > 0) {
        lines.push({ ...at, key: `${event.sequence}:fall`, own: event.defenderId === own, text: `${defender} falls.` });
      }
    }
  }
  return lines;
}

/** The log as shown: every boss cue reached and the newest `limit` action lines, in time order (a cue first at a tie). */
export function raidLogLines(log: WatchLog, cues: readonly { elapsedMs: number; text: string }[], throughMs: number,
  ownId: string | null, limit = RAID_LOG_LIMIT): RaidLine[] {
  const actions = raidActionLines(log, throughMs, ownId).slice(-limit);
  const shown: RaidLine[] = cues.flatMap((cue, index) => cue.elapsedMs > throughMs ? []
    : [{ key: `cue:${index}`, elapsedMs: cue.elapsedMs, text: cue.text, own: false }]);
  let next = 0;
  for (const line of actions) {
    while (next < shown.length && shown[next].elapsedMs <= line.elapsedMs) next++;
    shown.splice(next++, 0, line);
  }
  return shown;
}

/** Ids fallen by `throughMs`: entered at no health, or brought to zero by a hit. */
function fallenBy(log: WatchLog, throughMs: number) {
  const fallen = new Set(log.participants.filter(unit => unit.initialHealth <= 0).map(unit => unit.id));
  for (const event of log.events) {
    if (event.elapsedMs > throughMs) break;
    if (event.kind === 'attack' && event.healthAfter <= 0) fallen.add(event.defenderId);
  }
  return fallen;
}

/** The foe the owner is attacking: from his latest own attack or ability aimed at a foe still standing. A foe hitting him
 *  does not change it (fix round 1). */
export function ownTarget(log: WatchLog, throughMs: number, ownId: string | null): string | null {
  const own = log.participants[ownIndex(log, ownId)];
  if (!own) return null;
  const fallen = fallenBy(log, throughMs);
  if (fallen.has(own.id)) return null;
  const foes = new Map(log.participants.filter(unit => unit.side !== own.side).map(unit => [unit.id, unit.name]));
  let found: string | null = null;
  for (const event of log.events) {
    if (event.elapsedMs > throughMs) break;
    const foe = event.kind === 'attack' && event.attackerId === own.id ? event.defenderId
      : event.kind === 'ability' && event.casterId === own.id ? event.targetId ?? null : null;
    if (foe && foes.has(foe) && !fallen.has(foe)) found = foes.get(foe)!;
  }
  return found;
}

/** "Moving to <next room>" while no fight runs and the party is not at the safe point; null after the last room. */
export function movingTo(names: readonly string[], ordinal: number, inFight: boolean, stopped: boolean): string | null {
  const next = names[ordinal];
  return inFight || stopped || !next ? null : `Moving to ${next}`;
}

export type RaidMember = { id: string; name: string; own: boolean; hp: number | null; maxHp: number | null };

/** Before the first fight (fix round 1): the party as it enters, from the first fight's log when the read already holds it (a
 *  replay), owner first and no foes; otherwise the owner alone, health unknown (a live read holds no fight before it starts). */
export function partyBeforeFirstFight(first: WatchLog | undefined, ownId: string | null, ownName: string | null): RaidMember[] {
  if (!first) return ownId && ownName ? [{ id: ownId, name: ownName, own: true, hp: null, maxHp: null }] : [];
  const own = ownIndex(first, ownId);
  return rosterOrder(first, ownId).filter(index => first.participants[index].side === 0).map(index => {
    const unit = first.participants[index];
    return { id: unit.id, name: unit.name, own: index === own, hp: unit.initialHealth, maxHp: unit.maxHealth };
  });
}

/** Columns of up to three, centred on the room's point; the first dot takes the top row of the nearest column. */
const place = (count: number, index: number, side: -1 | 1) => {
  const column = Math.floor(index / ROWS), rows = Math.min(ROWS, count - column * ROWS);
  return { dx: side * (1.5 + column), dy: index % ROWS - (rows - 1) / 2 };
};

/** A dot per party fighter (the owner's first, ringed), and per foe only while a fight runs; a fighter at no health has fallen. */
export function raidDots(log: WatchLog, hp: readonly number[], ownId: string | null, inFight: boolean): RaidDot[] {
  const own = ownIndex(log, ownId), order = rosterOrder(log, ownId);
  const party = order.filter(index => log.participants[index].side === 0);
  const foes = inFight ? order.filter(index => log.participants[index].side !== 0) : [];
  const dot = (index: number, position: number, count: number, foe: boolean): RaidDot => {
    const unit = log.participants[index];
    return { id: unit.id, name: unit.name, foe, own: index === own, fallen: (hp[index] ?? unit.initialHealth) <= 0,
      ...place(count, position, foe ? 1 : -1) };
  };
  return [...party.map((index, position) => dot(index, position, party.length, false)),
    ...foes.map((index, position) => dot(index, position, foes.length, true))];
}

/** The entering party's dots at the entrance (the map's point before the first room), the owner's first. */
export function entranceDots(members: readonly RaidMember[]): RaidDot[] {
  return members.map((member, position) => ({ id: member.id, name: member.name, foe: false, own: member.own,
    fallen: member.hp !== null && member.hp <= 0, ...place(members.length, position, -1) }));
}
