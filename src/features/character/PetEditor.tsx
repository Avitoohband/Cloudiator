'use client';

// Patch 2.0.7 Task 9: My gladiator › Cosmetics › Pets (approved mockup logs/pets-20261222/pet-mockup.html, screen 1): the pet shown (a
// small moving preview), its name and three lines with counters, When you leave camp, its coats (a $ on the ones in the shop), one Save,
// then all six pets. Wear or Try it on shows a pet here; Save wears it (`set-looks`) and then saves its words, coat and choice (`set-pet`),
// in that order and only what changed (`petSave`). A pet or coat that is not the player's can be tried on, never saved.
import { useEffect, useId, useRef, useState } from 'react';
import type { FreeChangeResult } from '@contracts/commands';
import type { OwnerState } from '@contracts/reads';
import { PET_NAMES, type PetId } from '@domain/pets';
import { keepsAttempt } from '@/lib/api/command-attempt';
import type { SeasonPass } from '@/lib/api/season-pass';
import { scroller } from '../paging/scroller';
import { menuZoom } from '../shell/menu-zoom';
import { AtlasIcon, PetSprite, petLoopFor } from '../shops/ShopArt';
import type { ShopTab } from '../supporter/shop-tabs';
import { useReducedMotion } from './LookPreview';
import { looksFor } from './looks';
import {
  characters, checkDraft, COAT_PRICE, coatChoices, coatLine, defaultPet, draftOf, LINE_MAX, NAME_MAX, ownsCoat, ownsPet, PET_BOUNDS, petCards, petKind,
  petRefusal, petSave, PET_PREVIEW, PET_PRICE, previewFit, pruneEdits, refreshPetWords, savedWords, withAttempt, wornNotSaved,
  type PetCommand, type PetDraft, type PetSave, type PetWordsMemory,
} from './pet-editor';
import styles from './PetEditor.module.css';

export type SendPet = (command: PetCommand) => Promise<FreeChangeResult<unknown>>;

const ACTIONS = ['idle', 'sit', 'walk'] as const;
/** How long the preview shows each of the three actions, as the mockup. */
const PHASE_MS = 2600;

/**
 * The pet as the camp draws it, on a patch of grass: idle, sitting, then walking, each for 2.6 s; one still frame under reduced motion. Each
 * pet is drawn whole (`previewFit`): the Christmas deer smaller, the cats a little to the right.
 */
function PetPreview({ pet, coat }: { pet: PetId; coat: string | null }) {
  const reduced = useReducedMotion();
  const [at, setAt] = useState<{ action: (typeof ACTIONS)[number]; frame: number }>({ action: 'idle', frame: 0 });
  useEffect(() => {
    setAt({ action: 'idle', frame: 0 });
    if (reduced) return;
    const start = performance.now();
    let raf = 0;
    const tick = (now: number) => {
      const elapsed = Math.max(0, now - start), action = ACTIONS[Math.floor(elapsed / PHASE_MS) % ACTIONS.length];
      // Each frame for its own time (the owl's idle is 900/140/700/900 ms), from the start of the action.
      const durations = petLoopFor(pet, coat, action)?.durationsMs ?? [PHASE_MS];
      const total = durations.reduce((sum, ms) => sum + ms, 0);
      let left = (elapsed % PHASE_MS) % total, frame = 0;
      while (frame < durations.length - 1 && left >= durations[frame]) { left -= durations[frame]; frame += 1; }
      setAt(current => current.action === action && current.frame === frame ? current : { action, frame });
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [pet, coat, reduced]);
  const fit = previewFit(PET_BOUNDS[pet]);
  return <div className={styles.preview} data-pet-preview={pet} data-scale={fit.scale} data-motion={reduced ? 'still' : 'animated'} aria-hidden="true">
    <span className={styles.previewSprite} style={{ left: fit.left, top: fit.top }}>
      <PetSprite pet={pet} coat={coat} action={at.action} frame={at.frame} scale={fit.scale} className={styles.previewFrame} />
    </span>
  </div>;
}

export function PetEditor({ owner, send, refresh, openShop, openPass, preview = false, pass = null, initialPet, petWords = null }: {
  owner: OwnerState;
  /** Sends `set-looks` and `set-pet` as they are (no refresh: the editor refreshes once after its commands). */
  send: SendPet;
  refresh(): Promise<void>;
  openShop(tab?: ShopTab): void;
  openPass?(): void;
  /** The fixture preview: the pets show, and Save sends nothing. */
  preview?: boolean;
  pass?: SeasonPass | null;
  /** The pet shown first (else the worn one, the first owned, or the camp dog). */
  initialPet?: PetId;
  /** The camp's memory of pets' words: a save forgets this pet's and reads them again. */
  petWords?: PetWordsMemory | null;
}) {
  const ids = useId();
  const [chosen, setChosen] = useState<PetId>(() => initialPet ?? defaultPet(owner));
  const [edits, setEdits] = useState<Partial<Record<PetId, PetDraft>>>({});
  const [staysEdit, setStaysEdit] = useState<boolean | null>(null);
  const [seen, setSeen] = useState(owner);
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [status, setStatus] = useState('');
  // What a screen reader hears when a card shows another pet above, and a count of those choices (each one moves the focus to the heading).
  const [announce, setAnnounce] = useState(''), [shown, setShown] = useState(0);
  const attempt = useRef<PetCommand[] | null>(null), lock = useRef(false), alive = useRef(false), panel = useRef<HTMLElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  // After Wear, Try it on or Wearing on a card: the focus goes to the pet's heading (its new name read out), and the panel scrolls into view.
  // Only the menu's body scrolls: `scrollIntoView` also scrolled the dialog, moving the whole menu window up (2.0.8 Task 11).
  useEffect(() => {
    if (shown === 0) return;
    heading.current?.focus({ preventScroll: true });
    const section = panel.current, body = section && scroller(section);
    if (!body) return;
    const gap = parseFloat(getComputedStyle(section).scrollMarginTop) || 0;
    body.scrollTo?.({ top: body.scrollTop + (section.getBoundingClientRect().top - body.getBoundingClientRect().top) / menuZoom(body) - gap, behavior: 'smooth' });
  }, [shown]);
  // An owner read drops the drafts the server now has; the player's other typing stays (whichever answer comes first).
  if (seen !== owner) {
    setSeen(owner);
    const pruned = pruneEdits(edits, owner);
    if (pruned !== edits) setEdits(pruned);
    if (staysEdit !== null && staysEdit === (owner.looks?.petStays === true)) setStaysEdit(null);
  }

  const owned = owner.looks?.owned ?? [];
  const name = PET_NAMES[chosen], kind = petKind(chosen);
  const saved = owner.looks?.pets?.[chosen];
  const draft = edits[chosen] ?? draftOf(saved);
  const savedStays = owner.looks?.petStays === true, stays = staysEdit ?? savedStays;
  const worn = looksFor(owner).pet, wornPet = worn === 'none' ? null : worn;
  const check = checkDraft(draft);
  const petOwned = ownsPet(chosen, owned), coatOwned = ownsCoat(chosen, draft.coat, owned);
  const canSave = petOwned && coatOwned && check.ok;
  const coats = coatChoices(chosen, owned);
  const cards = petCards(owner, chosen);
  const season = cards.find(card => card.pet === chosen)?.season ?? null;
  const passTitle = pass?.season?.title ?? 'Season pass';

  const edit = (next: PetDraft) => { setEdits(current => ({ ...current, [chosen]: next })); setStatus(''); setError(''); };
  const choose = (pet: PetId) => {
    setChosen(pet); setStatus(''); setError(''); setShown(count => count + 1);
    // Nothing is worn until Save: the words say so (the cards and the heading are not live regions).
    const shownKind = petKind(pet);
    setAnnounce(pet === wornPet ? `Showing your ${shownKind}.` : ownsPet(pet, owned) ? `Showing the ${shownKind}. Save to wear it.`
      : `Showing the ${shownKind}. You are only trying it on.`);
  };

  async function save() {
    if (lock.current) return;
    if (preview) { setError(''); setStatus(PET_PREVIEW); return; }
    if (!canSave) return;
    const before: PetSave = { pet: wornPet, ...(saved ?? { name: null, lines: [], coat: null }), stays: savedStays };
    const after: PetSave = { pet: chosen, ...savedWords(draft), stays };
    const fresh = petSave(before, after);
    if (fresh.length === 0) { setError(''); setStatus('Saved.'); return; }
    const commands = withAttempt(attempt.current, fresh), pet = chosen;
    attempt.current = commands; lock.current = true; setBusy(true); setError(''); setStatus('');
    let wornNow = false, wordsSaved = false, failure: string | null = null, reread = false;
    try {
      for (const command of commands) {
        const result = await send(command);
        if (!result.ok) {
          failure = command.kind === 'set-pet' && wornNow ? wornNotSaved(pet, result.code) : petRefusal(command.kind, result.code);
          if (!keepsAttempt(result.code)) attempt.current = null;
          // A pet or coat the server says is no longer the player's: read the owner again so the screen agrees.
          reread = result.code === 'not-owned' || (command.kind === 'set-looks' && result.code === 'invalid');
          break;
        }
        if (command.kind === 'set-looks') wornNow = true; else wordsSaved = true;
      }
    } catch {
      failure = wornNow ? wornNotSaved(pet, 'unavailable') : petRefusal('set-pet', 'unavailable');
    }
    if (!failure) attempt.current = null;
    if (wornNow || wordsSaved || reread) { try { await refresh(); } catch { /* A later owner read catches up; a saved pet stays saved. */ } }
    if (wordsSaved && petWords) void refreshPetWords(petWords, { gladiatorId: owner.gladiatorId, pet });
    lock.current = false;
    if (!alive.current) return;
    setBusy(false);
    if (failure) setError(failure); else setStatus('Saved.');
  }

  const counter = (value: string, max: number) => {
    const count = characters(value);
    return <span className={styles.count} data-over={count > max || undefined} aria-hidden="true">{count}/{max}</span>;
  };
  const coat = coats.find(entry => entry.id === draft.coat) ?? coats[0];
  const shopSubject = !petOwned ? name : !coatOwned ? `${coat.name} coat` : null;

  return <div className={styles.editor} data-pet-editor="" aria-busy={busy || undefined}>
    <div className={styles.cols}>
      <section ref={panel} className={styles.panel} aria-labelledby={`${ids}-title`}>
        <div className={styles.head}>
          <PetPreview pet={chosen} coat={draft.coat} />
          <div><h5 id={`${ids}-title`} ref={heading} tabIndex={-1}>Your {kind}</h5><small>Everyone can see its name and what it says.</small></div>
        </div>
        <fieldset className={styles.field}>
          <label className={styles.label} htmlFor={`${ids}-name`}>Name</label>
          <div className={styles.input}>
            <input id={`${ids}-name`} value={draft.name} maxLength={NAME_MAX} autoComplete="off" spellCheck={false} placeholder={name}
              aria-invalid={!check.name || undefined} aria-describedby={`${ids}-name-hint`} onChange={event => edit({ ...draft, name: event.target.value })} />
            {counter(draft.name, NAME_MAX)}
          </div>
          <small id={`${ids}-name-hint`} className={check.name ? undefined : styles.bad}>3 to 20 letters, numbers, spaces, - or _</small>
        </fieldset>
        <fieldset className={styles.field}>
          <legend className={styles.label}>What it says</legend>
          {draft.lines.map((line, index) => <div key={index} className={styles.input}>
            <input value={line} placeholder="Leave empty to skip" aria-label={`Line ${index + 1}`} autoComplete="off"
              aria-invalid={check.lines[index] ? true : undefined} aria-describedby={check.lines[index] ? `${ids}-line-${index}` : `${ids}-lines-hint`}
              onChange={event => { const lines = [...draft.lines] as PetDraft['lines']; lines[index] = event.target.value; edit({ ...draft, lines }); }} />
            {counter(line, LINE_MAX)}
          </div>)}
          {check.lines.map((problem, index) => problem && <small key={index} id={`${ids}-line-${index}`} className={styles.bad} role="alert">{problem}</small>)}
          <small id={`${ids}-lines-hint`}>Shown when someone points at your pet, or taps it on a phone.</small>
        </fieldset>
        <fieldset className={styles.field}>
          <legend className={styles.label}>When you leave camp</legend>
          <div className={styles.trip} role="radiogroup" aria-label="When you leave camp">
            {([[false, 'Comes along', 'Walks with you on expeditions and in dungeons, live and in replays.'],
              [true, 'Stays in camp', 'Wanders by the campfire. Others can still read and pet it.']] as const).map(([value, title, help]) =>
              <label key={title} className={styles.tripChoice} data-checked={stays === value || undefined}>
                <input type="radio" className={styles.choice} name={`${ids}-stays`} checked={stays === value}
                  onChange={() => { setStaysEdit(value); setStatus(''); setError(''); }} />
                <b>{title}{stays === value && <span aria-hidden="true"> ✓</span>}</b><small>{help}</small>
              </label>)}
          </div>
        </fieldset>
        <fieldset className={styles.field}>
          <legend className={styles.label}>Coat</legend>
          <div className={styles.coats} role="radiogroup" aria-label="Coat">
            {coats.map(choice => <label key={choice.id ?? 'natural'} className={styles.coat} title={choice.name} data-coat={choice.id ?? 'natural'}
              data-shop={choice.owned ? undefined : ''} data-checked={draft.coat === choice.id || undefined}>
              <input type="radio" className={styles.choice} name={`${ids}-coat`} checked={draft.coat === choice.id}
                aria-label={choice.owned ? choice.name : `${choice.name}, ${COAT_PRICE} in the Supporter shop`}
                onChange={() => edit({ ...draft, coat: choice.id })} />
              <i style={{ background: choice.swatch }} aria-hidden="true" />
            </label>)}
          </div>
          <small data-coat-line="">{coatLine(chosen, draft.coat, owned)}</small>
        </fieldset>
        <div className={styles.save}>
          <button type="button" className={styles.primary} disabled={!canSave} aria-disabled={busy || undefined} onClick={() => void save()}>Save</button>
          <span className={styles.ok} role="status">{status}</span>
          {petOwned && wornPet !== chosen && !status && <small className={styles.hint}>Save to wear it.</small>}
        </div>
        {error && <p className={styles.error} role="alert">{error}</p>}
        {!petOwned && (season !== null
          ? <small>A {passTitle} reward on day {season}. You are only trying it on.</small>
          : <small>Buy this pet first ({PET_PRICE}), then name it.</small>)}
        {shopSubject && (season !== null && !petOwned ? openPass && <button type="button" className={styles.link} data-shop-link=""
          onClick={openPass}>See the {passTitle} ›</button>
          : <button type="button" className={styles.link} data-shop-link="" aria-label={`${shopSubject}: see it in the Supporter shop`}
            onClick={() => openShop('pets')}>See it in the Supporter shop ›</button>)}
      </section>
      <section className={styles.cards} aria-labelledby={`${ids}-all`}>
        <h5 id={`${ids}-all`}>All pets</h5>
        <div className={styles.grid}>
          {cards.map(card => <div key={card.pet} className={styles.card} data-pet-card={card.pet} data-worn={card.worn || undefined}
            data-chosen={card.chosen || undefined} aria-current={card.chosen || undefined}>
            <span className={styles.art} aria-hidden="true"><AtlasIcon frame={card.pet} size={32} /></span>
            <strong>{card.name}</strong>
            <small>{card.source}</small>
            {card.worn ? card.chosen ? <span className={styles.wearing}><span aria-hidden="true">✓</span>Wearing</span>
              // The worn pet while another is shown: the same mark, pressed to show it again.
              : <button type="button" className={`${styles.wearing} ${styles.back}`} aria-label={`Wearing, ${card.name}: show it`}
                onClick={() => choose(card.pet)}><span aria-hidden="true">✓</span>Wearing</button>
              : <button type="button" className={card.owned ? styles.small : `${styles.small} ${styles.quiet}`}
                aria-label={`${card.owned ? 'Wear' : 'Try it on'}, ${card.name}`} onClick={() => choose(card.pet)}>
                {card.owned ? 'Wear' : 'Try it on'}</button>}
          </div>)}
        </div>
      </section>
    </div>
    <p className={styles.sr} aria-live="polite" aria-atomic="true" data-pet-announce="">{announce}</p>
  </div>;
}
