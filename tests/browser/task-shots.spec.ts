import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from './fixtures';
import { captureTaskShot } from './task-shots';

test('task screenshots require a chosen folder and use that folder when enabled', async ({ page }, info) => {
  const folder = info.outputPath('explicit-task-shots'), name = 'review.png';
  const previous = process.env.TASK_SHOTS;
  await page.setContent('<main><h1>Review screenshot check</h1></main>');
  try {
    delete process.env.TASK_SHOTS;
    await captureTaskShot(page, name);
    expect(existsSync(join(folder, name))).toBe(false);
    process.env.TASK_SHOTS = folder;
    await captureTaskShot(page, name);
    expect(existsSync(join(folder, name))).toBe(true);
  } finally {
    if (previous === undefined) delete process.env.TASK_SHOTS;
    else process.env.TASK_SHOTS = previous;
  }
});
