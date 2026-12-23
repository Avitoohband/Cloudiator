import type { CSSProperties } from 'react';
import atlas from '../../../public/assets/ui/icons.json';
import pets from '../../../public/assets/actors/pets.json';
import manifest from '../../../public/assets/manifest.json';
import { petLoop, type PetAction, type PetManifest } from '../../game/pet-art';
import { useAtlases } from '../character/use-atlases';
import { itemAtlas } from '../inventory/item-presentation';
import type { ShopCurrency } from './shop-offers';
import styles from './ShopPanel.module.css';

/** The atlas coin (gold) or laurel (renown) beside a price. */
export function CurrencyIcon({ currency, size = 12 }: { currency: ShopCurrency; size?: number }) {
  return <AtlasIcon frame={currency} size={size} data={{ 'data-currency-icon': currency }} />;
}

/** One frame of the UI icon atlas, `size` px wide, decorative (Buy back's empty state shows the bag, patch 1.9). */
export function AtlasIcon({ frame: name, size = 12, data, className }: { frame: keyof typeof atlas.frames; size?: number; data?: Record<string, string>; className?: string }) {
  const frame = atlas.frames[name].frame, scale = size / frame.w;
  return <span aria-hidden="true" {...data} className={className ? `${styles.coin} ${className}` : styles.coin} style={{
    width: size,
    height: frame.h * scale,
    backgroundImage: `url(${itemAtlas.url})`,
    backgroundPosition: `${-frame.x * scale}px ${-frame.y * scale}px`,
    backgroundSize: `${itemAtlas.width * scale}px ${itemAtlas.height * scale}px`,
  }} />;
}

const petsAtlas: Record<string, { frame: { x: number; y: number; w: number; h: number } }> = pets.frames;
const PET_ART = manifest as unknown as PetManifest;
const sheets = manifest.atlases as Record<string, { image: string; width: number; height: number }>;
const OWL_ATLAS = ['owl'] as const, NO_ATLAS = [] as const;
/** A pet's loop facing south-east (frames and each frame's time), in its own colors or a coat; null for an unknown pet. */
export const petLoopFor = (pet: string, coat: string | null, action: PetAction) => petLoop(PET_ART, pet, coat, action, 'se');

/**
 * One frame of a pet as the camp draws it, facing south-east, in its own colors or a coat, `scale` times its 64 px (2.0.7: from the atlas
 * the pet's record names; the owl's own atlas loads on first use, its box drawn empty until then). Decorative; nothing for an unknown pet.
 */
export function PetSprite({ pet, coat = null, action = 'idle', frame = 0, scale = 2, className, data }: {
  pet: string; coat?: string | null; action?: PetAction; frame?: number; scale?: number; className?: string; data?: Record<string, string>;
}) {
  const loop = petLoop(PET_ART, pet, coat, action, 'se');
  const loaded = useAtlases(loop?.atlas === 'owl' ? OWL_ATLAS : NO_ATLAS);
  if (!loop) return null;
  const name = loop.frames[frame % loop.frames.length];
  const rect = loop.atlas === 'pets' ? petsAtlas[name]?.frame : loaded.get(loop.atlas)?.frames[name]?.frame;
  const sheet = sheets[loop.atlas];
  return <span aria-hidden="true" data-pet-art={pet} data-pet-atlas={loop.atlas} data-pet-coat={coat ?? undefined} data-pet-frame={name} {...data}
    className={className ?? styles.petArt} style={{
      width: (rect?.w ?? 64) * scale, height: (rect?.h ?? 64) * scale, ...(rect && sheet ? {
        backgroundImage: `url(/assets/${sheet.image})`,
        backgroundPosition: `${-rect.x * scale}px ${-rect.y * scale}px`,
        backgroundSize: `${sheet.width * scale}px ${sheet.height * scale}px`,
      } : {}),
    }} />;
}

/**
 * A whole pet as the camp draws it: the first frame of its idle loop facing south-east, at `scale` (Patch 2.0.2 polish: the shop's pet
 * cards and the Winter pass offer, 128 px as the approved mockup; 2.0.7: in a coat, and the owl from its own atlas).
 */
export function PetArt({ pet, coat = null, scale = 2 }: { pet: string; coat?: string | null; scale?: number }) {
  return <PetSprite pet={pet} coat={coat} scale={scale} />;
}

/**
 * Whether the UI icon atlas has a frame by this name. Every league has its badge since 2.0 (Platinum and Diamond were added with Task 16's art);
 * a frame a later league adds before its art lands is still guarded here.
 */
export function hasAtlasFrame(name: string): name is keyof typeof atlas.frames {
  return Object.hasOwn(atlas.frames, name);
}

/** The Arena banner's picture. The icon atlas has no banner frame, so it is drawn in CSS (no new art file). */
export function BannerArt({ size = 32 }: { size?: number }) {
  return <span aria-hidden="true" data-item-icon="banner" className={styles.bannerArt} style={{ '--banner-size': `${size}px` } as CSSProperties} />;
}
