// Patch 2.0.7 Task 9: the Pets screen (My gladiator › Cosmetics › Pets) and its save order. The approved mockup's screen 1
// (logs/pets-20261222/pet-mockup.html, outside the repo) gives the copy.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { OwnerState } from '@contracts/reads';
import { PET_COATS, PET_IDS, type PetWords } from '@domain/pets';
import { decodePng } from '../../assets/source/tools/png.mjs';
import manifest from '../../public/assets/manifest.json';
import owlAtlas from '../../public/assets/actors/owl.json';
import petsAtlas from '../../public/assets/actors/pets.json';
import { createPetWords, type PetRef } from '../../src/lib/api/pets';
import {
  checkDraft, coatChoices, coatLine, defaultPet, draftOf, PET_BOUNDS, petCards, petKind, petRefusal, petSave, PREVIEW_BOX, previewFit, pruneEdits,
  refreshPetWords, savedWords, withAttempt, wornNotSaved, type PetSave,
} from '../../src/features/character/pet-editor';
import { PetEditor } from '../../src/features/character/PetEditor';
import { CosmeticsTab } from '../../src/features/character/CosmeticsTab';
import { CodeArt } from '../../src/features/game-info/CodesTab';
import { codeEntry } from '../../src/features/game-info/owner-codes';
import { ShowoffCard, showoffLooksOf } from '../../src/features/showoff/ShowoffCard';
import { looksText } from '../../src/features/showoff/showoff-text';
import { PetArt, petLoopFor } from '../../src/features/shops/ShopArt';
import { checkoutError, couponError, pendingText } from '../../src/features/supporter/supporter-text';
import type { ProfileRead } from '../../src/lib/api/reads';
import { ownerFixture, worldFixture } from '../fixtures/domain';

const ids = () => { let n = 0; return () => `op-${++n}`; };
const state = (over: Partial<PetSave> = {}): PetSave => ({ pet: 'camp-dog', name: 'Biscuit', lines: ['Is that a sausage?'], coat: null, stays: false, ...over });
const owner = (looks: Partial<NonNullable<OwnerState['looks']>> = {}): OwnerState =>
  ({ ...ownerFixture, looks: { banner: 'none', pet: null, owned: [], bagSlotsBought: 0, ...looks } });
const text = (html: string) => html.replace(/<!--.*?-->/g, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

describe('petSave: wear first, then the words', () => {
  it('sends nothing when the worn pet, its words, coat and choice are as saved', () => {
    expect(petSave(state(), state(), ids())).toEqual([]);
  });
  it('sends only set-looks when only the worn pet changes', () => {
    expect(petSave(state({ pet: null }), state(), ids())).toEqual([{ kind: 'set-looks', operationId: 'op-1', pet: 'camp-dog' }]);
  });
  it('sends only set-pet, with all its fields, when the words, the coat or the choice change', () => {
    const sent = { kind: 'set-pet', operationId: 'op-1', pet: 'camp-dog', name: 'Waffles', lines: ['Is that a sausage?'], coat: null, stays: false };
    expect(petSave(state(), state({ name: 'Waffles' }), ids())).toEqual([sent]);
    expect(petSave(state(), state({ lines: ['Is that a sausage?', 'Aster wins.'] }), ids())[0]).toMatchObject({ kind: 'set-pet', lines: ['Is that a sausage?', 'Aster wins.'] });
    expect(petSave(state(), state({ coat: 'pearl' }), ids())[0]).toMatchObject({ kind: 'set-pet', coat: 'pearl' });
    expect(petSave(state(), state({ stays: true }), ids())[0]).toMatchObject({ kind: 'set-pet', stays: true });
  });
  it('sends set-looks first, then set-pet, when both change', () => {
    expect(petSave(state(), state({ pet: 'winged-cat', name: 'Mochi', lines: [], coat: 'rose' }), ids())).toEqual([
      { kind: 'set-looks', operationId: 'op-1', pet: 'winged-cat' },
      { kind: 'set-pet', operationId: 'op-2', pet: 'winged-cat', name: 'Mochi', lines: [], coat: 'rose', stays: false },
    ]);
  });
  it('keeps the operation of an identical command on a retry and makes a new one for another body', () => {
    const first = petSave(state(), state({ pet: 'winged-cat', name: 'Mochi' }), ids());
    const again = petSave(state({ pet: 'winged-cat' }), state({ pet: 'winged-cat', name: 'Mochi' }), () => 'op-new');
    expect(withAttempt(first, again)).toEqual([{ ...again[0], operationId: 'op-2' }]);
    const other = petSave(state({ pet: 'winged-cat' }), state({ pet: 'winged-cat', name: 'Mochi2' }), () => 'op-new');
    expect(withAttempt(first, other)[0].operationId).toBe('op-new');
  });
});

describe('a refused save, in player words', () => {
  it('says the pet is worn but its words were not saved when set-pet fails after set-looks', () => {
    expect(wornNotSaved('winged-cat', 'unavailable')).toBe('Your winged cat is worn, but its name and lines were not saved. Try again.');
    expect(wornNotSaved('owl', 'daily-limit')).toBe('Your owl is worn, but its name and lines were not saved. Too many changes today. Try again tomorrow.');
    expect(wornNotSaved('tabby-cat', 'not-owned')).toBe('Your tabby cat is worn, but its name and lines were not saved. This pet or coat is no longer yours.');
    // A proper noun keeps its capital (fix round 1).
    expect(wornNotSaved('christmas-deer', 'unavailable')).toBe('Your Christmas deer is worn, but its name and lines were not saved. Try again.');
  });
  it('writes a pet\'s kind as in a sentence: common nouns in lower case, Christmas with its capital (fix round 1)', () => {
    expect(PET_IDS.map(petKind)).toEqual(['camp dog', 'ember hound', 'Christmas deer', 'winged cat', 'tabby cat', 'owl']);
  });
  it('names each refusal', () => {
    expect(petRefusal('set-looks', 'invalid')).toBe('This pet is no longer yours. Choose another pet.');
    expect(petRefusal('set-pet', 'invalid')).toBe('Its name or a line was not accepted. Change it and try again.');
    expect(petRefusal('set-pet', 'action-limit')).toBe('Too many actions today. Try again tomorrow.');
    expect(petRefusal('set-pet', 'processing')).toBe('Your pet could not be saved. Try again.');
  });
});

describe('a pet\'s draft', () => {
  it('starts from the saved words (empty for an unnamed pet) and saves them trimmed, empty lines skipped', () => {
    expect(draftOf(undefined)).toEqual({ name: '', lines: ['', '', ''], coat: null });
    const draft = draftOf({ name: 'Biscuit', lines: ['Is that a sausage?'], coat: 'pearl' });
    expect(draft).toEqual({ name: 'Biscuit', lines: ['Is that a sausage?', '', ''], coat: 'pearl' });
    expect(savedWords({ name: '  Mochi ', lines: [' hi ', '   ', 'שלום'], coat: null })).toEqual({ name: 'Mochi', lines: ['hi', 'שלום'], coat: null });
    expect(savedWords({ name: '   ', lines: ['', '', ''], coat: null })).toEqual({ name: null, lines: [], coat: null });
  });
  it('explains a refused name or line in player words and counts characters as the server does', () => {
    expect(checkDraft(draftOf(undefined))).toEqual({ name: true, lines: [null, null, null], ok: true });
    expect(checkDraft({ name: 'Mo', lines: ['', '', ''], coat: null }).name).toBe(false);
    expect(checkDraft({ name: 'Mochi!', lines: ['', '', ''], coat: null })).toMatchObject({ name: false, ok: false });
    const wide = '🐱'.repeat(60);
    expect(checkDraft({ name: 'Mochi', lines: [wide, '', ''], coat: null })).toEqual({ name: true, lines: [null, null, null], ok: true });
    expect(checkDraft({ name: 'Mochi', lines: ['', wide + '!', ''], coat: null }).lines[1]).toBe('Line 2 is longer than 60 characters.');
    for (const bad of ['a\u202Eb', 'a\tb', 'a\u200Fb']) {
      expect(checkDraft({ name: 'Mochi', lines: ['', '', bad], coat: null }), bad)
        .toEqual({ name: true, lines: [null, null, "Line 3 has a character that can't be shown, such as a tab or a text-direction mark. Remove it to save."], ok: false });
    }
  });
  it('keeps a draft the player is typing through a background owner read, and drops one the server now has', () => {
    const before = owner({ owned: ['camp-dog'], pet: 'camp-dog', pets: { 'camp-dog': { name: 'Biscuit', lines: [], coat: null } } });
    const edits = { 'camp-dog': { name: 'Waffles', lines: ['', '', ''] as [string, string, string], coat: null } };
    // A background read with another change (a coat bought) arrives before the save's answer: the typing stays.
    const background = owner({ ...before.looks, owned: ['camp-dog', 'coat:camp-dog:pearl'] });
    expect(pruneEdits(edits, background)).toBe(edits);
    // The save's own read: the server has these words now, so the draft goes and the form shows the server's.
    const saved = owner({ ...before.looks, pets: { 'camp-dog': { name: 'Waffles', lines: [], coat: null } } });
    expect(pruneEdits(edits, saved)).toEqual({});
  });
});

describe('the coats', () => {
  it('lists Natural, then the pet\'s five with their swatches, marking the ones in the shop', () => {
    const coats = coatChoices('winged-cat', ['winged-cat', 'coat:winged-cat:rose']);
    expect(coats.map(coat => [coat.id, coat.name, coat.owned])).toEqual([[null, 'Natural', true], ['silver', 'Silver', false], ['ink', 'Ink', false],
      ['sorrel', 'Sorrel', false], ['rose', 'Rose', true], ['amethyst', 'Amethyst', false]]);
    expect(coats[4].swatch).toBe('#ef6450');
    expect(coatChoices('owl', []).map(coat => coat.name)).toEqual(['Natural', 'Snowy', 'Night', 'Barn', 'Rose', 'Amethyst']);
  });
  it('says whose a coat is, what it costs, and that a coat needs its pet', () => {
    expect(coatLine('camp-dog', null, ['camp-dog'])).toBe('Natural');
    expect(coatLine('camp-dog', 'pearl', ['camp-dog', 'coat:camp-dog:pearl'])).toBe('Pearl · yours');
    expect(coatLine('camp-dog', 'ink', ['camp-dog'])).toBe('Ink · $1.99 in the Supporter shop. You are only trying it on.');
    expect(coatLine('winged-cat', 'rose', [])).toBe('Rose · Needs the Winged cat. You are only trying it on.');
  });
});

describe('All pets', () => {
  it('lists all six pets with where each comes from and its price when it is not yours', () => {
    const cards = petCards(owner({ owned: ['camp-dog', 'ember-hound'], pet: 'camp-dog' }), null);
    expect(cards.map(card => [card.pet, card.name, card.owned, card.worn, card.source])).toEqual([
      ['camp-dog', 'Camp dog', true, true, 'From the Supporter shop'],
      ['ember-hound', 'Ember hound', true, false, 'Season pass · day 21'],
      ['christmas-deer', 'Christmas deer', false, false, 'Season pass · day 25'],
      ['winged-cat', 'Winged cat', false, false, 'New · $3.99'],
      ['tabby-cat', 'Tabby cat', false, false, 'New · $3.99'],
      ['owl', 'Owl', false, false, 'New · $3.99'],
    ]);
    expect(petCards(owner({ owned: ['owl'] }), null).find(card => card.pet === 'owl')?.source).toBe('From the Supporter shop');
    expect(petCards(owner(), null)[0].source).toBe('Supporter shop · $3.99');
  });
  it('opens on the worn pet, else the first owned one, else the camp dog to try on', () => {
    expect(defaultPet(owner({ owned: ['camp-dog', 'owl'], pet: 'owl' }))).toBe('owl');
    expect(defaultPet(owner({ owned: ['tabby-cat', 'owl'] }))).toBe('tabby-cat');
    expect(defaultPet(owner())).toBe('camp-dog');
  });
});

describe('your own pet\'s words after a save', () => {
  it('forgets the remembered words and reads them again, so a read from before the save never shows', async () => {
    const ref: PetRef = { gladiatorId: ownerFixture.gladiatorId, pet: 'camp-dog' };
    let answer: PetWords = { name: 'Biscuit', lines: [], coat: null };
    const waiting: (() => void)[] = [];
    const read = vi.fn((refs: PetRef[]) => {
      const words = answer;
      return new Promise<Map<string, PetWords>>(resolve => waiting.push(() => resolve(new Map(refs.map(r => [`${r.gladiatorId.toLowerCase()}:${r.pet}`, words]))))); });
    const memory = createPetWords(read, () => 0);
    const stale = memory.load(ref);
    await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(1));
    answer = { name: 'Waffles', lines: ['Hi'], coat: null };
    const fresh = refreshPetWords(memory, ref);
    await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(2));
    // The new read answers first; the read from before the save answers last, with the old words.
    waiting[1](); expect(await fresh).toEqual({ name: 'Waffles', lines: ['Hi'], coat: null });
    waiting[0](); await stale;
    expect(memory.get(ref)).toEqual({ name: 'Waffles', lines: ['Hi'], coat: null });
  });
});

describe('the Pets screen (approved mockup, screen 1)', () => {
  const send = async () => ({ ok: true as const, receiptId: 'r', value: null });
  const render = (props: Partial<Parameters<typeof PetEditor>[0]> & { owner: OwnerState }) =>
    renderToStaticMarkup(createElement(PetEditor, { send, refresh: async () => {}, openShop() {}, preview: false, pass: null, ...props }));
  const mine = owner({ owned: ['camp-dog', 'coat:camp-dog:pearl'], pet: 'camp-dog', petStays: false,
    pets: { 'camp-dog': { name: 'Biscuit', lines: ['Is that a sausage?', 'I guard the campfire. Mostly by sleeping next to it.', 'Aster wins. I helped.'], coat: 'pearl' } } });
  it('shows the preview, the name and three lines with counters, When you leave camp, the coats and one Save', () => {
    const html = render({ owner: mine }), page = text(html);
    for (const copy of ['Your camp dog', 'Everyone can see its name and what it says.', 'Name', '7/20', '3 to 20 letters, numbers, spaces, - or _',
      'What it says', '18/60', '52/60', '21/60', 'Shown when someone points at your pet, or taps it on a phone.', 'When you leave camp',
      'Comes along', 'Walks with you on expeditions and in dungeons, live and in replays.', 'Stays in camp',
      'Wanders by the campfire. Others can still read and pet it.', 'Coat', 'Pearl · yours', 'All pets']) expect(page, copy).toContain(copy);
    expect(html.match(/>Save</g)).toHaveLength(1);
    expect(html).toContain('value="Biscuit"');
    expect(html.match(/placeholder="Leave empty to skip"/g)).toHaveLength(3);
    expect(html).toMatch(/data-pet-preview="camp-dog"/);
    // The coat swatches: Natural and five, the four not owned marked with $.
    expect(html.match(/data-coat=/g)).toHaveLength(6);
    expect(html.match(/data-shop=""/g)).toHaveLength(4);
    expect(html).toContain('aria-label="Ink, $1.99 in the Supporter shop"');
    // All six pets.
    expect(html.match(/data-pet-card=/g)).toHaveLength(6);
  });
  it('lets an unowned pet be tried on, with its price and a way to the shop, and never saved', () => {
    const html = render({ owner: owner({ owned: ['camp-dog'], pet: 'camp-dog' }), initialPet: 'owl' });
    expect(text(html)).toContain('Buy this pet first ($3.99), then name it.');
    expect(html).toContain('aria-label="Owl: see it in the Supporter shop"');
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Save</);
    expect(html).toMatch(/data-pet-preview="owl"/);
  });
  it('keeps a spoken region for what a card did, a heading the focus can go to, and a way back to the worn pet (fix round 1)', () => {
    const html = render({ owner: owner({ owned: ['camp-dog'], pet: 'camp-dog' }), initialPet: 'owl' });
    expect(html).toMatch(/<p[^>]*aria-live="polite"[^>]*data-pet-announce=""[^>]*><\/p>/);
    expect(html).toMatch(/<h5[^>]*tabindex="-1"[^>]*>Your owl<\/h5>/i);
    expect(html).toMatch(/<button[^>]*aria-label="Wearing, Camp dog: show it"[^>]*>/);
    // The worn pet when it is the one shown: the mark only.
    expect(render({ owner: owner({ owned: ['camp-dog'], pet: 'camp-dog' }) })).not.toContain('Wearing, Camp dog: show it');
  });
  it('names a Christmas deer with its capital in the heading (fix round 1)', () => {
    const html = render({ owner: owner({ owned: ['camp-dog'], pet: 'camp-dog' }), initialPet: 'christmas-deer' });
    expect(html).toMatch(/<h5[^>]*>Your Christmas deer<\/h5>/);
  });
  it('is the Pets chip of Cosmetics', () => {
    const html = renderToStaticMarkup(createElement(CosmeticsTab, { owner: mine, send: async () => ({ ok: true as const, value: null }), openShop() {}, initialFilter: 'pet' }));
    expect(html).toContain('data-pet-editor=""');
    expect(renderToStaticMarkup(createElement(CosmeticsTab, { owner: mine, send: async () => ({ ok: true as const, value: null }), openShop() {} }))).not.toContain('data-pet-editor=""');
  });
});

describe('the preview shows every pet whole (fix round 1)', () => {
  // The drawn bounds of every frame the preview can show (idle, sit and walk to the south-east, in every coat), measured in the atlases.
  const atlases = { pets: petsAtlas, owl: owlAtlas } as Record<string, { frames: Record<string, { frame: { x: number; y: number; w: number; h: number } }> }>;
  const images = new Map<string, { width: number; rgba: Uint8Array }>();
  const image = (name: string) => {
    if (!images.has(name)) images.set(name, decodePng(readFileSync(join(process.cwd(), 'public/assets', (manifest.atlases as Record<string, { image: string }>)[name].image))));
    return images.get(name)!;
  };
  const drawn = (pet: (typeof PET_IDS)[number]) => {
    const box = [64, 64, 0, 0];
    for (const coat of [null, ...Object.keys(PET_COATS[pet])]) for (const action of ['idle', 'sit', 'walk'] as const) {
      const loop = petLoopFor(pet, coat, action)!;
      const { width, rgba } = image(loop.atlas);
      for (const name of new Set(loop.frames)) {
        const rect = atlases[loop.atlas].frames[name].frame;
        for (let y = 0; y < rect.h; y++) for (let x = 0; x < rect.w; x++) {
          if (rgba[((rect.y + y) * width + rect.x + x) * 4 + 3] === 0) continue;
          box[0] = Math.min(box[0], x); box[1] = Math.min(box[1], y); box[2] = Math.max(box[2], x + 1); box[3] = Math.max(box[3], y + 1);
        }
      }
    }
    return box;
  };
  it('knows each pet\'s drawn bounds as the atlases have them', () => {
    for (const pet of PET_IDS) expect([pet, drawn(pet)]).toEqual([pet, [...PET_BOUNDS[pet]]]);
    // The fit places every pet by the one anchor its record gives.
    expect(manifest.pets.map(pet => [pet.id, pet.anchor])).toEqual(PET_IDS.map(pet => [pet, { x: 32, y: 58 }]));
  });
  it('keeps every pet inside the 96 x 84 box, at twice size and the mockup\'s place when it fits there', () => {
    for (const pet of PET_IDS) {
      const [x0, y0, x1, y1] = PET_BOUNDS[pet], { scale, left, top } = previewFit(PET_BOUNDS[pet]);
      expect([pet, left + x0 * scale >= 0, left + x1 * scale <= PREVIEW_BOX.width, top + y0 * scale >= 0, top + y1 * scale <= PREVIEW_BOX.height])
        .toEqual([pet, true, true, true, true]);
      expect(Number.isInteger(left) && Number.isInteger(top)).toBe(true);
    }
    for (const pet of ['camp-dog', 'ember-hound', 'owl'] as const) expect(previewFit(PET_BOUNDS[pet])).toEqual({ scale: 2, left: -16, top: -40 });
    // The cats move 4 px right at twice size; the deer's antlers need a smaller size.
    expect(previewFit(PET_BOUNDS['winged-cat'])).toEqual({ scale: 2, left: -12, top: -40 });
    expect(previewFit(PET_BOUNDS['christmas-deer'])).toEqual({ scale: 1.5, left: 0, top: -11 });
  });
});

describe('the new pets\' art and names elsewhere', () => {
  it('draws a cat from the pets atlas and the owl from its own, in the worn coat', () => {
    const cat = renderToStaticMarkup(createElement(PetArt, { pet: 'winged-cat', coat: 'rose' }));
    expect(cat).toContain('data-pet-atlas="pets"');
    expect(cat).toContain('data-pet-frame="coat-winged-cat-rose/idle/se/0"');
    expect(cat).toMatch(/\/assets\/actors\/pets\.[a-f0-9]{10}\.png/);
    const owl = renderToStaticMarkup(createElement(PetArt, { pet: 'owl' }));
    expect(owl).toContain('data-pet-atlas="owl"');
    expect(owl).toContain('data-pet-frame="pet-owl/idle/se/0"');
    expect(owl).toContain('width:128px;height:128px');
  });
  it('names the cats and the owl on the showoff card and seats the worn coat beside the portrait', () => {
    expect(looksText({ banner: null, pet: 'winged-cat' })).toBe('Looks: Winged cat.');
    expect(looksText({ banner: 'arena', pet: 'owl' })).toBe('Looks: Arena banner, Owl.');
    expect(showoffLooksOf({ banner: null, pet: 'owl', petCoat: 'snowy' }, false)).toEqual({ banner: null, pet: 'owl', petCoat: 'snowy' });
    const profile: ProfileRead = { actor: { ...worldFixture.actors[0], looks: { banner: null, pet: 'tabby-cat', petCoat: 'ink' } }, combatStrength: null, rating: 0,
      prestige: [], banner: false, titlesEarned: 0, joinedAtMs: null, arenaRecord: null, titles: [], achievements: null, build: null };
    const html = renderToStaticMarkup(createElement(ShowoffCard, { profile, onClose() {} }));
    expect(html).toContain('data-showoff-pet="tabby-cat"');
    expect(html).toContain('data-pet-frame="coat-tabby-cat-ink/sit/se/0"');
    expect(text(html)).toContain('Looks: Tabby cat.');
  });
  it('shows the cats, the owl and the coats by their icons in the Codes list', () => {
    const art = (sku: string) => renderToStaticMarkup(createElement(CodeArt, { entry: codeEntry({ sku: sku as never, onSale: true, pickable: true, passEndsAtMs: null }) }));
    expect(art('owl')).toMatch(/background-position:-?[\d.]+px -?[\d.]+px/);
    expect(art('owl')).toContain('data-code-icon="owl"');
    expect(art('coat:winged-cat:rose')).toContain('data-code-icon="coat-winged-cat-rose"');
    expect(art('tabby-cat')).not.toContain('🎁');
  });
});

describe('the shop\'s words for the new pets', () => {
  it('says in player words that a coat needs its pet, at checkout and for a code', () => {
    expect(checkoutError('pet-needed')).toBe('This coat needs its pet. Get the pet first.');
    expect(couponError('pet-needed')).toBe('This code is for a coat, and its pet is not yours yet. Get the pet first, then use the code.');
    expect(pendingText('owl')).toBe('PayPal is still checking this payment. The owl arrives when PayPal confirms it; a message will tell you.');
    expect(pendingText('coat:camp-dog:ink')).toBe('PayPal is still checking this payment. The coat arrives when PayPal confirms it; a message will tell you.');
  });
});
