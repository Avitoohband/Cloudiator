import { expect, test } from './fixtures';
import { item, itemsFlow, potionOwner, selectItem, withinPhone, closeItemCard, openMore } from './items-flow';
import { closeMenu, cornerChip, expectOwnerShown, menuDialog, openMenu, quietArrivals } from './shell-helpers';
import { openSection, shownSection } from './section-helpers';

test.describe('potions through the live client transport', () => {
  test.skip(process.env.PLAYWRIGHT_STATIC === 'true', 'Routed owner reads and the camp harness need development transport.');

  test('buys a stamina potion at the Healer: the posted body, the gold and the stack (potions)', async ({ page, context }) => {
    const flow = await itemsFlow(context), stack = flow.state.inventory[0];
    await page.goto('/game/');
    const menu = await openSection(await openMenu(page, 'Inventory and shops'), 'Shops');
    await menu.getByRole('group', { name: 'Shop filters' }).getByRole('button', { name: 'Potions', exact: true }).click();
    await menu.getByTestId('offer-stamina-potion').click();
    await menu.getByRole('button', { name: 'Buy Stamina potion', exact: true }).click();
    await expect(menu.getByRole('status').filter({ hasText: 'Purchase confirmed.' })).toBeVisible();
    expect(flow.commands).toEqual([{ kind: 'buy-shop', catalogId: 'stamina-potion', catalogVersion: 'v1', quantity: 1, operationId: expect.any(String) }]);
    await expect(menu.getByText('Available gold 80', { exact: true })).toBeVisible();
    await openSection(menu, 'Inventory');
    await expect(await selectItem(menu, stack.id)).toContainText('4 owned · Available');
  });

  test('drinks from the card: the posted body, the outcome line, the count and the corner stamina (potions)', async ({ page, context }) => {
    const flow = await itemsFlow(context), [first, second] = flow.state.inventory;
    await page.goto('/game/');
    const menu = await openMenu(page, 'Inventory and shops');
    const card = await selectItem(menu, second.id);
    await expect(card).toContainText('7 owned · Available');
    // Hover and keyboard focus alone keep the chosen stack and the action together.
    if (test.info().project.name === 'desktop') await menu.getByTestId(`tile-${first.id}`).hover();
    await expect(card).toContainText('7 owned · Available');
    const drink = card.getByRole('button', { name: 'Drink · +30 stamina', exact: true });
    await drink.focus();
    if (test.info().project.name === 'desktop') await menu.getByTestId(`tile-${first.id}`).hover();
    await expect(drink).toBeFocused(); await drink.press('Enter');
    await expect(card).toContainText('You drank a stamina potion: +30 stamina. Stamina 94 / 104.');
    await expect(card).toContainText('1 of 2 drunk this game day');
    await expect(card).toContainText('7 owned · Available');
    expect(flow.commands).toEqual([{ kind: 'drink-stamina-potion', operationId: expect.any(String) }]);
    await expect(cornerChip(page)).toContainText('94');
    await closeItemCard(menu);
    await expect(menu.getByTestId(`tile-${second.id}`)).toHaveAttribute('aria-pressed', 'true');
  });

  test('the limit and full stamina turn Drink off with their lines (potions)', async ({ page, context }) => {
    const owner = potionOwner(); owner.staminaPotions!.drunkToday = 2;
    const flow = await itemsFlow(context, owner);
    await page.goto('/game/'); let menu = await openMenu(page, 'Inventory and shops');
    let card = await selectItem(menu, owner.inventory[0].id);
    await expect(card.getByRole('button', { name: /^Drink ·/ })).toBeDisabled();
    await expect(card).toContainText('2 of 2 drunk this game day. More from the next game day, at');
    owner.staminaPotions!.drunkToday = 0; owner.stamina.current = 104; flow.live.setOwner(owner);
    await page.reload(); menu = await openMenu(page, 'Inventory and shops'); card = await selectItem(menu, owner.inventory[0].id);
    await expect(card.getByRole('button', { name: /^Drink ·/ })).toBeDisabled();
    await expect(card).toContainText('Your stamina is full.'); expect(flow.commands).toEqual([]);
  });

  test('a health potion set aside for a fight: its line, Sell and Discard off, then only the spare units (potions)', async ({ page, context }) => {
    // Task 9b: the routed owner says 2 health potions are set aside for a fight; its stack holds those 2.
    const owner = potionOwner(); owner.healthPotionsSetAside = 2;
    const flow = await itemsFlow(context, owner), health = owner.inventory[2];
    await page.goto('/game/'); let menu = await openMenu(page, 'Inventory and shops');
    let card = await selectItem(menu, health.id);
    const LINE = 'Set aside for a fight: free again when it ends.';
    await expect(card.getByText(LINE, { exact: true })).toBeVisible();
    await openMore(card);
    for (const name of ['Sell', 'Discard']) {
      const button = card.getByRole('button', { name, exact: true });
      await expect(button).toBeDisabled();
      await expect(button).toHaveAccessibleDescription(LINE);
    }
    // With 5 held, 3 are spare: the line stays, Sell is on, and the quantity goes up to 3.
    health.quantity = 5; flow.live.setOwner(owner);
    await page.reload(); menu = await openMenu(page, 'Inventory and shops'); card = await selectItem(menu, health.id);
    await expect(card.getByText(LINE, { exact: true })).toBeVisible();
    await openMore(card);
    await expect(card.getByRole('spinbutton', { name: 'Quantity for Health potion' })).toHaveAttribute('max', '3');
    await expect(card.getByRole('button', { name: 'Sell', exact: true })).toBeEnabled();
    // When the fight ends nothing is set aside: no line, and the whole stack may go.
    owner.healthPotionsSetAside = 0; flow.live.setOwner(owner);
    await page.reload(); menu = await openMenu(page, 'Inventory and shops'); card = await selectItem(menu, health.id);
    await expect(card.getByText(LINE, { exact: true })).toHaveCount(0);
    await openMore(card);
    await expect(card.getByRole('spinbutton', { name: 'Quantity for Health potion' })).toHaveAttribute('max', '5');
    expect(flow.commands).toEqual([]);
  });

  test('drinks beside the stamina bar in My gladiator (potions)', async ({ page, context }) => {
    const flow = await itemsFlow(context); await page.goto('/game/');
    const menu = await openSection(await openMenu(page, 'My gladiator'), 'Level and stamina');
    await expect(menu).toContainText('Stamina potion ×10');
    await menu.getByRole('button', { name: 'Drink · +30', exact: true }).click();
    await expect(menu).toContainText('You drank a stamina potion: +30 stamina. Stamina 94 / 104.');
    await expect(menu).toContainText('1 of 2 drunk this game day');
    expect(flow.commands).toEqual([{ kind: 'drink-stamina-potion', operationId: expect.any(String) }]);
  });

  // 2.0.3 Potions place (the approved mockup, 2026-12-11): My gladiator's own Potions section.
  test('the Potions section: the switch posts its command and says it is on; the health share queues the plan with only it changed (potions)', async ({ page, context }) => {
    const flow = await itemsFlow(context), current = flow.state.currentBuild; await page.goto('/game/');
    const menu = await openSection(await openMenu(page, 'My gladiator'), 'Potions');
    await expect(menu).toContainText('Stamina potion ×10');
    await expect(menu).toContainText('Health potion ×2');
    const toggle = menu.getByRole('switch', { name: /^Drink one by itself before an activity/ });
    await expect(toggle).not.toBeChecked();
    await expect(menu.getByTestId('auto-stamina-state')).toHaveCount(0);
    await toggle.click();
    await expect(toggle).toBeChecked();
    await expect(menu.getByTestId('auto-stamina-state')).toHaveText(/^On\. /);
    expect(flow.commands).toEqual([{ kind: 'set-auto-stamina-potions', operationId: expect.any(String), enabled: true }]);
    // The health potion share: the battle plan queued from the current build with only the share changed.
    const share = menu.getByRole('combobox', { name: 'Health level to drink at', exact: true });
    await expect(share).toHaveValue('40');
    await share.selectOption('60');
    await expect(menu.getByText('Saved. It counts from your next activity, as a battle plan change does.', { exact: true })).toBeVisible();
    await expect(share).toHaveValue('60');
    expect(flow.commands[1]).toEqual({ kind: 'queue-build', operationId: expect.any(String), expectedVersion: 1, classId: current.classId,
      stance: current.stance, allocation: current.allocations, equipment: current.equipment, healthPotionBelow: 60 });
    // Open Plan a build › goes to Plan a build (its own section since 2.0.4 part 3), where the battle plan shows the same share.
    await menu.getByRole('button', { name: 'Open Plan a build', exact: true }).click();
    await expect(shownSection(menu)).toHaveText('Plan a build');
    await expect(menu.getByRole('combobox', { name: 'Health potion', exact: true })).toHaveValue('60');
    await closeMenu(page);
  });

  // 2.0.4 part 3 (Avi, 19 Dec): the switches move the moment they are tapped, and the health potion has its own switch.
  test('the stamina switch moves at once while the reply is held, and goes back when the change is refused (potions)', async ({ page, context }) => {
    const flow = await itemsFlow(context); await page.goto('/game/');
    const menu = await openSection(await openMenu(page, 'My gladiator'), 'Potions');
    const toggle = menu.getByRole('switch', { name: /^Drink one by itself before an activity/ });
    flow.slow(1500);
    await toggle.click();
    await expect(toggle).toBeChecked({ timeout: 300 });
    await expect(menu.getByText('Saved.', { exact: true })).toHaveCount(0);
    await expect(menu.getByText('Saved.', { exact: true })).toBeVisible();
    await expect(toggle).toBeChecked();
    // A refusal puts it back to the saved position with the usual words.
    flow.slow(400); flow.reject('daily-limit');
    await toggle.click();
    await expect(toggle).not.toBeChecked({ timeout: 300 });
    await expect(menu.getByRole('alert').filter({ hasText: 'Too many changes today. Try again tomorrow.' })).toBeVisible();
    await expect(toggle).toBeChecked();
  });

  test('the health potion has its own switch with the level beside it: off sends 0, on sends the level last chosen (potions)', async ({ page, context }) => {
    const flow = await itemsFlow(context); await page.goto('/game/');
    const menu = await openSection(await openMenu(page, 'My gladiator'), 'Potions');
    const toggle = menu.getByRole('switch', { name: /^Drink one by itself in a fight/ });
    const level = menu.getByRole('combobox', { name: 'Health level to drink at', exact: true });
    await expect(toggle).toBeChecked(); await expect(level).toBeEnabled(); await expect(level).toHaveValue('40');
    await expect(level.locator('option')).toHaveText(['Below 25% health', 'Below 40% health', 'Below 60% health']);
    flow.slow(1500);
    await toggle.click();
    await expect(toggle).not.toBeChecked({ timeout: 300 });
    await expect(level).toBeDisabled(); await expect(level).toHaveValue('40');
    await expect(menu.getByText('Saved. It counts from your next activity, as a battle plan change does.', { exact: true })).toBeVisible();
    expect(flow.commands.at(-1)).toMatchObject({ kind: 'queue-build', healthPotionBelow: 0 });
    flow.slow(0);
    await toggle.click();
    await expect(toggle).toBeChecked(); await expect(level).toBeEnabled(); await expect(level).toHaveValue('40');
    await expect.poll(() => flow.commands.length).toBe(2);
    expect(flow.commands[1]).toMatchObject({ kind: 'queue-build', healthPotionBelow: 40 });
    await level.selectOption('25'); await expect(level).toHaveValue('25');
    await expect.poll(() => flow.commands.length).toBe(3);
    expect(flow.commands[2]).toMatchObject({ healthPotionBelow: 25 });
    // Off and on again: the level chosen last (25) comes back.
    await toggle.click(); await expect(toggle).not.toBeChecked();
    await expect.poll(() => flow.commands.length).toBe(4);
    await expect(level).toHaveValue('25');
    await toggle.click(); await expect(toggle).toBeChecked();
    await expect.poll(() => flow.commands.length).toBe(5);
    expect(flow.commands[4]).toMatchObject({ healthPotionBelow: 25 });
    // A refusal puts the switch back.
    flow.slow(800); flow.reject('conflict'); await toggle.click();
    await expect(toggle).not.toBeChecked({ timeout: 300 });
    await expect(toggle).toBeChecked();
    await expect(menu.getByRole('alert').filter({ hasText: 'Your build changed. The latest state has been loaded; review and try again.' })).toBeVisible();
  });

  test('the health switch turns back on at the plan\'s own level (60 set in Plan a build), not the 40 default (potions)', async ({ page, context }) => {
    const owner = potionOwner(); owner.currentBuild = { ...owner.currentBuild, healthPotionBelow: 60 };
    const flow = await itemsFlow(context, owner); await page.goto('/game/');
    const menu = await openSection(await openMenu(page, 'My gladiator'), 'Potions');
    const toggle = menu.getByRole('switch', { name: /^Drink one by itself in a fight/ });
    await expect(toggle).toBeChecked(); await toggle.click(); await expect(toggle).not.toBeChecked();
    await expect.poll(() => flow.commands.length).toBe(1);
    expect(flow.commands[0]).toMatchObject({ healthPotionBelow: 0 });
    await toggle.click(); await expect(toggle).toBeChecked();
    await expect.poll(() => flow.commands.length).toBe(2);
    expect(flow.commands[1]).toMatchObject({ healthPotionBelow: 60 });
  });

  test('a refused level change is not remembered: off and on again sends the saved level (potions)', async ({ page, context }) => {
    const flow = await itemsFlow(context); await page.goto('/game/');
    const menu = await openSection(await openMenu(page, 'My gladiator'), 'Potions');
    const toggle = menu.getByRole('switch', { name: /^Drink one by itself in a fight/ });
    const level = menu.getByRole('combobox', { name: 'Health level to drink at', exact: true });
    flow.reject('conflict'); await level.selectOption('60');
    await expect(menu.getByRole('alert').filter({ hasText: 'Your build changed.' })).toBeVisible();
    await expect(level).toHaveValue('40');
    flow.reject('');
    await toggle.click(); await expect(toggle).not.toBeChecked();
    await expect.poll(() => flow.commands.length).toBe(2);
    await toggle.click(); await expect(toggle).toBeChecked();
    await expect.poll(() => flow.commands.length).toBe(3);
    expect(flow.commands[2]).toMatchObject({ healthPotionBelow: 40 });
  });

  test('the Potions section says why the switch cannot drink: none held, or 2 of 2 drunk (potions)', async ({ page, context }) => {
    const state = potionOwner();
    state.autoStaminaPotions = true; state.inventory = state.inventory.filter(stack => stack.catalogId !== 'stamina-potion');
    const flow = await itemsFlow(context, state); await page.goto('/game/');
    const menu = await openSection(await openMenu(page, 'My gladiator'), 'Potions');
    await expect(menu.getByRole('switch', { name: /^Drink one by itself before an activity/ })).toBeChecked();
    await expect(menu.getByTestId('auto-stamina-state')).toHaveText('You have no stamina potion, so your gladiator rests instead. Buy them from the Healer.');
    await expect(menu.getByRole('button', { name: 'Drink · +30', exact: true })).toBeDisabled();
    flow.state.inventory.push(item('stamina-potion', 2)); flow.state.staminaPotions!.drunkToday = 2; flow.live.setOwner(flow.state);
    await closeMenu(page); await page.reload();
    const again = await openSection(await openMenu(page, 'My gladiator'), 'Potions');
    await expect(again.getByTestId('auto-stamina-state')).toHaveText(/^2 of 2 drunk this game day: your gladiator rests instead until the next game day, at /);
    expect(flow.commands).toEqual([]);
  });

  test('the Potions section fits a 360 px phone with no sideways scroll and 44 px switches and level (potions)', async ({ page, context }) => {
    await itemsFlow(context); await page.setViewportSize({ width: 360, height: 780 }); await page.goto('/game/');
    const menu = await openSection(await openMenu(page, 'My gladiator'), 'Potions');
    await withinPhone(page, menu.locator('[data-potions-section]'));
    for (const control of [menu.getByRole('combobox', { name: 'Health level to drink at', exact: true }), menu.locator('[data-potion-card="health"] label')]) {
      const box = (await control.boundingBox())!;
      expect(box.height).toBeGreaterThanOrEqual(43.5); expect(box.x + box.width).toBeLessThanOrEqual(361);
    }
  });

  test("the health card's battle-plan link opens My gladiator at the build form, the focus on Health potion (potions)", async ({ page, context }) => {
    // Review fix (2026-11-17): the link made the whole planner focusable, which also caught the focus a busy build form hands back.
    const flow = await itemsFlow(context); await page.goto('/game/');
    const menu = await openMenu(page, 'Inventory and shops');
    const card = await selectItem(menu, flow.state.inventory[2].id);
    await expect(card).toContainText('Your gladiator drinks one by itself when its health falls below 40%.');
    await card.getByRole('button', { name: 'Change it in the battle plan ›', exact: true }).click();
    const gladiator = menuDialog(page, 'My gladiator');
    await expect(gladiator).toBeVisible();
    await expect(shownSection(gladiator)).toHaveText('Plan a build');
    await expect(gladiator.getByRole('combobox', { name: 'Health potion', exact: true })).toBeFocused();
    await expect(gladiator.getByRole('combobox', { name: 'Stance', exact: true })).toBeInViewport();
  });

  test('a Healer click shows her bubble; its Shop button opens Shops on Potions (potions)', async ({ page, context }) => {
    await itemsFlow(context); await page.emulateMedia({ reducedMotion: 'reduce' }); await page.goto('/game/');
    await expectOwnerShown(page, 'Aster');
    await page.waitForFunction(() => window.__cloudiatorCamp?.state()?.ready === true);
    await page.evaluate(() => {
      const camp = window.__cloudiatorCamp!, healer = camp.state()!.actors.find(actor => actor.id === 'npc:healer')!;
      camp.freezeClock(window.__cloudiatorShell!.clock.now()); camp.centerOn(healer.x, healer.y, 2);
    });
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    const at = (await page.evaluate(() => window.__cloudiatorCamp!.screenOf('npc:healer')))!;
    const canvas = (await page.locator('canvas').boundingBox())!;
    await page.mouse.click(canvas.x + at.x, canvas.y + at.y - 6);
    // Patch 2.0.2: Iona talks first; her bubble's Shop button opens Shops.
    await expect(menuDialog(page, 'Inventory and shops')).toHaveCount(0);
    await page.getByTestId('npc-bubble-shop').click();
    const menu = menuDialog(page, 'Inventory and shops');
    await expect(menu).toBeVisible();
    await expect(menu.getByRole('group', { name: 'Shop filters' }).getByRole('button', { name: 'Potions', exact: true })).toHaveAttribute('aria-pressed', 'true');
    await closeMenu(page); await expect(page.getByTestId('npc-talk-live')).not.toBeEmpty();
  });

  test('fits a 360 px phone with no sideways scroll (potions)', async ({ page, context }) => {
    await itemsFlow(context); await page.setViewportSize({ width: 360, height: 780 }); await page.goto('/game/');
    const menu = await openMenu(page, 'Inventory and shops');
    await menu.getByRole('group', { name: 'Inventory filters' }).getByRole('button', { name: 'Potions', exact: true }).click();
    await menu.getByTestId('inventory-grid').getByRole('button').first().click();
    await withinPhone(page, menu.getByRole('region', { name: 'Item details' }));
  });
});

test.describe('potion fixture preview', () => {
  test.skip(process.env.PLAYWRIGHT_STATIC === 'true', 'Fixture preview is unavailable in the production build.');
  test('the fixture preview shows potion tiles and sends no drink (potions)', async ({ page, context }) => {
    await quietArrivals(context);
    const commands: unknown[] = []; page.on('request', request => { if (request.url().includes('/functions/v1/game-command')) commands.push(request.postDataJSON()); });
    await page.goto('/game/?mode=fixture&bag=demo');
    const menu = await openMenu(page, 'Inventory and shops');
    await menu.getByRole('group', { name: 'Inventory filters' }).getByRole('button', { name: 'Potions', exact: true }).click();
    await expect(menu.getByTestId('inventory-grid').getByRole('button')).toHaveCount(2);
    // As drawn (approved mockup), a potion tile has its count but no level tag; the shop's potion cells have none either.
    await expect(menu.getByTestId('inventory-grid').getByRole('button', { name: /^Stamina potion/ })).toHaveText('×3');
    await menu.getByTestId('inventory-grid').getByRole('button', { name: /^Stamina potion/ }).click();
    // The sample owner is full: no command can be sent, even by direct activation of its disabled control.
    await expect(menu.getByRole('button', { name: /^Drink ·/ })).toBeDisabled(); expect(commands).toEqual([]);
  });
});
