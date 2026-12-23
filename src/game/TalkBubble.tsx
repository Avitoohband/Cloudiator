'use client';

// Patch 1.9, Task 11: the talking NPC's pixel speech bubble over the camp (the approved mockup's markup and look): its name,
// the line and four dots for which of its four lines it is, with a stepped tail pointing at the NPC. The camp scene tells it
// where the NPC is every frame (`TalkFrame`), so it follows a walking NPC; it sits over the name or head, inside the view, and
// under the feet when the bar along the top leaves no room, clear of a pinned menu rail (`insets`). It fades out in 0.4 s when
// the scene says the line's time is up. It takes no clicks: a click on it reaches the camp underneath (a stall's awning); only a merchant's Shop button (Patch 2.0.2) does.
// Camp characters cannot take the keyboard, so each line is also announced in a polite live region; the bubble itself is
// drawn for the eyes only. The scene answers Escape and clicks elsewhere (src/game/camp-scene.ts).
// Patch 2.0.7: `PetBubble`, a player's pet's bubble in the same look (approved mockup logs/pets-20261222/pet-mockup.html, screen 2): its
// name, "Talia's winged cat", the next of its lines, and Pet (hearts and "Mochi purrs.") and, on somebody else's pet, Report.
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type MutableRefObject } from 'react';
import { createPortal } from 'react-dom';
import type { CommandResult } from '@contracts/commands';
import { PET_NAMES, PET_REACTIONS, type PetWords } from '@domain/pets';
import type { TalkFrame } from './camp-scene';
import { placeTalkBubble, type Merchant, type TalkMargin } from './npc-talk';
import { petOwnerLine, petReactionLine, petReportAnswer, petReportQuestion } from './camp-life';
import { keepsAttempt } from '../lib/api/command-attempt';
import { petKey, type PetRef, type PetWordsMemory } from '../lib/api/pets';
import styles from './GameViewport.module.css';

type Shown = Pick<TalkFrame, 'seq' | 'npcId' | 'name' | 'line' | 'index' | 'count' | 'fading' | 'merchant'>;
/** What the page keeps covered at the view's sides and bottom (a pinned menu rail), in CSS px from each edge. */
export type TalkInsets = Omit<TalkMargin, 'top'>;
const NO_INSETS: TalkInsets = { left: 8, right: 8, bottom: 8 };

/** The bar along the top of the full-screen camp (the corner chip, and on a phone the notice under it), kept clear. */
const hudTop = (width: number) => (width <= 480 ? 92 : 60);

/**
 * Puts a bubble over its speaker from the frame (inside the camp view, `el`'s positioned parent, clear of the top bar and a pinned rail);
 * only writes the style when it moved (`placed` keeps the last placement).
 */
function placeBubble(el: HTMLElement | null, tail: HTMLElement | null, f: TalkFrame | null, placed: MutableRefObject<string>, hud: boolean, insets: TalkInsets) {
  const parent = el?.offsetParent as HTMLElement | null | undefined;
  if (!el || !f || !parent) return;
  const view = { width: parent.clientWidth, height: parent.clientHeight };
  const at = placeTalkBubble({ x: f.x, top: f.top, feet: f.feet }, { width: el.offsetWidth, height: el.offsetHeight }, view,
    { top: hud ? hudTop(view.width) : 8, left: insets.left, right: insets.right, bottom: insets.bottom });
  const left = Math.round(at.left), top = Math.round(at.top), tailAt = Math.round(at.tail);
  const key = `${left}|${top}|${tailAt}|${at.below}|${f.visible}`;
  if (key === placed.current) return;
  placed.current = key;
  el.style.transform = `translate(${left}px, ${top}px)`;
  el.style.visibility = f.visible ? '' : 'hidden';
  if (at.below) el.dataset.below = 'true'; else delete el.dataset.below;
  if (tail) tail.style.left = `${tailAt}px`;
}

/** The stepped tail under a bubble (over it when the bubble sits under its speaker's feet). */
function Tail({ tailRef }: { tailRef: MutableRefObject<HTMLDivElement | null> }) {
  return (
    <div ref={tailRef} className={styles.bubbleTail} aria-hidden="true">
      <svg width="14" height="8" viewBox="0 0 14 8" shapeRendering="crispEdges">
        <path d="M0 0h14v2h-2v2h-2v2h-2v2h-2v-2h-2v-2h-2v-2h-2z" fill="#1a1423" />
        <path d="M2 0h10v2h-2v2h-2v2h-2v-2h-2v-2h-2z" fill="#f4e8cb" />
      </svg>
    </div>
  );
}

export function TalkBubble({ sink, hud, insets = NO_INSETS, onShop }: {
  /** Where the page hands the scene's frames: this component listens on it while mounted. */
  sink: MutableRefObject<((frame: TalkFrame | null) => void) | null>;
  /** The full-screen camp, with the corner chip along its top; a framed view keeps only a small margin. */
  hud: boolean;
  /** Kept clear at the sides and bottom: a pinned menu rail, measured by the page. */
  insets?: TalkInsets;
  /** The Shop button of a merchant's bubble (Patch 2.0.2). */
  onShop?: (merchant: Merchant) => void;
}) {
  const [shown, setShown] = useState<Shown | null>(null);
  const [said, setSaid] = useState('');
  const bubble = useRef<HTMLDivElement>(null);
  const tail = useRef<HTMLDivElement | null>(null);
  const frame = useRef<TalkFrame | null>(null);
  const current = useRef<Shown | null>(null);
  const placed = useRef('');

  /** Puts the bubble over the NPC from the last frame; only writes the style when it moved. */
  const place = useCallback(() => placeBubble(bubble.current, tail.current, frame.current, placed, hud, insets), [hud, insets]);

  useEffect(() => {
    sink.current = next => {
      frame.current = next;
      if (!next) {
        if (current.current) { current.current = null; placed.current = ''; setShown(null); setSaid(''); }
        return;
      }
      const was = current.current;
      const newLine = !was || was.seq !== next.seq || was.npcId !== next.npcId;
      if (newLine || was.fading !== next.fading || was.merchant !== next.merchant) {
        const line: Shown = { seq: next.seq, npcId: next.npcId, name: next.name, line: next.line, index: next.index, count: next.count, fading: next.fading, merchant: next.merchant };
        current.current = line;
        setShown(line);
        if (newLine) {
          placed.current = '';
          setSaid(next.name ? `${next.name}: ${next.line}` : next.line);
        }
      }
      place();
    };
    return () => { sink.current = null; };
  }, [sink, place]);

  // A new line changes the bubble's size, and a pinned rail its room: place it once it has rendered, before it paints.
  useLayoutEffect(() => { if (shown) { placed.current = ''; place(); } }, [shown, place]);

  return <>
    {shown && (
      <div ref={bubble} className={styles.bubble} data-testid="npc-bubble" data-npc={shown.npcId} data-fading={shown.fading ? 'true' : undefined}>
        {shown.name && <div className={styles.bubbleName} data-testid="npc-bubble-name" aria-hidden="true">{shown.name}</div>}
        <div className={styles.bubbleLine} data-testid="npc-bubble-line" aria-hidden="true">{shown.line}</div>
        {shown.count > 0 && <div className={styles.bubbleDots} aria-hidden="true">
          {Array.from({ length: shown.count }, (_, i) => <i key={i} data-dot={i === shown.index ? 'on' : 'off'} />)}
        </div>}
        {shown.merchant && <button type="button" className={styles.bubbleShop} data-testid="npc-bubble-shop"
          onClick={() => onShop?.(shown.merchant!)}>Shop</button>}
        <Tail tailRef={tail} />
      </div>
    )}
    <p className={styles.talkLive} aria-live="polite" data-testid="npc-talk-live">{said}</p>
  </>;
}

/** How often an open pet bubble moves on to its next line by itself (the mockup's 4.2 s), unless it is being petted. */
const PET_LINE_MS = 4_200;
type PetShown = NonNullable<TalkFrame['pet']> & { seq: number };
type PetRead = { key: string; status: 'loading' | 'ok' | 'failed'; words: PetWords | null };
type PetReport = { key: string; stage: 'ask' | 'sending' | 'done'; answer: string };

/**
 * Patch 2.0.7: a player's pet's bubble over the camp. The scene says which pet is open and where it is (`sink`, its `TalkFrame.pet`); the
 * bubble reads the pet's words through the page's pet-words memory (the Pets screen's, so a pet renamed there is read again here) and shows
 * them as plain text, each line in its own direction: its name (its kind when it has none), whose it is, and the next of its lines (its
 * kind's own when it has none; none when its words cannot be read, and never an error). Pet shows the reaction while the scene's hearts
 * rise; Report, on somebody else's pet with words, asks once, then sends `report-pet` and says thanks or why not. It goes inside the camp
 * view right after the open pet's keyboard button (`slotOf`), so Tab reaches its buttons from there; it stays open while the pointer or
 * the keyboard is in it (`onHold`), and Escape in it closes it (`onEscape`).
 */
export function PetBubble({ sink, hud, insets = NO_INSETS, words, canReport, onReport, onPet, onHold, onEscape, onLost, slotOf, slots }: {
  sink: MutableRefObject<((frame: TalkFrame | null) => void) | null>;
  hud: boolean;
  insets?: TalkInsets;
  /** The page's pet-words memory; none (no reader) reads as a failed read. */
  words: PetWordsMemory | null;
  /** A signed-in viewer (a visitor can read and pet, never report). */
  canReport: boolean;
  onReport?: (ref: PetRef, operationId: string) => Promise<CommandResult<unknown>>;
  onPet(gladiatorId: string): void;
  onHold(held: boolean): void;
  onEscape(gladiatorId: string): void;
  /** The bubble closed with the keyboard in it: the page puts the focus back on the camp. */
  onLost(): void;
  /** The place in the page after a pet's keyboard button, or null before it is drawn (the bubble then goes at the end of the view). */
  slotOf(gladiatorId: string): HTMLElement | null;
  /** Changes when the pets' buttons change, so the bubble finds its place again. */
  slots: string;
}) {
  const [shown, setShown] = useState<PetShown | null>(null);
  const [read, setRead] = useState<PetRead | null>(null);
  const [report, setReport] = useState<PetReport | null>(null);
  const [turn, setTurn] = useState(0);
  const [said, setSaid] = useState('');
  const bubble = useRef<HTMLDivElement | null>(null);
  const tail = useRef<HTMLDivElement | null>(null);
  const confirm = useRef<HTMLButtonElement | null>(null);
  const petButton = useRef<HTMLButtonElement | null>(null);
  const frame = useRef<TalkFrame | null>(null);
  const current = useRef<PetShown | null>(null);
  const placed = useRef('');
  /** Each pet's lines said so far (by `petKey`), so each opening says the next one. */
  const turns = useRef(new Map<string, number>());
  /** A report's operation id kept for a retry the server asks for (`keepsAttempt`), by `petKey`. */
  const attempts = useRef(new Map<string, string>());
  const hold = useRef({ pointer: false, focus: false });
  const announce = useRef(false);

  const place = useCallback(() => placeBubble(bubble.current, tail.current, frame.current, placed, hud, insets), [hud, insets]);
  const setHold = useCallback((part: 'pointer' | 'focus', on: boolean) => {
    const was = hold.current.pointer || hold.current.focus;
    hold.current[part] = on;
    const now = hold.current.pointer || hold.current.focus;
    if (was !== now) onHold(now);
  }, [onHold]);

  useEffect(() => {
    sink.current = next => {
      frame.current = next;
      const pet = next?.pet;
      if (!next || !pet) {
        if (current.current) {
          const hadFocus = !!bubble.current?.contains(document.activeElement);
          current.current = null; placed.current = ''; setShown(null); setSaid('');
          hold.current = { pointer: false, focus: false };
          onHold(false);
          if (hadFocus) onLost();
        }
        return;
      }
      const was = current.current;
      if (!was || was.seq !== next.seq || was.gladiatorId !== pet.gladiatorId || was.petted !== pet.petted || was.pet !== pet.pet || was.own !== pet.own) {
        const opened: PetShown = { ...pet, seq: next.seq };
        if (!was || was.seq !== next.seq || was.gladiatorId !== pet.gladiatorId) {
          const key = petKey(pet);
          const said = (turns.current.get(key) ?? -1) + 1;
          turns.current.set(key, said);
          setTurn(said);
          placed.current = '';
          announce.current = true;
        }
        current.current = opened;
        setShown(opened);
      }
      place();
    };
    return () => { sink.current = null; };
  }, [sink, place, onHold, onLost]);

  // Read the open pet's words: what the memory holds, else one read; a read that a newer opening or a forget on the Pets screen
  // overtook never shows its older words.
  const ref = shown && { gladiatorId: shown.gladiatorId, pet: shown.pet };
  const key = ref ? petKey(ref) : '';
  const seq = shown?.seq ?? 0;
  useEffect(() => {
    if (!key || !shown) return;
    const asked: PetRef = { gladiatorId: shown.gladiatorId, pet: shown.pet };
    if (!words) { setRead({ key, status: 'failed', words: null }); return; }
    const known = words.get(asked);
    if (known) { setRead({ key, status: 'ok', words: known }); return; }
    let live = true;
    setRead(previous => (previous?.key === key && previous.status === 'ok' ? previous : { key, status: 'loading', words: null }));
    (async () => {
      let found = await words.load(asked);
      // Forgotten while it was read (the owner's words changed on the Pets screen): read the newer words once.
      if (live && found && !words.get(asked)) found = await words.load(asked);
      if (live) setRead({ key, status: found ? 'ok' : 'failed', words: found });
    })().catch(() => { if (live) setRead({ key, status: 'failed', words: null }); });
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- read again on each opening (`seq`), not on each frame
  }, [key, seq, words]);

  // A report belongs to its pet: another pet's bubble starts without one.
  useEffect(() => { setReport(previous => (previous && previous.key !== key ? null : previous)); }, [key]);

  const loaded = read && read.key === key ? read : null;
  const pet = shown?.pet;
  const name = loaded?.status === 'ok' ? loaded.words?.name ?? null : null;
  const lines = !pet || !loaded || loaded.status !== 'ok' ? [] : loaded.words!.lines.length ? loaded.words!.lines : PET_REACTIONS[pet].own;
  const line = lines.length ? lines[turn % lines.length] : null;
  const title = !pet || !loaded || loaded.status === 'loading' ? null : name ?? PET_NAMES[pet];
  const owner = shown ? petOwnerLine(shown.ownerName, shown.pet) : '';
  const reaction = shown?.petted ? petReactionLine(name, shown.ownerName, shown.pet) : null;
  const wrote = loaded?.status === 'ok' && (!!loaded.words!.name || loaded.words!.lines.length > 0);
  const reportable = canReport && !!onReport && !!shown && !shown.own && wrote;

  // The next line every 4.2 s while it is open and not being petted (the mockup), when it has more than one.
  useEffect(() => {
    if (!key || shown?.petted || lines.length < 2) return;
    const timer = window.setInterval(() => {
      const next = (turns.current.get(key) ?? 0) + 1;
      turns.current.set(key, next);
      setTurn(next);
    }, PET_LINE_MS);
    return () => window.clearInterval(timer);
  }, [key, seq, shown?.petted, lines.length]);

  // Each opening and each petting is said once for screen readers (the lines that follow by themselves are not).
  useEffect(() => {
    if (!shown) return;
    if (reaction) { setSaid(reaction); return; }
    if (!announce.current || !loaded || loaded.status === 'loading') return;
    announce.current = false;
    setSaid(`${title ?? owner}, ${owner}${line ? `: ${line}` : ''}`);
  }, [shown, loaded, reaction, title, owner, line]);

  // A new line or answer changes the bubble's size: place it once it has rendered, before it paints.
  useLayoutEffect(() => { if (shown) { placed.current = ''; place(); } });

  useEffect(() => { if (report?.stage === 'ask') confirm.current?.focus({ preventScroll: true }); }, [report?.stage]);

  const sendReport = async () => {
    if (!shown || !onReport || report?.stage === 'sending') return;
    const asked: PetRef = { gladiatorId: shown.gladiatorId, pet: shown.pet }, at = petKey(asked);
    const operationId = attempts.current.get(at) ?? crypto.randomUUID();
    attempts.current.set(at, operationId);
    setReport({ key: at, stage: 'sending', answer: '' });
    let answer: string;
    try {
      const result = await onReport(asked, operationId);
      if (result.ok || !keepsAttempt(result.code)) attempts.current.delete(at);
      answer = petReportAnswer(result);
    } catch {
      answer = petReportAnswer({ ok: false, code: 'unavailable' });
    }
    setReport(previous => (previous?.key === at ? { key: at, stage: 'done', answer } : previous));
    setSaid(answer);
    petButton.current?.focus({ preventScroll: true });
  };

  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key !== 'Escape' || !shown) return;
    event.preventDefault();
    event.stopPropagation();
    onEscape(shown.gladiatorId);
  };

  const slot = shown ? slotOf(shown.gladiatorId) : null;
  // The open pet's button (and the place after it) may come in the same render as the bubble: once it is in the page, go there.
  const [, setSlotTurn] = useState(0);
  useLayoutEffect(() => { if (shown && slotOf(shown.gladiatorId) !== slot) setSlotTurn(n => n + 1); }, [shown, slot, slotOf, slots]);
  const body = shown && (
    <div ref={bubble} className={`${styles.bubble} ${styles.petBubble}`} data-testid="pet-bubble" data-pet={shown.gladiatorId}
      data-kind={shown.pet} data-petted={shown.petted ? 'true' : undefined} role="group" aria-label={title ? `${title}, ${owner}` : owner}
      onPointerEnter={() => setHold('pointer', true)} onPointerLeave={() => setHold('pointer', false)}
      onFocus={() => setHold('focus', true)}
      onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setHold('focus', false); }}
      onKeyDown={onKeyDown}>
      {title && <div className={styles.bubbleName} data-testid="pet-bubble-name" dir="auto">{title}</div>}
      <div className={styles.bubbleOwner} data-testid="pet-bubble-owner" dir="auto">{owner}</div>
      {reaction
        ? <div className={styles.bubbleLine} data-testid="pet-bubble-reaction" dir="auto">{reaction}</div>
        : line && <div className={styles.bubbleLine} data-testid="pet-bubble-line" dir="auto">{line}</div>}
      {!reaction && lines.length > 1 && <div className={styles.bubbleDots} aria-hidden="true">
        {lines.map((_, i) => <i key={i} data-dot={i === turn % lines.length ? 'on' : 'off'} />)}
      </div>}
      {report?.key === key && report.stage !== 'done' ? (
        <div className={styles.petReport} data-testid="pet-report-ask">
          <p className={styles.petReportText} dir="auto">{petReportQuestion(name)}</p>
          <div className={styles.petActions}>
            <button type="button" className={styles.petReportButton} onClick={() => setReport(null)} disabled={report.stage === 'sending'}>Cancel</button>
            <button ref={confirm} type="button" className={styles.bubbleShop} data-testid="pet-report-confirm" onClick={() => { void sendReport(); }}
              disabled={report.stage === 'sending'}>Report</button>
          </div>
        </div>
      ) : <>
        {report?.key === key && <p className={styles.petReportText} data-testid="pet-report-answer" dir="auto">{report.answer}</p>}
        <div className={styles.petActions}>
          {reportable && report?.key !== key && <button type="button" className={styles.petReportButton} data-testid="pet-report"
            onClick={() => setReport({ key, stage: 'ask', answer: '' })}>Report</button>}
          <button ref={petButton} type="button" className={styles.bubbleShop} data-testid="pet-bubble-pet" onClick={() => onPet(shown.gladiatorId)}>Pet</button>
        </div>
      </>}
      <Tail tailRef={tail} />
    </div>
  );
  return <>
    {body && (slot ? createPortal(body, slot) : body)}
    <p className={styles.talkLive} aria-live="polite" data-testid="pet-talk-live">{said}</p>
  </>;
}
