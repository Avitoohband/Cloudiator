'use client';

// 2.0.7 (plan Task 11, fix round 0b): a finished party run's other members' trips, found in the public results (`readPartyTrips`) once the
// world no longer shows them on the run. Asked only for a finished run, at most once per member each world revision until found: a member
// settles shortly after the run's end, and its result arrives with a later revision. A found trip never changes, so it stays for the run;
// a failed read or a malformed row adds nothing, and the pets already shown stay.
import { useEffect, useRef, useState } from 'react';
import type { GameGateway } from '../../lib/api/gateway';
import { MAX_PET_READ } from '../../lib/api/pets';

/** What to ask: the members still unknown (lowercase gladiator ids), the run's end and run id. Null asks nothing (the run is not over). */
export type PartyTripsAsk = { gladiatorIds: readonly string[]; endsAtMs: number; runId: string | null };

const NONE: ReadonlyMap<string, string> = new Map();

/**
 * The trips found so far on the asked run, by lowercase gladiator id (activity ids lowercased). `nowMs` is the view's server time, read when
 * a request starts; `revision` is the world's, so an unfound member is asked again only when it changes.
 */
export function usePartyTrips(reads: Partial<Pick<GameGateway, 'partyTrips'>>, ask: PartyTripsAsk | null, nowMs: number,
  revision: string | null): ReadonlyMap<string, string> {
  const endsAtMs = ask?.endsAtMs ?? null, runId = ask?.runId ?? null;
  const run = endsAtMs === null ? '' : `${endsAtMs}|${runId ?? ''}`;
  const ids = ask ? [...new Set(ask.gladiatorIds.map(id => id.toLowerCase()))].sort().join(',') : '';
  const [found, setFound] = useState<{ reads: unknown; run: string; trips: ReadonlyMap<string, string> }>({ reads, run, trips: NONE });
  /** The revision each member was last asked at, for this gateway and run. */
  const asked = useRef<{ reads: unknown; run: string; at: Map<string, string | null> }>({ reads, run, at: new Map() });
  const now = useRef(nowMs);
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  useEffect(() => { now.current = nowMs; }, [nowMs]);
  const known = found.reads === reads && found.run === run ? found.trips : NONE;
  useEffect(() => {
    const read = reads.partyTrips;
    if (!read || endsAtMs === null || !ids) return;
    if (asked.current.reads !== reads || asked.current.run !== run) asked.current = { reads, run, at: new Map() };
    const at = asked.current.at;
    const missing = ids.split(',').filter(id => !known.has(id) && (!at.has(id) || at.get(id) !== revision)).slice(0, MAX_PET_READ);
    if (!missing.length) return;
    for (const id of missing) at.set(id, revision);
    read.call(reads, missing, { endsAtMs, nowMs: now.current, runId }).then(trips => {
      if (!mounted.current || !trips.size) return;
      setFound(previous => {
        const merged = new Map(previous.reads === reads && previous.run === run ? previous.trips : NONE);
        for (const [gladiatorId, activityId] of trips) {
          if (missing.includes(gladiatorId.toLowerCase())) merged.set(gladiatorId.toLowerCase(), activityId.toLowerCase());
        }
        return { reads, run, trips: merged };
      });
    }, () => undefined);
  }, [reads, run, endsAtMs, runId, ids, revision, known]);
  return known;
}
