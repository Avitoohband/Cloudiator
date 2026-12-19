// 2.0.4 part 3 (Decision 1, "Header"): the figures in a menu window's header. Every menu shows the owner's gold and renown; the
// Schedule shows the level and the stamina instead, which its plans use. A visitor (no owner) sees none.
import type { OwnerState } from '@contracts/reads';
import type { MenuId } from './menus';

export type HeaderFact = { label: string; value: string };

const count = (value: number) => value.toLocaleString('en-US');

export function headerFacts(menu: MenuId, owner: Pick<OwnerState, 'wallets' | 'progression' | 'stamina'> | null): HeaderFact[] {
  if (!owner) return [];
  if (menu === 'schedule') {
    return [{ label: 'Level', value: count(owner.progression.level) },
      { label: 'Stamina', value: `${count(owner.stamina.current)} / ${count(owner.stamina.maximum)}` }];
  }
  return [{ label: 'Gold', value: count(owner.wallets.money) }, { label: 'Renown', value: count(owner.wallets.renown) }];
}
