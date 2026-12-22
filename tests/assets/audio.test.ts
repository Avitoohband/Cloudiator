import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { SOUND_MANIFEST } from '@/features/audio/sound-manifest';
import { loadAssetManifest } from '@/game/assets';
import { forbiddenMaterial } from '../../scripts/release-scan.mjs';

const publicAssets = join(__dirname, '..', '..', 'public', 'assets');
const music = ['camp-music', 'arena-music', 'dungeon-music'] as const;
/** 2.0.6 Task 18: seven more, for wearing, taking off, selling, salvaging and discarding (CC0 pack pieces, mixed and approved by Avi). */
const effects = ['hit', 'crit', 'potion', 'ui-click', 'reward', 'level-up', 'wear-metal', 'wear-wood', 'wear-plate', 'take-off', 'sell', 'salvage', 'discard'] as const;
/** Patch 2.0.2: an effect that plays another's file until it gets its own (a new friend request rings the reward chime until 2.1). */
const shared = ['friend-request'] as const;

it('ships all sixteen sounds with matching content names, provenance and download budgets', () => {
  const manifest = loadAssetManifest();
  expect(Object.keys(SOUND_MANIFEST).sort()).toEqual([...music, ...effects, ...shared].sort());
  expect(Object.keys(manifest.audio ?? {}).sort()).toEqual([...music, ...effects].sort());

  let effectsBytes = 0;
  for (const id of [...music, ...effects]) {
    const sound = SOUND_MANIFEST[id];
    const loops = id.endsWith('-music');
    expect(sound.loop, id).toBe(loops);
    expect(sound.file, id).toMatch(new RegExp(`^/assets/audio/${id}\\.[a-f0-9]{10}\\.mp3$`));
    const file = manifest.audio[id];
    expect(sound.file, id).toBe(`/assets/${file}`);
    const bytes = readFileSync(join(publicAssets, file));
    expect(bytes.length, file).toBeGreaterThan(0);
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    expect(file).toBe(`audio/${id}.${sha256.slice(0, 10)}.mp3`);
    expect(manifest.provenance.find(record => record.file === file)).toMatchObject({
      sha256, bytes: bytes.length,
      ...(loops
        ? { author: 'Avi', sourceUrl: expect.stringMatching(/^https:\/\/suno\.com\/song\//) }
        : { author: 'artisticdude', license: 'CC0-1.0', archiveSha256: 'f80754a9c04854e30c9da89d0186540ad097309d98b41387b6e83029e2601421' }),
    });
    expect(forbiddenMaterial(bytes.toString('utf8')), file).toEqual([]);
    if (loops) expect(bytes.length, file).toBeLessThanOrEqual(600 * 1024);
    else effectsBytes += bytes.length;
  }
  expect(effectsBytes).toBeLessThanOrEqual(200 * 1024);
});

it('rings the reward chime for a new friend request until 2.1 gives it its own file', () => {
  expect(SOUND_MANIFEST['friend-request']).toEqual({ file: SOUND_MANIFEST.reward.file, loop: false,
    use: 'A new incoming friend request (the reward chime until 2.1)' });
});
