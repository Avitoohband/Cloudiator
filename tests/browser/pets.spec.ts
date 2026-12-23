// Patch 2.0.7 Task 9: My gladiator › Cosmetics › Pets (approved mockup logs/pets-20261222/pet-mockup.html, screen 1) and the shop's cats,
// owl and coats. Development-only routed owner reads and commands (`supporterFlow`), with this file's own `set-looks` and `set-pet`
// answers checked as SQL74 checks them.
import { expect, test, type BrowserContext, type Locator, type Page } from './fixtures';
import type { GameCommand } from '../../supabase/functions/_shared/contracts/commands';
import { isPetId, petLineOf, petNameOf, PET_COATS, PET_IDS, type PetWords } from '../../supabase/functions/_shared/domain/pets';
import { supporterFlow, openShopTab } from './supporter-helpers';
import { SUPABASE_URL, isPresence } from './live-routes';
import { campReady, openMenu } from './shell-helpers';
import { openCosmetics, openSection, wornSlot } from './section-helpers';
import { contrastIssues, expectNamedControls, noHorizontalScroll } from './a11y-helpers';
import { captureTaskShot } from './task-shots';

type Flow = Awaited<ReturnType<typeof supporterFlow>>;
type PetCommand = Extract<GameCommand, { kind: 'set-looks' | 'set-pet' }>;

/** The pet commands, answered as the server would: ownership, the name and line rules, one receipt per operation; `failNext` refuses one. */
async function petServer(context: BrowserContext, flow: Flow) {
  const sent: PetCommand[] = [], receipts = new Map<string, unknown>();
  const state = { failNext: null as null | string };
  await context.route(`${SUPABASE_URL}/functions/v1/game-command`, async route => {
    const request = route.request();
    if (request.method() !== 'POST' || isPresence(request)) return route.fallback();
    const command = request.postDataJSON() as GameCommand;
    if (command.kind !== 'set-pet' && command.kind !== 'set-looks') return route.fallback();
    sent.push(command);
    const answer = (value: unknown, status = 200) => route.fulfill({ status, headers: { 'access-control-allow-origin': '*' }, contentType: 'application/json',
      body: JSON.stringify(value) });
    if (receipts.has(command.operationId)) return answer(receipts.get(command.operationId));
    const looks = flow.owner.looks!, owned = looks.owned as string[];
    if (command.kind === 'set-pet' && state.failNext) { const code = state.failNext; state.failNext = null; return answer({ ok: false, code }, 503); }
    const success = (value: unknown) => { const result = { ok: true, receiptId: command.operationId, value }; receipts.set(command.operationId, result); flow.publish(); return answer(result); };
    if (command.kind === 'set-looks') {
      if (command.pet === undefined) return route.fallback();
      if (command.pet !== 'none' && !owned.includes(command.pet)) return answer({ ok: false, code: 'invalid' }, 400);
      looks.pet = command.pet === 'none' ? null : command.pet;
      return success({ banner: looks.banner ?? 'none', pet: looks.pet ?? 'none' });
    }
    const { pet, name, lines, coat, stays } = command;
    if (!isPetId(pet) || (name !== null && petNameOf(name) !== name) || lines.length > 3 || lines.some(line => petLineOf(line) !== line)
      || (coat !== null && !Object.hasOwn(PET_COATS[pet], coat))) return answer({ ok: false, code: 'invalid' }, 400);
    if (!owned.includes(pet) || (coat !== null && !owned.includes(`coat:${pet}:${coat}`))) return answer({ ok: false, code: 'not-owned' }, 409);
    looks.pets = { ...looks.pets, [pet]: { name, lines: [...lines], coat } satisfies PetWords };
    looks.petStays = stays;
    return success({ pet, name, lines, coat, stays });
  });
  return { sent, state };
}

async function openPets(page: Page): Promise<Locator> {
  const looks = await openCosmetics(await openMenu(page, 'My gladiator'));
  await looks.getByRole('group', { name: 'Show' }).getByRole('button', { name: 'Pets', exact: true }).click();
  const editor = looks.locator('[data-pet-editor]');
  await expect(editor).toBeVisible();
  return editor;
}
const line = (editor: Locator, n: number) => editor.getByRole('textbox', { name: `Line ${n}`, exact: true });
const nameField = (editor: Locator) => editor.getByRole('textbox', { name: 'Name', exact: true });
const save = (editor: Locator) => editor.getByRole('button', { name: 'Save', exact: true });
/** What the keyboard focus is on: its accessible name as the page gives it (label, aria-label or text). */
const focusName = (page: Page) => page.evaluate(() => {
  const el = document.activeElement as HTMLElement | null;
  if (!el) return '';
  const shown = (node: Element | null | undefined) => {
    if (!node) return null;
    const copy = node.cloneNode(true) as Element;
    copy.querySelectorAll('[aria-hidden="true"]').forEach(hidden => hidden.remove());
    return copy.textContent?.trim() ?? null;
  };
  return el.getAttribute('aria-label') ?? (el.id ? shown(document.querySelector(`label[for="${el.id}"]`)) : null)
    ?? shown(el.closest('label')?.querySelector('b')) ?? shown(el) ?? '';
});
/** Controls and text of `scope` that run past the screen's sides or out of their own boxes (inputs scroll their text, so only their box counts). */
const clippedIn = (scope: Locator) => scope.evaluate(root => [...root.querySelectorAll('input, button, label, small, strong, b, h5, span, p')].flatMap(el => {
  const box = el.getBoundingClientRect();
  if (box.width <= 1 || box.height <= 1) return [];
  const out = box.left < -0.5 || box.right > window.innerWidth + 0.5;
  const overflow = !(el instanceof HTMLInputElement) && el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).overflow !== 'visible';
  return out || overflow ? [`${el.tagName.toLowerCase()} "${(el.textContent ?? '').trim().slice(0, 30)}" ${Math.round(box.left)}..${Math.round(box.right)}`] : [];
}));

test.describe('My gladiator › Cosmetics › Pets', () => {
  test.skip(process.env.PLAYWRIGHT_STATIC === 'true', 'Uses development-only routed owner reads and commands.');

  test('a name, three lines, a coat and Stays in camp are saved with one set-pet and shown after a reload', async ({ page, context }) => {
    const flow = await supporterFlow(context, { owned: ['camp-dog', 'coat:camp-dog:pearl'] });
    flow.owner.looks!.pet = 'camp-dog'; flow.publish();
    const server = await petServer(context, flow);
    await page.goto('/game/'); await campReady(page);
    let editor = await openPets(page);
    await expect(editor.getByRole('heading', { name: 'Your camp dog' })).toBeVisible();
    await expect(editor.locator('[data-pet-card]')).toHaveCount(6);
    await nameField(editor).fill('Biscuit');
    await expect(editor).toContainText('7/20');
    await line(editor, 1).fill('Is that a sausage?');
    await line(editor, 2).fill('שלום, אני כלב המחנה 🐶');
    await editor.getByRole('radio', { name: 'Pearl', exact: true }).check();
    await expect(editor.locator('[data-coat-line]')).toHaveText('Pearl · yours');
    await editor.getByRole('radio', { name: /^Stays in camp/ }).check();
    await save(editor).click();
    await expect(editor.getByRole('status')).toHaveText('Saved.');
    expect(server.sent.map(({ operationId: _id, ...command }) => command)).toEqual([{ kind: 'set-pet', pet: 'camp-dog', name: 'Biscuit',
      lines: ['Is that a sausage?', 'שלום, אני כלב המחנה 🐶'], coat: 'pearl', stays: true }]);
    // Saving again without a change sends nothing.
    await save(editor).click();
    await expect(editor.getByRole('status')).toHaveText('Saved.');
    expect(server.sent).toHaveLength(1);

    await page.reload(); await campReady(page);
    editor = await openPets(page);
    await expect(nameField(editor)).toHaveValue('Biscuit');
    await expect(line(editor, 1)).toHaveValue('Is that a sausage?');
    await expect(line(editor, 2)).toHaveValue('שלום, אני כלב המחנה 🐶');
    await expect(line(editor, 3)).toHaveValue('');
    await expect(editor.getByRole('radio', { name: 'Pearl', exact: true })).toBeChecked();
    await expect(editor.getByRole('radio', { name: /^Stays in camp/ })).toBeChecked();
    await expect(editor).toContainText('21/60');
  });

  test('Wear and Save wear the pet first; when its words fail the screen says it is worn, and the retry saves them', async ({ page, context }) => {
    const flow = await supporterFlow(context, { owned: ['camp-dog', 'winged-cat'] });
    flow.owner.looks!.pet = 'camp-dog'; flow.publish();
    const server = await petServer(context, flow);
    await page.goto('/game/'); await campReady(page);
    const editor = await openPets(page), looks = editor.locator('xpath=ancestor::*[@data-cosmetics-section][1]');
    await editor.getByRole('button', { name: 'Wear, Winged cat', exact: true }).click();
    await expect(editor.getByRole('heading', { name: 'Your winged cat' })).toBeVisible();
    await expect(editor.locator('[data-pet-card="camp-dog"]')).toContainText('Wearing');
    await expect(editor).toContainText('Save to wear it.');
    await nameField(editor).fill('Mochi');
    server.state.failNext = 'unavailable';
    await save(editor).click();
    await expect(editor.getByRole('alert')).toHaveText('Your winged cat is worn, but its name and lines were not saved. Try again.');
    await expect(wornSlot(looks, 'pet')).toContainText('Winged cat');
    await expect(editor.locator('[data-pet-card="winged-cat"]')).toContainText('Wearing');
    await save(editor).click();
    await expect(editor.getByRole('status')).toHaveText('Saved.');
    await expect(editor.getByRole('alert')).toHaveCount(0);
    const [wear, first, retry] = server.sent;
    expect(server.sent.map(command => command.kind)).toEqual(['set-looks', 'set-pet', 'set-pet']);
    expect(wear).toEqual({ kind: 'set-looks', operationId: wear.operationId, pet: 'winged-cat' });
    expect(first).toMatchObject({ pet: 'winged-cat', name: 'Mochi', lines: [], coat: null, stays: false });
    expect(retry.operationId).toBe(first.operationId);
    expect(flow.owner.looks!.pets?.['winged-cat']?.name).toBe('Mochi');
  });

  test('a refused character is explained in player words and nothing is sent', async ({ page, context }) => {
    const flow = await supporterFlow(context, { owned: ['camp-dog'] });
    flow.owner.looks!.pet = 'camp-dog'; flow.publish();
    const server = await petServer(context, flow);
    await page.goto('/game/'); await campReady(page);
    const editor = await openPets(page);
    await nameField(editor).fill('Biscuit!');
    await expect(nameField(editor)).toHaveAttribute('aria-invalid', 'true');
    await expect(save(editor)).toBeDisabled();
    await nameField(editor).fill('Biscuit');
    await expect(save(editor)).toBeEnabled();
    await line(editor, 2).fill('Hello \u202Edlrow');
    await expect(editor.getByRole('alert')).toHaveText("Line 2 has a character that can't be shown, such as a tab or a text-direction mark. Remove it to save.");
    await expect(line(editor, 2)).toHaveAttribute('aria-invalid', 'true');
    await expect(save(editor)).toBeDisabled();
    await line(editor, 2).fill('x'.repeat(61));
    await expect(editor.getByRole('alert')).toHaveText('Line 2 is longer than 60 characters.');
    await expect(editor).toContainText('61/60');
    await line(editor, 2).fill('Hello world');
    await expect(editor.getByRole('alert')).toHaveCount(0);
    await save(editor).click();
    await expect(editor.getByRole('status')).toHaveText('Saved.');
    expect(server.sent).toHaveLength(1);
    expect(server.sent[0]).toMatchObject({ kind: 'set-pet', name: 'Biscuit', lines: ['Hello world'] });
  });

  test('the keyboard goes name, three lines, the trip choice, the coat, Save, then the pets', async ({ page, context }) => {
    const flow = await supporterFlow(context, { owned: ['camp-dog', 'coat:camp-dog:pearl', 'winged-cat'] });
    flow.owner.looks!.pet = 'camp-dog'; flow.publish();
    const server = await petServer(context, flow);
    await page.goto('/game/'); await campReady(page);
    const editor = await openPets(page);
    await nameField(editor).focus();
    const order = [await focusName(page)];
    for (let i = 0; i < 7; i++) { await page.keyboard.press('Tab'); order.push(await focusName(page)); }
    expect(order).toEqual(['Name', 'Line 1', 'Line 2', 'Line 3', 'Comes along', 'Natural', 'Save', 'Try it on, Ember hound']);
    // Arrows move within a group: the coat follows them.
    await page.keyboard.press('Shift+Tab'); await page.keyboard.press('Shift+Tab');
    expect(await focusName(page)).toBe('Natural');
    await page.keyboard.press('ArrowRight');
    await expect(editor.getByRole('radio', { name: 'Pearl', exact: true })).toBeChecked();
    await expect(editor.locator('[data-coat-line]')).toHaveText('Pearl · yours');
    await page.keyboard.press('ArrowRight');
    await expect(editor.locator('[data-coat-line]')).toHaveText('Ink · $1.99 in the Supporter shop. You are only trying it on.');
    await expect(save(editor)).toBeDisabled();
    await page.keyboard.press('ArrowLeft'); await page.keyboard.press('ArrowLeft');
    await expect(editor.locator('[data-coat-line]')).toHaveText('Natural');

    // Wear on a card shows that pet above: the focus moves to its heading and a screen reader hears what happened (nothing is worn yet).
    const announced = editor.locator('[data-pet-announce]');
    await expect(announced).toHaveText('');
    await editor.getByRole('button', { name: 'Wear, Winged cat', exact: true }).focus();
    await page.keyboard.press('Enter');
    await expect(editor.getByRole('heading', { name: 'Your winged cat', exact: true })).toBeFocused();
    await expect(announced).toHaveText('Showing the winged cat. Save to wear it.');
    expect(server.sent).toHaveLength(0);
    // The worn pet's card takes the player back to it.
    await editor.locator('[data-pet-card="camp-dog"]').getByRole('button', { name: 'Wearing, Camp dog: show it', exact: true }).focus();
    await page.keyboard.press('Enter');
    await expect(editor.getByRole('heading', { name: 'Your camp dog', exact: true })).toBeFocused();
    await expect(announced).toHaveText('Showing your camp dog.');
    await editor.getByRole('button', { name: 'Wear, Winged cat', exact: true }).focus();
    await page.keyboard.press('Enter');
    await expect(editor.getByRole('heading', { name: 'Your winged cat', exact: true })).toBeFocused();
    // From the heading, Tab goes through the panel to Save, and Save wears it.
    const after = [];
    for (let i = 0; i < 7; i++) { await page.keyboard.press('Tab'); after.push(await focusName(page)); }
    expect(after).toEqual(['Name', 'Line 1', 'Line 2', 'Line 3', 'Comes along', 'Natural', 'Save']);
    await page.keyboard.press('Enter');
    await expect(editor.getByRole('status')).toHaveText('Saved.');
    expect(server.sent.map(({ operationId: _id, ...command }) => command)).toEqual([{ kind: 'set-looks', pet: 'winged-cat' }]);
    await expect(editor.locator('[data-pet-card="winged-cat"]')).toContainText('Wearing');
  });

  test('a pet that is not yours can be tried on, shows its price and the way to the shop, and cannot be saved', async ({ page, context }, info) => {
    const flow = await supporterFlow(context, { owned: ['camp-dog'] });
    flow.owner.looks!.pet = 'camp-dog'; flow.publish();
    const server = await petServer(context, flow);
    await page.goto('/game/'); await campReady(page);
    const editor = await openPets(page);
    await expect(editor.locator('[data-pet-card="owl"]')).toContainText('New · $3.99');
    const dialog = editor.locator('xpath=ancestor::*[@role="dialog"][1]');
    // A proper noun keeps its capital (fix round 1); the deer is drawn smaller so its antlers stay in the box.
    await editor.getByRole('button', { name: 'Try it on, Christmas deer', exact: true }).click();
    await expect(editor.getByRole('heading', { name: 'Your Christmas deer', exact: true })).toBeFocused();
    await expect(editor.locator('[data-pet-announce]')).toHaveText('Showing the Christmas deer. You are only trying it on.');
    await expect(editor.locator('[data-pet-preview="christmas-deer"]')).toHaveAttribute('data-scale', '1.5');
    if (info.project.name !== 'mobile' && process.env.TASK_SHOTS) {
      // For review: every pet in the preview (each whole), and the deer and a cat in the whole screen.
      await editor.evaluate(el => el.scrollIntoView({ block: 'start' }));
      await captureTaskShot(dialog, 'pets-deer-desktop.png');
      for (const pet of ['camp-dog', 'ember-hound', 'christmas-deer', 'winged-cat', 'tabby-cat', 'owl']) {
        const card = editor.locator(`[data-pet-card="${pet}"]`);
        if (await card.getByRole('button').count()) await card.getByRole('button').click();
        const preview = editor.locator(`[data-pet-preview="${pet}"]`);
        await expect(preview.locator('[data-pet-art]')).toHaveCSS('background-image', /url/);
        await captureTaskShot(preview, `preview-${pet}.png`);
        if (pet === 'winged-cat') { await editor.evaluate(el => el.scrollIntoView({ block: 'start' })); await captureTaskShot(dialog, 'pets-cat-desktop.png'); }
      }
    }
    await editor.getByRole('button', { name: 'Try it on, Owl', exact: true }).click();
    await expect(editor.getByRole('heading', { name: 'Your owl' })).toBeFocused();
    await expect(editor.locator('[data-pet-announce]')).toHaveText('Showing the owl. You are only trying it on.');
    await expect(editor.locator('[data-pet-preview="owl"] [data-pet-atlas="owl"]')).toBeVisible();
    await expect(editor).toContainText('Buy this pet first ($3.99), then name it.');
    // For review: the owl from its own atlas in the preview (its frames are 64 x 64 with the pets' 32,58 anchor).
    if (info.project.name !== 'mobile') {
      await editor.evaluate(el => el.scrollIntoView({ block: 'start' }));
      await captureTaskShot(dialog, 'pets-owl-desktop.png');
    }
    await editor.getByRole('radio', { name: 'Rose, $1.99 in the Supporter shop', exact: true }).check();
    await expect(editor.locator('[data-coat-line]')).toHaveText('Rose · Needs the Owl. You are only trying it on.');
    await expect(save(editor)).toBeDisabled();
    expect(server.sent).toHaveLength(0);
    await editor.getByRole('button', { name: 'Owl: see it in the Supporter shop', exact: true }).click();
    const shop = page.getByRole('region', { name: 'Supporter shop', exact: true });
    await expect(shop).toBeVisible();
    await expect(shop.getByRole('tab', { name: 'Pets', exact: true })).toHaveAttribute('aria-selected', 'true');
  });

  test('nothing is clipped at 360 px, and the screen is shot at desktop and 360 px for review', async ({ page, context }, info) => {
    const flow = await supporterFlow(context, { owned: ['camp-dog', 'ember-hound', 'winged-cat', 'coat:camp-dog:pearl', 'coat:camp-dog:honey'] });
    flow.owner.looks!.pet = 'camp-dog'; flow.owner.looks!.petStays = false;
    flow.owner.looks!.pets = { 'camp-dog': { name: 'Biscuit', lines: ['Is that a sausage?', 'I guard the campfire. Mostly by sleeping next to it.',
      'Aster wins. I helped.'], coat: 'pearl' } };
    flow.publish();
    await petServer(context, flow);
    const phone = info.project.name === 'mobile';
    if (phone) await page.setViewportSize({ width: 360, height: 780 });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/game/'); await campReady(page);
    const editor = await openPets(page);
    await expect(nameField(editor)).toHaveValue('Biscuit');
    expect(await noHorizontalScroll(page)).toBe(true);
    expect(await clippedIn(editor)).toEqual([]);
    await expectNamedControls(editor, 'Pets');
    expect(await contrastIssues(editor)).toEqual([]);
    // For the review shots, a screen tall enough to show the whole Pets screen at once.
    const menu = editor.locator('xpath=ancestor::*[@role="dialog"][1]');
    if (process.env.TASK_SHOTS) {
      await page.setViewportSize(phone ? { width: 360, height: 2300 } : { width: 1280, height: 1400 });
      await editor.evaluate(el => el.scrollIntoView({ block: 'start' }));
      await captureTaskShot(menu, phone ? 'pets-360.png' : 'pets-desktop.png');
      // The desktop menu keeps its height: a second shot shows the coats, Save and the last pets.
      if (!phone) {
        await save(editor).evaluate(el => el.scrollIntoView({ block: 'end' }));
        await captureTaskShot(menu, 'pets-desktop-2.png');
      }
    }
    if (!phone) {
      await page.setViewportSize({ width: 360, height: 780 });
      expect(await noHorizontalScroll(page)).toBe(true);
      expect(await clippedIn(editor)).toEqual([]);
    }
  });
});

test.describe('Supporter shop › Pets: the cats, the owl and the coats', () => {
  test.skip(process.env.PLAYWRIGHT_STATIC === 'true', 'Uses development-only routed owner and shop reads.');

  test('a cat and the owl at $3.99, each pet\'s coats at $1.99, and a coat without its pet says what it needs', async ({ page, context }, info) => {
    const flow = await supporterFlow(context, { owned: ['camp-dog'] });
    flow.payments().catalog.push(
      ...(['winged-cat', 'tabby-cat', 'owl'] as const).map(sku => ({ sku, amountMinor: 399, currency: 'USD' as const, renownPrice: null, maxPerAccount: 1 })),
      ...PET_IDS.flatMap(pet => Object.keys(PET_COATS[pet]).map(coat =>
        ({ sku: `coat:${pet}:${coat}` as const, amountMinor: 199, currency: 'USD' as const, renownPrice: null, maxPerAccount: 1 }))));
    flow.publish();
    const phone = info.project.name === 'mobile';
    if (phone) await page.setViewportSize({ width: 360, height: 780 });
    await page.goto('/game/'); await campReady(page);
    const menu = await openShopTab(await openSection(await openMenu(page, 'Inventory and shops'), 'Supporter shop'), 'Pets');
    const owl = menu.locator('article[data-sku="owl"]');
    await expect(owl.getByRole('heading', { name: 'Owl', exact: true })).toBeVisible();
    await expect(owl).toContainText('$3.99');
    await expect(owl.locator('[data-pet-atlas="owl"]')).toHaveCSS('background-image', /owl\.[a-f0-9]{10}\.png/);
    await expect(menu.locator('article[data-sku^="coat:"]')).toHaveCount(30);
    const rose = menu.locator('article[data-sku="coat:winged-cat:rose"]');
    await expect(rose).toContainText('Needs the Winged cat');
    await expect(rose.getByRole('button', { name: /^Buy/ })).toBeDisabled();
    const pearl = menu.locator('article[data-sku="coat:camp-dog:pearl"]');
    await expect(pearl).not.toContainText('Needs the');
    await expect(pearl.getByRole('button', { name: 'Buy Pearl coat for the Camp dog for $1.99', exact: true })).toBeEnabled();
    expect(await noHorizontalScroll(page)).toBe(true);
    await menu.locator('[data-coats-of="winged-cat"]').evaluate(el => el.scrollIntoView({ block: 'start' }));
    await captureTaskShot(menu, phone ? 'shop-pets-360.png' : 'shop-pets-desktop.png');
  });
});
