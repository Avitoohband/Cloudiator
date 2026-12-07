import { expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { ItemInstance, OwnerState } from '@contracts/reads';
import { CATALOG_V1 } from '@domain/catalog-v1';
import { RULES_V2 } from '@domain/rules-v2';
import { ForgePanel } from '../../src/features/forge/ForgePanel';
import { forgeDone, salvageDone, salvageButton, salvageLine, salvageBody, spendableSalvage, forgeRefusal, salvageTileButton, salvageHeading, salvageSeveralBody,
  salvageProgress, salvageSeveralDone, salvagedPart, salvageRunRefusal, salvageRunUnknown } from '../../src/features/forge/forge-text';
import { InventoryPanel } from '../../src/features/inventory/InventoryPanel';
import { createDisplayClock } from '../../src/game/display-clock';
import type { GameGateway } from '../../src/lib/api/gateway';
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

// Salvage several pieces of one tile (Avi, 2026-12-07: "for item salvage, add an option to do for multiply, like selling").
it('words a salvage of several pieces as the multi-sale words a sale (salvage several)', () => {
  expect(salvageTileButton('Light boots', 1, 1)).toBe('Salvage Light boots · 1 salvage');
  expect(salvageTileButton('Sword', 3, 2)).toBe('Salvage 3 × Sword · 6 salvage');
  expect(salvageHeading('Bow')).toBe('Salvage the Bow?');
  expect(salvageHeading('Bow', 3)).toBe('Salvage 3 × Bow?');
  expect(salvageSeveralBody(3, 2, 5)).toBe('You get 6 salvage (level 5, 2 each). They are gone for good: salvage cannot be undone or bought back.');
  expect(salvageSeveralBody(2, 8, 1, 6)).toBe('You get 16 salvage: 4 for level 1 and 12 back from their upgrades. They are gone for good: salvage cannot be undone or bought back.');
  expect(salvageProgress('Sword', 1, 3)).toBe('Salvaging Sword: 1 of 3 salvaged');
  expect(salvageSeveralDone('Sword', 3, 6, 13)).toBe('Salvaged 3 × Sword: +6 salvage. You have 13 salvage.');
  expect(salvagedPart(0, 3, 'Sword', 0)).toBe('');
  expect(salvagedPart(1, 3, 'Sword', 2)).toBe('Salvaged 1 of 3 Sword: +2 salvage. ');
  expect(salvageRunRefusal('Salvaged 1 of 3 Sword: +2 salvage. ', 2, 'conflict'))
    .toBe('Salvaged 1 of 3 Sword: +2 salvage. Salvaging piece 2 was refused: your inventory changed. Review the updated items and salvage the rest again.');
  expect(salvageRunRefusal('', 1, 'inventory-full')).toBe('Nothing was salvaged. Salvaging piece 1 was refused: your bag is full. Review the updated items and salvage the rest again.');
  expect(salvageRunRefusal('', 1, 'action-limit')).toBe(`Nothing was salvaged. ${ACTION_LIMIT_TEXT}`);
  expect(salvageRunRefusal('Salvaged 2 of 5 Sword: +4 salvage. ', 3, 'action-limit')).toBe(`Salvaged 2 of 5 Sword: +4 salvage. ${ACTION_LIMIT_TEXT}`);
  expect(salvageRunUnknown('', 1)).toBe('The result of salvaging piece 1 is unknown; check your salvage. Review the updated items and salvage the rest again.');
  expect(salvageRunUnknown('Salvaged 1 of 3 Sword: +2 salvage. ', 2))
    .toBe('Salvaged 1 of 3 Sword: +2 salvage. The result of salvaging piece 2 is unknown; check your salvage. Review the updated items and salvage the rest again.');
});

const clock = createDisplayClock(); clock.freeze(Date.UTC(2026, 11, 7, 6));
const bag = (...ids: string[]) => ids.map((id, at) => ({ ...itemFixture(CATALOG_V1.items[id]), id: `${id}-${at}` }));
const card = (inventory: ItemInstance[]) => renderToStaticMarkup(createElement(InventoryPanel, { owner: { ...structuredClone(ownerFixture), inventory }, gateway: {} as GameGateway, refresh: async () => {}, clock }))
  .replaceAll('<!-- -->', '');
// Avi on the first screenshots (2026-12-07): "the quantity should be both for the sell and salvage, no need to separate the quantity box".
it('gives a stack one Sell or salvage box: one quantity, "of N" and Max shared by its Sell and Salvage buttons (salvage several)', () => {
  const html = card(bag('light-boots:1:common', 'light-boots:1:common', 'light-boots:1:common'));
  expect(html).toContain('<h4>Sell or salvage</h4>');
  expect(html).not.toContain('Sell to the NPC');
  expect(html).not.toContain('Salvage for the forge');
  const itemCard = html.slice(html.indexOf('data-testid="item-'), html.indexOf('</article>'));
  expect(itemCard.match(/<input type="number"/g)).toHaveLength(1);
  expect(html).toContain('<input type="number" min="1" max="3" step="1" aria-label="Quantity of Light boots to sell or salvage" value="1"/>');
  expect(itemCard.match(/>of 3</g)).toHaveLength(1);
  expect(itemCard.match(/>Max<\/button>/g)).toHaveLength(1);
  expect(html).toMatch(/<button type="button" class="[^"]*">Sell Light boots · 5 gold<\/button><button type="button" class="[^"]*">Salvage Light boots · 1 salvage<\/button>/);
  // The stack's Salvage is the box's; Wear and Discard still take one piece.
  expect(html).toContain('Wear and Discard use one item at a time.');
  expect(html).not.toContain('Wear, Salvage and Discard use one item at a time.');
  expect(html).not.toContain('Salvage for 1');
  // Account-bound gear cannot be sold to the NPC (Sell stays off and says why), but a stack of it salvages several just the same.
  const bound = card(bag('sword:1:renown', 'sword:1:renown'));
  expect(bound).toContain('<h4>Sell or salvage</h4>');
  expect(bound).toContain('aria-label="Quantity of Sword to salvage"');
  expect(bound).toMatch(/<button type="button" class="[^"]*" disabled="">Sell Sword<\/button><button type="button" class="[^"]*">Salvage Sword · 1 salvage<\/button>/);
  expect(bound).toContain('Account-bound: cannot sell to NPCs');
  // A single piece keeps its one Salvage button in the card's actions and today's Sell box.
  const single = card(bag('bow:5:renown'));
  expect(single).toContain('Salvage for 2');
  expect(single).toContain('<h4>Sell to the NPC</h4>');
  expect(single).not.toContain('Sell or salvage');
});
