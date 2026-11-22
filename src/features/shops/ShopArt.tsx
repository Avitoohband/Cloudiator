import type { CSSProperties } from 'react';
import atlas from '../../../public/assets/ui/icons.json';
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
