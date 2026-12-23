'use client';

// 2.0.4 part 3 (design Decision 3, panel 2): My gladiator's Cosmetics section, after Worn equipment. It is the 2.0.3 Cosmetics tab (idea 189)
// that Worn equipment held beside Gear: the worn banner, pet and skin, the looks to wear, the season pass's rewards and the dyes, with the
// looks commands (`saveLooks`, which refreshes the owner's equipped Looks and the public camp at once) and the dye commands. Its New marks are
// the panel's (`useNewLooks` in `OwnerSections`, which also gives the section's tab its dot), so both say the same.
import type { OwnerState } from '@contracts/reads';
import { petWordsFor } from '@/lib/api/pets';
import type { SeasonPass } from '@/lib/api/season-pass';
import type { GameGateway } from '../../lib/api/gateway';
import type { ShopTab } from '../supporter/shop-tabs';
import { CosmeticsTab } from './CosmeticsTab';
import { saveLooks } from './looks';

export function CosmeticsSection({ owner, gateway, refresh, preview, pass, looksOnSale, openShop, openPass, openShowoff, refreshLooks, fresh }: {
  owner: OwnerState;
  /** The live gateway: looks and dye commands always go online. */
  gateway: GameGateway;
  refresh(): Promise<void>;
  /** The fixture preview: the looks show, and their commands are unavailable. */
  preview: boolean;
  /** The season pass (its rewards still to claim); null while unknown. */
  pass?: SeasonPass | null;
  /** The SKUs of the event skins Featured sells now; other unowned event skins are not listed. */
  looksOnSale?: ReadonlySet<string>;
  openShop(tab?: ShopTab): void;
  openPass?(): void;
  openShowoff?(): void;
  /** Refreshes the owner's equipped Looks and the public camp at once after a save; without it, the owner. */
  refreshLooks?(): Promise<void>;
  /** The owned looks that are New (`useNewLooks`). */
  fresh: ReadonlySet<string>;
}) {
  const after = refreshLooks ?? refresh;
  return <div role="region" aria-label="Cosmetics" data-cosmetics-section="">
    <CosmeticsTab owner={owner} preview={preview} pass={pass ?? null} onSale={looksOnSale} fresh={fresh} openShop={openShop} openPass={openPass} openShowoff={openShowoff}
      send={command => saveLooks(command, next => gateway.command(next), after)} sendDye={command => gateway.command(command)} refresh={after}
      sendPet={command => gateway.command(command)} petWords={petWordsFor(gateway)} />
  </div>;
}
