// 2.0.4 fix: the time a look extra (a dye) is judged at. A device clock that runs ahead of or behind the server's would
// drop a running dye early or keep an ended one, so every dye check reads the page's shared display clock (server-anchored,
// registered by the page's game state) once it is synced, and the device clock only before that.
import type { DisplayClock } from './display-clock';

let shared: DisplayClock | null = null;

/** The page's display clock becomes the source of "now" for dye checks; the returned function undoes it. */
export function registerServerClock(clock: DisplayClock): () => void {
  shared = clock;
  return () => { if (shared === clock) shared = null; };
}

/** Server-anchored now in ms once the shared clock is synced; the device's clock before that (or with no shared clock). */
export function serverNowMs(): number {
  return shared && (shared.synced() || shared.frozen() !== null) ? shared.now() : Date.now();
}

/** Calls the listener when the shared clock anchors or moves (so a screen can judge again once the server time is known). */
export function subscribeServerClock(listener: () => void): () => void {
  return shared ? shared.subscribe(listener) : () => undefined;
}

export function serverClockSynced(): boolean {
  return shared !== null && (shared.synced() || shared.frozen() !== null);
}
