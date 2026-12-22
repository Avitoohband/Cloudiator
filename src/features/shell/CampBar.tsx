'use client';

// The camp bar (2.0.6 Task 16, the approved mockup A): the away button's pill, kept at the bottom of the camp while the player's own gladiator is in the
// camp or resting at home. It says where the gladiator is and what it does and offers ◎ Find (the camera goes to it and the "You" mark shows) or, at
// home, Open home. The words are `camp-bar.ts`'s; this draws them in the away pill's own classes, one main button holding all of the text so a
// screen reader reads one sentence (the resting sentence wraps as written; the activity words keep each part whole, as the away pill's do). On the way back it has no action, so no button: only the sentence. Hidden where the away button hides (CSS).
import { Fragment } from 'react';
import type { CampBar as CampBarWords } from './camp-bar';
import styles from './shell.module.css';

const ACTION = { find: { glyph: '◎ ', label: 'Find' }, home: { glyph: '', label: 'Open home' } } as const;

export function CampBar({ bar, onFind, onHome }: { bar: CampBarWords; onFind(): void; onHome(): void }) {
  const body = (
    <>
      <span className={styles.awayText}>
        <span className={styles.awayTitle}><b>{bar.name}</b>{bar.title}</span>
        {bar.sub && <span className={styles.awaySub}>{bar.action === 'home' ? bar.sub
          : bar.sub.split(' · ').map((part, i) => <Fragment key={i}>{i > 0 && ' · '}<span className={styles.awayPart}>{part}</span></Fragment>)}</span>}
      </span>
      {bar.action && <span className={styles.awayGo}>{ACTION[bar.action].glyph && <span aria-hidden="true">{ACTION[bar.action].glyph}</span>}{ACTION[bar.action].label}</span>}
    </>
  );
  return (
    <div className={styles.away} role="group" aria-label="Your gladiator" data-testid="camp-bar" data-action={bar.action ?? 'none'}>
      {bar.action
        ? <button type="button" className={styles.awayMain} data-camp-bar-main="" onClick={bar.action === 'find' ? onFind : onHome}>{body}</button>
        : <div className={styles.awayMain} data-camp-bar-main="">{body}</div>}
    </div>
  );
}
