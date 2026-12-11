'use client';

// Patch 2.0.3 (SQL66, M58, idea 145; Avi, 2026-12-04: "I want the player to feel involved with the bugs and fixes"): a Game Info editor
// posts one line every player sees at the top of the camp, "Known bug:" or "Fixed:", for 1 to 48 hours (6 by default). Post a notice:
// the kind, the text (1 to 140 characters on one line, counted as typed) and the hours, then N of 20 posted today. Live now: the live
// notices, newest first, each with the time left and End now (at once, no confirm: posting again undoes it). Ended: the 10 last. The
// list is read when the tab opens and after each post or end, also one whose answer was lost. Results are announced as the Codes tab's
// are (`role="status"`, errors `role="alert"`). The text is React text only.
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { NOTICE_LIMITS, validNoticeHours, validNoticeText, type NoticeKind, type OwnerNotice } from '@contracts/owner-notices';
import { endNotice, listNotices, NOTICE_ANSWER_LOST, noticeClosedAt, noticeRefusalText, noticeTimeLeft, noticeWhen, postNotice, type NoticesList } from './owner-notices';
import { useClockMode } from '../../lib/clock-setting';
import styles from './game-info.module.css';

const KIND_WORD: Record<NoticeKind, string> = { bug: 'Known bug', fixed: 'Fixed' };
const trimmed = (text: string) => text.replace(/^\s+|\s+$/g, '');

export function NoticesTab() {
  const ids = useId();
  const field = (name: string) => `${ids}-${name}`;
  const [list, setList] = useState<NoticesList | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [kind, setKind] = useState<NoticeKind>('bug');
  const [text, setText] = useState('');
  const [hours, setHours] = useState(String(NOTICE_LIMITS.hoursDefault));
  const [formError, setFormError] = useState<string | null>(null);
  const [posted, setPosted] = useState(false);
  const [posting, setPosting] = useState(false);
  const [ending, setEnding] = useState<string | null>(null);
  const [problem, setProblem] = useState<{ id: string; text: string } | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const ticket = useRef(0);
  const alive = useRef(true);
  const liveHeading = useRef<HTMLHeadingElement>(null);
  const clock = useClockMode();

  // Only the latest read lands, and nothing after the tab is gone.
  const load = useCallback(async () => {
    const mine = ++ticket.current;
    const result = await listNotices();
    if (!alive.current || mine !== ticket.current) return;
    setNowMs(Date.now());
    if (!result.ok) { setFailed(noticeRefusalText(result)); return; }
    setFailed(null);
    setList(result.value);
  }, []);
  useEffect(() => { alive.current = true; void load(); return () => { alive.current = false; ticket.current++; }; }, [load]);
  // The time left counts down while the tab is open.
  useEffect(() => { const timer = window.setInterval(() => setNowMs(Date.now()), 30_000); return () => window.clearInterval(timer); }, []);

  async function post() {
    if (posting) return;
    const value = trimmed(text);
    const hoursValue = /^\s*\d{1,3}\s*$/.test(hours) ? Number(hours) : null;
    const local = !validNoticeText(value) ? 'text' : !validNoticeHours(hoursValue) ? 'hours' : null;
    setPosted(false);
    if (local) { setFormError(noticeRefusalText({ code: 'invalid', reason: local })); return; }
    setFormError(null);
    setPosting(true);
    const before = new Set(list?.live.map(notice => notice.id) ?? []);
    const result = await postNotice({ kind, text: value, hours: hoursValue! });
    if (!alive.current) return;
    if (!result.ok && result.code === 'unavailable') {
      // No answer: the notice may be live all the same. Read Live now before asking for it again, so it is never posted twice.
      const mine = ++ticket.current;
      const check = await listNotices();
      if (!alive.current) return;
      setPosting(false);
      if (!check.ok) { setFormError(NOTICE_ANSWER_LOST); return; }
      if (mine === ticket.current) { setFailed(null); setList(check.value); setNowMs(Date.now()); }
      const arrived = check.value.live.some(notice => !before.has(notice.id) && notice.kind === kind && notice.text === value);
      if (!arrived) { setFormError(noticeRefusalText(result)); return; }
      setText('');
      setPosted(true);
      return;
    }
    setPosting(false);
    if (!result.ok) { setFormError(noticeRefusalText(result)); return; }
    setText('');
    setPosted(true);
    setList(current => current && { ...current, live: [result.value, ...current.live.filter(notice => notice.id !== result.value.id)],
      postedToday: current.postedToday + 1 });
    void load();
  }

  async function end(notice: OwnerNotice) {
    if (ending) return;
    setEnding(notice.id);
    setProblem(null);
    setPosted(false);
    const result = await endNotice(notice.id);
    if (!alive.current) return;
    setEnding(null);
    if (result.ok) {
      setList(current => current && { ...current, live: current.live.filter(entry => entry.id !== notice.id),
        ended: [result.value, ...current.ended.filter(entry => entry.id !== notice.id)].slice(0, 10) });
      liveHeading.current?.focus();
    } else setProblem({ id: notice.id, text: noticeRefusalText(result) });
    void load();
  }

  if (list === null) {
    return failed ? <div className={styles.feedbackState}>
      <p role="alert">{failed}</p>
      <button type="button" onClick={() => void load()}>Try again</button>
    </div> : <p role="status" className={styles.feedbackState}>Loading notices…</p>;
  }

  const length = [...trimmed(text)].length;
  const live = list.live.filter(notice => notice.endsAtMs > nowMs);
  return <div className={styles.codes}>
    <form className={styles.codesForm} aria-labelledby={field('post')} noValidate onSubmit={event => { event.preventDefault(); void post(); }}>
      <h3 id={field('post')}>Post a notice</h3>
      <fieldset className={styles.noticeKinds}>
        <legend>Kind</legend>
        {(['bug', 'fixed'] as const).map(value => <label key={value} data-kind={value}>
          <input type="radio" name={field('kind')} value={value} checked={kind === value} onChange={() => setKind(value)} />
          {KIND_WORD[value]}
        </label>)}
      </fieldset>
      <div className={styles.codesField}>
        <span className={styles.noticeTextHead}><label htmlFor={field('text')}>Text</label><span id={field('count')} className={styles.noticeCount}
          data-over={length > NOTICE_LIMITS.text || undefined}>{`${length}/${NOTICE_LIMITS.text}`}</span></span>
        <input id={field('text')} type="text" autoComplete="off" placeholder="A Deep trip is holding changes. We're on it." aria-describedby={field('count')}
          value={text} onChange={event => setText(event.target.value)} />
      </div>
      <label className={styles.codesField}>Show for (hours, 1 to 48)
        <input type="number" inputMode="numeric" min={NOTICE_LIMITS.hoursMin} max={NOTICE_LIMITS.hoursMax} value={hours}
          onChange={event => setHours(event.target.value)} />
      </label>
      {formError && <p role="alert" className={styles.feedbackProblem}>{formError}</p>}
      <button type="submit" className={styles.gold} aria-disabled={posting || undefined}>Post</button>
      <p className={styles.codesToday}>{`${list.postedToday} of ${NOTICE_LIMITS.daily} posted today`}</p>
      <p role="status" className={styles.noticePosted}>{posted ? 'Posted. Players see it within 30 seconds.' : ''}</p>
    </form>
    <section className={styles.codesList} aria-labelledby={field('live')}>
      <div className={styles.codesHead}>
        <h3 id={field('live')} ref={liveHeading} tabIndex={-1}>Live now</h3>
        <span>newest first</span>
      </div>
      {failed && <p role="alert" className={styles.feedbackProblem}>{failed} <button type="button" onClick={() => void load()}>Try again</button></p>}
      {problem && !live.some(notice => notice.id === problem.id) && <p role="alert" className={styles.feedbackProblem}>{problem.text}</p>}
      {live.length === 0 ? <p className={styles.feedbackState}>No live notices. Players see none.</p>
        : <ul aria-label="Live notices">
          {live.map(notice => <li key={notice.id} className={styles.codesItem}>
            <div className={styles.codesTop}>
              <span className={styles.noticeKind} data-kind={notice.kind}>{KIND_WORD[notice.kind]}</span>
              <span className={styles.codesMeta}>{noticeTimeLeft(notice.endsAtMs, nowMs)}</span>
            </div>
            <p className={styles.noticeText}>{notice.text}</p>
            <button type="button" className={styles.ghost} aria-disabled={ending !== null || undefined} onClick={() => void end(notice)}>End now</button>
            {problem?.id === notice.id && <p role="alert" className={styles.feedbackProblem}>{problem.text}</p>}
          </li>)}
        </ul>}
    </section>
    {list.ended.length > 0 && <section className={styles.codesList} aria-labelledby={field('ended')}>
      <div className={styles.codesHead}>
        <h3 id={field('ended')}>Ended</h3>
        <span>the last 10</span>
      </div>
      <ul aria-label="Ended notices">
        {list.ended.map(notice => <li key={notice.id} className={styles.codesItem}>
          <p className={styles.codesMeta}>{`${KIND_WORD[notice.kind]} · ended ${noticeWhen(noticeClosedAt(notice), clock)}`}</p>
          <p className={styles.noticeText}>{notice.text}</p>
        </li>)}
      </ul>
    </section>}
  </div>;
}
