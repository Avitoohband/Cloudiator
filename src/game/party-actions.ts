// What a fighter in a party battle log is doing at a moment: the pose rules shared by the dungeon scene and the raid stage.
// Pure: a function of the log and the elapsed log time alone.
import type { PartyAttack, PartyBattleLog, PartyCombatant } from '@contracts/events';
import type { ActionId } from './assets';
import { groupPartyReplay, type reducePartyReplay } from './party-replay';

/** How long an attack, a hit, a defence or an evasion shows before the fighter goes back to idle. */
export const REACTION_MS = 380;
/** How long the hit effect shows on its target. */
export const IMPACT_MS = 260;

export function reaction(event: PartyAttack): ActionId {
  if (event.defend) return 'defend';
  if (event.evade || !event.hit) return 'evade';
  return 'hit';
}

/** The pose and the time into it for `unit` at log time `elapsed`, given its health `hp` at that time. */
export function partyAnimation(log: Pick<PartyBattleLog, 'events' | 'participants' | 'durationMs'>, frame: ReturnType<typeof reducePartyReplay>,
  unit: PartyCombatant, hp: number, elapsed: number) {
  if (frame.result) return { action: hp === 0 ? 'defeat' : unit.side === frame.result.winnerSide ? 'victory' : 'idle', animationMs: elapsed - log.durationMs } as const;
  const groups = groupPartyReplay(log);
  for (let i = frame.groupIndex; i >= 0; i -= 1) {
    const group = groups[i], animationMs = elapsed - group.elapsedMs;
    if (animationMs >= REACTION_MS) break;
    const attack = group.events.some(event => event.kind === 'attack' && event.attackerId === unit.id);
    const hit = group.events.find((event): event is PartyAttack => event.kind === 'attack' && event.defenderId === unit.id);
    if (hp === 0) return { action: 'defeat' as const, animationMs: hit ? animationMs : REACTION_MS };
    if (attack) return { action: 'attack' as const, animationMs };
    if (hit) return { action: reaction(hit), animationMs };
  }
  return hp === 0 ? { action: 'defeat' as const, animationMs: REACTION_MS } : { action: 'idle' as const, animationMs: elapsed };
}
