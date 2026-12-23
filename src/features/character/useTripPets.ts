'use client';

// 2.0.7 (plan Task 11): the pets trips started with (`trip_pets`, SQL74), read for a trip's view. A trip's row never changes once it
// starts, so each activity is asked once per gateway, and a read that comes back late (an older one after a newer, or after the view
// moved on) only adds rows that are still true. A failed read, an older server or no row means no pet: the trip view draws none and
// never says an error.
import { useEffect, useRef, useState } from 'react';
import type { GameGateway } from '../../lib/api/gateway';
import { MAX_PET_READ, type TripPet } from '../../lib/api/pets';

const NONE: ReadonlyMap<string, TripPet> = new Map();

/** The trip rows read so far for `activityIds`, by lowercase activity id (none yet, or none at all, is an empty map). */
export function useTripPets(reads: Partial<Pick<GameGateway, 'tripPets'>>, activityIds: readonly string[]): ReadonlyMap<string, TripPet> {
  const key = [...new Set(activityIds.map(id => id.toLowerCase()))].sort().join(',');
  const [found, setFound] = useState<{ reads: unknown; rows: ReadonlyMap<string, TripPet> }>({ reads, rows: NONE });
  const asked = useRef<{ reads: unknown; ids: Set<string> }>({ reads, ids: new Set() });
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  useEffect(() => {
    const read = reads.tripPets;
    if (!read || !key) return;
    if (asked.current.reads !== reads) asked.current = { reads, ids: new Set() };
    const ids = asked.current.ids;
    const missing = key.split(',').filter(id => !ids.has(id)).slice(0, MAX_PET_READ);
    if (!missing.length) return;
    for (const id of missing) ids.add(id);
    read.call(reads, missing).then(rows => {
      if (!mounted.current || !rows.size) return;
      setFound(previous => {
        const merged = new Map(previous.reads === reads ? previous.rows : NONE);
        for (const [id, trip] of rows) merged.set(id.toLowerCase(), trip);
        return { reads, rows: merged };
      });
    }, () => undefined);
  }, [reads, key]);
  return found.reads === reads ? found.rows : NONE;
}
