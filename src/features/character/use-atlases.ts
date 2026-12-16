'use client';

// The frame tables a DOM sprite draws from, by manifest key. A table that has not loaded is missing from the map, so a layer
// from it is simply not drawn yet (never a broken background); a table loaded before is there at once.
import { useEffect, useState } from 'react';
import { loadAtlas, type Atlas } from './look-atlas';

const loaded = new Map<string, Atlas>();
export const SPRITE_ATLASES = ['gladiators', 'looks'] as const;

export function useAtlases(keys: readonly string[] = SPRITE_ATLASES): ReadonlyMap<string, Atlas> {
  const [tables, setTables] = useState<ReadonlyMap<string, Atlas>>(() => new Map(loaded));
  useEffect(() => {
    let live = true;
    for (const key of keys) {
      const known = loaded.get(key);
      if (known) { setTables(current => current.has(key) ? current : new Map(current).set(key, known)); continue; }
      loadAtlas(key).then(table => {
        loaded.set(key, table);
        if (live) setTables(current => new Map(current).set(key, table));
      }, () => { /* The art did not load: the ground stays. */ });
    }
    return () => { live = false; };
  }, [keys]);
  return tables;
}
