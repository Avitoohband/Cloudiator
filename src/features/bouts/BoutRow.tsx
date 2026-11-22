'use client';

// One row of My bouts (Arena replays spec 1, the approved mockup's rows): the W or L badge, the gold dot while the bout's replay is kept
// and not watched on this device, the opponent and its tag, the sub-line (a phone's leaves out a leading "Arena" or "Tournament"), and
// ▶ Watch, or Result for a bout whose replay is gone (the row then dimmed). Every word is `boutRow`'s, rendered as text.
import { Fragment, useId } from 'react';
import type { ClockMode } from '../../lib/clock-setting';
import type { BoutFilter, MyBout } from '../../lib/api/reads';
import { BotTag } from '../character/BotTag';
import { eveningBoutRow, eveningBoutsShown, eveningLine, type BoutRowText } from './bout-text';
import styles from './bouts.module.css';

const SEP = ' · ';

/**
 * A sub-line with its rating part coloured (up green, down red, as the mockup); the text is the sub-line's, unchanged. Each part is
 * one unbreakable span that starts with its separator ("· +10 renown"), after a plain space: a long line wraps before a "·", never
 * after one, so no line ends in " ·" (fix round 1, review Minor 7).
 */
function Sub({ text, which }: { text: string; which: 'wide' | 'narrow' }) {
  const parts = text.split(SEP);
  const tone = (part: string) => (part.startsWith('Rating +') ? styles.up : part.startsWith('Rating −') ? styles.down : null);
  return <span className={which === 'wide' ? styles.subWide : styles.subNarrow} data-sub={which}>
    {parts.map((part, i) => {
      const lead = i > 0 ? '· ' : '', colour = tone(part);
      return <Fragment key={i}>
        {i > 0 && ' '}
        <span className={styles.part}>{colour ? <>{lead}<span className={colour}>{part}</span></> : `${lead}${part}`}</span>
      </Fragment>;
    })}
  </span>;
}

/**
 * A v3 Arena evening (2.0, the approved mockup): its line ("Arena evening · 2:40 AM", "3 bouts · 2 won · +8 renown · Rating +1"), then one
 * row a bout, each with its own ▶ Watch (`onOpen` gets the bout's round). Under Won or Lost only the bouts of that result show (fix round 1,
 * review Important 1: "Won and Lost filter bouts"). The evening is one item of the paged list (the page's focus lands on it), its bouts a list
 * nested under its line and named by it (review Minor 5). The not-watched dot is the evening's (a replay opened marks its whole evening).
 */
export function EveningRows({ bout, nowMs, clock, timeZone, watched, onOpen, paged = false, filter = 'all' }: {
  bout: MyBout; nowMs: number | null; clock: ClockMode; timeZone?: string; watched: boolean; onOpen(round: number): void; paged?: boolean;
  filter?: BoutFilter;
}) {
  const line = eveningLine(bout, clock, timeZone), lineId = useId();
  return <li className={styles.evening} data-evening="" data-page-row={paged ? '' : undefined} tabIndex={paged ? -1 : undefined}>
    <p className={styles.eveningLine} id={lineId} data-evening-line="">
      <span className={styles.eveningTitle}>{line.title}</span>
      <Sub text={line.detail} which="wide" />
    </p>
    <ul className={styles.list} aria-labelledby={lineId}>
      {eveningBoutsShown(bout, filter).map(evening => <BoutRow key={evening.round} text={eveningBoutRow(bout, evening, nowMs, clock, timeZone)} watched={watched}
        onOpen={() => onOpen(evening.round)} />)}
    </ul>
  </li>;
}

/** `paged`: a row of a paged list (Patch 1.9 Task 32): the page's focus lands on it after a turn. */
export function BoutRow({ text, watched, onOpen, paged = false }: { text: BoutRowText; watched: boolean; onOpen(): void; paged?: boolean }) {
  const fresh = text.kept && !watched;
  return (
    <li className={text.kept ? styles.row : `${styles.row} ${styles.gone}`} data-bout-row={text.name} data-gone={text.kept ? undefined : ''}
      data-page-row={paged ? '' : undefined} tabIndex={paged ? -1 : undefined}>
      {text.badge ? <span className={`${styles.badge} ${text.badge.letter === 'W' ? styles.won : styles.lost}`}>
        <span aria-hidden="true">{text.badge.letter}</span><span className={styles.sr}>{text.badge.name}</span>
      </span> : <span className={styles.badge} aria-hidden="true" />}
      <span className={styles.who}>
        <span className={styles.name}>
          {fresh && <><span className={styles.dot} data-unwatched-dot aria-hidden="true" /><span className={styles.sr}>Not watched yet: </span></>}
          <span data-bout-name>{text.name}</span>
          {text.tag === 'BOT' ? <BotTag /> : text.tag && <span className={styles.tag}>{text.tag}</span>}
        </span>
        <Sub text={text.sub.wide} which="wide" />
        <Sub text={text.sub.narrow} which="narrow" />
      </span>
      {text.action && <button type="button" className={text.kept ? styles.watch : styles.result} aria-label={text.label} onClick={onOpen}>{text.action}</button>}
    </li>
  );
}
