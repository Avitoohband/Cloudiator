'use client';

import { dyeStockRows, useDyeUse, type SendDye } from './dye-stock';
import { AtlasIcon, hasAtlasFrame } from '../shops/ShopArt';
import type { DyeStock as Stock } from '@contracts/reads';
import styles from './CosmeticsTab.module.css';

/** My gladiator › Cosmetics › Dye stock (2.0.4): each color with its unused count and days left, and Use; an empty stock links to the shop's Dyes tab. */
export function DyeStock({ stock, nowMs, sendDye, refresh, openDyes, preview = false }: {
  stock: Stock | undefined; nowMs: number; sendDye?: SendDye; refresh(): Promise<void>; openDyes(): void; preview?: boolean;
}) {
  const rows = dyeStockRows(stock, nowMs);
  const dye = useDyeUse({ preview, send: sendDye ?? (async () => ({ ok: false as const, code: 'unavailable' as const })), refresh });
  return <section className={styles.group} aria-label="Dye stock">
    <h5>Dye stock</h5>
    {rows.length === 0 ? <p className={styles.foot}>No dyes yet. Buy one in the Supporter shop. <button type="button" className={styles.link} onClick={openDyes}>Open the Dyes tab ›</button></p>
      : <ul className={styles.dyes}>{rows.map(row => <li key={row.color} data-dye={row.color}>
        <span className={styles.swatch} aria-hidden="true">{hasAtlasFrame(`dye-${row.color}`) && <AtlasIcon frame={`dye-${row.color}`} size={28} />}</span>
        <strong>{row.name}</strong>
        <small>{row.unused} unused{row.left ? ` · ${row.left}` : ''}</small>
        {(sendDye || preview) && row.unused > 0 && <button type="button" aria-label={`Use, ${row.name}`} aria-disabled={dye.pending !== null || undefined}
          onClick={() => void dye.use(row.color)}>Use</button>}
      </li>)}</ul>}
    {dye.error && <p className={styles.error} role="alert">{dye.error}</p>}
  </section>;
}
