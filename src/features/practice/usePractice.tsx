'use client';

// Practice fights in the camp shell (Patch 1.9 Task 18): the state `CampShell` keeps for them and the layer it renders. The dummy's setup is
// kept per owner while the page lives, so Change dummy (and the next ⚔ Practice fight) reopens the dialog as it was. ⚔ Fight runs the fight
// here, in the browser (`practiceFight`: nothing is sent or saved), and shows its result over the camp with one history entry of its own
// (the address stays the camp's): the browser's Back, the result's Back button and Escape all leave through that entry, so a phone's Back
// closes the fight instead of leaving the camp. Each entry carries a fresh mark, so an entry left by a reload, or reached with Forward
// after the fight was closed, opens nothing. When the dialog or the result closes, the focus goes back to ⚔ Practice fight.
// Task 19: ⚔ Spar a copy on a gladiator's card starts a spar at once (no dialog) with the same entry; its way back says Camp, its end card
// offers ← Camp instead of Change dummy, and the focus goes back to the card's ⚔ Spar a copy.
// 2.0.4 part 3 Task 12: Plan a build's ⚔ Fight the dummy with these points opens the dialog with the build the player is trying
// (`triedBuild`: the planner's After, the draft's stance and gear with the points tried; fix round 1, ruling on review I1): the dummy fight
// is fought with it, and the dialog's footer says so.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { OwnerState } from '@contracts/reads';
import type { Rules } from '@domain/types';
import type { LookReader } from '../../game/replay-looks';
import type { PublicBuild } from '../../lib/api/reads';
import { dummySide, ownSide, practiceFight, practiceSeed, presetSetup, type DummySetup, type PracticeContext, type PracticeFight, type PracticeSide } from './practice';
import { fightable } from './practice-setup';
import { PracticeDialog } from './PracticeDialog';
import { PracticeResult } from './PracticeResult';

/** Our mark on the result's history entry. */
const MARK = 'cloudiatorPractice';
const markOf = (state: unknown): unknown => (state && typeof state === 'object' ? (state as Record<string, unknown>)[MARK] : undefined);
/**
 * What opened the fight, which takes the focus back: My gladiator's ⚔ Practice fight, or the card's ⚔ Spar a copy. My gladiator has three
 * (Attributes and stats, Worn equipment's More, and Plan a build's Fight the dummy with these points, 2.0.4 part 3), each in its own section:
 * the shown one is the one that opened it.
 */
const OPENER: Record<PracticeFight['kind'], string> = { dummy: '[data-practice-button]', spar: '[data-spar-button]' };
const focusOpener = (kind: PracticeFight['kind']) => [...document.querySelectorAll<HTMLElement>(OPENER[kind])]
  .find(element => element.getClientRects().length > 0)?.focus({ preventScroll: true });

/** Plan a build's opening (Task 12): the build the player is trying (After's), which fights the dummy in place of the current build. */
export type PracticeOpening = { triedBuild: PublicBuild };

export type PracticeState = {
  /** The dummy as last set up for this owner (null before the first opening). */
  setup: DummySetup | null;
  /** "Fight under": the rules the dummy fight is fought under; kept with the setup (a spar copy is always the Arena's). */
  context: PracticeContext;
  dialogOpen: boolean;
  /** The fight shown over the camp, or null. */
  fight: PracticeFight | null;
  /** The build the dialog fights with in place of the current build (Plan a build's Try other points), or null. */
  triedBuild: PublicBuild | null;
  /** My gladiator's ⚔ Practice fight (the current build), or Plan a build's Fight the dummy with these points (`opening`). */
  open(opening?: PracticeOpening): void;
  edit(setup: DummySetup): void;
  chooseContext(context: PracticeContext): void;
  cancel(): void;
  /** ⚔ Fight: a new fight with the owner's current build (or the points tried); nothing happens while the dummy cannot fight. */
  start(): void;
  /** ⚔ Spar a copy: a new fight with the owner's current build against a card's copy. */
  spar(copy: PracticeSide): void;
  again(): void;
  back: { label: string; go(): void };
  change: { label: string; go(): void };
};

export function usePractice(owner: OwnerState | null, rules?: Rules): PracticeState {
  const ownerId = owner?.gladiatorId ?? null;
  const ownerRef = useRef(owner);
  useLayoutEffect(() => { ownerRef.current = owner; });
  // The active rules (2.0: the fights are v3's once they are v3), read when a fight starts.
  const rulesRef = useRef(rules);
  useLayoutEffect(() => { rulesRef.current = rules; });
  const [saved, setSaved] = useState<{ gladiatorId: string; setup: DummySetup; context: PracticeContext } | null>(null);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [fight, setFight] = useState<PracticeFight | null>(null);
  /** The build the dialog was opened with (Task 12), until the next opening; a fight with the dummy reads it as it starts. */
  const [triedBuild, setTriedBuild] = useState<PublicBuild | null>(null);
  const triedRef = useRef(triedBuild);
  useLayoutEffect(() => { triedRef.current = triedBuild; });
  /** The mark of the history entry the shown fight owns (null: none shown). */
  const token = useRef<string | null>(null);
  /** A Back through that entry is on its way: another would leave the camp. */
  const leaving = useRef(false);
  /** Change dummy: the dialog opens when the entry has been left. */
  const reopen = useRef(false);
  const [focusRequest, setFocusRequest] = useState(0);
  /** The kind of the last fight shown: its opener takes the focus back. */
  const opener = useRef<PracticeFight['kind']>('dummy');
  const setup = saved && saved.gladiatorId === ownerId ? saved.setup : null;
  const context: PracticeContext = saved && saved.gladiatorId === ownerId ? saved.context : 'arena';
  const contextRef = useRef(context);
  useLayoutEffect(() => { contextRef.current = context; });

  const open = useCallback((opening?: PracticeOpening) => {
    const current = ownerRef.current;
    if (!current) return;
    setTriedBuild(opening?.triedBuild ?? null);
    // The first opening for an owner: Balanced at the owner's level.
    setSaved(kept => (kept && kept.gladiatorId === current.gladiatorId ? kept : { gladiatorId: current.gladiatorId, setup: presetSetup('balanced', current.progression.level), context: 'arena' }));
    setDialogOpen(true);
  }, []);
  const edit = useCallback((next: DummySetup) => {
    const current = ownerRef.current;
    if (current) setSaved(kept => ({ gladiatorId: current.gladiatorId, setup: next, context: kept && kept.gladiatorId === current.gladiatorId ? kept.context : 'arena' }));
  }, []);
  const chooseContext = useCallback((next: PracticeContext) => {
    setSaved(kept => (kept ? { ...kept, context: next } : kept));
  }, []);
  const cancel = useCallback(() => { opener.current = 'dummy'; setDialogOpen(false); setFocusRequest(n => n + 1); }, []);

  /** Shows a new fight over the camp in a history entry of its own (none while one is shown). */
  const begin = useCallback((kind: PracticeFight['kind'], opponent: () => PracticeSide, fightContext: PracticeContext = 'arena') => {
    const current = ownerRef.current;
    if (!current || token.current !== null) return;
    let next: PracticeFight;
    // A dummy fight opened from Try other points fights with the build tried; a spar is always the current build's.
    const tried = kind === 'dummy' ? triedRef.current ?? undefined : undefined;
    try { next = practiceFight(kind, ownSide(current, rulesRef.current, fightContext, tried), opponent(), undefined, fightContext); } catch { return; }
    token.current = practiceSeed();
    leaving.current = false;
    opener.current = kind;
    window.history.pushState({ [MARK]: token.current }, '');
    setDialogOpen(false);
    setFight(next);
  }, []);
  const start = useCallback(() => {
    if (setup && fightable(setup)) begin('dummy', () => dummySide(setup, rulesRef.current, contextRef.current), contextRef.current);
  }, [setup, begin]);
  const spar = useCallback((copy: PracticeSide) => begin('spar', () => copy), [begin]);
  const fightRef = useRef(fight);
  useLayoutEffect(() => { fightRef.current = fight; });
  const again = useCallback(() => {
    const shown = fightRef.current;
    if (shown && token.current !== null && !leaving.current) setFight(practiceFight(shown.kind, shown.you, shown.opponent, undefined, shown.context));
  }, []);

  /** Leaves the fight's entry (its popstate closes the fight); without one, closes it at once. */
  const close = useCallback(() => {
    if (token.current === null || leaving.current) return;
    if (markOf(window.history.state) === token.current) {
      leaving.current = true;
      window.history.back();
      return;
    }
    token.current = null;
    setFight(null);
    if (reopen.current) { reopen.current = false; setDialogOpen(true); } else setFocusRequest(n => n + 1);
  }, []);
  useEffect(() => {
    const onPop = () => {
      leaving.current = false;
      if (token.current === null || markOf(window.history.state) === token.current) return;
      token.current = null;
      setFight(null);
      if (reopen.current) { reopen.current = false; setDialogOpen(true); } else setFocusRequest(n => n + 1);
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);
  // After the dialog or the result has gone, the focus goes back to the button that opened the dialog.
  useEffect(() => { if (focusRequest) focusOpener(opener.current); }, [focusRequest]);
  // Another owner (a sign-out, another account): nothing of the last one's practice stays open.
  const shownFor = useRef(ownerId);
  useEffect(() => {
    if (shownFor.current === ownerId) return;
    shownFor.current = ownerId;
    setDialogOpen(false);
    setTriedBuild(null);
    reopen.current = false;
    close();
  }, [ownerId, close]);

  // A dummy goes back to My gladiator, and its end card offers Change dummy; a spar goes back to the camp (its card), both ways.
  const sparring = fight?.kind === 'spar';
  const back = useMemo(() => ({ label: sparring ? 'Camp' : 'My gladiator', go: close }), [sparring, close]);
  const change = useMemo(() => (sparring ? { label: '← Camp', go: close } : { label: 'Change dummy', go: () => { reopen.current = true; close(); } }), [sparring, close]);
  return { setup, context, dialogOpen, fight, triedBuild, open, edit, chooseContext, cancel, start, spar, again, back, change };
}

/** The dialog over My gladiator and the fight over the camp. */
export function PracticeLayer({ practice, owner, rules, looks }: { practice: PracticeState; owner: OwnerState | null; rules?: Rules; looks?: LookReader | null }) {
  return <>
    {practice.dialogOpen && owner && practice.setup && (
      <PracticeDialog key={owner.gladiatorId} owner={owner} setup={practice.setup} context={practice.context} onContext={practice.chooseContext} onChange={practice.edit} onFight={practice.start} onClose={practice.cancel} rules={rules}
        triedBuild={practice.triedBuild} />
    )}
    {practice.fight && <PracticeResult fight={practice.fight} back={practice.back} again={practice.again} change={practice.change} looks={looks} />}
  </>;
}
