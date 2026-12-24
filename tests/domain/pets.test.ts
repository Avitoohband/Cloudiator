import { describe, expect, it } from 'vitest';
import type { Placement } from '../../src/game/actors';
import { campAtlasKeys, loadAssetManifest } from '../../src/game/assets';
import { petPose, type PetOwner } from '../../src/game/pets';
import { pointAlong } from '../../src/game/paths';
import { readFileSync } from 'node:fs';
import { PET_LOOKS } from '@contracts/commands';
import { isSku, skuName } from '@contracts/payments';
import { foxGold, isPetCoatSku, PET_COATS, PET_IDS, PET_LINES_MAX, PET_NAMES, PET_REACTIONS, petCoatOf, petLineOf, petNameOf, STACKED_MARKS }
  from '@domain/pets';
import { markClass, markRanges, sqlMarkClass } from '../fixtures/mark-ranges';

const map = { ...loadAssetManifest().maps.find(map => map.id === 'camp')!, width: 8, height: 6, walkable: Array(6).fill('11111111'), props: [] };
const owner: Placement = { gladiatorId: 'owner', x: 3, y: 2, facing: 'se', action: 'idle', zone: 'merchants', stationId: null,
  routine: { gladiatorId: 'owner', slotIndex: 0, kind: 'idle', zone: 'merchants', variant: 'browse', offsetMs: 0, tint: { skin: 0, cloth: 0, hair: 0 }, layers: [], sleepLayers: [], dyes: {}, idle: 'stalls' } };
const tile = (point: { x: number; y: number }) => `${Math.floor(point.x)},${Math.floor(point.y)}`;

describe('presentation-only camp dog placement', () => {
  it('keeps the 0.6-tile trail smooth through the owner tile during the last 40 percent of a step (Minor 6)', () => {
    const moving: PetOwner = { ...owner, walk: { path: [{ x: 1, y: 2 }, { x: 6, y: 2 }], startedAt: 0, tilesPerSecond: 1 }, occupied: [] };
    let previous: number | null = null;
    for (let time = 1100; time <= 2900; time += 100) {
      const pose = petPose(moving, map, time)!;
      expect(pose.x).toBeCloseTo(pointAlong(moving.walk!.path, time / 1000).x - 0.6);
      if (previous !== null) expect(pose.x - previous).toBeCloseTo(0.1);
      previous = pose.x;
    }
  });
  it('preloads the approved pet atlas together with the existing camp atlases', () => {
    expect(campAtlasKeys(loadAssetManifest(), map)).toEqual(expect.arrayContaining(['gladiators', 'npcs', 'effects', 'pets', map.tilesAtlas, map.propsAtlas]));
  });
  it('uses a walkable tile beside or behind its owner, deterministically', () => {
    const pose = petPose(owner, map, 1000)!;
    expect(pose).toEqual(petPose(owner, map, 1000)); expect(pose.action).toBe('idle');
    expect(tile(pose)).not.toBe('3,2'); expect(Math.hypot(pose.x - 3.5, pose.y - 2.5)).toBeLessThanOrEqual(Math.SQRT2);
    expect(map.walkable[Math.floor(pose.y)][Math.floor(pose.x)]).toBe('1');
  });
  it('trails a walk by 0.6 tile at exactly its owner speed', () => {
    const moving: PetOwner = { ...owner, walk: { path: [{ x: 1, y: 2 }, { x: 6, y: 2 }], startedAt: 0, tilesPerSecond: 1 } };
    const first = petPose(moving, map, 1800)!, later = petPose(moving, map, 2800)!;
    expect(first.action).toBe('walk'); expect(first.dir).toBe('se'); expect(first.x).toBeCloseTo(2.7); expect(later.x - first.x).toBeCloseTo(1);
    expect(pointAlong(moving.walk!.path, 1.8).x - first.x).toBeCloseTo(0.6);
  });
  it('avoids occupied and blocked tiles throughout a walk, including the starting tile', () => {
    const moving: PetOwner = { ...owner, occupied: [{ x: 2.5, y: 2.5 }], walk: { path: [{ x: 1, y: 2 }, { x: 6, y: 2 }], startedAt: 0, tilesPerSecond: 1 } };
    const blocked = { ...map, walkable: [...map.walkable.slice(0, 1), '00000000', ...map.walkable.slice(2)] };
    for (let now = 0; now <= 4800; now += 100) {
      const pose = petPose(moving, blocked, now);
      if (!pose) continue;
      // A moving trail can share its owner's tile; other actors and blocked tiles remain excluded.
      expect(tile(pose)).not.toBe('2,2'); expect(blocked.walkable[Math.floor(pose.y)][Math.floor(pose.x)]).toBe('1');
    }
  });
  it('sits beside a resting or sleeping owner and vanishes when away', () => {
    expect(petPose({ ...owner, action: 'sleep' }, map, 0)?.action).toBe('sit');
    expect(petPose({ ...owner, routine: { ...owner.routine, kind: 'rest' } }, map, 0)?.action).toBe('sit');
    expect(petPose({ ...owner, routine: { ...owner.routine, kind: 'away' } }, map, 0)).toBeNull();
  });
  it('never draws in a blocked prop footprint or when no safe neighbour exists', () => {
    const occupied = Array.from({ length: 6 }, (_, y) => Array.from({ length: 8 }, (_, x) => ({ x, y }))).flat();
    expect(petPose({ ...owner, occupied }, map, 0)).toBeNull();
    const pose = petPose(owner, { ...map, props: [{ id: 'wall', frame: '', x: 2, y: 1, w: 1, d: 3, walkable: false, layer: 'object', occludes: true, sortY: 0 }] }, 0)!;
    expect(Math.floor(pose.x)).not.toBe(2);
  });
});

// Patch 2.0.7: the pets, their coats, the words players write for them and the fox's gold.
type ArtPet = { id: string; name: string; coats: Record<string, { name: string }> };
const art: ArtPet[] = JSON.parse(readFileSync('public/assets/manifest.json', 'utf8')).pets;

describe('pets and coats', () => {
  it('are the six pets and 30 coats of the art manifest, by id and name', () => {
    expect([...PET_IDS].sort()).toEqual(art.map(pet => pet.id).sort());
    expect(PET_NAMES).toEqual(Object.fromEntries(art.map(pet => [pet.id, pet.name])));
    expect(PET_COATS).toEqual(Object.fromEntries(art.map(pet =>
      [pet.id, Object.fromEntries(Object.entries(pet.coats).map(([id, coat]) => [id, coat.name]))])));
    expect(PET_IDS.flatMap(pet => Object.keys(PET_COATS[pet]))).toHaveLength(30);
    expect(PET_LOOKS).toEqual(['none', ...PET_IDS]);
  });

  it('a coat sku names one of that pet\'s own coats', () => {
    expect(isPetCoatSku('coat:winged-cat:rose')).toBe(true);
    expect(petCoatOf('coat:christmas-deer:amethyst')).toEqual({ pet: 'christmas-deer', coat: 'amethyst' });
    for (const value of ['coat:camp-dog:rose', 'coat:bat:rose', 'coat:owl', 'coat:owl:snowy:x', 'coat:owl:toString', 'coat:toString:rose', 'owl:snowy', 7, null]) {
      expect(isPetCoatSku(value), String(value)).toBe(false);
      expect(isSku(value), String(value)).toBe(false);
    }
  });

  it('the cats, the owl and every coat are shop items with names', () => {
    for (const sku of ['winged-cat', 'tabby-cat', 'owl', 'coat:owl:snowy']) expect(isSku(sku), sku).toBe(true);
    expect(skuName('coat:winged-cat:rose')).toBe('Rose coat for the Winged cat');
    expect(skuName('tabby-cat')).toBe('Tabby cat');
    expect(skuName('owl')).toBe('Owl');
    expect(skuName('camp-dog')).toBe('Camp dog');
    // The season pets are not sold.
    expect(isSku('ember-hound')).toBe(false);
    expect(isSku('christmas-deer')).toBe(false);
  });

  it('every kind has its reaction and two or three lines that a player could have written', () => {
    expect(Object.keys(PET_REACTIONS).sort()).toEqual([...PET_IDS].sort());
    for (const pet of PET_IDS) {
      const { line, own } = PET_REACTIONS[pet];
      expect(line, pet).toMatch(/^[a-z].*\.$/);
      expect(own.length, pet).toBeGreaterThanOrEqual(2);
      expect(own.length, pet).toBeLessThanOrEqual(3);
      for (const text of own) expect(petLineOf(text), text).toBe(text);
    }
  });
});

describe('pet words', () => {
  it('a name is 3 to 20 letters, numbers, spaces, - or _ once trimmed', () => {
    expect(petNameOf(' Mochi ')).toBe('Mochi');
    expect(petNameOf('Sir Paws-2_b')).toBe('Sir Paws-2_b');
    expect(petNameOf('a'.repeat(20))).toBe('a'.repeat(20));
    for (const name of ['Bo', 'Bo  ', 'a'.repeat(21), 'Mo😺', 'מוצ׳י', 'Mo\nchi', '   ']) expect(petNameOf(name), name).toBeNull();
  });

  it('a line is 1 to 60 characters in any language once trimmed, counted as code points', () => {
    expect(petLineOf('א'.repeat(60))).toBe('א'.repeat(60));
    expect(petLineOf('א'.repeat(61))).toBeNull();
    expect(petLineOf('😺'.repeat(60))).toBe('😺'.repeat(60));
    expect(petLineOf('😺'.repeat(61))).toBeNull();
    expect(petLineOf('  Feed me.  ')).toBe('Feed me.');
  });

  it('a line is one plain line: no control, line break, direction mark or text-direction override characters', () => {
    for (const line of ['a\nb', 'a\tb', 'a\u0000b', 'a\u0085b', 'a\u2028b', 'a\u2029b', '\u202Eabc', 'a\u202Ab', 'a\u2066b\u2069', 'a\uD800b', 'שלום!\u200F', 'a\u200Eb', '   ', '']) {
      expect(petLineOf(line), JSON.stringify(line)).toBeNull();
    }
    // Zero-width joiners are ordinary text in emoji.
    expect(petLineOf('👨\u200D👩')).toBe('👨\u200D👩');
  });

  // 2.0.8 (2.0.7 final review, item 8; SQL75): one letter with 59 marks stacked on it was a tower over the camp. Four or more marks
  // (Unicode category M) in a row are refused; one to three on a letter stay, so Hebrew niqqud, Thai and Devanagari keep working.
  it('refuses four or more marks in a row and keeps niqqud, Thai and Devanagari', () => {
    expect(petLineOf('a\u0301\u0301\u0301\u0301')).toBeNull();
    expect(petLineOf('a\u0301\u0301\u0301')).toBe('a\u0301\u0301\u0301');
    // Four marks of four scripts in a row are still four marks.
    expect(petLineOf('a\u0301\u05b8\u0e48\u093f')).toBeNull();
    // שָּׁלוֹם (shin with qamats, dagesh and the shin dot: three marks), ที่นี่ and क्षत्रिय.
    const shalom = '\u05e9\u05b8\u05bc\u05c1\u05dc\u05d5\u05b9\u05dd', thai = '\u0e17\u0e35\u0e48\u0e19\u0e35\u0e48';
    const devanagari = '\u0915\u094d\u0937\u0924\u094d\u0930\u093f\u092f';
    expect(Math.max(...shalom.match(/\p{M}+/gu)!.map(run => run.length))).toBe(3);
    for (const line of [shalom, thai, devanagari, `${shalom} ${thai} ${devanagari}`]) expect(petLineOf(line), line).toBe(line);
    expect(STACKED_MARKS.test('a\u0301\u0301\u0301\u0301')).toBe(true);
    expect(STACKED_MARKS.test(shalom)).toBe(false);
  });

  it('allows at most three lines a pet', () => {
    expect(PET_LINES_MAX).toBe(3);
  });

  // PostgreSQL's regular expressions have no \p{M}: SQL75's private.stacked_marks lists every range. This keeps that list equal to
  // \p{M} under the Node in use, so a Node with a newer Unicode fails here until SQL restates the list.
  it('the SQL mark ranges equal \\p{M}', () => {
    const source = readFileSync('supabase/sql/75-pet-words.sql', 'utf8').replace(/\r\n/g, '\n');
    expect(sqlMarkClass(source)).toBe(markClass(markRanges()));
  });
});

describe('the fox', () => {
  it('gold follows the daily reward\'s fifth day: 20 x (1 + level / 10), rounded half up', () => {
    expect(foxGold(1)).toBe(22);
    expect(foxGold(2)).toBe(24);
    expect(foxGold(30)).toBe(80);
  });
});
