'use client';

// Patch 2.0.7 (SQL74 C, M64; spec "Keeping pet words clean", Avi: "report, and he clears"): Reported pets, at the top of a Game Info
// editor's Feedback tab. Each pet with open reports shows its words now (the name and the lines: React text only, a line in its own
// direction), whose pet it is (the kind and the owner's gladiator) and how many players reported it, most reports first (the server's
// order), with Clear words (the name and all lines emptied; its owner gets the crew's message) and Keep (the reports closed, the words
// left). One press each: both buttons of a row wait while it is sent. The row leaves on success and stays with a short reason on a
// refusal; for a conflict (the words changed since the list, or the reports were already closed) with Reload, which reads the list again.
// Nothing shows when nothing is reported, or when the list cannot be read or is refused: the feedback below works as before. The list
// is read each time the tab opens. Final review: the tab draws its Show bar and feedback only once this list has answered (`onSettled`),
// so a list that lands late never pushes them down under a click (a press aimed at the feedback could have landed on Clear words).
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import type { ReportedPet } from '@contracts/owner-pets';
import { PET_NAMES } from '@domain/pets';
import { clearPetWords, keepPetWords, listReportedPets, type PetReportsCode } from './pet-reports';
import styles from './game-info.module.css';

type Action = 'clear' | 'keep';
type Problem = { text: string; reload: boolean };
const keyOf = (pet: ReportedPet) => `${pet.gladiatorId}:${pet.pet}`;
const changed = (code: PetReportsCode) => code === 'conflict' || code === 'not-found';

/** A refused press in plain words. */
function problemOf(action: Action, code: PetReportsCode): Problem {
  if (changed(code)) return { text: 'The words changed or the reports were already closed.', reload: true };
  if (code === 'rate-limited') return { text: 'Too many requests. Wait a minute, then try again.', reload: false };
  if (code === 'forbidden') return { text: 'Only a Game Info editor can do this.', reload: false };
  return { text: action === 'clear' ? 'The words could not be cleared. Try again.' : 'The reports could not be closed. Try again.', reload: false };
}

export function PetReports({ onEmptied, onSettled }: {
  /** After the last listed pet left the list while its row had the focus: the section is gone, and the focus goes on below. */
  onEmptied(): void;
  /**
   * The tab's first read of the list has answered (listed, nothing reported, failed or refused): the section is drawn in the same
   * moment, so the tab may now draw what sits below it without it moving later (2.0.7 final review).
   */
  onSettled?(): void;
}) {
  const headingId = useId();
  const [pets, setPets] = useState<ReportedPet[] | null>(null);
  /** The rows whose press is being sent (state for the buttons, a ref so a second press in the same moment sends nothing). */
  const [sending, setSending] = useState<ReadonlySet<string>>(() => new Set());
  const sendingNow = useRef(new Set<string>());
  const [problems, setProblems] = useState<Readonly<Record<string, Problem>>>({});
  const ticket = useRef(0);
  const alive = useRef(true);
  /** A row that had the focus left the list: the focus moves to the heading, or on below when it was the last. */
  const focusLeft = useRef(false);
  const heading = useRef<HTMLHeadingElement>(null);

  // Only the latest read lands, and nothing after the tab is gone. A failed or refused read changes nothing, but it has still answered.
  const load = useCallback(async () => {
    const mine = ++ticket.current;
    const result = await listReportedPets();
    if (!alive.current || mine !== ticket.current) return;
    if (result.ok) { setPets(result.pets); setProblems({}); }
    onSettled?.();
  }, [onSettled]);
  useEffect(() => { alive.current = true; void load(); return () => { alive.current = false; ticket.current++; }; }, [load]);
  useEffect(() => {
    if (!focusLeft.current || pets === null) return;
    focusLeft.current = false;
    if (pets.length > 0) heading.current?.focus(); else onEmptied();
  }, [pets, onEmptied]);

  const mark = (key: string, busy: boolean) => {
    if (busy) sendingNow.current.add(key); else sendingNow.current.delete(key);
    setSending(new Set(sendingNow.current));
  };
  async function press(pet: ReportedPet, action: Action) {
    const key = keyOf(pet);
    if (sendingNow.current.has(key)) return;
    mark(key, true);
    setProblems(({ [key]: _old, ...rest }) => rest);
    const result = await (action === 'clear' ? clearPetWords : keepPetWords)(pet);
    if (!alive.current) return;
    mark(key, false);
    if (!result.ok) { setProblems(current => ({ ...current, [key]: problemOf(action, result.code) })); return; }
    // A list read sent before this press may still name the pet: it no longer lands.
    ticket.current++;
    focusLeft.current = document.activeElement?.closest('[data-pet-report]')?.getAttribute('data-pet-report') === key;
    setPets(current => current && current.filter(other => keyOf(other) !== key));
  }

  if (pets === null || pets.length === 0) return null;
  return <section className={styles.petReports} aria-labelledby={headingId}>
    <div className={styles.codesHead}>
      <h3 id={headingId} ref={heading} tabIndex={-1}>Reported pets</h3>
      <span>most reports first</span>
    </div>
    <p className={styles.petReportsHint}>Clear words empties the name and lines and tells the owner. Keep closes the reports.</p>
    <ul className={styles.petReportList}>
      {pets.map(pet => {
        const key = keyOf(pet);
        const busy = sending.has(key) || undefined;
        const problem = problems[key];
        const plural = pet.reports === 1 ? 'player' : 'players';
        return <li key={key} className={styles.feedbackItem} data-pet-report={key}>
          <div className={styles.feedbackTop}>
            <span className={styles.petKind}>{PET_NAMES[pet.pet]}</span>
            <span className={styles.feedbackHint}>{`gladiator ${pet.ownerName}`}</span>
            <span className={styles.feedbackWhen}>{`Reported by ${pet.reports} ${plural}`}</span>
          </div>
          <div className={styles.petWords}>
            {pet.name === null && pet.lines.length === 0 ? <p className={styles.petNone}>No name or lines now.</p> : <>
              {pet.name !== null ? <p className={styles.petName}>{pet.name}</p> : <p className={styles.petNone}>No name</p>}
              {pet.lines.length > 0 ? pet.lines.map((line, index) => <p key={index} dir="auto">{line}</p>) : <p className={styles.petNone}>No lines</p>}
            </>}
          </div>
          <div className={styles.feedbackActions}>
            <button type="button" className={styles.danger} aria-disabled={busy} onClick={() => void press(pet, 'clear')}>Clear words</button>
            <button type="button" className={styles.ghost} aria-disabled={busy} onClick={() => void press(pet, 'keep')}>Keep</button>
          </div>
          {problem && <p role="alert" className={styles.feedbackProblem}>{problem.text}
            {problem.reload && <button type="button" className={styles.petReload} onClick={() => void load()}>Reload</button>}</p>}
        </li>;
      })}
    </ul>
  </section>;
}
