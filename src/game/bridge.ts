// Typed event bridge between the Phaser scenes and React management panels.
// Scenes emit user intent (select, open merchant, view replay...); panels send camera commands.
import type { SceneFrom } from '../features/shell/scene-url';
import type { Point } from './iso';

export type SceneEvents = {
  /**
   * Scene to UI: a click on a gladiator's body, and where it is drawn (canvas-relative CSS px, the scene's `screenOf`) so
   * the profile card can open beside it; null when it is not placed.
   */
  'select-character': { gladiatorId: string; screen: Point | null };
  /**
   * Scene to UI: a click on a merchant's stall (Task 13.7 opens that merchant's shop tab). A click on the merchant talks
   * instead, since Patch 1.9 (Task 11).
   */
  'open-merchant': { merchant: 'weapons' | 'armor' | 'healer' };
  'open-home': Record<string, never>;
  /** Scene to UI: a click on the crater, once it shows (src/game/crater-gate.ts). */
  'open-crater': Record<string, never>;
  /** The current camp layout had no cot for these actors who prefer the Sleep routine. */
  'home-rest-overflow': { slotIndex: number; actorIds: string[] };
  /**
   * Scene or UI to the shell (Task 13.8): open an expedition, or a battle replay (at one stage, or the first), as a
   * full-screen scene over the camp; `return-camp` closes it (the scene's Back button). `from` names the menu that opened it
   * (the Arena card's Watch replay, the Gladiators list's Watch expedition), so Back says where it goes; none is the camp
   * (Arena replays Task 3).
   */
  'view-expedition': { activityId: string; from?: SceneFrom };
  'view-dungeon': { activityId: string; from?: SceneFrom };
  'view-replay': { activityId: string; stageId?: string | null; from?: SceneFrom };
  'return-camp': Record<string, never>;
  'follow-character': { gladiatorId: string | null };
  /** UI to scene: zoom buttons and character search. */
  'camera-zoom': { direction: 'in' | 'out' | 'reset' };
  'camera-pan': { dx: number; dy: number };
  'find-character': { gladiatorId: string };
  /**
   * UI to scene (2.0.6 Task 16): show the "You" mark (a gold ring at the feet and "You" over the name plate, 5 seconds) on the viewer's own gladiator.
   * The scene puts it on no one else; Find on one's own gladiator shows it too. The shell sends it once per page load, when the camp is first in view.
   */
  'mark-character': { gladiatorId: string };
  /** Scene to UI: who is away on an expedition and who is visible in camp. */
  roster: { inCamp: string[]; away: { gladiatorId: string; name: string; location: string }[] };
  /** Scene to UI: the camp view could not start (no WebGL or failed assets). */
  'scene-unavailable': { reason: 'webgl' | 'assets' | 'error'; message: string };
  /** Scene or keyboard UI to the page: open the Arena card for an entrant's activity (an NPC opens its entrant's). */
  'open-arena': { activityId: string; gladiatorId: string | null };
  /** Scene to UI: the revealed bouts in the arena's sparring rings now, for keyboard selection. Names are public. */
  'arena-fights': { fights: ArenaFightSummary[] };
};
export type ArenaFightSummary = {
  battleId: string;
  /** In participant order. A bot or NPC fallback shares the human entrant's public activity. */
  sides: [ArenaFightSide, ArenaFightSide];
  status: 'entering' | 'fighting' | 'result';
};
export type ArenaFightSide = { gladiatorId: string | null; name: string; activityId: string; npc: boolean; bot: boolean };
export type SceneEventName = keyof SceneEvents;
export type Listener<E extends SceneEventName> = (payload: SceneEvents[E]) => void;

export type SceneBridge = {
  on<E extends SceneEventName>(event: E, listener: Listener<E>): () => void;
  emit<E extends SceneEventName>(event: E, payload: SceneEvents[E]): void;
  listenerCount(): number;
  destroy(): void;
};

export function createSceneBridge(): SceneBridge {
  const listeners = new Map<SceneEventName, Set<(payload: never) => void>>();
  let destroyed = false;
  return {
    on(event, listener) {
      if (destroyed) return () => {};
      const set = listeners.get(event) ?? new Set();
      set.add(listener as (payload: never) => void);
      listeners.set(event, set);
      return () => { set.delete(listener as (payload: never) => void); };
    },
    emit(event, payload) {
      if (destroyed) return;
      for (const listener of [...(listeners.get(event) ?? [])]) (listener as (p: typeof payload) => void)(payload);
    },
    listenerCount() {
      let n = 0;
      for (const set of listeners.values()) n += set.size;
      return n;
    },
    destroy() {
      destroyed = true;
      listeners.clear();
    },
  };
}
