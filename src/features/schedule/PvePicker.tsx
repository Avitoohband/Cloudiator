'use client';

import { useId, useLayoutEffect, useRef, type HTMLAttributes } from 'react';
import type { ActivityChoice, Phase } from '@contracts/commands';
import { choiceKey, choiceLabel, destination, optionLabel } from './schedule-text';
import styles from './PvePicker.module.css';

type ChoiceRow = { choice: ActivityChoice; shut: boolean };

export function PvePicker({ phase, selected, options, onChoose, selectDeep, selectRaids, selectAerie, busy, open, setOpen, ...description }: PickDescription & {
  phase: Phase; selected: ActivityChoice; options: ChoiceRow[]; onChoose(choice: ActivityChoice): void; selectDeep?: () => void; busy: boolean;
  selectRaids?: () => void; selectAerie?: () => void;
  open: boolean; setOpen(value: boolean): void;
}) {
  const controlsId = useId();
  const opener = useRef<HTMLButtonElement>(null);
  const choices = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (!open) return;
    const current = choices.current?.querySelector<HTMLButtonElement>('button[aria-current="true"]:not(:disabled)');
    (current ?? choices.current?.querySelector<HTMLButtonElement>('button:not(:disabled)'))?.focus();
  }, [open]);
  function close() { setOpen(false); opener.current?.focus({ preventScroll: true }); }
  return <div className={styles.picker} onKeyDown={event => {
    // preventDefault as well: React's root listener and the camp shell's Escape handler share the document, so only the
    // handled flag (defaultPrevented) keeps Escape from also closing the Schedule menu.
    if (event.key === 'Escape' && open) { event.preventDefault(); event.stopPropagation(); close(); }
  }}>
    <button type="button" id={`schedule-${phase}`} ref={opener}
      aria-label={`${phase.charAt(0).toUpperCase() + phase.slice(1)} activity`}
      aria-expanded={open} aria-controls={open ? controlsId : undefined} disabled={busy}
      className={styles.opener} onClick={() => open ? close() : setOpen(true)} {...description}>{choiceLabel(selected)} <span aria-hidden="true">▾</span></button>
    {open && <div className={styles.list} ref={choices} id={controlsId}>
      {options.map(({ choice, shut }) => {
        const needed = destination(choice)?.requiredLevel;
        const current = choiceKey(choice) === choiceKey(selected) || choice.kind === 'dungeon' && selected.kind === 'dungeon' && choice.dungeonId === selected.dungeonId;
        return <button type="button" key={choiceKey(choice)} disabled={shut} aria-current={current || undefined}
          onClick={() => { onChoose(choice); close(); }}>
          <span>{optionLabel(choice)}</span>{shut && needed !== undefined && <small>Level {needed} needed</small>}
        </button>;
      })}
      {selectDeep && <button type="button" onClick={() => { selectDeep(); close(); }}>The Deep</button>}
      {selectAerie && <button type="button" onClick={() => { selectAerie(); close(); }}>The Cinder Aerie</button>}
      {selectRaids && <button type="button" onClick={() => { selectRaids(); close(); }}>Raids</button>}
    </div>}
  </div>;
}

type PickDescription = Pick<ReactButtonAttributes, 'aria-describedby' | 'aria-invalid'>;
type ReactButtonAttributes = HTMLAttributes<HTMLButtonElement>;
