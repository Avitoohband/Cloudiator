import { expect, test } from './fixtures';
import { item, itemsFlow, selectItem, withinPhone, closeItemCard, openMore } from './items-flow';
import { ownerFixture } from '../fixtures/domain';
import { openMenu } from './shell-helpers';
import { openSection, sectionStrip, sectionTab, shownSection } from './section-helpers';

function forgeOwner() {
  const state = structuredClone(ownerFixture);
  state.inventory = [item('sword:1:uncommon', 1, { upgrade: 1 }), item('sword:1:common'), item('bow:5:renown'), item('salvage', 7)];
  state.inventory[0].stats.damage = 6.9;
  return state;
}
test.describe('salvage and Forge through the live client transport', () => {
  test.skip(process.env.PLAYWRIGHT_STATIC === 'true', 'Routed owner reads need development transport.');

  test('salvages from the card after one confirm: the posted body and the outcome (salvage)', async ({ page, context }) => {
    const flow = await itemsFlow(context, forgeOwner(), 'v3'), bow = flow.state.inventory[2];
    await page.goto('/game/'); const menu = await openMenu(page, 'Inventory and shops');
    const card = await selectItem(menu, bow.id);
    await openMore(card);
    await card.getByRole('button', { name: 'Salvage for 2', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Salvage the Bow?', exact: true });
    await expect(dialog).toContainText('You get 2 salvage (level 5). The Bow is gone for good: salvage cannot be undone or bought back.');
    expect(flow.commands).toEqual([]);
    await dialog.getByRole('button', { name: 'Salvage for 2', exact: true }).click();
    await expect(dialog).not.toBeVisible();
    await expect(menu).toContainText('Salvaged the Bow: +2 salvage. You have 9 salvage.');
    expect(flow.commands).toEqual([{ kind: 'salvage-item', itemId: bow.id, operationId: expect.any(String) }]);
    expect(flow.state.inventory.some(item => item.id === bow.id)).toBe(false);
  });

  // R14: itemsFlow routes world_revision.rules_version = v3, so the client uses displayRules('v3').
  test("Salvage and the Forge's Upgrade follow the chosen item when two swords differ, as hover and focus move (salvage, forge)", async ({ page, context }, info) => {
    const flow = await itemsFlow(context, forgeOwner(), 'v3'), [upgraded, plain] = flow.state.inventory;
    await page.goto('/game/'); const menu = await openMenu(page, 'Inventory and shops');
    const card = await selectItem(menu, plain.id);
    await openMore(card);
    const salvage = card.getByRole('button', { name: 'Salvage for 1', exact: true });
    await salvage.focus();
    if (info.project.name === 'desktop') await menu.getByTestId(`tile-${upgraded.id}`).hover();
    await expect(salvage).toBeFocused(); await expect(card.getByRole('heading', { name: 'Sword', exact: true })).toBeVisible();
    await salvage.press('Enter');
    const confirm = page.getByRole('dialog', { name: 'Salvage the Sword?', exact: true });
    await confirm.getByRole('button', { name: 'Keep item', exact: true }).click();
    expect(flow.commands).toEqual([]);
    await openSection(menu, 'Forge');
    const forge = await selectItem(menu, upgraded.id, true);
    const upgrade = forge.getByRole('button', { name: 'Upgrade to +2', exact: true });
    await upgrade.focus();
    if (info.project.name === 'desktop') await menu.getByTestId(`forge-tile-${plain.id}`).hover();
    await expect(upgrade).toBeFocused(); await expect(forge).toContainText('7.9 → 8.9'); await upgrade.press('Enter');
    await expect(menu).toContainText('Upgraded to Sword +2: Damage 7.9 → 8.9. 3 salvage left.');
    expect(flow.commands).toEqual([{ kind: 'forge-upgrade', itemId: upgraded.id, operationId: expect.any(String) }]);
    expect(plain.upgrade).toBeUndefined();
  });

  test('the salvage card opens the Forge, the third section (forge)', async ({ page, context }) => {
    const flow = await itemsFlow(context, forgeOwner(), 'v3');
    await page.goto('/game/'); const menu = await openMenu(page, 'Inventory and shops');
    const card = await selectItem(menu, flow.state.inventory[3].id);
    await card.getByRole('button', { name: 'Open the Forge ›', exact: true }).click();
    await expect(shownSection(menu)).toHaveText('Forge');
    // 2.0 payments: the Supporter shop follows the Forge as the fourth and last section.
    const tabs = sectionStrip(menu).getByRole('tab');
    await expect(tabs).toHaveCount(4); await expect(tabs.nth(2)).toHaveAccessibleName('Forge');
    await expect(sectionTab(menu, 'Forge')).toHaveAttribute('aria-selected', 'true');
  });

  // R14: itemsFlow routes world_revision.rules_version = v3, so the client uses displayRules('v3').
  test('upgrades to +2: the posted body, the outcome and the new tag (forge)', async ({ page, context }) => {
    const flow = await itemsFlow(context, forgeOwner(), 'v3'), weapon = flow.state.inventory[0];
    await page.goto('/game/'); const menu = await openSection(await openMenu(page, 'Inventory and shops'), 'Forge');
    const card = await selectItem(menu, weapon.id, true);
    await card.getByRole('button', { name: 'Upgrade to +2', exact: true }).click();
    await expect(menu).toContainText('Upgraded to Sword +2: Damage 7.9 → 8.9. 3 salvage left.');
    await expect(card.getByRole('heading', { name: 'Sword +2', exact: true })).toBeVisible();
    expect(flow.commands).toEqual([{ kind: 'forge-upgrade', itemId: weapon.id, operationId: expect.any(String) }]);
    await closeItemCard(menu);
    await expect(menu.getByTestId(`forge-tile-${weapon.id}`).locator('[data-upgrade="2"]')).toHaveText('+2');
    await openSection(menu, 'Inventory');
    await expect((await selectItem(menu, weapon.id)).getByRole('heading', { name: 'Sword +2', exact: true })).toBeVisible();
  });

  test('short, fully upgraded and listed weapons turn Upgrade off with their lines (forge)', async ({ page, context }) => {
    const state = forgeOwner(); state.inventory[3].quantity = 1;
    const full = item('sword:5:common', 1, { upgrade: 3 }), listed = item('spear:1:rare', 1, { reservation: { kind: 'listing', referenceId: 'listing' } });
    state.inventory.push(full, listed);
    const flow = await itemsFlow(context, state, 'v3');
    await page.goto('/game/'); const menu = await openSection(await openMenu(page, 'Inventory and shops'), 'Forge');
    let card = await selectItem(menu, state.inventory[1].id, true);
    await expect(card.getByRole('button', { name: 'Upgrade to +1', exact: true })).toBeDisabled();
    await expect(card).toContainText('You need 2 salvage and have 1.');
    await card.getByRole('button', { name: 'Go to Inventory ›', exact: true }).click(); await expect(shownSection(menu)).toHaveText('Inventory');
    await openSection(menu, 'Forge'); card = await selectItem(menu, full.id, true);
    await expect(card).toContainText('Fully upgraded. +3 is the most a weapon gets for now.');
    await expect(card.getByRole('button', { name: /^Upgrade to/ })).toHaveCount(0);
    card = await selectItem(menu, listed.id, true);
    await expect(card).toContainText('Listed for sale'); await expect(card.getByRole('button', { name: /^Upgrade to/ })).toBeDisabled();
    expect(flow.commands).toEqual([]);
  });

  test('an upgrade says its outcome once, in the Forge; the Inventory shows none (forge)', async ({ page, context }) => {
    // Review fix (2026-11-17): on a phone, with the Inventory card closed, the Forge's line also sat at the Inventory's end.
    const flow = await itemsFlow(context, forgeOwner()), plain = flow.state.inventory[1];
    await page.goto('/game/'); const menu = await openSection(await openMenu(page, 'Inventory and shops'), 'Forge');
    const card = await selectItem(menu, plain.id, true);
    await expect(card.getByRole('heading', { name: 'Sword', exact: true })).toBeVisible();
    await card.getByRole('button', { name: 'Upgrade to +1', exact: true }).click();
    await expect(menu.getByText(/^Upgraded to Sword \+1:/)).toBeVisible();
    await expect(menu.getByText(/^Upgraded to Sword \+1:/)).toHaveCount(1);
    await closeItemCard(menu); await openSection(menu, 'Inventory');
    await expect(menu.locator('[data-section="inventory"]')).not.toContainText('Upgraded to');
  });

  test('a listed or worn piece says why Salvage and Discard are off, once (salvage)', async ({ page, context }) => {
    const state = forgeOwner(), [worn] = state.inventory;
    const listed = item('spear:1:rare', 1, { reservation: { kind: 'listing', referenceId: 'listing' } });
    worn.reservation = { kind: 'equipment', referenceId: state.gladiatorId }; state.currentBuild.equipment.weapon = worn.id;
    state.inventory.push(listed);
    const flow = await itemsFlow(context, state);
    await page.goto('/game/'); const menu = await openMenu(page, 'Inventory and shops');
    let card = await selectItem(menu, listed.id);
    // The availability line says it (and the Sell box repeats it for the eye); no third line.
    await expect(card.getByText('Listed for sale', { exact: true })).toHaveCount(2);
    await openMore(card);
    for (const name of ['Salvage for 3', 'Discard']) {
      const button = card.getByRole('button', { name, exact: true });
      await expect(button).toBeDisabled(); await expect(button).toHaveAccessibleDescription('Listed for sale');
    }
    card = await selectItem(menu, worn.id);
    await openMore(card);
    for (const name of ['Salvage for 4', 'Discard']) await expect(card.getByRole('button', { name, exact: true })).toBeDisabled();
    expect(flow.commands).toEqual([]);
  });

  test('the strip names Inventory, Shops and Forge whole on a 360 px phone, the card inside the screen, no sideways scroll (forge)', async ({ page, context }) => {
    const flow = await itemsFlow(context, forgeOwner(), 'v3');
    await page.setViewportSize({ width: 360, height: 780 }); await page.goto('/game/');
    const menu = await openMenu(page, 'Inventory and shops');
    for (const name of ['Inventory', 'Shops', 'Forge']) {
      await openSection(menu, name);
      expect(await shownSection(menu).evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
    }
    await selectItem(menu, flow.state.inventory[0].id, true);
    await withinPhone(page, menu.getByRole('region', { name: 'Forge card', exact: true }));
  });
});
