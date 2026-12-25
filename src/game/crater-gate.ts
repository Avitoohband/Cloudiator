// 2.0.9: the camp's crater shows from a fixed moment of the server's clock. Before it, and until the clock has synced, the
// camp neither draws it nor answers a click on it.

/** When the crater appears. */
export const CRATER_FROM_MS = Date.parse('2027-01-21T16:00:00Z');

/** Whether the crater shows at `nowMs`, which counts only when it is the server's time (`synced`). */
export function craterShown(nowMs: number, synced: boolean): boolean {
  return synced && nowMs >= CRATER_FROM_MS;
}
