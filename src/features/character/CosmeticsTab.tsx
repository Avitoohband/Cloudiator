'use client';

import { useId, useState } from 'react';
import type { OwnerState } from '@contracts/reads';
import { isSkinId } from '@domain/skins';
import { isSeasonBanner, isSeasonPet, type SeasonPass } from '@/lib/api/season-pass';
import { ItemIcon } from '../inventory/ItemPresentation';
import { AtlasIcon } from '../shops/ShopArt';
import type { ShopTab } from '../supporter/shop-tabs';
import { ActorPortrait } from './ActorPortrait';
import { lookCatalog, normalLook, sortLooks, type LookEntry, type LookKind } from './look-catalog';
import { useWearLook, type SendLooks } from './useWearLook';
import styles from './CosmeticsTab.module.css';

const KINDS: readonly { kind: LookKind; group: string; slot: string }[] = [
  { kind: 'banner', group: 'Banners', slot: 'Banner' }, { kind: 'pet', group: 'Pets', slot: 'Pet' }, { kind: 'skin', group: 'Skins', slot: 'Skin' }];
const SLOTS: readonly LookKind[] = ['skin', 'banner', 'pet'];
const NONE: ReadonlySet<string> = new Set();
type Filter = 'all' | LookKind;

/** A look's picture: a banner or pet icon, or the player's own gladiator in that skin. */
export function LookArt({ look, owner, size = 32 }: { look: Pick<LookEntry, 'key' | 'kind'>; owner: OwnerState; size?: number }) {
  if (look.kind === 'skin') return <ActorPortrait actor={{ gladiatorId: owner.gladiatorId, appearance: owner.appearance, equipmentSilhouettes: [],
    looks: { banner: null, pet: null, skin: isSkinId(look.key) ? look.key : null } }} previewScale={1} />;
  if (look.key === 'arena-banner') return <span className={styles.flag}>🚩</span>;
  if (look.key === 'supporter-banner' || look.key === 'camp-dog') return <ItemIcon catalogId={look.key} />;
  return isSeasonBanner(look.key) || isSeasonPet(look.key) ? <AtlasIcon frame={look.key} size={size} /> : null;
}

export function lookSourceLine(look: LookEntry, pass: SeasonPass | null): string {
  const source = look.source;
  return source.from === 'base' ? 'Always yours' : source.from === 'arena' ? 'Yours' : source.from === 'shop'
    ? look.owned ? 'From the Supporter shop' : 'Supporter shop' : `${pass?.season?.title ?? 'Season pass'} · day ${source.day}`;
}

/**
 * My gladiator › Worn equipment › Cosmetics (2.0.3, idea 189, approved mockup 2026-12-10): what is worn (Skin, Banner, Pet), then every
 * banner, pet and skin with Wear or Take off, or where to get it. Saves go through `set-looks`, so the server keeps ownership and the limits.
 */
export function CosmeticsTab({ owner, send, preview = false, pass = null, fresh = NONE, onSale = NONE, openShop, openPass, openShowoff }: {
  owner: OwnerState; send: SendLooks; preview?: boolean; pass?: SeasonPass | null; fresh?: ReadonlySet<string>; onSale?: ReadonlySet<string>;
  openShop(tab?: ShopTab): void; openPass?(): void; openShowoff?(): void;
}) {
  const wear = useWearLook({ owner, send, preview });
  const [filter, setFilter] = useState<Filter>('all');
  // The card the player last pressed Wear or Take off on: its outcome shows there, not far above the cards (final review).
  const [actedOn, setActedOn] = useState<string | null>(null);
  const heading = useId();
  const all = sortLooks([...lookCatalog(owner, pass, onSale), normalLook(owner)]);
  // The order is kept while the tab is open: a card never jumps from under the pointer or the focus after Wear, Take off or a refund.
  const [order] = useState(all.map(look => look.key));
  const at = (key: string) => { const index = order.indexOf(key); return index < 0 ? order.length + all.findIndex(look => look.key === key) : index; };
  const looks = [...all].sort((a, b) => at(a.key) - at(b.key));
  const title = pass?.season?.title ?? 'Season pass';
  const busy = wear.busy || undefined;
  // A press while a save is going changes nothing, so it must not move the outcome to its card either.
  const press = (look: LookEntry, run: (look: LookEntry) => Promise<unknown>) => () => { if (wear.busy) return; setActedOn(look.key); void run(look); };
  const outcome = wear.error || wear.notice;

  const action = (look: LookEntry) => {
    const { source, name } = look;
    if (look.worn) return look.key === 'normal' ? null : <button type="button" className={styles.quiet} aria-label={`Take off, ${name}`}
      aria-disabled={busy} onClick={press(look, wear.takeOff)}>Take off</button>;
    if (look.owned) return <button type="button" className={styles.primary} aria-label={`Wear, ${name}`} aria-disabled={busy}
      onClick={press(look, wear.wear)}>Wear</button>;
    if (source.from === 'shop') return <button type="button" aria-label={`${name}: see it in the Supporter shop`} onClick={() => openShop(source.tab)}>In the shop ›</button>;
    if (source.from !== 'pass') return null;
    if (source.state === 'later') return <span className={styles.lock}>Opens on day {source.day}</span>;
    if (!openPass) return <span className={styles.lock}>{title}</span>;
    return source.state === 'claim' ? <button type="button" aria-label={`Claim it, ${name}`} onClick={openPass}>Claim it ›</button>
      : <button type="button" aria-label={`${name}: in the ${title}`} onClick={openPass}>In the {title} ›</button>;
  };
  // Wear and Take off keep one button in one place, so the focus stays on it when the card turns over.
  const card = (look: LookEntry) => <div key={look.key} className={styles.card} data-look={look.key} data-worn={look.worn || undefined}
    data-off={!look.owned && !(look.source.from === 'pass' && look.source.state === 'claim') || undefined}>
    {fresh.has(look.key) && <span className={styles.new}>New</span>}
    <span className={styles.art} aria-hidden="true"><LookArt look={look} owner={owner} size={36} /></span>
    <strong>{look.name}</strong>
    <small>{lookSourceLine(look, pass)}</small>
    <div className={styles.action}>{look.worn && <span className={styles.wearing}><span aria-hidden="true">✓ </span>Wearing</span>}{action(look)}</div>
    {actedOn === look.key && outcome && <p className={wear.error ? styles.error : styles.notice} data-outcome="">{outcome}</p>}
  </div>;

  return <div className={styles.cosmetics} aria-busy={busy}>
    <h4 id={heading} className={styles.sr} tabIndex={-1} data-looks-heading="">Cosmetics</h4>
    <div className={styles.slots} role="list" aria-label="Wearing now">
      {SLOTS.map(kind => {
        const look = looks.find(entry => entry.kind === kind && entry.worn), label = KINDS.find(entry => entry.kind === kind)!.slot;
        return <div key={kind} role="listitem" className={styles.slot} data-worn-slot={kind}>
          <span className={styles.slotArt} aria-hidden="true">{look ? <LookArt look={look} owner={owner} size={32} /> : '—'}</span>
          <b>{label}</b><small>{look?.name ?? 'None'}</small>
        </div>;
      })}
    </div>
    <div className={styles.chips} role="group" aria-label="Show">
      <button type="button" aria-pressed={filter === 'all'} onClick={() => setFilter('all')}>All</button>
      {KINDS.map(entry => <button key={entry.kind} type="button" aria-pressed={filter === entry.kind} onClick={() => setFilter(entry.kind)}>{entry.group}</button>)}
    </div>
    {/* Always in the accessibility tree, so the outcome is read out; it is seen on the pressed card. */}
    <p className={styles.sr} role="status">{wear.error ? '' : wear.notice}</p>
    <p className={styles.sr} role="alert">{wear.error}</p>
    {KINDS.filter(entry => filter === 'all' || filter === entry.kind).map(entry => <section key={entry.kind} className={styles.group} aria-label={entry.group}>
      {filter === 'all' && <h5>{entry.group}</h5>}
      <div className={styles.grid}>{looks.filter(look => look.kind === entry.kind).map(card)}</div>
    </section>)}
    <p className={styles.foot}>Looks give no combat bonus.</p>
    {openShowoff && <button type="button" className={styles.showoff} onClick={openShowoff}>✦ Open my Showoff card</button>}
  </div>;
}
