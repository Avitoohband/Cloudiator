'use client';

// The pets' keyboard buttons and bubble over a trip's scene (2.0.7, plan Task 11): the expedition and Deep view (with the whole-trip
// replay's camp chapters) and the dungeon view. As in the camp (src/game/GameViewport.tsx, Task 10): each pet on screen gets a hidden
// button over it, named for whose it is ("Aster's camp dog"), and the open pet's bubble (`PetBubble`) goes right after its button,
// with Pet and, for a signed-in viewer and somebody else's pet, Report. Its words are read through the page's pet-words memory, so a
// replay shows today's words; a failed read shows the pet's kind with no lines, never an error.
// A view with two scenes (the expedition's and the camp's, one asleep) names the one that runs (`setActive`): only its pets' buttons
// show, and a switch closes the other's bubble.
import { Fragment, useCallback, useEffect, useRef, useState, type KeyboardEvent, type MutableRefObject, type RefObject } from 'react';
import type { CommandResult, ReportPetCommand, ReportPetValue } from '@contracts/commands';
import type { PetId } from '@domain/pets';
import { petKey, type PetRef, type PetWordsMemory } from '../lib/api/pets';
import type { PetControl } from './camp-life-scene';
import { petOwnerLine } from './camp-life';
import type { TalkFrame } from './camp-scene';
import { PetBubble } from './TalkBubble';
import type { TripPetHooks, TripPetLayer } from './trip-pets';
import styles from './TripPetControls.module.css';

/** What the buttons and the bubble ask of a scene's pets. */
export type TripPetActions = Pick<TripPetLayer, 'focus' | 'tap' | 'pet' | 'hold' | 'dismiss' | 'setBlocked'>;
/** The page side a scene's pets talk to: hooks for each scene by name, and which scene runs now. */
export type TripPetPort = { hooks(source: string): TripPetHooks; setActive(source: string | null): void };
/** What the page gives the trip's views for the pets' bubbles: the words memory, whether Report shows, and how it sends. */
export type TripPetTalk = {
  words: PetWordsMemory | null;
  /** A signed-in viewer (a visitor reads and pets, never reports). */
  canReport: boolean;
  onReport?: (command: ReportPetCommand) => Promise<CommandResult<ReportPetValue>>;
};

/** Hooks for a scene that forward to the port once it is there (the port is set when the controls mount). */
export function portHooks(port: MutableRefObject<TripPetPort | null>, source: string): TripPetHooks {
  return {
    onControls: controls => port.current?.hooks(source).onControls(controls),
    onTalk: frame => port.current?.hooks(source).onTalk(frame),
  };
}

export function TripPetControls({ port, actions, talk, host, onKeyDown }: {
  port: MutableRefObject<TripPetPort | null>;
  /** The pets of a scene by name (null before it is drawn). */
  actions(source: string): TripPetActions | null;
  talk: TripPetTalk | null;
  /** The scene's own focusable view: the focus goes back there when a pet goes or its bubble closes. */
  host: RefObject<HTMLDivElement | null>;
  /** The view's own keys (pan, zoom, follow) also work on a pet's button. */
  onKeyDown?(event: KeyboardEvent<HTMLElement>): void;
}) {
  const [buttons, setButtons] = useState<{ gladiatorId: string; pet: PetId; label: string }[]>([]);
  const buttonKey = useRef('');
  const els = useRef(new Map<string, HTMLButtonElement>());
  const slots = useRef(new Map<string, HTMLSpanElement>());
  const quietFocus = useRef<string | null>(null);
  const sink = useRef<((frame: TalkFrame | null) => void) | null>(null);
  const active = useRef<string | null>(null);
  const actionsRef = useRef(actions);
  useEffect(() => { actionsRef.current = actions; }, [actions]);
  const current = useCallback(() => (active.current ? actionsRef.current(active.current) : null), []);

  const show = useCallback((controls: readonly PetControl[]) => {
    const shown = controls.filter(control => control.visible);
    const key = shown.map(control => `${control.gladiatorId}|${control.pet}|${control.ownerName}`).join('\n');
    for (const control of controls) {
      const button = els.current.get(control.gladiatorId);
      if (!button) continue;
      if (!control.visible) {
        if (document.activeElement === button) host.current?.focus({ preventScroll: true });
        if (!button.hidden) button.hidden = true;
        continue;
      }
      const size = Math.round(control.size);
      const x = Math.round(control.x - size / 2);
      const y = Math.round(control.y - size / 2);
      if (button.hidden) button.hidden = false;
      if (button.dataset.x === String(x) && button.dataset.y === String(y) && button.dataset.size === String(size)) continue;
      button.dataset.x = String(x);
      button.dataset.y = String(y);
      button.dataset.size = String(size);
      button.style.transform = `translate(${x}px, ${y}px)`;
      button.style.width = `${size}px`;
      button.style.height = `${size}px`;
    }
    if (key === buttonKey.current) return;
    buttonKey.current = key;
    setButtons(shown.map(control => ({ gladiatorId: control.gladiatorId, pet: control.pet, label: petOwnerLine(control.ownerName, control.pet) })));
  }, [host]);

  useEffect(() => {
    active.current = null;
    port.current = {
      hooks: source => ({
        onControls: controls => {
          if (active.current === null) active.current = source;
          if (active.current === source) show(controls);
        },
        onTalk: frame => { if (active.current === source) sink.current?.(frame); },
      }),
      setActive: source => {
        if (source === active.current) return;
        const old = active.current;
        active.current = source;
        if (old) actionsRef.current(old)?.dismiss();
        sink.current?.(null);
        // The sleeping scene's pets go with it: their buttons leave (the focus back to the view), and the running one's come next frame.
        for (const button of els.current.values()) if (document.activeElement === button) host.current?.focus({ preventScroll: true });
        buttonKey.current = '';
        setButtons([]);
      },
    };
    return () => { port.current = null; };
  }, [host, port, show]);

  const petPet = useCallback((id: string) => current()?.pet(id), [current]);
  const holdPet = useCallback((held: boolean) => current()?.hold(held), [current]);
  const escapePet = useCallback((id: string) => {
    current()?.dismiss();
    const button = els.current.get(id);
    if (button && !button.hidden) { quietFocus.current = id; button.focus({ preventScroll: true }); }
    else host.current?.focus({ preventScroll: true });
  }, [current, host]);
  const lostPet = useCallback(() => host.current?.focus({ preventScroll: true }), [host]);
  const slotOf = useCallback((id: string) => slots.current.get(id) ?? null, []);
  const send = talk?.onReport;
  const reportPet = useCallback((ref: PetRef, operationId: string) =>
    send ? send({ kind: 'report-pet', operationId, gladiatorId: ref.gladiatorId, pet: ref.pet }) : Promise.resolve({ ok: false, code: 'unavailable' } as const),
  [send]);
  const keyDown = (event: KeyboardEvent<HTMLElement>) => {
    // Escape on a pet's button closes its bubble first.
    if (event.key === 'Escape' && !event.ctrlKey && !event.metaKey && !event.altKey && current()?.dismiss()) { event.preventDefault(); return; }
    onKeyDown?.(event);
  };

  return <>
    {buttons.map(({ gladiatorId: id, pet, label }) => (
      <Fragment key={id}>
        <button type="button" className={styles.petControl} hidden data-testid="pet-control" data-pet={id} data-kind={pet} aria-label={label}
          ref={element => { if (element) els.current.set(id, element); else els.current.delete(id); }}
          onFocus={() => { const quiet = quietFocus.current === id; quietFocus.current = null; current()?.focus(id, !quiet); }}
          onBlur={() => current()?.focus(null)}
          onClick={() => current()?.tap(id)} onKeyDown={keyDown} />
        <span ref={element => { if (element) slots.current.set(id, element); else slots.current.delete(id); }} data-pet-slot={id} />
      </Fragment>
    ))}
    <PetBubble sink={sink} hud={false} words={talk?.words ?? null} canReport={!!talk?.canReport}
      onReport={send ? reportPet : undefined} onPet={petPet} onHold={holdPet} onEscape={escapePet} onLost={lostPet}
      slotOf={slotOf} slots={buttons.map(button => petKey(button)).join(' ')} />
  </>;
}
