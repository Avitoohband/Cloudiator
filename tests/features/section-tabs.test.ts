// 2.0.4 part 3 Task 2 (design Decision 3): the section strip is a heading, a small ‹ n / count › and a row of labelled tabs with roving focus;
// More and Details are the shared disclosures; a shop card has one gold main action and keeps its price, limits and reasons outside More.
import { expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { CATALOG_V1 } from '@domain/catalog-v1';
import { shopOffers } from '@domain/inventory';
import { SectionStrip, tabKey } from '@/features/paging/SectionPager';
import { Details, More } from '@/features/shell/Disclosure';
import { OfferCard } from '@/features/shops/ShopCard';
import { ownerFixture } from '../fixtures/domain';

const SECTIONS = [{ id: 'overview', name: 'Overview' }, { id: 'level', name: 'Level and stamina', short: 'Level' }, { id: 'stats', name: 'Attributes and stats', short: 'Stats' }];
const html = (element: ReturnType<typeof createElement>) => renderToStaticMarkup(element).replaceAll('<!-- -->', '');

it('strip_is_a_heading_a_counter_and_tabs', () => {
  const strip = html(createElement(SectionStrip, { sections: SECTIONS, index: 1, onGo() {} }));
  expect(strip).toContain('aria-label="Sections"');
  expect(strip).toMatch(/<h2[^>]*data-section-name[^>]*>Level and stamina<\/h2>/);
  expect(strip).toContain('2 / 3');
  expect(strip).toContain('aria-label="Previous section: Overview"'); expect(strip).toContain('aria-label="Next section: Attributes and stats"');
  expect(strip).toContain('role="tablist"');
  expect((strip.match(/role="tab"/g) ?? []).length).toBe(3);
  expect(strip).toMatch(/role="tab"[^>]*aria-selected="true"[^>]*tabindex="0"[^>]*aria-label="Level and stamina"[^>]*>Level</);
  expect(strip).not.toContain('Go to section:');
  // One tab in the tab order; the badge dot's words are the tab's description (Task 7, the Task 2 review's M1: the name stays the section's,
  // and the tab's own aria-label would hide a label inside it): "New", or the words given ("New looks").
  expect((strip.match(/tabindex="-1"/g) ?? []).length).toBe(2);
  const badged = html(createElement(SectionStrip, { sections: [...SECTIONS, { id: 'looks', name: 'Cosmetics', badge: 'New looks' }], index: 0, onGo() {} }));
  const [, describedBy] = badged.match(/aria-label="Cosmetics" aria-describedby="([^"]+)"[^>]*>Cosmetics</) ?? [];
  expect(describedBy).toBeTruthy();
  expect(badged).toMatch(new RegExp(`<span id="${describedBy}"[^>]*role="img" aria-label="New looks"`));
  const plain = html(createElement(SectionStrip, { sections: [...SECTIONS, { id: 'looks', name: 'Cosmetics', badge: true }], index: 0, onGo() {} }));
  expect(plain).toMatch(/aria-describedby="[^"]+"[^>]*>Cosmetics<span id="[^"]+"[^>]*role="img" aria-label="New"/);
});

it('tab_keys_wrap_and_jump', () => {
  expect(tabKey('ArrowRight', 2, 3)).toBe(0); expect(tabKey('ArrowLeft', 0, 3)).toBe(2);
  expect(tabKey('Home', 2, 3)).toBe(0); expect(tabKey('End', 0, 3)).toBe(2); expect(tabKey('a', 1, 3)).toBeNull();
  expect(tabKey('ArrowRight', 0, 3)).toBe(1); expect(tabKey('ArrowLeft', 2, 3)).toBe(1);
});

it('more_and_details_are_disclosures', () => {
  expect(renderToStaticMarkup(createElement(More, null, 'x'))).toMatch(/^<details class="more"><summary>More<\/summary>/);
  expect(renderToStaticMarkup(createElement(Details, null, 'y'))).toMatch(/^<details class="details"><summary>Details<\/summary>/);
  expect(renderToStaticMarkup(createElement(Details, { summary: 'How leagues work', children: 'z' }))).toMatch(/^<details class="details"><summary>How leagues work<\/summary>/);
});

it('offer_card_has_one_main_action_and_keeps_price_and_limits_outside_more', () => {
  const offer = shopOffers(CATALOG_V1).find(entry => entry.catalogId === 'stamina-potion')!;
  // No gold and a quantity over the limit: the price, the limit and the blocked reason all show.
  const owner = { ...structuredClone(ownerFixture), wallets: { money: 0, renown: 0 } };
  const card = html(createElement(OfferCard, { owner, offer, busy: false, preview: false, quantity: 11, setQuantity() {}, buy() {} }));
  const primaries = card.match(/<button[^>]*class="[^"]*\bprimary-button\b[^"]*"[^>]*>[^<]*/g) ?? [];
  expect(primaries).toHaveLength(1);
  expect(primaries[0]).toMatch(/>Buy Stamina potion$/);
  expect((card.match(/<button/g) ?? []).length).toBe(1);
  const outside = card.replace(/<details[\s\S]*?<\/details>/g, '');
  for (const text of ['20 gold each', 'Choose a whole quantity from 1 to 10.', 'Not enough available gold', 'max="10"']) {
    expect(card, text).toContain(text);
    expect(outside, text).toContain(text);
  }
});
