'use client';

// Fix E (2.0.4 fix release): the raid view's map dots and combat log. Both only draw what raid-watch.ts derives.
import { useId, useLayoutEffect, useRef, type CSSProperties } from 'react';
import type { RaidDot, RaidLine } from './raid-watch';
import styles from './raids.module.css';

/** Dots over the map at the room's point: the party, the current fight's foes, and the owner's ringed and labelled "You". */
export function RaidDots({ dots }: { dots: readonly RaidDot[] }) {
  if (!dots.length) return null;
  return <div className={styles.dots} aria-hidden="true" data-raid-dots="">
    {dots.map(dot => <span key={dot.id} className={styles.dot} title={dot.own ? `You (${dot.name})` : dot.name}
      data-raid-dot={dot.foe ? 'foe' : 'party'} data-fallen={dot.fallen ? '' : undefined} data-raid-you={dot.own ? '' : undefined}
      style={{ '--dx': dot.dx, '--dy': dot.dy } as CSSProperties}>
      {dot.own && <b className={styles.you}>You</b>}
    </span>)}
  </div>;
}

/** The newest lines in a box that keeps to the latest line unless the player has scrolled back. */
export function RaidLog({ lines }: { lines: readonly RaidLine[] }) {
  const box = useRef<HTMLOListElement>(null);
  const pinned = useRef(true);
  const heading = useId();
  const newest = lines.at(-1)?.key;
  useLayoutEffect(() => {
    const element = box.current;
    if (element && pinned.current) element.scrollTop = element.scrollHeight;
  }, [newest, lines.length]);
  if (!lines.length) return null;
  return <section aria-labelledby={heading}><h3 id={heading}>Combat log</h3>
    <ol ref={box} className={styles.log} tabIndex={0} aria-labelledby={heading}
      onScroll={event => { const element = event.currentTarget; pinned.current = element.scrollHeight - element.scrollTop - element.clientHeight < 8; }}>
      {lines.map(line => <li key={line.key} data-own={line.own ? '' : undefined}>{line.text}</li>)}
    </ol></section>;
}
