import { DUNGEON_FIXTURES } from './dungeons';

const fight = DUNGEON_FIXTURES['room-lost'].fights[2];

/** The public first attack marker from Varro's Fastest attacker plan. */
export const STRATEGY_FIGHT = { ...fight, log: {
  ...fight.log, rulesVersion: 'v3', events: fight.log.events.map(event => event.sequence === 0 && event.kind === 'attack'
    ? { ...event, targetReason: 'fastest-attacker' as const } : event),
} };
export const STRATEGY_FIRST_STRIKE = 952;
