'use client';

// The frame tables a DOM sprite draws from, by manifest key. A table that has not loaded is missing from the map, so a layer
// from it is simply not drawn yet (never a broken background); a table loaded before is there at once.
import { useEffect, useState } from 'react';
import type { Cut } from '../../game/actors';
import { atlasImage, loadAtlas, type Atlas } from './look-atlas';

const loaded = new Map<string, Atlas>();
export const SPRITE_ATLASES = ['gladiators', 'looks'] as const;

/**
 * 2.0.8: atlases whose frame table is handed out only once their image is decoded too. A DOM sprite paints its layers as CSS
 * backgrounds of the atlas image, so a portrait that switched to her cut when her table came would show her without her body and
 * armor until her sheet (37.7 MB decoded) was fetched and decoded, and for good if it failed; it keeps the shared cut instead.
 */
const IMAGE_FIRST: ReadonlySet<string> = new Set(['her']);

export type SpriteTableDeps = {
  /** The frame table of an atlas (`loadAtlas`). */
  table(key: string): Promise<Atlas>;
  /** Fetches and decodes an atlas image as the DOM sprites show it. */
  image(key: string): Promise<unknown>;
};

/**
 * The frame tables a DOM sprite may draw from. Her sheet's comes once both its table and its decoded image are in; when either fails
 * it is refused for the rest of the visit (ruling R5: the portrait keeps the shared cut). Every other table comes as before.
 */
export function spriteTables(deps: SpriteTableDeps): { load(key: string): Promise<Atlas> } {
  const gated = new Map<string, Promise<Atlas>>();
  return {
    load(key) {
      if (!IMAGE_FIRST.has(key)) return deps.table(key);
      let load = gated.get(key);
      if (!load) {
        load = Promise.all([deps.table(key), deps.image(key)]).then(([table]) => table);
        gated.set(key, load);
      }
      return load;
    },
  };
}

/** Decoded atlas images, kept for the visit so the portrait's backgrounds paint from them at once. */
const decoded = new Map<string, HTMLImageElement>();
function decodeImage(key: string): Promise<unknown> {
  const image = new window.Image();
  image.src = atlasImage(key);
  return image.decode().then(() => { decoded.set(key, image); });
}
const spriteLoads = spriteTables({ table: loadAtlas, image: decodeImage });

/** The frame tables a DOM sprite of these layers needs: the two it always draws from and each layer's own (pets, her sheet). */
export function spriteAtlases(layers: readonly { atlas: string }[]): string[] {
  return [...new Set([...SPRITE_ATLASES, ...layers.map(layer => layer.atlas)])];
}

/**
 * 2.0.8: the cut a DOM sprite draws a woman in armor in: hers once her sheet is in (its frame table and its decoded image,
 * `spriteTables`), the shared one while it loads or when it did not load (ruling R5), so she is never drawn without her body and armor.
 */
export function portraitCut(tables: ReadonlyMap<string, Atlas>, herAtlas = 'her'): Cut {
  return tables.has(herAtlas) ? 'her' : 'shared';
}

export function useAtlases(keys: readonly string[] = SPRITE_ATLASES): ReadonlyMap<string, Atlas> {
  const [tables, setTables] = useState<ReadonlyMap<string, Atlas>>(() => new Map(loaded));
  useEffect(() => {
    let live = true;
    for (const key of keys) {
      const known = loaded.get(key);
      if (known) { setTables(current => current.has(key) ? current : new Map(current).set(key, known)); continue; }
      spriteLoads.load(key).then(table => {
        loaded.set(key, table);
        if (live) setTables(current => new Map(current).set(key, table));
      }, () => { /* The art did not load: the ground stays. */ });
    }
    return () => { live = false; };
  }, [keys]);
  return tables;
}
