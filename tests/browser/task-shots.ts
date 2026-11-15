import { join } from 'node:path';

/** Task evidence is opt-in. Ordinary gate runs must never rewrite historical review screenshots. */
export async function captureTaskShot(target: { screenshot(options: { path: string }): Promise<unknown> }, name: string): Promise<void> {
  const folder = process.env.TASK_SHOTS;
  if (folder) await target.screenshot({ path: join(folder, name) });
}
