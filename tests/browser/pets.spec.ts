// Patch 2.0.7 Task 9: My gladiator › Cosmetics › Pets (approved mockup logs/pets-20261222/pet-mockup.html, screen 1) and the shop's cats,
// owl and coats. Task 10: the players' pets in camp (the last group below). Development-only routed owner reads and commands (`supporterFlow`), with this file's own `set-looks` and `set-pet`
// answers checked as SQL74 checks them.
import { expect, test, type BrowserContext, type Locator, type Page } from './fixtures';
import type { GameCommand } from '../../supabase/functions/_shared/contracts/commands';
import type { OwnerState, PublicActor, WorldSnapshot } from '../../supabase/functions/_shared/contracts/reads';
import { isPetId, petLineOf, petNameOf, PET_COATS, PET_IDS, type PetId, type PetWords } from '../../supabase/functions/_shared/domain/pets';
import { ownerFixture, worldFixture } from '../fixtures/domain';
import { supporterFlow, openShopTab } from './supporter-helpers';
import { SUPABASE_URL, isPresence, routeLiveReads, seedSession } from './live-routes';
import { campReady, openMenu, quietArrivals } from './shell-helpers';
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

// ---------------------------------------------------------------------------------------------------------------------------------
// Patch 2.0.8 Task 11: Wear and Try it on show a pet in the editor above the cards. Only the menu's own body scrolls to it: scrolling the
// dialog too moved the whole window up and left a band under its footer (seen at 1280 x 720 with a 1.5 scale).
test.describe('My gladiator › Cosmetics › Pets, on a short desktop window', () => {
  test.skip(process.env.PLAYWRIGHT_STATIC === 'true', 'Uses development-only routed owner reads and commands.');
  test.use({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1.5 });

  test('pressing a pet card button keeps the menu in place', async ({ page, context }, info) => {
    test.skip(info.project.name === 'mobile', 'The desktop menu window.');
    const flow = await supporterFlow(context, { owned: ['camp-dog', 'ember-hound'] });
    flow.owner.looks!.pet = 'camp-dog'; flow.publish();
    await petServer(context, flow);
    await page.goto('/game/'); await campReady(page);
    const editor = await openPets(page), dialog = page.locator('[data-menu-surface="gladiator"]');
    const body = dialog.getByTestId('menu-body'), shown = editor.locator('section').first();
    /** Where the dialog, its header and its footer stand, and every scroll outside the menu's body. */
    const frame = () => dialog.evaluate(panel => {
      const top = (el: Element) => Math.round(el.getBoundingClientRect().top), bottom = (el: Element) => Math.round(el.getBoundingClientRect().bottom);
      const outside: number[] = [];
      for (let node: Element | null = panel; node; node = node.parentElement) outside.push(node.scrollTop);
      return { dialog: top(panel), header: top(panel.querySelector('[data-testid="menu-title"]')!), footer: bottom(panel.querySelector('[data-menu-footer]')!),
        under: bottom(panel) - bottom(panel.querySelector('[data-menu-footer]')!), outside };
    });
    /** How far the shown pet's panel starts below the top of the menu's body (CSS px). */
    const below = () => shown.evaluate(el => el.getBoundingClientRect().top - el.closest('[data-testid="menu-body"]')!.getBoundingClientRect().top);

    for (const name of ['Wear, Ember hound', 'Try it on, Owl']) {
      // The cards are in view and the shown pet's panel starts above the menu's body.
      await body.evaluate(el => { el.scrollTop = el.scrollHeight; });
      const button = editor.getByRole('button', { name, exact: true });
      await button.evaluate(el => el.scrollIntoView({ block: 'nearest' }));
      const before = await frame();
      expect(await below(), name).toBeLessThan(0);
      await button.click();
      // The editor is still scrolled into view, inside the menu: its top comes to rest just below the top of the menu's body.
      await expect.poll(below, { message: name }).toBeGreaterThanOrEqual(0);
      await expect.poll(below, { message: name }).toBeLessThan(40);
      let last = NaN;
      await expect.poll(async () => { const at = await below(), rest = at === last; last = at; return rest; }, { intervals: [200] }).toBe(true);
      expect(await frame(), name).toEqual(before);
    }
  });
});

// Patch 2.0.7 Task 10: every animal in camp is somebody's pet (approved mockup logs/pets-20261222/pet-mockup.html, screen 2). A camp
// with Talia's winged cat Mochi, Dara's tabby cat Pepper staying in camp while Dara is out on the Woodland Path, Noor's owl with words
// a bubble must keep apart (Review Focus 4) and Vale's ember hound whose words cannot be read; signed in, Aster wears a camp dog.
// Development-only routed world, words and commands; the camp's clock frozen and reduced motion, so every pet stands still.
const PET_NOW = Date.UTC(2026, 11, 23, 8, 10);
const TALIA = '7a1c0f52-1d6e-4b3a-9c51-0a7b9c3e1f01', DARA = '7a1c0f52-1d6e-4b3a-9c51-0a7b9c3e1f02';
const NOOR = '7a1c0f52-1d6e-4b3a-9c51-0a7b9c3e1f03', VALE = '7a1c0f52-1d6e-4b3a-9c51-0a7b9c3e1f04';
const MOCHI = ['Talia saves me the warm spot by the fire.', 'Wings are for show. Naps are for real.', 'Pet me and I will purr for the whole camp.'];
const HEBREW = 'שלום לכולם, זה הינשוף של נור';
const OWL_LINES = ['   ', HEBREW, '🦉'.repeat(60), '漢'.repeat(60)];
const CAMP_PETS: Record<string, { name: string; pet: PetId; words: PetWords | 'fail' }> = {
  [TALIA]: { name: 'Talia', pet: 'winged-cat', words: { name: 'Mochi', lines: MOCHI, coat: null } },
  [DARA]: { name: 'Dara', pet: 'tabby-cat', words: { name: 'Pepper', lines: [], coat: 'sorrel' } },
  // A name of Hebrew letters breaks the name rule, and a line of spaces the line rule: neither is shown. The rest are (60 code points each).
  [NOOR]: { name: 'Noor', pet: 'owl', words: { name: 'שלום', lines: OWL_LINES, coat: null } },
  [VALE]: { name: 'Vale', pet: 'ember-hound', words: 'fail' },
};

function campActor(gladiatorId: string, name: string, location: PublicActor['location'], looks: PublicActor['looks'], extra: Partial<PublicActor> = {}): PublicActor {
  return { ...structuredClone(worldFixture.actors[0]), gladiatorId, name, location, level: 6, activityId: null, activityStatus: 'idle', startsAtMs: null,
    endsAtMs: null, visibleStage: null, resting: false, looks, ...extra };
}

const ASTER = '7a1c0f52-1d6e-4b3a-9c51-0a7b9c3e1f00';

const daraHome = () => campActor(DARA, 'Dara', 'training', { banner: null, pet: 'tabby-cat', petCoat: 'sorrel' });
const daraAway = () => campActor(DARA, 'Dara', 'expedition:woodland', { banner: null, pet: 'tabby-cat', petCoat: 'sorrel', petInCamp: true },
  { activityId: '7a1c0f52-1d6e-4b3a-9c51-0a7b9c3e1faa', activityStatus: 'active', startsAtMs: PET_NOW - 1_200_000, endsAtMs: PET_NOW + 3_600_000 });

/** The world with Dara gone on her trip or back home, given to the camp and to every later read. */
async function moveDara(page: Page, camp0: Awaited<ReturnType<typeof petCamp>>, dara: PublicActor, revision: string) {
  const world = { ...camp0.world, revision, actors: camp0.world.actors.map(actor => actor.gladiatorId === DARA ? dara : actor) };
  camp0.live.setWorld(world);
  await page.evaluate(next => window.__cloudiatorCamp!.setWorld(next), world);
}

/**
 * Moves the camp's clock on from `from` in 200 ms steps, a drawn frame at each, noting Dara, Dara's pets and the number of pets: until
 * Dara has been gone for `goneMs`, or (with `goneMs` null) until Dara stands in camp with the pet beside.
 */
const walkClock = (page: Page, from: number, goneMs: number | null) => page.evaluate(async ([from, goneMs, dara]) => {
  const hook = window.__cloudiatorCamp!, samples = [];
  let gone: number | null = null;
  for (let at = from; at < from + 240_000; at += 200) {
    hook.freezeClock(at);
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const state = hook.state()!, owner = state.actors.find(actor => actor.id === dara) ?? null;
    const pets = state.pets.filter(pet => pet.ownerId === dara);
    samples.push({ at, pets, total: state.pets.length, owner: owner && { x: owner.x, y: owner.y, walking: owner.walking } });
    if (!owner) gone ??= at;
    if (goneMs !== null ? gone !== null && at >= gone + goneMs
      : owner && !owner.walking && pets[0] && Math.hypot(pets[0].x - owner.x, pets[0].y - owner.y) <= 2) return samples;
  }
  throw new Error('the walk did not end');
}, [from, goneMs, DARA] as const);

/**
 * Dara's pet is drawn once in every sample and never moves more than a tile from the one before; only between two spots both beside
 * Dara may it hop up to two, as a following pet does when its owner sets off or arrives (2.0.7; 1.97 tiles at most as measured).
 */
function expectNoJump(samples: Awaited<ReturnType<typeof walkClock>>, before?: { x: number; y: number }) {
  let last = before;
  for (const { at, pets, owner } of samples) {
    expect(pets, `drawn once at ${at - PET_NOW}`).toHaveLength(1);
    const [pet] = pets, beside = (p: { x: number; y: number }) => !!owner && Math.hypot(p.x - owner.x, p.y - owner.y) <= 2;
    if (last) expect(Math.hypot(pet.x - last.x, pet.y - last.y), `step at ${at - PET_NOW}`).toBeLessThanOrEqual(beside(last) && beside(pet) ? 2 : 1);
    last = pet;
  }
}

/**
 * The camp above, for a visitor or for Aster signed in; `pet_words` and `report-pet` answered here, as SQL74 answers them. `aster`: Aster's
 * gladiator is in a visitor's camp too; `crowd`: more gladiators after the four above; `asDara`: signed in as Dara (out on her trip,
 * Pepper left in camp), with these looks of her own. `daraHome`: Dara has not left yet; `motion`: things move (no reduced motion).
 */
async function petCamp(page: Page, context: BrowserContext,
  options: { signedIn?: boolean; aster?: boolean; crowd?: PublicActor[]; asDara?: NonNullable<OwnerState['looks']>; words?: Record<string, PetWords>;
    daraHome?: boolean; motion?: boolean } = {}) {
  const { signedIn = !!options.asDara, aster = signedIn && !options.asDara, crowd = [] } = options;
  await quietArrivals(context);
  const owner = signedIn ? structuredClone(ownerFixture) : null;
  if (owner) {
    await seedSession(context);
    owner.gladiatorId = options.asDara ? DARA : ASTER;
    if (options.asDara) owner.name = 'Dara';
    owner.looks = options.asDara ?? { banner: null, pet: 'camp-dog', owned: ['camp-dog'], bagSlotsBought: 0 };
  }
  const world: WorldSnapshot = { revision: 'pets-1', serverNowMs: PET_NOW, slotIndex: Math.floor(PET_NOW / 4_800_000), actors: [
    ...(aster ? [campActor(ASTER, ownerFixture.name, 'camp', { banner: null, pet: 'camp-dog' })] : []),
    campActor(TALIA, 'Talia', 'training', { banner: null, pet: 'winged-cat' }),
    options.daraHome ? daraHome() : daraAway(),
    campActor(NOOR, 'Noor', 'training', { banner: null, pet: 'owl' }),
    campActor(VALE, 'Vale', 'training', { banner: null, pet: 'ember-hound' }),
    ...crowd,
  ] };
  const live = await routeLiveReads(context, { owner, world, serverNowMs: () => PET_NOW });
  const wordReads: string[][] = [];
  await context.route(`${SUPABASE_URL}/rest/v1/pet_words*`, async route => {
    if (route.request().method() === 'OPTIONS') return route.fallback();
    const url = new URL(route.request().url()), list = (key: string) => (url.searchParams.get(key) ?? '').replace(/^in\.\(|\)$/g, '').split(',')
      .map(item => item.replace(/"/g, '')).filter(Boolean);
    const ids = list('gladiator_id'), pets = list('pet');
    wordReads.push(ids);
    const headers = { 'access-control-allow-origin': '*' };
    if (ids.some(id => CAMP_PETS[id]?.words === 'fail')) return route.fulfill({ status: 500, headers, contentType: 'application/json', body: '{"message":"down"}' });
    const rows = ids.flatMap(id => {
      const sample = CAMP_PETS[id], words = options.words?.[id] ?? sample?.words;
      return sample && words && words !== 'fail' && pets.includes(sample.pet) ? [{ gladiator_id: id, pet: sample.pet, ...words }] : [];
    });
    return route.fulfill({ status: 200, headers, contentType: 'application/json', body: JSON.stringify(rows) });
  });
  const reports: GameCommand[] = [], reported = new Set<string>();
  await context.route(`${SUPABASE_URL}/functions/v1/game-command`, async route => {
    const request = route.request();
    if (request.method() !== 'POST' || isPresence(request)) return route.fallback();
    const command = request.postDataJSON() as GameCommand;
    if (command.kind !== 'report-pet') return route.fallback();
    reports.push(command);
    const answer = (value: unknown, status = 200) => route.fulfill({ status, headers: { 'access-control-allow-origin': '*' }, contentType: 'application/json', body: JSON.stringify(value) });
    if (!owner) return answer({ ok: false, code: 'unauthenticated' }, 401);
    if (command.gladiatorId === owner.gladiatorId) return answer({ ok: false, code: 'own-pet' }, 409);
    const key = `${command.gladiatorId}:${command.pet}`;
    if (reported.has(key)) return answer({ ok: false, code: 'already-reported' }, 409);
    reported.add(key);
    return answer({ ok: true, receiptId: command.operationId, value: { reported: true } });
  });
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
  await page.emulateMedia({ reducedMotion: options.motion ? 'no-preference' : 'reduce' });
  await page.goto('/game/');
  await campReady(page);
  await page.waitForFunction(() => window.__cloudiatorShell?.clock.synced() === true && !!window.__cloudiatorCamp?.world());
  await page.evaluate(at => window.__cloudiatorCamp!.freezeClock(at), PET_NOW);
  return { owner, world, live, wordReads, reports, errors };
}

const camp = (page: Page) => page.evaluate(() => window.__cloudiatorCamp!.state()!);
const frames = (page: Page) => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
const petBubble = (page: Page) => page.getByTestId('pet-bubble');
const petButtonOf = (page: Page, label: string) => page.getByRole('button', { name: label, exact: true });

/** Centre the camera on a drawn pet (zoom 2) and wait for its button; the pet's ground position and its button's centre in page px. */
async function centerPet(page: Page, gladiatorId: string) {
  await expect.poll(async () => (await camp(page)).pets.some(pet => pet.ownerId === gladiatorId), { message: `${gladiatorId}'s pet is drawn` }).toBe(true);
  const pet = (await camp(page)).pets.find(candidate => candidate.ownerId === gladiatorId)!;
  await page.evaluate(([x, y]) => window.__cloudiatorCamp!.centerOn(x, y, 2), [pet.x, pet.y] as const);
  await frames(page);
  await expect(page.locator(`[data-testid="pet-control"][data-pet="${gladiatorId}"]`)).toBeAttached();
  await expect.poll(async () => (await camp(page)).campLife.controls.some(control => control.gladiatorId === gladiatorId)).toBe(true);
  const control = (await camp(page)).campLife.controls.find(candidate => candidate.gladiatorId === gladiatorId)!;
  const canvas = (await page.locator('canvas').boundingBox())!;
  return { pet, at: { x: canvas.x + control.x, y: canvas.y + control.y }, size: control.size };
}

/** Open a pet's bubble as a hand would: hover with a mouse, a tap on a phone. */
async function openPetBubble(page: Page, gladiatorId: string, phone: boolean) {
  const { at } = await centerPet(page, gladiatorId);
  if (phone) await page.touchscreen.tap(at.x, at.y);
  else await page.mouse.move(at.x, at.y);
  await expect(petBubble(page)).toHaveAttribute('data-pet', gladiatorId);
  return at;
}

/** The bubble lies inside the view and inside its own box: nothing runs out of it on a 360 px phone. */
async function expectBubbleInside(page: Page) {
  const box = (await petBubble(page).boundingBox())!, view = page.viewportSize()!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(view.width + 0.5);
  expect(box.y).toBeGreaterThanOrEqual(0);
  expect(box.y + box.height).toBeLessThanOrEqual(view.height + 0.5);
  expect(await petBubble(page).evaluate(el => [...el.querySelectorAll('div, p, button')].filter(child =>
    child.scrollWidth > child.clientWidth + 1 || child.getBoundingClientRect().right > el.getBoundingClientRect().right + 0.5).length)).toBe(0);
}

test.describe('Camp › every animal is somebody\'s pet', () => {
  test.skip(process.env.PLAYWRIGHT_STATIC === 'true', 'Uses development-only routed reads and commands, and the camp harness.');
  test.beforeEach(async ({ page }, info) => {
    if (info.project.name === 'mobile') await page.setViewportSize({ width: 360, height: 740 });
    test.setTimeout(90_000);
  });

  test('a pet says its name, whose it is and its next line; Pet shows hearts and its reaction; Report asks once and thanks', async ({ page, context }, info) => {
    const phone = info.project.name === 'mobile';
    const camp0 = await petCamp(page, context, { signedIn: true });
    // No camp animal of its own: only the players' pets, each once, in its coat.
    await expect.poll(async () => (await camp(page)).pets.map(pet => pet.ownerId).sort()).toEqual([camp0.owner!.gladiatorId, TALIA, DARA, NOOR, VALE].sort());
    expect((await camp(page)).pets.find(pet => pet.ownerId === DARA)).toMatchObject({ pet: 'tabby-cat', coat: 'sorrel', stays: true });
    // The owl's own sheet loads when an owl is first drawn.
    expect((await camp(page)).pets.find(pet => pet.ownerId === NOOR)).toMatchObject({ pet: 'owl', atlas: 'owl' });

    const at = await openPetBubble(page, TALIA, phone);
    await expect(page.getByTestId('pet-bubble-name')).toHaveText('Mochi');
    await expect(page.getByTestId('pet-bubble-owner')).toHaveText("Talia's winged cat");
    await expect(page.getByTestId('pet-bubble-line')).toHaveText(MOCHI[0]);
    await expect(page.getByTestId('pet-talk-live')).toHaveText(`Mochi, Talia's winged cat: ${MOCHI[0]}`);
    await expectBubbleInside(page);
    await captureTaskShot(page, phone ? 'task10-hover-bubble-360.png' : 'task10-hover-bubble-desktop.png');
    // Pressing the open pet again is its next line.
    if (phone) await page.touchscreen.tap(at.x, at.y); else await page.mouse.click(at.x, at.y);
    await expect(page.getByTestId('pet-bubble-line')).toHaveText(MOCHI[1]);

    await page.getByTestId('pet-bubble-pet').click();
    await expect(page.getByTestId('pet-bubble-reaction')).toHaveText('Mochi purrs.');
    await expect(page.getByTestId('pet-talk-live')).toHaveText('Mochi purrs.');
    await expect.poll(async () => (await camp(page)).campLife).toMatchObject({ reacting: TALIA, hearts: 3 });
    await captureTaskShot(page, phone ? 'task10-pet-hearts-360.png' : 'task10-pet-hearts-desktop.png');
    await expect(page.getByTestId('pet-bubble-line')).toBeVisible({ timeout: 5_000 });
    expect((await camp(page)).campLife.hearts).toBe(0);

    await page.getByTestId('pet-report').click();
    await expect(page.getByTestId('pet-report-ask')).toContainText("Report Mochi's words to the crew?");
    await page.getByTestId('pet-report-confirm').click();
    await expect(page.getByTestId('pet-report-answer')).toHaveText('Thanks. The crew will take a look.');
    await expect(page.getByTestId('pet-report')).toHaveCount(0);
    expect(camp0.reports.map(({ operationId: _id, ...command }) => command)).toEqual([{ kind: 'report-pet', gladiatorId: TALIA, pet: 'winged-cat' }]);
    // Petting sent nothing.
    expect(camp0.reports).toHaveLength(1);

    // A second report of the same words, after a reload, is told why not.
    await page.reload(); await campReady(page);
    await page.evaluate(at => window.__cloudiatorCamp!.freezeClock(at), PET_NOW);
    await openPetBubble(page, TALIA, phone);
    await page.getByTestId('pet-report').click();
    await page.getByTestId('pet-report-confirm').click();
    await expect(page.getByTestId('pet-report-answer')).toHaveText('You have reported these words already. The crew will take a look.');

    // Your own pet has no Report; with no words of its own it is a "Camp dog" and says its kind's line.
    await page.keyboard.press('Escape');
    await openPetBubble(page, camp0.owner!.gladiatorId, phone);
    await expect(page.getByTestId('pet-bubble-name')).toHaveText('Camp dog');
    await expect(page.getByTestId('pet-bubble-owner')).toHaveText("Aster's camp dog");
    await expect(page.getByTestId('pet-bubble-line')).toHaveText('Woof!');
    await expect(page.getByTestId('pet-bubble-pet')).toBeVisible();
    await expect(page.getByTestId('pet-report')).toHaveCount(0);
    // The only console line is the browser's note of the server's 409 for the second report.
    expect(camp0.errors.filter(text => !/Failed to load resource: the server responded with a status of 409/.test(text))).toEqual([]);
  });

  test('a visitor reads and pets a pet but never reports; a pet whose words cannot be read shows its kind and no error', async ({ page, context }, info) => {
    const phone = info.project.name === 'mobile';
    const posts: string[] = [];
    page.on('request', request => {
      if (request.method() === 'POST' && new URL(request.url()).pathname.endsWith('/functions/v1/game-command') && !isPresence(request)) posts.push(request.url());
    });
    const visitor = await petCamp(page, context);
    await openPetBubble(page, TALIA, phone);
    await expect(page.getByTestId('pet-bubble-name')).toHaveText('Mochi');
    await expect(page.getByTestId('pet-report')).toHaveCount(0);
    await page.getByTestId('pet-bubble-pet').click();
    await expect(page.getByTestId('pet-bubble-reaction')).toHaveText('Mochi purrs.');
    await page.keyboard.press('Escape');
    await expect(petBubble(page)).toHaveCount(0);

    await openPetBubble(page, VALE, phone);
    await expect(page.getByTestId('pet-bubble-name')).toHaveText('Ember hound');
    await expect(page.getByTestId('pet-bubble-owner')).toHaveText("Vale's ember hound");
    await expect(page.getByTestId('pet-bubble-line')).toHaveCount(0);
    await expect(petBubble(page)).not.toContainText(/error|wrong|could not|failed/i);
    await expect(page.getByTestId('pet-bubble-pet')).toBeVisible();
    expect(visitor.wordReads.some(ids => ids.includes(VALE))).toBe(true);
    expect(posts).toEqual([]);
    expect(visitor.errors.filter(text => !/500|Failed to load resource/.test(text))).toEqual([]);
  });

  test('words of spaces, Hebrew, emoji or 60 wide characters: shown or left out as the rule says, inside a 360 px bubble, each line in its own direction (Review Focus 4)', async ({ page, context }, info) => {
    const phone = info.project.name === 'mobile';
    const at = await petCamp(page, context).then(() => openPetBubble(page, NOOR, phone));
    // The Hebrew name breaks the name rule: the owl shows its kind. The line of spaces is left out: three lines, three dots.
    await expect(page.getByTestId('pet-bubble-name')).toHaveText('Owl');
    await expect(page.getByTestId('pet-bubble-owner')).toHaveText("Noor's owl");
    await expect(petBubble(page).locator('[data-dot]')).toHaveCount(3);
    const direction = (testId: string) => page.getByTestId(testId).evaluate(el => getComputedStyle(el).direction);
    await expect(page.getByTestId('pet-bubble-line')).toHaveText(HEBREW);
    expect(await direction('pet-bubble-line')).toBe('rtl');
    expect(await direction('pet-bubble-name')).toBe('ltr');
    expect(await direction('pet-bubble-owner')).toBe('ltr');
    await expectBubbleInside(page);
    for (const line of OWL_LINES.slice(2)) {
      if (phone) await page.touchscreen.tap(at.x, at.y); else await page.mouse.click(at.x, at.y);
      await expect(page.getByTestId('pet-bubble-line')).toHaveText(line);
      expect(await direction('pet-bubble-line')).toBe('ltr');
      await expectBubbleInside(page);
    }
    if (phone) expect(await noHorizontalScroll(page)).toBe(true);
  });

  // 2.0.7 final review (issue 8): a line of 60 code points may be one letter with 59 combining marks stacked into a tower. Each text box
  // of the bubble clips what reaches beyond it (a little room above and below kept, so niqqud and other marks show whole). Since 2.0.8
  // the line rule refuses four or more marks in a row (`petLineOf`), so that line is never drawn; the tallest one allowed (three marks a
  // letter) is painted a colour the camp never has, and none of it may show outside.
  test('a line of one letter and 59 stacked marks stays inside its bubble; a line with niqqud shows whole', async ({ page, context }, info) => {
    const phone = info.project.name === 'mobile';
    const stacked = 'a' + '\u0301\u0300\u0302\u0303\u0308\u030A\u030B\u030C\u0306\u0307'.repeat(6).slice(0, 59);
    const niqqud = 'שָׁלוֹם לְכֻלָּם, אֲנִי הַיַּנְשׁוּף';
    expect([...stacked]).toHaveLength(60);
    expect(petLineOf(stacked)).toBeNull();
    // Fifteen letters with three marks each: the most code points (60) and marks in a row (3) a line may have.
    const tallest = 'a\u0301\u0302\u030A'.repeat(15);
    expect(petLineOf(tallest)).toBe(tallest);
    const at = await petCamp(page, context, { words: { [NOOR]: { name: 'Hoot', lines: [stacked, tallest, niqqud], coat: null } } }).then(() => openPetBubble(page, NOOR, phone));
    const line = page.getByTestId('pet-bubble-line');
    // The stacked line is left out: the bubble opens on the next one, of two.
    await expect(line).toHaveText(tallest);
    await expect(petBubble(page).locator('[data-dot]')).toHaveCount(2);
    await expectBubbleInside(page);
    await line.evaluate(el => { (el as HTMLElement).style.color = '#ff00ff'; });
    await frames(page);
    const spilled = async () => {
      const shot = (await page.screenshot()).toString('base64');
      const box = (await petBubble(page).boundingBox())!;
      return page.evaluate(async ([data, bubble]) => {
        const image = new Image();
        image.src = `data:image/png;base64,${data}`;
        await image.decode();
        const canvas = document.createElement('canvas');
        canvas.width = image.width; canvas.height = image.height;
        const context2d = canvas.getContext('2d')!;
        context2d.drawImage(image, 0, 0);
        const { data: pixels } = context2d.getImageData(0, 0, image.width, image.height);
        const scale = image.width / window.innerWidth;
        let outside = 0, inside = 0;
        for (let y = 0; y < image.height; y++) for (let x = 0; x < image.width; x++) {
          const i = (y * image.width + x) * 4;
          if (!(pixels[i] > 200 && pixels[i + 1] < 90 && pixels[i + 2] > 200)) continue;
          const px = x / scale, py = y / scale;
          if (px >= bubble.x - 2 && px <= bubble.x + bubble.width + 2 && py >= bubble.y - 2 && py <= bubble.y + bubble.height + 2) inside++; else outside++;
        }
        return { inside, outside };
      }, [shot, box] as const);
    };
    const seen = await spilled();
    await captureTaskShot(page, phone ? 'item8-tallest-marks-painted-360.png' : 'item8-tallest-marks-painted-desktop.png');
    expect(seen.inside).toBeGreaterThan(0);
    expect(seen.outside).toBe(0);
    await line.evaluate(el => { (el as HTMLElement).style.color = ''; });
    await captureTaskShot(page, phone ? 'item8-tallest-marks-360.png' : 'item8-tallest-marks-desktop.png');
    // The next line: Hebrew with niqqud, in its own direction, whole and wrapped inside the bubble.
    if (phone) await page.touchscreen.tap(at.x, at.y); else await page.mouse.click(at.x, at.y);
    await expect(line).toHaveText(niqqud);
    expect(await line.evaluate(el => getComputedStyle(el).direction)).toBe('rtl');
    await expectBubbleInside(page);
    await captureTaskShot(page, phone ? 'item8-niqqud-360.png' : 'item8-niqqud-desktop.png');
  });

  test('keyboard: each pet on screen has a button with its owner\'s words; Tab reaches Pet and Report, Escape returns to the pet', async ({ page, context }) => {
    await petCamp(page, context, { signedIn: true });
    await centerPet(page, TALIA);
    const talia = petButtonOf(page, "Talia's winged cat");
    await talia.focus();
    await expect(petBubble(page)).toHaveAttribute('data-pet', TALIA);
    await expect.poll(async () => (await camp(page)).campLife.ring).toBe(TALIA);
    await expect(page.getByTestId('pet-bubble-line')).toHaveText(MOCHI[0]);
    await talia.press('Enter');
    await expect(page.getByTestId('pet-bubble-line')).toHaveText(MOCHI[1]);
    await page.keyboard.press('Tab');
    expect(await focusName(page)).toBe('Report');
    await page.keyboard.press('Tab');
    expect(await focusName(page)).toBe('Pet');
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('pet-bubble-reaction')).toHaveText('Mochi purrs.');
    // The bubble stays while the keyboard is in it, past the 260 ms a pointer gets.
    await page.waitForTimeout(600);
    await expect(petBubble(page)).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(petBubble(page)).toHaveCount(0);
    await expect(talia).toBeFocused();
    // Back on the pet's button, the gold ring marks it, its bubble stays closed, and no box is drawn round the button.
    await expect.poll(async () => (await camp(page)).campLife.ring).toBe(TALIA);
    await frames(page);
    await expect(petBubble(page)).toHaveCount(0);
    await expect(talia).toHaveCSS('outline-style', 'none');
    // Every pet on screen has its button, named for whose it is.
    const labels = await page.locator('[data-testid="pet-control"]:not([hidden])').evaluateAll(buttons => buttons.map(button => button.getAttribute('aria-label')));
    expect(labels.length).toBeGreaterThan(0);
    expect(labels).toContain("Talia's winged cat");
    for (const label of labels) expect(label).toMatch(/^[A-Za-z]+'s (camp dog|ember hound|Christmas deer|winged cat|tabby cat|owl)$/);
  });

  test('a pet that stays in camp strolls by the campfire and the tents, in the same place for every viewer and as its trip started', async ({ page, context, browser }, info) => {
    const phone = info.project.name === 'mobile';
    await petCamp(page, context, { signedIn: true });
    const staying = async (target: Page) => (await camp(target)).pets.filter(pet => pet.ownerId === DARA);
    await expect.poll(async () => (await staying(page)).length).toBe(1);
    const [pepper] = await staying(page);
    // With reduced motion it stands still at its first stop: by the campfire (25, 35).
    expect(pepper).toMatchObject({ stays: true, action: 'idle' });
    expect(Math.hypot(pepper.x - 0.5 - 25, pepper.y - 0.5 - 35)).toBeLessThanOrEqual(3.5);
    const blocked = new Set((await camp(page)).blocked);
    expect(blocked.has(`${Math.floor(pepper.x)},${Math.floor(pepper.y)}`)).toBe(false);
    await openPetBubble(page, DARA, phone);
    await expect(page.getByTestId('pet-bubble-name')).toHaveText('Pepper');
    await expect(page.getByTestId('pet-bubble-owner')).toHaveText("Dara's tabby cat");
    await expect(page.getByTestId('pet-bubble-line')).toHaveText('Mrrow.');
    // Escape in the bubble closes it, and it stays closed under the pointer.
    await page.getByTestId('pet-bubble-pet').focus();
    await page.keyboard.press('Escape');
    await expect(petBubble(page)).toHaveCount(0);
    await frames(page);
    await expect(petBubble(page)).toHaveCount(0);
    await captureTaskShot(page, phone ? 'task10-staying-pet-360.png' : 'task10-staying-pet-desktop.png');

    // Another viewer (a visitor on another device) sees Pepper at the same place.
    const otherContext = await browser.newContext({ ...info.project.use, baseURL: info.project.use.baseURL });
    try {
      const other = await otherContext.newPage();
      await petCamp(other, otherContext);
      await expect.poll(async () => (await staying(other)).map(({ x, y }) => [x, y])).toEqual([[pepper.x, pepper.y]]);
    } finally { await otherContext.close(); }

    // Later worlds of the same trip (a new slot, the owner's choices changed only for later trips) keep Pepper where its trip put it, once.
    await page.evaluate(([at, dara]) => {
      const hook = window.__cloudiatorCamp!, world = hook.world()!;
      hook.setWorld({ ...world, revision: 'pets-2', slotIndex: world.slotIndex + 1, serverNowMs: at,
        actors: world.actors.map(actor => actor.gladiatorId === dara ? { ...actor, level: actor.level + 1 } : actor) });
      hook.freezeClock(at);
    }, [PET_NOW + 4_800_000, DARA] as const);
    await frames(page);
    await expect.poll(async () => (await staying(page)).map(({ x, y }) => [x, y])).toEqual([[pepper.x, pepper.y]]);
    // Home again, Pepper walks beside Dara (one pet, never two).
    await page.evaluate(dara => {
      const hook = window.__cloudiatorCamp!, world = hook.world()!;
      hook.setWorld({ ...world, revision: 'pets-3', actors: world.actors.map(actor => actor.gladiatorId === dara
        ? { ...actor, location: 'training' as const, activityId: null, activityStatus: 'idle' as const, startsAtMs: null, endsAtMs: null } : actor) });
    }, DARA);
    await expect.poll(async () => (await staying(page)).map(pet => pet.stays)).toEqual([false]);
  });

  // Patch 2.0.9: a pet left in camp walks back from the gate. The clock is moved a fifth of a second at a time, with motion on.
  test('a pet left in camp follows to the gate, looks out and walks back', async ({ page, context, browser }, info) => {
    test.setTimeout(240_000);
    const camp0 = await petCamp(page, context, { daraHome: true, motion: true });
    await expect.poll(async () => (await camp(page)).pets.some(pet => pet.ownerId === DARA)).toBe(true);
    await moveDara(page, camp0, daraAway(), 'pets-out');
    const samples = await walkClock(page, PET_NOW, 90_000);
    expectNoJump(samples);
    const gone = samples.findIndex(sample => !sample.owner);
    expect(gone, 'Dara was seen walking out').toBeGreaterThan(5);
    expect(samples[gone - 1].pets[0].stays).toBe(false);
    // It looks out for a second where it stopped, then walks back.
    const looking = samples.slice(gone, gone + 5).map(sample => sample.pets[0]);
    expect(looking.map(pet => [pet.stays, pet.action])).toEqual(looking.map(() => [true, 'idle']));
    expect(new Set(looking.map(pet => `${pet.x},${pet.y}`)).size).toBe(1);
    expect(samples[gone + 6].pets[0].action).toBe('walk');
    // It ends on its round: where someone who loads now sees it.
    const last = samples.at(-1)!;
    const otherContext = await browser.newContext({ ...info.project.use, baseURL: info.project.use.baseURL });
    try {
      const other = await otherContext.newPage();
      if (info.project.name === 'mobile') await other.setViewportSize({ width: 360, height: 740 });
      await petCamp(other, otherContext, { motion: true });
      await other.evaluate(at => window.__cloudiatorCamp!.freezeClock(at), last.at);
      await expect.poll(async () => (await camp(other)).pets.filter(pet => pet.ownerId === DARA).map(({ x, y }) => [x, y]))
        .toEqual([[last.pets[0].x, last.pets[0].y]]);
    } finally { await otherContext.close(); }
    expect(camp0.errors).toEqual([]);
  });

  test('a viewer who loads mid-trip sees it already strolling', async ({ page, context }) => {
    await petCamp(page, context, { motion: true });
    await expect.poll(async () => (await camp(page)).pets.filter(pet => pet.ownerId === DARA).map(pet => pet.stays)).toEqual([true]);
    // On its round by the fire (25, 35) and the tents from the first frame: no walk from the gate.
    const seen = await page.evaluate(async ([from, dara]) => {
      const hook = window.__cloudiatorCamp!, spots = [];
      for (let at = from; at < from + 20_000; at += 500) {
        hook.freezeClock(at);
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        spots.push(hook.state()!.pets.find(pet => pet.ownerId === dara)!);
      }
      return spots;
    }, [PET_NOW, DARA] as const);
    for (const pet of seen) expect(Math.hypot(pet.x - 25.5, pet.y - 35.5)).toBeLessThan(12);
  });

  test('if the owner turns back it follows again', async ({ page, context }) => {
    test.setTimeout(240_000);
    const camp0 = await petCamp(page, context, { daraHome: true, motion: true });
    await expect.poll(async () => (await camp(page)).pets.some(pet => pet.ownerId === DARA)).toBe(true);
    await moveDara(page, camp0, daraAway(), 'pets-out');
    const out = await walkClock(page, PET_NOW, 8_000);
    expectNoJump(out);
    expect(out.at(-1)!.pets[0]).toMatchObject({ stays: true, action: 'walk' });
    await moveDara(page, camp0, daraHome(), 'pets-back');
    const back = await walkClock(page, out.at(-1)!.at + 200, null);
    expectNoJump(back, out.at(-1)!.pets[0]);
    expect(back.every(sample => !sample.pets[0].stays)).toBe(true);
  });

  test('it stays within the 40 pets drawn', async ({ page, context }) => {
    test.setTimeout(240_000);
    // Forty other gladiators with pets, their ids before Dara's: signed in as Dara, Dara's own pet is one of the forty.
    const crowd = Array.from({ length: 40 }, (_, i) => campActor(`0a000000-0000-4000-8000-${String(i + 1).padStart(12, '0')}`,
      `Guest${i}`, 'camp', { banner: null, pet: 'camp-dog' }));
    const camp0 = await petCamp(page, context, { daraHome: true, motion: true, crowd,
      asDara: { banner: null, pet: 'tabby-cat', owned: ['tabby-cat'], bagSlotsBought: 0, petStays: true } });
    await expect.poll(async () => (await camp(page)).pets.length, { timeout: 20_000 }).toBe(40);
    await moveDara(page, camp0, daraAway(), 'pets-out');
    const samples = await walkClock(page, PET_NOW, 5_000);
    expectNoJump(samples);
    expect(Math.max(...samples.map(sample => sample.total))).toBe(40);
    expect(samples.at(-1)!.pets[0].stays).toBe(true);
  });

  // Fix round 1 (Review Focus 1, the owner's own view): Dara left Pepper, a sorrel tabby, in camp. Mid-trip she gives Pepper the ink coat,
  // then wears the owl. Her own camp draws Pepper as the trip started, in sorrel, at the stop everyone else sees.
  test('your pet left in camp stays as your trip started in your own camp too, whatever you change mid-trip (Review Focus 1)', async ({ page, context, browser }, info) => {
    const owned = ['tabby-cat', 'owl', 'coat:tabby-cat:sorrel', 'coat:tabby-cat:ink'] as NonNullable<OwnerState['looks']>['owned'];
    const pepper = (coat: string) => ({ 'tabby-cat': { name: 'Pepper', lines: [], coat } });
    const drawn = async (target: Page) => (await camp(target)).pets.filter(pet => pet.ownerId === DARA).map(({ pet, coat, stays, x, y }) => ({ pet, coat, stays, x, y }));
    // What a visitor sees.
    const otherContext = await browser.newContext({ ...info.project.use, baseURL: info.project.use.baseURL });
    let seen: Awaited<ReturnType<typeof drawn>>;
    try {
      const other = await otherContext.newPage();
      if (info.project.name === 'mobile') await other.setViewportSize({ width: 360, height: 740 });
      await petCamp(other, otherContext);
      await expect.poll(async () => (await drawn(other)).length).toBe(1);
      seen = await drawn(other);
    } finally { await otherContext.close(); }
    expect(seen).toEqual([expect.objectContaining({ pet: 'tabby-cat', coat: 'sorrel', stays: true })]);
    // Dara, signed in, after giving Pepper the ink coat: the same Pepper at the same stop.
    const { live } = await petCamp(page, context, { asDara: { banner: null, pet: 'tabby-cat', owned, bagSlotsBought: 0, petStays: true, pets: pepper('ink') } });
    await expect.poll(async () => drawn(page)).toEqual(seen);
    // Then wearing the owl (and Pepper to come along next time): still Pepper, in sorrel, where her trip left it.
    live.setOwner({ ...structuredClone(ownerFixture), gladiatorId: DARA, name: 'Dara',
      looks: { banner: null, pet: 'owl', owned, bagSlotsBought: 0, petStays: false, pets: pepper('ink') } });
    await page.reload();
    await campReady(page);
    await page.waitForFunction(() => window.__cloudiatorShell?.clock.synced() === true && !!window.__cloudiatorCamp?.world());
    await page.evaluate(at => window.__cloudiatorCamp!.freezeClock(at), PET_NOW);
    await expect.poll(async () => drawn(page)).toEqual(seen);
    // Her Pets screen shows her own current choice: the owl is worn.
    const editor = await openPets(page);
    await expect(editor.getByRole('heading', { name: 'Your owl' })).toBeVisible();
  });

  // Fix round 1 (controller finding 4): the 40 pets drawn are chosen with your own first, then placed in owner id order, so two pets that
  // walk beside their owners stand on the same tiles on every screen, whoever is signed in.
  test('pets beside their owners stand on the same tiles for every viewer, whoever is signed in', async ({ page, context, browser }, info) => {
    const kinds: PetId[] = ['camp-dog', 'ember-hound', 'winged-cat', 'tabby-cat'];
    // Thirty-five idle gladiators whose ids come before Aster's, gathered about the camp with Aster.
    const crowd = Array.from({ length: 35 }, (_, i) => campActor(`0a000000-0000-4000-8000-${String(i + 1).padStart(12, '0')}`,
      `Guest${String.fromCharCode(65 + i)}`, 'camp', { banner: null, pet: kinds[i % kinds.length] }));
    await petCamp(page, context, { signedIn: true, crowd });
    const following = async (target: Page) => (await camp(target)).pets.filter(pet => !pet.stays)
      .map(({ ownerId, x, y }) => `${ownerId} ${x.toFixed(3)},${y.toFixed(3)}`).sort();
    // Every placed owner's pet is drawn (Aster, the crowd, Talia, Noor and Vale), the owl too once its atlas is in.
    await expect.poll(async () => (await following(page)).length, { timeout: 20_000 }).toBe(39);
    const signedIn = await following(page);
    const otherContext = await browser.newContext({ ...info.project.use, baseURL: info.project.use.baseURL });
    try {
      const other = await otherContext.newPage();
      if (info.project.name === 'mobile') await other.setViewportSize({ width: 360, height: 740 });
      await petCamp(other, otherContext, { aster: true, crowd });
      await expect.poll(async () => following(other), { timeout: 20_000 }).toEqual(signedIn);
    } finally { await otherContext.close(); }
  });

  // Fix round 1 (controller finding 5): a merchant's bubble stays until it is dismissed (2.0.2). A pet under the pointer only rings, as an
  // NPC under the pointer does; a click or tap on the pet opens its bubble in place of the merchant's, as one on another NPC does.
  test('a pet under the pointer leaves a merchant\'s bubble open; a click or tap on the pet answers in its place', async ({ page, context }, info) => {
    const phone = info.project.name === 'mobile';
    // Signed in: a merchant's bubble has its Shop button.
    await petCamp(page, context, { signedIn: true });
    const state = await camp(page);
    const merchants = state.actors.filter(actor => ['npc:smith', 'npc:armorer', 'npc:healer'].includes(actor.id));
    const drawnPets = state.pets.filter(pet => pet.ownerId !== NOOR && pet.ownerId !== ASTER);
    expect(merchants.length).toBeGreaterThan(0);
    expect(drawnPets.length).toBeGreaterThan(0);
    // The nearest merchant and pet at least three tiles apart, both in view at a zoom that fits them, the merchant clear of every pet's area.
    const pairs = merchants.flatMap(merchant => drawnPets.map(pet => ({ merchant, pet, gap: Math.hypot(merchant.x - pet.x, merchant.y - pet.y) })))
      .filter(pair => pair.gap >= 3).sort((a, b) => a.gap - b.gap);
    const view = page.viewportSize()!, canvas = (await page.locator('canvas').boundingBox())!;
    let chosen: { merchant: (typeof merchants)[number]; pet: (typeof drawnPets)[number]; body: { x: number; y: number } } | null = null;
    for (const { merchant, pet } of pairs) {
      const across = Math.abs((merchant.x - merchant.y) - (pet.x - pet.y)) * 32 + 120, down = Math.abs((merchant.x + merchant.y) - (pet.x + pet.y)) * 16 + 160;
      const zoom = Math.min(2, view.width / across, view.height / down);
      await page.evaluate(([x, y, z]) => window.__cloudiatorCamp!.centerOn(x, y, z), [(merchant.x + pet.x) / 2, (merchant.y + pet.y) / 2, zoom] as const);
      await frames(page);
      const body = (await page.evaluate(id => window.__cloudiatorCamp!.screenOf(id), merchant.id))!;
      const controls = (await camp(page)).campLife.controls;
      const clear = controls.every(control => Math.abs(control.x - body.x) > control.size / 2 + 4 || Math.abs(control.y - (body.y - 6)) > control.size / 2 + 4);
      if (clear && controls.some(control => control.gladiatorId === pet.ownerId)) { chosen = { merchant, pet, body }; break; }
    }
    expect(chosen, 'a merchant and a pet both in view, apart').not.toBeNull();
    const { merchant, pet, body } = chosen!;
    if (phone) await page.touchscreen.tap(canvas.x + body.x, canvas.y + body.y - 6);
    else await page.mouse.click(canvas.x + body.x, canvas.y + body.y - 6);
    const shop = page.getByTestId('npc-bubble').getByTestId('npc-bubble-shop');
    await expect(shop).toBeVisible();
    await expect.poll(async () => (await camp(page)).campLife.controls.some(control => control.gladiatorId === pet.ownerId)).toBe(true);
    const control = (await camp(page)).campLife.controls.find(candidate => candidate.gladiatorId === pet.ownerId)!;
    const at = { x: canvas.x + control.x, y: canvas.y + control.y };
    if (!phone) {
      // The pointer rests on the pet: the gold ring marks it, and the merchant's bubble stays, alone.
      await page.mouse.move(at.x, at.y);
      await expect.poll(async () => (await camp(page)).campLife.ring).toBe(pet.ownerId);
      await frames(page);
      await expect(shop).toBeVisible();
      expect((await camp(page)).talk?.npcId).toBe(merchant.id.replace(/^npc:/, ''));
      await expect(petBubble(page)).toHaveCount(0);
      // It moves off the pet and back: still the merchant's.
      await page.mouse.move(at.x + 200, at.y + 200);
      await frames(page);
      await page.mouse.move(at.x, at.y);
      await frames(page);
      await expect(shop).toBeVisible();
      await expect(petBubble(page)).toHaveCount(0);
    }
    // A click or tap on the pet: its bubble opens and the merchant's closes, as a click on another NPC replaces it.
    if (phone) await page.touchscreen.tap(at.x, at.y);
    else await page.mouse.click(at.x, at.y);
    await expect(petBubble(page)).toHaveAttribute('data-pet', pet.ownerId);
    await expect(page.getByTestId('npc-bubble')).toHaveCount(0);
    expect((await camp(page)).talk).toBeNull();
  });
});
