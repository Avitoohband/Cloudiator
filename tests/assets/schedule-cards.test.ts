import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { CATALOG_V2, DEEP_DEPTHS, PVE_DUNGEONS, PVE_EXPEDITIONS } from '@domain/catalog-v2';
import { raidSite, raidStages } from '@/features/raids/raid-state';
import { RULES_V4 } from '@domain/rules-v4';
import type { DeepDepth } from '@contracts/commands';
import { activityCards, cardFoes, pictureKey } from '@/features/schedule/cards/activity-cards';
import { CARD_PICTURE, FOE_PORTRAIT } from '@/features/schedule/cards/card-sheet';
import { ENCOUNTER_CREATURES } from '../../assets/source/generators/creatures.mjs';
import { renderScheduleCards, scheduleRosters } from '../../assets/source/generators/schedule-cards.mjs';
import { PixelCanvas } from '../../assets/source/tools/canvas.mjs';
import { decodePng } from '../../assets/source/tools/png.mjs';
import { fit } from '../../assets/source/tools/schedule-scene.mjs';
import manifest from '../../public/assets/manifest.json';

const { scheduleCards, raidArt } = manifest;
const { atlas, cards, foes }: { atlas: string; cards: Record<string, string>; foes: Record<string, string> } = scheduleCards;
const read = (path: string) => readFileSync(join(__dirname, '../../public/assets', path));
const definition = (key: string) => manifest.atlases[key as keyof typeof manifest.atlases];
type Entry = { frame: { x: number; y: number; w: number; h: number }; anchorPx: { x: number; y: number } };
const pages = new Map<string, { canvas: PixelCanvas; frames: Record<string, Entry> }>();
function page(key: string) {
  if (!pages.has(key)) {
    const def = definition(key);
    const png = decodePng(read(def.image));
    const canvas = new PixelCanvas(png.width, png.height);
    canvas.data.set(png.rgba);
    pages.set(key, { canvas, frames: JSON.parse(read(def.data).toString()).frames });
  }
  return pages.get(key)!;
}
function frame(key: string, name: string) {
  const { canvas, frames } = page(key);
  const { x, y, w, h } = frames[name].frame;
  return canvas.crop(x, y, w, h);
}
const same = (a: PixelCanvas, b: PixelCanvas) => Buffer.from(a.data).equals(b.data);

// The early dungeons reuse creatures under different names. Keep the first appearance
// of each named foe in room order, then the major, even when its portrait repeats.
const trips: Record<string, string[]> = { ...ENCOUNTER_CREATURES };
for (const { id, names } of Object.values(PVE_EXPEDITIONS)) trips[id] = names.map(n => n.toLowerCase().replaceAll(' ', '-'));
const dungeons: Record<string, string[]> = {
  'wolf-den': ['timber-wolf', 'dire-wolf', 'timber-wolf', 'dire-wolf'],
  'raider-stronghold': ['raider', 'raider', 'raider-archer', 'raider'],
  'troll-hall': ['rock-troll', 'frost-troll', 'frost-troll', 'rock-troll'],
};
for (const { id, rooms, major } of Object.values(PVE_DUNGEONS)) {
  dungeons[id] = [...new Set(rooms.flat().map(enemy => enemy.creature)), major.creature];
}
const depths: Record<string, string[]> = {};
for (const { level, enemies } of Object.values(DEEP_DEPTHS)) depths[`deep-${level}`] = enemies.map(e => e.creature);
const bosses = { ...dungeons, ...depths, deep: depths['deep-15'] };

it('keeps the big card encounter order, including repeated portraits and the last boss', () => {
  const rosters = scheduleRosters(raidArt);
  expect(rosters.expeditions).toEqual(trips);
  expect(rosters.depths).toEqual(depths);
  expect(rosters.dungeons).toEqual(dungeons);
  for (const { id, major } of Object.values(CATALOG_V2.dungeons)) {
    expect(dungeons[id].at(-1), id).toBe(major.creature);
  }
  expect(rosters.raids).toEqual(Object.fromEntries(Object.entries(raidArt.cards).map(([id, raid]) => [id, raid.foes])));
});

it('packs a complete opaque view for every activity and depth in one small atlas', () => {
  const def = definition(atlas);
  expect(read(def.image).length).toBeLessThanOrEqual(192 * 1024);
  expect(page(atlas).canvas.data.length).toBeLessThanOrEqual(3.5 * 1024 * 1024);
  for (const file of [def.image, def.data]) {
    expect(manifest.provenance.find(record => record.file === file)?.generator).toBe('assets/source/generators/schedule-cards.mjs');
  }
  const ids = ['training', 'rest', 'arena', ...Object.keys(CATALOG_V2.expeditions), ...Object.keys(bosses), ...Object.keys(raidArt.cards)];
  expect(ids).toHaveLength(23);
  expect(Object.keys(cards).sort()).toEqual(ids.sort());
  for (const id of ids) {
    const card = frame(atlas, cards[id]);
    expect([card.width, card.height], id).toEqual([216, 106]);
    expect(card.opaqueMask().bits.every((bit: number) => bit === 1), id).toBe(true);
  }
  expect(same(frame(atlas, cards.deep), frame(atlas, cards['deep-15']))).toBe(true);
  // Pin the reviewed poses, scenery and lighting independently of PNG compression and packing.
  const hash = createHash('sha256');
  for (const [id, name] of Object.entries(cards)) hash.update(id).update(frame(atlas, name).data);
  expect(hash.digest('hex')).toBe('6225d5c9711ed56678c9829c55e20b6cf12607ff267cc78145102cb32d697bd7');
});

it('shows the final encounter in each scene, with the approved pose, scale and facing', () => {
  // Only the middle strip has no edge shade. Repainting the final actor there must change no pixel.
  function check(id: string, sprite: PixelCanvas, x: number, y: number, flipX: boolean) {
    const strip = frame(atlas, cards[id]).crop(0, 50, 216, 38);
    const actor = new PixelCanvas(216, 38).blit(sprite, x, y - 50, { flipX });
    expect(actor.isBlank(), id).toBe(false);
    expect(same(strip, strip.crop(0, 0, 216, 38).blit(actor, 0, 0)), id).toBe(true);
  }
  for (const [id, list] of Object.entries(trips)) {
    check(id, fit(frame('creatures', `${list.at(-1)}/attack/se/2`), 87, 87), 104, 12, true);
  }
  for (const [id, list] of Object.entries(bosses)) {
    check(id, fit(frame('creatures', `${list.at(-1)}/idle/se/0`), 108, 108), 94, -7, true);
  }
  for (const [id, recipe] of Object.entries(raidArt.cards)) {
    if (!raidSite(id)) throw new Error(`Unknown raid ${id}`);
    const stages = raidStages(id);
    expect(recipe.foes).toHaveLength(stages.length);
    expect(raidArt.foes[recipe.foes.at(-1) as keyof typeof raidArt.foes].name).toBe(stages.at(-1));
    const [pose, x, y, w, h] = recipe.boss as [string, number, number, number, number];
    check(id, fit(frame(raidArt.atlas, pose), w, h), x, y, false);
  }
});

it('matches every creature crop and raid portrait, including the Ironwake party extras', () => {
  const ids = new Set([...Object.values(trips), ...Object.values(bosses)].flat());
  const raids = Object.values(raidArt.cards).flatMap(r => [...r.foes, ...('partyOnly' in r ? r.partyOnly : [])]);
  expect(Object.keys(foes)).toHaveLength(58);
  expect(new Set(Object.keys(foes))).toEqual(new Set([...ids, ...raids]));
  function portrait(id: string, expected: PixelCanvas) {
    const actual = frame(atlas, foes[id]);
    expect([actual.width, actual.height], id).toEqual([64, 64]);
    expect(actual.isBlank(), id).toBe(false);
    expect(same(actual, expected), id).toBe(true);
  }
  for (const id of ids) portrait(id, fit(frame('creatures', `${id}/idle/se/0`), 74, 74).crop(5, 7, 64, 64));
  for (const [id, foe] of Object.entries(raidArt.foes)) portrait(id, frame(raidArt.atlas, foe.portrait));
});

it('reproduces every shipped frame and lookup on two independent draws', () => {
  const { frames } = page(atlas);
  expect(Object.keys(frames).sort()).toEqual([...Object.values(cards), ...Object.values(foes)].sort());
  for (let pass = 0; pass < 2; pass++) {
    const { frames: drawn, ...lookups } = renderScheduleCards(frame, raidArt);
    expect(lookups).toEqual(scheduleCards);
    expect(drawn.map(({ name }: { name: string }) => name)).toEqual(Object.keys(frames));
    for (const { name, canvas, anchorX, anchorY } of drawn) {
      expect(frames[name].anchorPx, name).toEqual({ x: anchorX, y: anchorY });
      expect(same(canvas, frame(atlas, name)), name).toBe(true);
    }
  }
}, 15_000);

// Task 8: every key the picker can ask for has a frame of the right size, and the sheet fits a phone's memory.
it('every_key_has_a_frame', () => {
  const frames = page(atlas).frames;
  const size = (name: string) => [frames[name]?.frame.w, frames[name]?.frame.h];
  const depthsShown = Object.keys(DEEP_DEPTHS).map(Number) as DeepDepth[];
  expect(depthsShown).toEqual([15, 20, 25, 30]);
  const wantedFoes = new Set<string>();
  for (const card of activityCards(RULES_V4)) {
    for (const depth of card.key === 'deep' ? depthsShown : [depthsShown[0]]) {
      const key = pictureKey(card, depth);
      expect(Object.hasOwn(cards, key), key).toBe(true);
      expect(size(cards[key]), key).toEqual([CARD_PICTURE.width, CARD_PICTURE.height]);
      for (const foe of cardFoes(card, depth)) wantedFoes.add(foe.key);
    }
    for (const foe of card.partyFoes) wantedFoes.add(foe.key);
  }
  expect(wantedFoes.size).toBeGreaterThan(40);
  for (const key of wantedFoes) {
    expect(Object.hasOwn(foes, key), key).toBe(true);
    expect(size(foes[key]), key).toEqual([FOE_PORTRAIT, FOE_PORTRAIT]);
  }
});

it('sheet_fits_phone_memory', () => {
  const { width, height } = definition(atlas);
  expect(width * height * 4).toBeLessThanOrEqual(4_000_000);
});
