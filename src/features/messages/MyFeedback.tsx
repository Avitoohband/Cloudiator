'use client';

// My feedback (patch 1.9, the approved mockup and notes.md "Feedback"): a view of the Messages panel under "Back to messages". The summary
// ("My feedback · 3 sent · 1 answered"), then the account's own feedback newest first, each a disclosure button with its category, its
// status (Sent, Read, Answered, Escalated) and date, and two lines of its text. Opened, an answered item shows the team's answer (its
// team-reply message, which opening it marks read), a read one says the team has read it, a sent one that the team has not opened it yet.
// The text is data, shown as plain text.
// 2.0.9 (Escalate): under an answer the player may write back, 3 times a report. The item then reads Escalated until the team answers
// again, and shows the thread; after the third answer the earlier rounds fold into one line. The box's draft is kept by report and
// follow-up count, so a reload of the list keeps it; a `conflict` reloads the list, which then shows the report's real state.
import { Fragment, useEffect, useId, useRef, useState, type RefObject } from 'react';
import type { GameMessage, Inbox, OwnFeedback } from '@contracts/reads';
import { FEEDBACK, validFeedbackText } from '@domain/feedback';
import { useClockMode } from '../../lib/clock-setting';
import {
  canEscalate, categoryLabel, feedbackDate, feedbackRefusal, foldThread, followUpsLeft, mineSummary, playerStatus, replyFor, threadOf, writeBackDrafts, writeBackKey,
  type FeedbackActions, type ThreadEntry,
} from './feedback';
import { isUnread } from './messages';
import { Pager } from '../paging/Pager';
import { PanelFooter } from '../paging/PanelFooter';
import { usePagedList } from '../paging/usePagedList';
import type { Loaded } from './useLoadedList';
import messages from './messages.module.css';
import styles from './feedback.module.css';

const NO_FEEDBACK: readonly OwnFeedback[] = [];
const STATUS_CLASS = { new: styles.statusSent, read: styles.statusRead, answered: styles.statusAnswered, escalated: styles.statusEscalated } as const;
const limit = (length: number) => length.toLocaleString('en-US');

export function MyFeedback({ list, held, inbox, nowMs, onSeen, escalate }: {
  /** The account's own feedback as last read. */
  list: Loaded<OwnFeedback[]>;
  /** The messages the panel holds: an answer is read from its team-reply message. */
  held: readonly GameMessage[];
  inbox: Inbox;
  /** The shared clock's time to the minute: the rows' dates ("Today 14:12", "Yesterday"). */
  nowMs: number;
  /** An answered item was opened while a reply is unread: the panel marks the reply read (once). */
  onSeen(reply: GameMessage): void;
  /** One `escalate-feedback`: a follow-up on an answered report. */
  escalate: FeedbackActions['escalate'];
}) {
  const ids = useId();
  const clock = useClockMode();
  const [open, setOpen] = useState<number | null>(null);
  const items = list.value;
  // The write-back: which box is open (by report and follow-up count), its draft (kept in a ref, so a reload keeps it), the box being
  // sent, the boxes already sent (their report waits for the reload), the refused send's line and the folded thread opened in full.
  const drafts = useRef<ReturnType<typeof writeBackDrafts> | null>(null);
  drafts.current ??= writeBackDrafts();
  const [writing, setWriting] = useState<string | null>(null);
  const [, redraw] = useState(0);
  const [busy, setBusy] = useState(false);
  const sending = useRef(false);
  const [sent, setSent] = useState<ReadonlySet<string>>(new Set());
  const [problem, setProblem] = useState<{ key: string; text: string } | null>(null);
  const [allOf, setAllOf] = useState<number | null>(null);
  /** Where the focus goes after the next draw: the open box, the Escalate button left behind, or the sent report's row. */
  const focusNext = useRef<string | null>(null);
  // Patch 1.9 Task 31: 6 items a page. A feedback just sent is the newest: the list turns to page 1 to show it.
  const paged = usePagedList(items ?? NO_FEEDBACK, { list: 'feedback' });
  const newest = useRef<number | null | undefined>(undefined);
  useEffect(() => {
    const now = items ? items[0]?.id ?? null : undefined;
    if (now === undefined) return;
    if (newest.current !== undefined && newest.current !== now) paged.goToIndex(0);
    newest.current = now;
  });
  useEffect(() => {
    const target = focusNext.current;
    if (target === null) return;
    focusNext.current = null;
    paged.listRef.current?.querySelector<HTMLElement>(target)?.focus();
  });
  if (items === null) {
    return list.failed ? <div className={messages.state}>
      <p role="alert">Your feedback could not be loaded.</p>
      <button type="button" className={messages.retry} onClick={list.reload}>Try again</button>
    </div> : <p role="status" className={messages.state}>Loading your feedback…</p>;
  }
  const toggle = (item: OwnFeedback) => {
    const opening = open !== item.id;
    setOpen(opening ? item.id : null);
    if (!opening) return;
    for (const answeredAtMs of [item.answeredAtMs, ...item.followUps.map(followUp => followUp.answeredAtMs)]) {
      const reply = replyFor({ answeredAtMs }, held);
      if (reply && isUnread(reply, inbox)) onSeen(reply);
    }
  };
  const openBox = (item: OwnFeedback) => {
    setWriting(writeBackKey(item)); setProblem(null); focusNext.current = `[data-write-back="${item.id}"]`;
  };
  const closeBox = (item: OwnFeedback) => {
    setWriting(null); setProblem(null); focusNext.current = `[data-escalate="${item.id}"]`;
  };
  async function send(item: OwnFeedback) {
    const key = writeBackKey(item), draft = drafts.current!;
    if (sending.current || !validFeedbackText(draft.text(item))) return;
    sending.current = true; setBusy(true); setProblem(null);
    try {
      const result = await escalate(draft.command(item));
      if (result.ok) {
        draft.drop(item);
        setSent(previous => new Set(previous).add(key));
        setWriting(null);
        focusNext.current = `[data-feedback-row="${item.id}"]`;
        list.reload();
      } else if (result.code === 'conflict') {
        list.reload();
      } else setProblem({ key, text: feedbackRefusal(result.code) });
    } catch {
      setProblem({ key, text: feedbackRefusal('unavailable') });
    } finally {
      sending.current = false; setBusy(false);
    }
  }
  /** One entry of a thread under its report: the team's answer (green), or a follow-up of the player's (amber). */
  const entry = (row: ThreadEntry, first: boolean, key: number) => {
    const when = feedbackDate(row.atMs, nowMs, clock);
    if (row.by === 'you') return <div key={key} className={styles.followUp} data-feedback-follow-up=""><b>You wrote back · {when}</b><p>{row.text}</p></div>;
    if (row.text === null) return <p key={key} className={styles.hint}>The team answered. The answer is in your messages.</p>;
    return <div key={key} className={styles.answer} data-feedback-answer="">
      <b>{first ? 'Answer from the team' : `Answer from the team · ${when}`}</b>
      {row.text.split('\n').map((line, n) => <p key={n}>{line}</p>)}
    </div>;
  };
  const thread = (item: OwnFeedback) => {
    const full = threadOf(item, held);
    const folded = allOf === item.id ? { earlier: null, shown: full } : foldThread(full);
    const key = writeBackKey(item), waiting = sent.has(key), left = followUpsLeft(item);
    const draft = drafts.current!.text(item), boxId = `${ids}-write-${item.id}`;
    return <>
      {/* The report itself is the row's own text, so the thread starts after it. */}
      {folded.shown.slice(1).map((row, n) => <Fragment key={n}>
        {entry(row, n === 0 && row.by === 'team', n)}
        {n === 0 && folded.earlier !== null && <p className={styles.earlier}>{folded.earlier}{' '}
          <button type="button" className={styles.link} onClick={() => { setAllOf(item.id); focusNext.current = `[data-feedback-row="${item.id}"]`; }}>Show all</button></p>}
      </Fragment>)}
      {item.status === 'escalated' && <p className={styles.waiting} role="status">Sent. The team will answer here and in Messages. {left} of {FEEDBACK.followUps} left.</p>}
      {canEscalate(item) && !waiting && (writing === key ? <form className={styles.writer} noValidate aria-busy={busy || undefined}
        onSubmit={event => { event.preventDefault(); void send(item); }}>
        <label htmlFor={boxId}>Write back to the team</label>
        <textarea id={boxId} data-write-back={item.id} className={styles.text} rows={4} maxLength={FEEDBACK.textMaximum} value={draft}
          aria-describedby={`${boxId}-note ${boxId}-count`} onChange={event => { drafts.current!.write(item, event.target.value); setProblem(null); redraw(n => n + 1); }} />
        <div className={styles.row}>
          <span id={`${boxId}-note`}>{FEEDBACK.textMinimum} to {limit(FEEDBACK.textMaximum)} characters. The team sees your report and their answer with it.</span>
          <span id={`${boxId}-count`}>{limit([...draft].length)} / {limit(FEEDBACK.textMaximum)}</span>
        </div>
        {problem?.key === key && <p className={styles.alert} role="alert">{problem.text}</p>}
        <div className={styles.writerActions}>
          <button type="submit" className={styles.gold} disabled={!validFeedbackText(draft)} aria-disabled={busy || undefined}>Send</button>
          <button type="button" className={styles.ghost} onClick={() => { if (!sending.current) closeBox(item); }} data-sound="cancel">Cancel</button>
        </div>
        <p className={styles.hint}>You can write back {FEEDBACK.followUps} times on this report.</p>
      </form> : <div className={styles.escalate}>
        <button type="button" className={styles.outline} data-escalate={item.id} onClick={() => openBox(item)}>Escalate</button>
        <p className={styles.hint}>Not solved? Write back to the team. {left} of {FEEDBACK.followUps} left.</p>
      </div>)}
      {item.status === 'answered' && left <= 0 && <p className={styles.noMore}>
        No more follow-ups on this report ({FEEDBACK.followUps} of {FEEDBACK.followUps} used). For something new, use Send feedback.</p>}
    </>;
  };
  return <>
    <div className={messages.summary}><span className={messages.summaryText}>{mineSummary(items)}</span></div>
    {list.failed && <p className={`${messages.banner} ${messages.bannerErr}`}><span>Your feedback could not be loaded again.</span>
      <button type="button" className={messages.bannerRetry} onClick={list.reload}>Try again</button></p>}
    {items.length === 0 ? <p className={messages.state}>You have not sent any feedback yet.</p>
      : <ul className={messages.list} aria-label="My feedback" ref={paged.listRef as RefObject<HTMLUListElement | null>}>
        {paged.rows.map(item => {
          const shown = open === item.id;
          return <li key={item.id} className={styles.mine} data-page-row="" tabIndex={-1}>
            <button type="button" className={styles.mineRow} data-feedback-row={item.id} aria-expanded={shown} aria-controls={shown ? `${ids}-${item.id}` : undefined}
              onClick={() => toggle(item)}>
              <span className={messages.rowTop}>
                <span className={styles.pills}>
                  <span className={`${styles.pill} ${styles[item.category]}`}>{categoryLabel(item.category)}</span>
                  <span className={`${styles.pill} ${STATUS_CLASS[item.status]}`}>{playerStatus(item.status)}</span>
                </span>
                <span className={messages.date}>{feedbackDate(item.createdAtMs, nowMs, clock)}</span>
              </span>
              <span className={shown ? styles.mineText : styles.mineClamp}>{item.text}</span>
            </button>
            {shown && <div id={`${ids}-${item.id}`} className={styles.mineMore}>
              {item.status === 'answered' || item.status === 'escalated' ? thread(item)
                : <p className={styles.hint}>{item.status === 'read' ? 'The team has read it. An answer arrives in your messages if it needs one.' : 'Sent. The team has not opened it yet.'}</p>}
            </div>}
          </li>;
        })}
      </ul>}
    <PanelFooter><Pager list={paged} show /></PanelFooter>
    <p className={styles.mineFoot}>Statuses: Sent → Read → Answered → Escalated (you wrote back; the team answers again). Answers also arrive as a message.</p>
  </>;
}
