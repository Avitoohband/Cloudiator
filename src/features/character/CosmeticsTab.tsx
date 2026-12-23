'use client';

import { useId, useState } from 'react';
import type { OwnerState, WornExtras } from '@contracts/reads';
import { isDyeId, DYE_NAMES } from '@domain/dyes';
import { isSkinId } from '@domain/skins';
import { isWeaponSkinId, WEAPON_SKINS, type WeaponKind } from '@domain/weapon-skins';
import { equippedWeapon } from '@/game/actors';
import { activeExtras } from '@/game/dye-looks';
import { gearRecord } from '@/game/gear-looks';
import { isSeasonBanner, isSeasonPet, type SeasonPass } from '@/lib/api/season-pass';
import { ItemIcon } from '../inventory/ItemPresentation';
import { AtlasIcon, hasAtlasFrame } from '../shops/ShopArt';
import type { ShopTab } from '../supporter/shop-tabs';
import { ActorPortrait } from './ActorPortrait';
import { lookCatalog, normalLook, sortLooks, type LookEntry, type LookKind, type LooksChoice } from './look-catalog';
import { DyeStock } from './DyeStock';
import { runningColors, type SendDye } from './dye-stock';
import { looksFor } from './looks';
import { PetEditor, type SendPet } from './PetEditor';
import type { PetWordsMemory } from './pet-editor';
import { useDyeClock } from './useDyeClock';
import { useWearLook, type SendLooks } from './useWearLook';
import styles from './CosmeticsTab.module.css';

/** The kind of the weapon in hand ('sword', 'axe', 'spear', 'bow'), or null when none is held or the kind is unknown. */
function heldWeaponKind(owner: OwnerState): string | null {
  const id = owner.currentBuild.equipment.weapon;
  if (!id) return null;
  const catalogId = owner.inventory.find(item => item.id === id)?.catalogId ?? id;
  return gearRecord(catalogId)?.kind ?? equippedWeapon([catalogId]) ?? null;
}

const WEAPON_PHRASE: Record<WeaponKind, string> = { sword: 'a sword', axe: 'an axe', spear: 'a spear', bow: 'a bow' };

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
  // 2.0.7: the cats and the owl by their icons, as the season rewards.
  return isSeasonBanner(look.key) || isSeasonPet(look.key) || (look.kind === 'pet' && hasAtlasFrame(look.key))
    ? <AtlasIcon frame={look.key as Parameters<typeof AtlasIcon>[0]['frame']} size={size} /> : null;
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
export function CosmeticsTab({ owner, send, sendDye, sendPet, petWords = null, refresh, preview = false, pass = null, fresh = NONE, onSale = NONE, openShop, openPass,
  openShowoff, initialFilter = 'all' }: {
  owner: OwnerState; send: SendLooks; sendDye?: SendDye;
  /** 2.0.7: sends the Pets screen's `set-looks` and `set-pet` as they are (it refreshes once after them); without it, the Pets chip lists the pets. */
  sendPet?: SendPet; petWords?: PetWordsMemory | null;
  refresh?(): Promise<void>; preview?: boolean; pass?: SeasonPass | null; fresh?: ReadonlySet<string>; onSale?: ReadonlySet<string>;
  openShop(tab?: ShopTab): void; openPass?(): void; openShowoff?(): void; initialFilter?: Filter;
}) {
  const wear = useWearLook({ owner, send, preview });
  const [filter, setFilter] = useState<Filter>(initialFilter);
  // 2.0.7: the Pets chip opens the pet's own screen (name, lines, coat, trips) with all six pets.
  const petScreen = filter === 'pet';
  const petSend: SendPet = sendPet ?? (command => command.kind === 'set-looks' ? send(command) : Promise.resolve({ ok: false as const, code: 'unavailable' as const }));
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
  // 2.0.4: the weapon, armor and shield lines. A dye is on offer only while its color runs; the clock drops it at its end.
  const stock = owner.looks?.dyes, mine = looksFor(owner);
  const nowMs = useDyeClock([owner.looks, ...Object.entries(stock?.running ?? {}).map(([color, endsAtMs]) => ({ armorDye: { color, endsAtMs } }) as WornExtras)]);
  const running = runningColors(stock, nowMs), active = activeExtras(owner.looks, nowMs);
  const fullBody = mine.skin !== null, held = heldWeaponKind(owner);
  const line = (key: string, choice: LooksChoice, done: string) => { if (wear.busy) return; setActedOn(key); void wear.choose(choice, done); };
  const lineOutcome = (key: string) => actedOn === key && outcome ? <p className={wear.error ? styles.error : styles.notice} data-outcome="">{outcome}</p> : null;
  const dyeSelect = (key: 'armorDye' | 'weaponDye', label: string, value: string | null) => <label className={styles.lineRow}>
    <span>{label}</span>
    <select value={value ?? ''} aria-label={label} aria-disabled={busy} onChange={event => {
      const color = event.target.value, next = isDyeId(color) ? color : null;
      line(`line:${key}`, { [key]: next }, `${label} is ${next ? 'on' : 'off'}.`);
    }}>
      <option value="">None</option>
      {running.map(color => <option key={color} value={color}>{DYE_NAMES[color]}</option>)}
    </select></label>;
  const eyeToggle = (key: 'showWeapon' | 'showShield', label: string, on: boolean) => <label className={styles.lineRow}>
    <input type="checkbox" checked={on} aria-label={label} aria-disabled={busy} onChange={event => line(`line:${key}`, { [key]: event.target.checked }, `${label} is ${event.target.checked ? 'on' : 'off'}.`)} />
    <span>{label}</span></label>;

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
    {petScreen ? <PetEditor owner={owner} send={petSend} refresh={refresh ?? (async () => {})} openShop={openShop} openPass={openPass} preview={preview}
      pass={pass} petWords={petWords} />
      : KINDS.filter(entry => filter === 'all' || filter === entry.kind).map(entry => <section key={entry.kind} className={styles.group} aria-label={entry.group}>
        {filter === 'all' && <h5>{entry.group}</h5>}
        <div className={styles.grid}>{looks.filter(look => look.kind === entry.kind).map(card)}</div>
      </section>)}
    <section className={styles.group} aria-label="Weapon, armor and shield" data-lines="">
      <h5>Weapon, armor and shield</h5>
      <div className={styles.lines}>
        <div className={styles.line} data-line="weapon"><b>Weapon</b>
          <label className={styles.lineRow}><span>Weapon skin</span>
            <select value={mine.weaponSkin ?? ''} aria-label="Weapon skin" aria-disabled={busy} onChange={event => {
              const id = event.target.value, next = isWeaponSkinId(id) ? id : null;
              line('line:weaponSkin', { weaponSkin: next }, `Weapon skin is ${next ? 'on' : 'off'}.`);
            }}>
              <option value="">None</option>
              {mine.weaponSkins.map(id => <option key={id} value={id}>{WEAPON_SKINS[id].name} ({WEAPON_SKINS[id].kind})</option>)}
            </select></label>
          {mine.weaponSkin && held && held !== WEAPON_SKINS[mine.weaponSkin].kind && <p className={styles.foot}>Shows when you hold {WEAPON_PHRASE[WEAPON_SKINS[mine.weaponSkin].kind]}.</p>}
          {lineOutcome('line:weaponSkin')}
          {dyeSelect('weaponDye', 'Weapon dye', active.weaponDye)}{lineOutcome('line:weaponDye')}
          {fullBody && eyeToggle('showWeapon', 'Show weapon', active.showWeapon)}{lineOutcome('line:showWeapon')}
        </div>
        <div className={styles.line} data-line="armor"><b>Armor</b>{dyeSelect('armorDye', 'Armor dye', active.armorDye)}{lineOutcome('line:armorDye')}</div>
        {fullBody && <div className={styles.line} data-line="shield"><b>Shield</b>{eyeToggle('showShield', 'Show shield', active.showShield)}{lineOutcome('line:showShield')}</div>}
      </div>
    </section>
    <DyeStock stock={stock} nowMs={nowMs} sendDye={sendDye} preview={preview} refresh={refresh ?? (async () => {})} openDyes={() => openShop('dyes')} />
    <p className={styles.foot}>Looks give no combat bonus.</p>
    {openShowoff && <button type="button" className={styles.showoff} onClick={openShowoff}>✦ Open my Showoff card</button>}
  </div>;
}
