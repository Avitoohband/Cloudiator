'use client';

// 2.0.4 "Try this look": a preview-only fitting room for weapon skins and dyes. Every skin and color can be tried, owned or not.
// It draws the player's own gladiator and never sends anything or changes what is worn; closing returns to the shop page.
import { useMemo, useReducer } from 'react';
import type { OwnerState } from '@contracts/reads';
import { DYE_IDS, DYE_NAMES, type DyeId } from '@domain/dyes';
import { WEAPON_KINDS, WEAPON_SKINS, type WeaponKind, type WeaponSkinId } from '@domain/weapon-skins';
import rawManifest from '../../../public/assets/manifest.json';
import { ActorPortrait } from '../character/ActorPortrait';
import { atlasImage } from '../character/look-atlas';
import { useAtlases } from '../character/use-atlases';
import { AtlasIcon, hasAtlasFrame } from '../shops/ShopArt';
import { SupporterDialog } from './SupporterDialog';
import { expeditionBackdrop, fittingLook, fittingReducer, fittingShown, initialFitting, type FittingBackdrop, type FittingTarget } from './fitting-room';
import styles from './supporter.module.css';

const ROOM = rawManifest.fittingRoom;
/** The scene is 168 x 128 art pixels at twice the size; the expedition's 320-wide scene is cropped from x=76. */
const SCALE = 2, SCENE_W = 168, SCENE_H = 128, CROP_X = 76, FEET = { x: 84, y: 109 }, FRAME_FEET_Y = 58;
const KIND_NAMES: Record<WeaponKind, string> = { sword: 'Sword', axe: 'Axe', spear: 'Spear', bow: 'Bow' };
const BACKDROPS: { id: FittingBackdrop; label: string }[] = [{ id: 'hall', label: 'Hall' }, { id: 'camp', label: 'Camp' }, { id: 'expedition', label: 'Expedition' }];
const ATLASES = ['closeups'] as const;

function Backdrop({ frame, crop }: { frame: string; crop: boolean }) {
  const table = useAtlases(ATLASES).get('closeups');
  const rect = table?.frames[frame]?.frame;
  if (!table || !rect) return null;
  const x = rect.x + (crop ? CROP_X : 0);
  return <div className={styles.fittingScene} data-backdrop={frame} style={{ width: SCENE_W * SCALE, height: SCENE_H * SCALE, backgroundImage: `url(${atlasImage('closeups')})`,
    backgroundSize: `${table.meta.size.w * SCALE}px ${table.meta.size.h * SCALE}px`, backgroundPosition: `${-x * SCALE}px ${-rect.y * SCALE}px` }} />;
}

/** Kept mounted while closed (as the shop's other dialogs): closing hands focus back to the button that opened it, or to `focusFallbackId`. */
export function FittingRoom({ owner, target, open, focusFallbackId, onClose }: { owner: OwnerState; target: FittingTarget; open: boolean; focusFallbackId?: string; onClose(): void }) {
  const [state, dispatch] = useReducer(fittingReducer, undefined, () => initialFitting(owner, target));
  const start = useMemo(() => initialFitting(owner, target), [owner, target]);
  const look = useMemo(() => fittingLook(owner, state), [owner, state]);
  const frame = state.backdrop === 'expedition' ? expeditionBackdrop(owner.progression.level, ROOM.expedition.byLevel)
    : ROOM[state.backdrop];
  // Show original draws the worn look, so the buttons show it too (what is drawn is what is pressed).
  const shown = useMemo(() => fittingShown(owner, state), [owner, state]);
  const skins = (Object.keys(WEAPON_SKINS) as WeaponSkinId[]).filter(id => WEAPON_SKINS[id].kind === shown.weaponKind);
  const dyes = (label: string, current: DyeId | null, type: 'armor-dye' | 'weapon-dye') => <fieldset className={styles.fittingGroup}>
    <legend>{label}</legend>
    <div className={styles.fittingChoices}>
      <button type="button" aria-pressed={current === null} onClick={() => dispatch({ type, color: null })}>No dye</button>
      {DYE_IDS.map(id => <button key={id} type="button" aria-pressed={current === id} aria-label={`${label}: ${DYE_NAMES[id]}`} title={DYE_NAMES[id]}
        onClick={() => dispatch({ type, color: id })}>{hasAtlasFrame(`dye-${id}`) ? <AtlasIcon frame={`dye-${id}`} size={24} /> : DYE_NAMES[id]}</button>)}
    </div>
  </fieldset>;
  return <SupporterDialog open={open} title="Try this look" closeLabel="Close" focusFallbackId={focusFallbackId} onClose={onClose}>
    <p className={styles.fittingNote}>Nothing is worn or bought. This only shows how it would look.</p>
    <div className={styles.fittingStage} aria-hidden="true">
      <div className={styles.fittingFrame} style={{ width: SCENE_W * SCALE, height: SCENE_H * SCALE }} data-original={state.original || undefined}>
        <Backdrop frame={frame} crop={state.backdrop === 'expedition'} />
        <div className={styles.fittingFigure} style={{ left: (FEET.x - 32) * SCALE, top: (FEET.y - FRAME_FEET_Y) * SCALE }}>
          <ActorPortrait actor={{ gladiatorId: owner.gladiatorId, appearance: owner.appearance, equipmentSilhouettes: look.silhouettes as never }}
            previewScale={SCALE} extras={look.extras} />
        </div>
      </div>
    </div>
    <div className={styles.fittingRow} role="group" aria-label="Scene">
      {BACKDROPS.map(({ id, label }) => <button key={id} type="button" aria-pressed={state.backdrop === id} onClick={() => dispatch({ type: 'backdrop', backdrop: id })}>{label}</button>)}
    </div>
    <fieldset className={styles.fittingGroup}>
      <legend>Weapon</legend>
      <div className={styles.fittingChoices}>
        {WEAPON_KINDS.map(kind => <button key={kind} type="button" aria-pressed={shown.weaponKind === kind} onClick={() => dispatch({ type: 'kind', kind })}>{KIND_NAMES[kind]}</button>)}
      </div>
      <div className={styles.fittingChoices}>
        <button type="button" aria-pressed={shown.weaponSkin === null} onClick={() => dispatch({ type: 'skin', id: null })}>Plain {KIND_NAMES[shown.weaponKind].toLowerCase()}</button>
        {skins.map(id => <button key={id} type="button" aria-pressed={shown.weaponSkin === id} onClick={() => dispatch({ type: 'skin', id })}>{WEAPON_SKINS[id].name}</button>)}
      </div>
    </fieldset>
    {dyes('Armor dye', shown.armorDye, 'armor-dye')}
    {dyes('Weapon dye', shown.weaponDye, 'weapon-dye')}
    <div className={styles.fittingRow}>
      <button type="button" aria-pressed={state.original} onClick={() => dispatch({ type: 'original', on: !state.original })}>Show original</button>
      <button type="button" onClick={() => dispatch({ type: 'reset', to: start })}>Reset</button>
    </div>
  </SupporterDialog>;
}
