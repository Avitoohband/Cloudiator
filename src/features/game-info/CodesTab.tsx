'use client';

// Patch 2.0.3 (the owner Codes tab, M54; Avi: "an in-game menu or dashboard for admins to generate redeem codes"; the approved mockup
// logs/mockups-20261208/codes-tab): a Game Info editor makes a redeem code for a shop item and gives it to a player. Make a code: the
// item (every catalog item; one the shop does not sell now is marked, a pass item with no pass running cannot be picked), Uses (1 to
// 1,000), Days valid (1 to 90; a pass item's code must end by the pass's end, shown under the item) and a Note only the editor sees. The new
// code shows once, with Copy: it lives only in this component's state, so leaving the tab, closing Game Info or making another code clears
// it (a refused attempt leaves it), and it is never written to storage, the URL or a log. Your codes: the 50 newest, with their state (Active, Used up, Ended,
// Cancelled), and Cancel on an active one behind an inline confirm (never a browser dialog). The list is read when the tab opens and after
// each make or cancel, also a make whose answer was lost (the code may exist: listed, it can be cancelled). Under Make code: N of 50
// made today (Avi, 2026-12-09). Results are announced as the Feedback tab's are (`role="status"`, errors `role="alert"`).
import { useCallback, useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { isPetCoatSku, isShopPetSku, petCoatOf } from '@domain/pets';
import { isSkinId } from '@domain/skins';
import { OWNER_CODE_LIMITS, type OwnerCode } from '@contracts/owner-codes';
import { isSeasonReward, SEASON_REWARDS } from '@/lib/api/season-pass';
import { ActorPortrait } from '../character/ActorPortrait';
import { ItemIcon } from '../inventory/ItemPresentation';
import { AtlasIcon, hasAtlasFrame } from '../shops/ShopArt';
import { CODE_KINDS, KIND_WORD, cancelCode, codeEntry, codeState, givesLine, kindCounts, listCodes, longDay, makeCode, passDaysLeft, refusalText,
  searchItems, shortDay, type CodeEntry, type CodeKind, type CodeState, type CodesList } from './owner-codes';
import styles from './game-info.module.css';

const STATE_TEXT: Record<CodeState, string> = { active: 'Active', used: 'Used up', ended: 'Ended', cancelled: 'Cancelled' };
/** A code's item as the picker names it (a season reward too; final review, Important 2). */
const nameOf = (sku: string) => codeEntry({ sku, onSale: true, pickable: true, passEndsAtMs: null }).name;
const invalid = (reason: 'uses' | 'days' | 'note' | 'after-pass-end') => ({ ok: false as const, code: 'invalid' as const, reason });
/** A whole number typed in a field, or null. */
const wholeOf = (text: string) => /^\s*\d{1,7}\s*$/.test(text) ? Number(text) : null;
const trimmed = (text: string) => text.replace(/^\s+|\s+$/g, '');
const TAG_KEY = { 'Shop': 'shop', 'Season reward': 'reward', 'Christmas event': 'event', 'Not on sale': 'off' } as const;
const PREVIEW_APPEARANCE = { body: 'female', hair: 'short', skin: 4, hairColor: 1, cloth: 0 } as const;

/** 2.0.3 (idea 190): an item's picture in the suggestions and under the field, as the shop and the Season pass draw it. */
export function CodeArt({ entry }: { entry: CodeEntry }) {
  const skin = entry.sku.startsWith('skin:') ? entry.sku.slice(5) : null;
  if (skin && isSkinId(skin)) return <ActorPortrait actor={{ gladiatorId: `code-${skin}`, appearance: PREVIEW_APPEARANCE, equipmentSilhouettes: [],
    looks: { skin, banner: null, pet: null } }} showGear={false} previewScale={1} />;
  if (entry.sku === 'supporter-banner' || entry.sku === 'camp-dog') return <ItemIcon catalogId={entry.sku} />;
  if (isSeasonReward(entry.sku)) return <AtlasIcon frame={SEASON_REWARDS[entry.sku].icon} size={30} />;
  if (entry.kind === 'pass') return <AtlasIcon frame="ember-banner" size={30} />;
  // 2.0.7: a cat or the owl by its icon, a coat by its swatch icon (`coat-<pet>-<coat>`).
  const icon = isShopPetSku(entry.sku) ? entry.sku : isPetCoatSku(entry.sku) ? `coat-${petCoatOf(entry.sku).pet}-${petCoatOf(entry.sku).coat}` : null;
  if (icon && hasAtlasFrame(icon)) return <AtlasIcon frame={icon} size={30} data={{ 'data-code-icon': icon }} />;
  return <span aria-hidden="true">{entry.kind === 'bags' ? '🎒' : '🎁'}</span>;
}
/** The typed text marked in a suggestion's name. */
function marked(name: string, query: string): ReactNode {
  const text = query.trim().toLowerCase(), at = text ? name.toLowerCase().indexOf(text) : -1;
  return at < 0 ? name : <>{name.slice(0, at)}<mark>{name.slice(at, at + text.length)}</mark>{name.slice(at + text.length)}</>;
}

export function CodesTab() {
  const ids = useId();
  const [list, setList] = useState<CodesList | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [sku, setSku] = useState('');
  // 2.0.3 (idea 190): the Item search. Its suggestions are open while it has the focus; the chips choose a kind.
  const [kind, setKind] = useState<CodeKind | 'all'>('all');
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const combo = useRef<HTMLDivElement>(null), search = useRef<HTMLInputElement>(null);
  const [uses, setUses] = useState(String(OWNER_CODE_LIMITS.defaultUses));
  const [days, setDays] = useState(String(OWNER_CODE_LIMITS.defaultDays));
  const [note, setNote] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  /** The code just made, shown once: only here, never stored. */
  const [made, setMade] = useState<{ code: string; copied: boolean | 'failed' } | null>(null);
  const [making, setMaking] = useState(false);
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const [cancelling, setCancelling] = useState<string | null>(null);
  const [problem, setProblem] = useState<{ id: string; text: string } | null>(null);
  const ticket = useRef(0);
  const alive = useRef(true);
  const keepButton = useRef<HTMLButtonElement>(null);
  const focusAfter = useRef<{ id: string; target: 'cancel' | 'row' } | null>(null);

  // Only the latest read lands, and nothing after the tab is gone.
  const load = useCallback(async () => {
    const mine = ++ticket.current;
    const result = await listCodes();
    if (!alive.current || mine !== ticket.current) return;
    if (!result.ok) { setFailed(refusalText(result)); return; }
    setFailed(null);
    setList(result.value);
    setSku(current => {
      const kept = result.value.items.find(item => item.sku === current && item.pickable);
      return kept ? current : result.value.items.find(item => item.pickable)?.sku ?? '';
    });
  }, []);
  useEffect(() => { alive.current = true; void load(); return () => { alive.current = false; ticket.current++; }; }, [load]);
  useEffect(() => { if (confirmId) keepButton.current?.focus(); }, [confirmId]);
  // Keep and the cancel answer both close the confirm. An earlier update's effects can still be due when Keep is pressed
  // (a slow device): they see the confirm open, so they leave the focus request for the update that closed it.
  useEffect(() => {
    const wanted = focusAfter.current;
    if (!wanted || confirmId !== null) return;
    focusAfter.current = null;
    const row = document.getElementById(`${ids}-code-${wanted.id}`);
    const cancel = row?.querySelector<HTMLButtonElement>('[data-code-cancel]');
    (wanted.target === 'cancel' && cancel ? cancel : row)?.focus();
  });

  const now = Date.now();
  const item = list?.items.find(entry => entry.sku === sku) ?? null;
  const picked = item ? codeEntry(item) : null;
  const found = list && open ? searchItems(list.items, kind, query) : [];
  const shown = Math.min(active, Math.max(0, found.length - 1));
  // The highlighted suggestion stays in sight as the arrow keys move it through a list taller than its box (final review, Important 1).
  const shownId = open && found.length ? `${ids}-option-${shown}` : null;
  useEffect(() => { if (shownId) document.getElementById(shownId)?.scrollIntoView({ block: 'nearest' }); }, [shownId]);

  function choose(entry: CodeEntry) {
    if (!entry.pickable) return;
    setSku(entry.sku); setFormError(null); setOpen(false); setQuery('');
  }
  function closeList() { setOpen(false); setQuery(''); setActive(0); }
  function onSearchKey(event: KeyboardEvent<HTMLInputElement>) {
    const count = found.length;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (!open) { setOpen(true); setActive(0); return; }
      setActive(count ? (shown + (event.key === 'ArrowDown' ? 1 : count - 1)) % count : 0);
    } else if (event.key === 'Enter') {
      // Never the form's submit: Enter picks the suggestion (or opens the list).
      event.preventDefault();
      if (!open) setOpen(true);
      else if (found[shown]) choose(found[shown]);
    } else if (event.key === 'Escape' && open) {
      // Closes the list only; with it closed, Escape closes Game Info as anywhere in it.
      event.preventDefault();
      closeList();
    }
  }
  const passEnds = item?.passEndsAtMs ?? null;
  const daysLeft = passEnds !== null ? passDaysLeft(passEnds, now) : null;

  async function make() {
    if (making || !item) return;
    const usesValue = wholeOf(uses), daysValue = wholeOf(days), noteValue = trimmed(note);
    const local = usesValue === null || usesValue < 1 || usesValue > OWNER_CODE_LIMITS.maxUses ? invalid('uses')
      : daysValue === null || daysValue < 1 || daysValue > OWNER_CODE_LIMITS.maxDays ? invalid('days')
      : daysLeft !== null && daysValue > daysLeft ? invalid('after-pass-end')
      : [...noteValue].length < 1 || [...noteValue].length > OWNER_CODE_LIMITS.maxNote ? invalid('note') : null;
    if (local) { setFormError(refusalText(local, passEnds)); return; }
    setFormError(null);
    setMaking(true);
    const result = await makeCode({ sku: item.sku, maxRedemptions: usesValue!, validDays: daysValue!, note: noteValue });
    if (!alive.current) return;
    setMaking(false);
    if (!result.ok) {
      setFormError(refusalText(result, passEnds));
      // No answer: the code may have been made all the same, so list it.
      if (result.code === 'unavailable') void load();
      return;
    }
    setMade({ code: result.value.code, copied: false });
    setList(current => current && { ...current, codes: [result.value.coupon, ...current.codes.filter(code => code.id !== result.value.coupon.id)],
      madeToday: current.madeToday + 1 });
    void load();
  }

  async function copy() {
    if (!made) return;
    const code = made.code;
    try {
      await navigator.clipboard.writeText(code);
      if (alive.current) setMade(current => current?.code === code ? { code, copied: true } : current);
    } catch {
      if (alive.current) setMade(current => current?.code === code ? { code, copied: 'failed' } : current);
    }
  }

  async function cancel(code: OwnerCode) {
    if (cancelling) return;
    setCancelling(code.id);
    setProblem(null);
    const result = await cancelCode(code.id);
    if (!alive.current) return;
    setCancelling(null);
    setConfirmId(null);
    if (result.ok) {
      setList(current => current && { ...current, codes: current.codes.map(entry => entry.id === code.id ? result.value.coupon : entry) });
      focusAfter.current = { id: code.id, target: 'row' };
    } else {
      setProblem({ id: code.id, text: refusalText(result) });
      focusAfter.current = { id: code.id, target: 'cancel' };
    }
    void load();
  }

  if (list === null) {
    return failed ? <div className={styles.feedbackState}>
      <p role="alert">{failed}</p>
      <button type="button" onClick={() => void load()}>Try again</button>
    </div> : <p role="status" className={styles.feedbackState}>Loading codes…</p>;
  }

  const field = (name: string) => `${ids}-${name}`;
  const counts = kindCounts(list.items);
  return <div className={styles.codes}>
    <form className={styles.codesForm} aria-labelledby={field('make')} noValidate onSubmit={event => { event.preventDefault(); void make(); }}>
      <h3 id={field('make')}>Make a code</h3>
      <div className={styles.codesField}>
        <span id={field('item')}>Item</span>
        <div className={styles.codesChips} role="group" aria-label="Kind">
          {CODE_KINDS.map(chip => <button key={chip.kind} type="button" aria-pressed={kind === chip.kind} aria-label={`${chip.label}, ${counts[chip.kind]}`}
            onMouseDown={event => { if (open) event.preventDefault(); }} onClick={() => { setKind(chip.kind); setActive(0); setOpen(true); search.current?.focus(); }}>
            {chip.label}<span className={styles.codesCount}>{counts[chip.kind]}</span></button>)}
        </div>
        <div ref={combo} className={styles.codesCombo}
          onBlur={event => { if (!combo.current?.contains(event.relatedTarget as Node | null)) closeList(); }}>
          <span className={styles.codesGlass} aria-hidden="true">⌕</span>
          <input ref={search} type="text" role="combobox" aria-labelledby={field('item')} aria-expanded={open} aria-controls={field('items')}
            aria-autocomplete="list" aria-activedescendant={open && found.length ? field(`option-${shown}`) : undefined} autoComplete="off"
            placeholder="Search any item…" value={open ? query : picked?.name ?? ''}
            onFocus={() => { if (!open) { setOpen(true); setQuery(''); setActive(0); } }}
            onChange={event => { setQuery(event.target.value); setOpen(true); setActive(0); }} onKeyDown={onSearchKey} />
          {open && <ul id={field('items')} role="listbox" aria-label="Items" tabIndex={-1} className={styles.codesOptions}>
            {found.length ? found.map((entry, index) => <li key={entry.sku} id={field(`option-${index}`)} role="option" aria-selected={index === shown}
              aria-disabled={entry.pickable ? undefined : true} onMouseDown={event => { event.preventDefault(); choose(entry); }}
              onMouseMove={() => { if (index !== shown) setActive(index); }}>
              <span className={styles.codesArt} aria-hidden="true"><CodeArt entry={entry} /></span>
              <span className={styles.codesOptionName} data-option-name={entry.name}>{marked(entry.name, query)}
                <small>{entry.kind ? KIND_WORD[entry.kind] : 'Item'}{entry.pickable ? '' : ' · No pass running'}</small></span>
              <span className={styles.codesTag} data-tag={TAG_KEY[entry.tag]}>{entry.tag}</span>
            </li>)
              : <li className={styles.codesNone} role="option" aria-disabled="true" aria-selected="false">{trimmed(query) ? `No item matches “${trimmed(query)}”.` : 'No item of this kind.'}</li>}
          </ul>}
        </div>
      </div>
      {picked && <div className={styles.codesPicked}>
        <span className={styles.codesArt} aria-hidden="true"><CodeArt entry={picked} /></span>
        <span><b>{picked.name}</b>{picked.kind ? ` · ${KIND_WORD[picked.kind]}` : ''}<br />{givesLine(picked)}</span>
      </div>}
      {passEnds !== null && <p className={styles.codesPass}>{daysLeft !== null && daysLeft >= 1
        ? `The pass ends ${longDay(passEnds)}, so a code for it can last ${daysLeft} ${daysLeft === 1 ? 'day' : 'days'} at most.`
        : `The pass ends ${longDay(passEnds)}, too soon for a new code.`}</p>}
      <div className={styles.codesPair}>
        <label className={styles.codesField}>Uses (1 to 1,000)
          <input type="number" inputMode="numeric" min={1} max={OWNER_CODE_LIMITS.maxUses} value={uses} onChange={event => setUses(event.target.value)} />
        </label>
        <label className={styles.codesField}>Days valid (1 to 90)
          <input type="number" inputMode="numeric" min={1} max={daysLeft !== null ? Math.max(1, daysLeft) : OWNER_CODE_LIMITS.maxDays} value={days}
            onChange={event => setDays(event.target.value)} />
        </label>
      </div>
      <label className={styles.codesField}>Note (only you see it)
        <input type="text" maxLength={OWNER_CODE_LIMITS.maxNote} placeholder="Gift for Indigo" autoComplete="off" value={note} onChange={event => setNote(event.target.value)} />
      </label>
      {formError && <p role="alert" className={styles.feedbackProblem}>{formError}</p>}
      <button type="submit" className={styles.gold} disabled={!item || !item.pickable} aria-disabled={making || undefined}>Make code</button>
      <p className={styles.codesToday}>{`${list.madeToday} of ${OWNER_CODE_LIMITS.perDay} made today`}</p>
      {made && <div role="status" className={styles.codesMade}>
        <div className={styles.codesMadeRow}>
          <span className={styles.codesCode}>{made.code}</span>
          <button type="button" className={styles.ghost} onClick={() => void copy()}>{made.copied === true ? 'Copied' : 'Copy'}</button>
        </div>
        <p>{made.copied === 'failed' ? 'Copy did not work here: select the code and copy it.' : 'Copy it now: it is shown only once.'}</p>
      </div>}
    </form>
    <section className={styles.codesList} aria-labelledby={field('yours')}>
      <div className={styles.codesHead}>
        <h3 id={field('yours')}>Your codes</h3>
        <span>newest first</span>
      </div>
      {failed && <p role="alert" className={styles.feedbackProblem}>{failed} <button type="button" onClick={() => void load()}>Try again</button></p>}
      {problem && !list.codes.some(code => code.id === problem.id) && <p role="alert" className={styles.feedbackProblem}>{problem.text}</p>}
      {list.codes.length === 0 ? <p className={styles.feedbackState}>No codes yet. The codes you make show up here.</p>
        : <ul aria-label="Your codes">
          {list.codes.map(code => {
            const state = codeState(code, now);
            const confirming = confirmId === code.id;
            const meta = [`${code.redemptions.toLocaleString('en-US')} of ${code.maxRedemptions.toLocaleString('en-US')} used`,
              `${code.expiresAtMs <= now ? 'ended' : 'ends'} ${shortDay(code.expiresAtMs)}`, code.note, ...(code.byScript ? ['made by script'] : [])].filter(Boolean);
            return <li key={code.id} id={`${ids}-code-${code.id}`} tabIndex={-1} className={styles.codesItem}>
              <div className={styles.codesTop}>
                <span className={styles.codesName}>{nameOf(code.sku)}</span>
                <span className={styles.codesState} data-state={state}>{STATE_TEXT[state]}</span>
              </div>
              <p className={styles.codesMeta}>{meta.join(' · ')}</p>
              {state === 'active' && !confirming && <button type="button" className={styles.ghost} data-code-cancel=""
                onClick={() => { setProblem(null); setConfirmId(code.id); }}>Cancel</button>}
              {state === 'active' && confirming && <div role="group" aria-label="Cancel this code" className={styles.codesConfirm}>
                <span>Cancel this code? Players can no longer redeem it.</span>
                <button type="button" className={styles.danger} aria-disabled={cancelling !== null || undefined} data-sound={cancelling !== null ? undefined : 'confirm'} onClick={() => void cancel(code)}>Cancel code</button>
                <button ref={keepButton} type="button" className={styles.ghost}
                  data-sound="cancel" onClick={() => { setConfirmId(null); focusAfter.current = { id: code.id, target: 'cancel' }; }}>Keep</button>
              </div>}
              {problem?.id === code.id && <p role="alert" className={styles.feedbackProblem}>{problem.text}</p>}
            </li>;
          })}
        </ul>}
    </section>
  </div>;
}
