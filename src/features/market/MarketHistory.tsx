// The Marketplace's History tab (2.0.9): the player's own closed listings of the last 90 days. It reads each time it is shown, so a
// listing that closes meanwhile shows on the next read.
import { useEffect, useRef, useState } from 'react';
import type { MarketHistoryRow } from '@contracts/reads';
import { useClockMode } from '../../lib/clock-setting';
import { ItemIcon } from '../inventory/ItemPresentation';
import { CurrencyIcon } from '../shops/ShopArt';
import { HISTORY_DAYS, HISTORY_LOAD_MAX, historyItem, historyLine, historyTotal, listedOn, readHistory, type HistoryReader } from './market-history';
import { amount, capital } from './market-text';
import market from './MarketPanel.module.css';
import styles from './MarketHistory.module.css';

const CHIPS = [['All', null], ['Sold', 'sold'], ['Cancelled', 'cancelled'], ['Expired', 'expired']] as const;
const STATUS_WORD: Record<MarketHistoryRow['status'], string> = { sold: 'Sold', cancelled: 'Cancelled', expired: 'Expired' };

export function MarketHistory({ read, nowMs, onSell }: {
  /** The seller's own history, a page at a time; absent on a gateway without one. */
  read?: HistoryReader;
  nowMs: number;
  onSell(): void;
}) {
  const clock = useClockMode();
  const [rows, setRows] = useState<MarketHistoryRow[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [chip, setChip] = useState<typeof CHIPS[number][0]>('All');

  /** The read in flight or done, by attempt: a development remount runs the effect twice and still reads once. */
  const run = useRef<{ read: HistoryReader | undefined; attempt: number; rows: Promise<MarketHistoryRow[]> } | null>(null);

  useEffect(() => {
    let live = true;
    setFailed(false);
    const kept = run.current;
    const current = kept && kept.read === read && kept.attempt === attempt ? kept
      : { read, attempt, rows: read ? readHistory(read) : Promise.reject(new Error('no history reader')) };
    run.current = current;
    current.rows.then(
      next => { if (live) setRows(next); },
      () => { if (live) setFailed(true); },
    );
    return () => { live = false; };
  }, [read, attempt]);

  if (failed) return <div className={market.failed} role="alert"><p>Your history could not be loaded right now.</p>
    <button type="button" onClick={() => setAttempt(n => n + 1)}>Try again</button></div>;
  if (!rows) return <p className="muted" role="status">Loading your history…</p>;

  const wanted = CHIPS.find(([label]) => label === chip)![1];
  const shown = rows.filter(row => wanted === null || row.status === wanted);
  const total = historyTotal(rows, rows.length >= HISTORY_LOAD_MAX);
  return <div className={market.offers}>
    <p className={styles.intro}>{`Your listings of the last ${HISTORY_DAYS} days, newest first.`}</p>
    <div className={market.chips} role="group" aria-label="History filters">
      {CHIPS.map(([label]) => <button key={label} type="button" aria-pressed={chip === label} onClick={() => setChip(label)}>{label}
        {label === 'All' && <><span className={market.chipCount} aria-hidden="true">{rows.length}</span><span className={market.sr}>{` (${rows.length})`}</span></>}</button>)}
    </div>
    {rows.length === 0 ? <>
      <div className={`${market.emptyCard} ${styles.empty}`}>
        <b>{`No listings in the last ${HISTORY_DAYS} days`}</b>
        <span>When something you list sells, is cancelled or expires, it shows here: what sold, for how much, and when.</span>
        <button type="button" className={styles.sell} onClick={onSell}>Sell an item ›</button>
      </div>
      <p className={market.foot}>{`History keeps ${HISTORY_DAYS} days. Buyers are not shown.`}</p>
    </> : <>
      {total && <p className={styles.total}>{total}</p>}
      {shown.length === 0 ? <p className="muted" role="status">{`No ${chip.toLowerCase()} listings in the last ${HISTORY_DAYS} days.`}</p>
        : <ul className={market.list} aria-label="Your past listings">{shown.map(row => {
          const item = historyItem(row), unsold = row.status !== 'sold';
          return <li key={row.listingId} className={`${market.row} ${styles.entry}`} data-rarity={item.rarity ?? undefined}
            data-expired={unsold ? '' : undefined} aria-label={`${item.name}, ${STATUS_WORD[row.status]}`}>
            <div className={market.tile} data-part="icon" aria-hidden="true">
              <ItemIcon catalogId={item.catalogId} size={64} />
              {item.level !== null && <span className={market.level}>L{item.level}</span>}
              {item.quantity > 1 && <span className={market.count}>×{amount(item.quantity)}</span>}
            </div>
            <div className={market.details} data-part="details">
              <h3 className={market.name}>{item.name}{item.rarity && <span className={market.rarity}>{capital(item.rarity)}</span>}</h3>
              {item.grade && <p className={market.grade}>{item.grade}</p>}
              <p className={market.time}>{listedOn(row)}</p>
            </div>
            <div className={styles.deal} data-part="deal">
              <span className={styles.status} data-status={row.status}>{STATUS_WORD[row.status]}</span>
              <p className={market.price}><CurrencyIcon currency="money" size={18} />
                <span className={unsold ? styles.was : undefined} data-part="amount">{amount(row.price)}</span><span className={market.sr}> gold</span></p>
              <p className={styles.line}>{historyLine(row, nowMs, clock)}</p>
            </div>
          </li>;
        })}</ul>}
      <p className={market.foot}>{`History keeps ${HISTORY_DAYS} days, then a listing drops off. Buyers are not shown.`}</p>
    </>}
  </div>;
}
