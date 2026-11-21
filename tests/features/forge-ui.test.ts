import { expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { ItemInstance, OwnerState } from '@contracts/reads';
import { CATALOG_V1 } from '@domain/catalog-v1';
import { RULES_V2 } from '@domain/rules-v2';
import { ForgePanel } from '../../src/features/forge/ForgePanel';
import { forgeDone, salvageDone, salvageButton, salvageLine, salvageBody, spendableSalvage, forgeRefusal } from '../../src/features/forge/forge-text';
import { ACTION_LIMIT_TEXT } from '../../src/lib/api/command-attempt';
import { itemFixture, ownerFixture } from '../fixtures/domain';

const rules = { ...RULES_V2, version: 'v3', forge: { damagePerUpgrade: { 1: 1, 5: 2, 10: 3 } } };
function owner(catalogId: string, have: number, upgrade?: number): OwnerState {
  const weapon = { ...itemFixture(CATALOG_V1.items[catalogId]), ...(upgrade ? { upgrade } : {}) };
  const salvage: ItemInstance = { ...itemFixture(CATALOG_V1.items['sword:1:common']), catalogId: 'salvage', id: 'salvage', quantity: have };
  return { ...structuredClone(ownerFixture), inventory: [weapon, ...(have ? [salvage] : [])] };
}
const render = (state: OwnerState) => renderToStaticMarkup(createElement(ForgePanel, { owner: state, rules, busy: false, preview: false, outcome: null, upgrade() {}, goToInventory() {} })).replaceAll('<!-- -->', '');

it('draws an uncommon Sword +1 with 7 salvage: 7.9 → 8.9, 4 salvage, 3 left (forge)', () => {
  const state = owner('sword:1:uncommon', 7, 1); state.inventory[0].stats.damage = 6.9;
  const card = render(state);
  for (const text of ['Salvage 7', 'The Weaponsmith runs the forge.', 'Upgrade a weapon with salvage. Each upgrade adds damage, up to +3.', '1 weapon · upgrades stay with the weapon', 'Sword +1', 'Level 1 · uncommon · Tradable', '7.9 → 8.9', '▲ 1', '1.00 s', '+1 → +2', '4 salvage · you have 7', 'Upgrade to +2', '3 salvage left after this.', 'An upgrade stays with the weapon when you wear, sell or list it. A worn weapon fights with it from your next fight.']) expect(card.replace(/<[^>]+>/g, '')).toContain(text);
});
it('draws a rare Spear +0 with 1 salvage as short (forge)', () => {
  const card = render(owner('spear:1:rare', 1));
  // The approved mockup names an unupgraded weapon plainly ("Spear"), as every other card does; only an upgrade adds "+n".
  expect(card).toContain('<h3>Spear</h3>'); expect(card).not.toContain('Spear +0');
  for (const text of ['You need 2 salvage and have 1.', 'Salvage unused gear in your Inventory.', 'Go to Inventory ›']) expect(card).toContain(text);
  expect(card).toMatch(/<button[^>]*disabled=""[^>]*>Upgrade to \+1<\/button>/);
});
it('draws a level 5 Sword +3 as fully upgraded (forge)', () => {
  const card = render(owner('sword:5:common', 7, 3));
  for (const text of ['Sword +3', '+3 of 3', 'Fully upgraded. +3 is the most a weapon gets for now.', 'Higher upgrades come later, with forge materials such as copper and iron.']) expect(card).toContain(text);
  expect(card).not.toContain('Upgrade to +4');
});
it('says the upgrade outcome and the salvage outcome (forge, salvage)', () => {
  expect(forgeDone('Sword', 2, 7.9, 8.9, 3)).toBe('Upgraded to Sword +2: Damage 7.9 → 8.9. 3 salvage left.');
  expect(salvageDone('Bow', 2, 9)).toBe('Salvaged the Bow: +2 salvage. You have 9 salvage.');
  expect(salvageButton(2)).toBe('Salvage for 2');
  expect(salvageLine(2)).toBe('Salvage gives 2 salvage for the forge, account-bound gear too.');
  expect(salvageBody('Bow', 2, 5)).toBe('You get 2 salvage (level 5). The Bow is gone for good: salvage cannot be undone or bought back.');
  expect(salvageBody('Bow', 2, 5, 0)).toBe('You get 2 salvage (level 5). The Bow is gone for good: salvage cannot be undone or bought back.');
  expect(salvageBody('Sword', 8, 1, 6)).toBe('You get 8 salvage: 2 for level 1 and 6 back from its upgrades. The Sword is gone for good: salvage cannot be undone or bought back.');
});
it('allows worn and bound weapons but disables listed and reserved weapons; skips held salvage (forge)', () => {
  const state = owner('bow:5:renown', 7, 1), weapon = state.inventory[0];
  state.currentBuild.equipment.weapon = weapon.id; weapon.reservation = { kind: 'equipment', referenceId: state.gladiatorId };
  expect(render(state)).not.toMatch(/<button[^>]*disabled=""[^>]*>Upgrade to/);
  // A tile's mark is the Inventory's short word; the full status is in its name.
  expect(render(state)).toMatch(/aria-label="Bow \+1, level 5 common, Account-bound, Wearing"/);
  expect(render(state)).toMatch(/data-mark="worn"[^>]*>Worn</);
  weapon.reservation = { kind: 'listing', referenceId: 'offer' };
  state.currentBuild.equipment.weapon = null;
  expect(render(state)).toContain('Listed for sale');
  expect(render(state)).toMatch(/aria-label="Bow \+1, level 5 common, Account-bound, Listed for sale"/);
  expect(render(state)).toMatch(/data-mark="listed"[^>]*>Listed</);
  expect(render(state)).toMatch(/<button[^>]*disabled=""[^>]*>Upgrade to/);
  const spare = { ...state.inventory[1], id: 'held', quantity: 99, reservation: { kind: 'listing' as const, referenceId: 'offer' } };
  const pending = { ...state.inventory[1], id: 'pending', quantity: 15 };
  state.inventory.push(spare, pending);
  state.pendingBuild = { build: state.currentBuild, effectiveSlotIndex: 1, reservedMoney: 0, reservedItemIds: [pending.id], operationId: 'test' };
  expect(spendableSalvage(state)).toBe(7);
  expect(forgeRefusal('action-limit')).toBe(ACTION_LIMIT_TEXT);
  expect(forgeRefusal('insufficient-funds')).toBeNull();
});
