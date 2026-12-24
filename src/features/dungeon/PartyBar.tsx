'use client';

// The party bar (2.0.6 Task 21, the approved mockup): a glass pill at the top of the camp's bar stack. A dungeon invite shows in gold with an
// envelope and Open invite (× is Later: the invite stays in Messages); party news (a friend joined or left, the leader cancelled) shows as an
// ordinary pill with View party or Open schedule (× is Close). The words and the news are `party-bar.ts`'s, what this device has seen is
// `party-seen.ts`'s; `usePartyBar` joins them to the read. One main button holds all of the text so a screen reader reads one sentence; the × is a
// second button beside it. `PartyBarSaid` is the polite live region: always mounted, it says a bar once, when that bar first shows.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { DungeonParty, DungeonPartiesRead, DungeonPartyInvite } from '@contracts/parties';
import type { ClockMode } from '../../lib/clock-setting';
import styles from '../shell/shell.module.css';
import { partyBar, seenAfter, titleText, type PartyBar as PartyBarWords } from './party-bar';
import { onPartySeen, putOff, readLater, readSeen, writeSeen } from './party-seen';

type Opens = { invite(invite: DungeonPartyInvite): void; party(party: DungeonParty): void; schedule(): void };

/**
 * The bar to show for the player's own gladiator and what its buttons do. A new write of the device's memory re-reads it at once. `windowShows`:
 * the party window is open on the player's party, so what the read says is seen there and is not told again when the window closes.
 */
export function usePartyBar({ read, ownId, nowMs, clock, compact, windowShows, opens }: {
  read: DungeonPartiesRead | null; ownId: string | null; nowMs: number; clock: ClockMode; compact: boolean; windowShows: boolean; opens: Opens;
}) {
  const [stamp, setStamp] = useState(0);
  useEffect(() => onPartySeen(() => setStamp(value => value + 1)), []);
  // `stamp` is a write to the device's memory: what it holds is read again.
  const seen = useMemo(() => ownId ? readSeen(ownId) : null, [ownId, stamp]);
  const later = useMemo(() => ownId ? readLater(ownId) : new Set<string>(), [ownId, stamp]);
  const bar = useMemo(() => read && ownId ? partyBar({ read, ownId, seen, later, nowMs, clock, compact }) : null,
    [read, ownId, seen, later, nowMs, clock, compact]);
  const seenNow = useCallback(() => {
    if (read && ownId) { writeSeen(ownId, seenAfter(read, seen)); setStamp(value => value + 1); }
  }, [read, ownId, seen]);
  // Nothing worth telling (first sight, a new party, the player's own doing), or told by the party window: this device has seen it, without a bar.
  useEffect(() => {
    if (!read || !ownId || (bar && !windowShows)) return;
    const now = seenAfter(read, seen);
    if (JSON.stringify(now) !== JSON.stringify(seen)) { writeSeen(ownId, now); setStamp(value => value + 1); }
  }, [read, ownId, bar, seen, windowShows]);
  const act = useCallback(() => {
    if (!bar || !read) return;
    if (bar.action.does === 'invite') {
      const invite = read.invites.find(item => `invite:${item.id}` === bar.key);
      if (invite) opens.invite(invite);
      return;
    }
    seenNow();
    if (bar.action.does === 'party' && read.party) opens.party(read.party); else opens.schedule();
  }, [bar, read, opens, seenNow]);
  const close = useCallback(() => {
    if (!bar || !ownId) return;
    if (bar.tone === 'invite') { putOff(ownId, bar.key.slice('invite:'.length)); setStamp(value => value + 1); } else seenNow();
  }, [bar, ownId, seenNow]);
  return { bar, act, close };
}

const ENVELOPE = (
  <svg className={styles.partyIcon} width="24" height="24" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="#ffd37b" strokeWidth="1.8" strokeLinejoin="round">
    <rect x="3" y="5" width="18" height="14" rx="2.5" fill="#3a2b12" /><path d="m4 7 8 6 8-6" />
  </svg>
);

export function PartyBar({ bar, onAct, onClose }: { bar: PartyBarWords; onAct(): void; onClose(): void }) {
  return (
    <div className={`${styles.away} ${styles.partyBar}`} role="group" aria-label={bar.tone === 'invite' ? 'Dungeon invite' : 'Your party'}
      data-testid="party-bar" data-tone={bar.tone} data-key={bar.key}>
      <button type="button" className={styles.awayMain} data-party-bar-main="" onClick={onAct}>
        {bar.tone === 'invite' && ENVELOPE}
        <span className={styles.awayText}>
          <span className={styles.awayTitle}><b>{bar.title.name}</b>{bar.title.rest}{bar.title.place && <b>{bar.title.place}</b>}</span>
          <span className={styles.awaySub}>{bar.sub}</span>
        </span>
        <span className={styles.awayGo}>{bar.action.label}</span>
      </button>
      <button type="button" className={`${styles.awayClose} ${styles.partyClose}`} data-sound="close" aria-label={bar.close} onClick={onClose}>×</button>
    </div>
  );
}

/**
 * The polite live region. `bar` is the bar that is due, `shown` whether it is on screen (a scene, the party window or the away summary hides
 * it). Each bar is said once, when it first shows: its words stay while the same bar is due, hidden or not, so a bar that comes back is not
 * read out again, and neither is one that another bar stood in front of. Once nothing is due the same words are news again.
 */
export function PartyBarSaid({ bar, shown }: { bar: PartyBarWords | null; shown: boolean }) {
  const said = useRef({ keys: new Set<string>(), now: '' });
  const [text, setText] = useState('');
  const key = bar?.key ?? '';
  useEffect(() => {
    const kept = said.current;
    if (!bar) kept.keys.clear();
    if (bar && shown && !kept.keys.has(key)) {
      kept.keys.add(key);
      kept.now = key;
      setText(`${titleText(bar)}. ${bar.sub}`);
    } else if (kept.now !== key) {
      kept.now = '';
      setText('');
    }
    // The bar's key says which bar it is: the next read of the same bar (its time, its name's case) never changes what the region holds.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, shown]);
  return <p className={styles.sr} role="status" aria-live="polite" data-testid="party-bar-said">{text}</p>;
}
