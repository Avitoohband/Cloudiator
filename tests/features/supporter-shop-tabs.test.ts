import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { EVENT_SKIN_SKUS, SKINS } from '@domain/skins';
import { SHOP_TABS, daysLeftText, limitedOffers, saleUntilText, tabForSku, untilText, type ShopTab } from '../../src/features/supporter/shop-tabs';
import { SupporterShop, type CrossoverShop } from '../../src/features/supporter/SupporterShop';
import { SUPPORTER_TEXT } from '../../src/features/supporter/supporter-text';
import type { SeasonShop } from '../../src/features/season-pass/SeasonPassShop';
import type { SeasonPass, SeasonReward } from '../../src/lib/api/season-pass';
import type { CrossoverEvent } from '../../src/lib/api/crossovers';
import type { GameGateway } from '../../src/lib/api/gateway';
import type { SupporterShopRead } from '../../src/lib/api/payments';
import { ownerFixture } from '../fixtures/domain';

const MINUTE = 60_000, HOUR = 60 * MINUTE, DAY = 24 * HOUR;
/** The end of 31 December 2026 (UTC): the Winter pass sale and the Christmas event both end here. */
const END = Date.UTC(2027, 0, 1);
const REWARDS: SeasonReward[] = [
  { track: 'free', milestoneId: 'oak-banner', requiredDays: 7, sku: 'oak-banner' },
  { track: 'free', milestoneId: 'pine-banner', requiredDays: 21, sku: 'pine-banner' },
  { track: 'cosmetic', milestoneId: 'winter-supporter', requiredDays: 1, sku: 'winter-supporter' },
  { track: 'cosmetic', milestoneId: 'ember-banner', requiredDays: 7, sku: 'ember-banner' },
  { track: 'cosmetic', milestoneId: 'skin:frostbell-legionary', requiredDays: 14, sku: 'skin:frostbell-legionary' },
  { track: 'cosmetic', milestoneId: 'ember-hound', requiredDays: 21, sku: 'ember-hound' },
  { track: 'cosmetic', milestoneId: 'christmas-deer', requiredDays: 25, sku: 'christmas-deer' },
];
function pass(phase: SeasonPass['phase'], salesEndAt = '2027-01-01T00:00:00Z'): SeasonPass {
  return { phase, utcDay: '2026-12-19', remainingDays: 15, checkoutOpen: true, progress: null,
    season: { id: '8ae63d62-4940-4501-b7c6-f160ba43a067', title: 'Winter pass', sku: 'season-pass-winter',
      startsAt: '2026-12-06T00:00:00Z', salesEndAt, endsAt: '2027-01-03T00:00:00Z', claimsEndAt: '2027-01-10T00:00:00Z',
      amountMinor: 499, currency: 'USD', rewards: REWARDS } };
}
function christmas(phase: CrossoverEvent['phase'], endMs = END): CrossoverEvent {
  return { id: 'christmas-2026', messageId: 50, title: 'Christmas', startMs: Date.UTC(2026, 11, 1), endMs, phase,
    preview: 'Three Christmas skins, on sale until 31 December. They come back next December, and you keep the ones you buy.',
    checkoutOpen: phase === 'active', titleId: null, days: null, earned: false,
    offers: (['skin:saturnalia-reveler', 'skin:frostbell-legionary', 'skin:yule-night-watch'] as const)
      .map(sku => ({ sku, amountMinor: 299, currency: 'USD' as const, owned: false })) };
}

describe('Supporter shop tabs (2.0.2)', () => {
  it('shop_tabs_in_order', () => {
    expect(SHOP_TABS).toEqual([
      { id: 'featured', label: 'Featured' }, { id: 'skins', label: 'Skins' }, { id: 'weapon-skins', label: 'Weapon skins' },
      { id: 'dyes', label: 'Dyes' }, { id: 'pets', label: 'Pets' },
      { id: 'cosmetics', label: 'Cosmetics' }, { id: 'bag-slots', label: 'Bag slots' }, { id: 'redeem', label: 'Redeem a code' },
    ]);
  });

  it('lists the pages in order with Weapon skins and Dyes after Skins', () => {
    expect(SHOP_TABS.map(tab => tab.label)).toEqual(['Featured', 'Skins', 'Weapon skins', 'Dyes', 'Pets', 'Cosmetics', 'Bag slots', 'Redeem a code']);
    expect(SHOP_TABS.map(tab => tab.id)).toEqual(['featured', 'skins', 'weapon-skins', 'dyes', 'pets', 'cosmetics', 'bag-slots', 'redeem']);
  });

  it('opens a weapon skin on Weapon skins and a dye or pack on Dyes', () => {
    expect(tabForSku('weapon-skin:firebird-sword')).toBe('weapon-skins');
    expect(tabForSku('weapon-skin:wildthorn-bow')).toBe('weapon-skins');
    expect(tabForSku('dye:gold')).toBe('dyes');
    expect(tabForSku('dye-pack:metals')).toBe('dyes');
    expect(tabForSku('dye-pack:night-and-day')).toBe('dyes');
  });

  it('tab_for_sku', () => {
    expect(tabForSku('supporter-banner')).toBe('featured');
    expect(tabForSku('season-pass-winter')).toBe('featured');
    for (const sku of EVENT_SKIN_SKUS) expect(tabForSku(sku), sku).toBe('featured');
    expect(tabForSku('camp-dog')).toBe('pets');
    expect(tabForSku('bag-slots')).toBe('bag-slots');
    for (const sku of ['skin:ashroad-ronin', 'skin:threadstep-ninja', 'skin:bellgrove-guardian'] as const) expect(tabForSku(sku), sku).toBe('skins');
  });

  it('days_left_text', () => {
    expect(daysLeftText(END, END - 12.5 * DAY)).toBe('12 days left');
    expect(daysLeftText(END, END - 2 * DAY)).toBe('2 days left');
    expect(daysLeftText(END, END - DAY)).toBe('1 day left');
    expect(daysLeftText(END, END - 5 * HOUR)).toBe('5 hours left');
    expect(daysLeftText(END, END - 90 * MINUTE)).toBe('2 hours left');
    expect(daysLeftText(END, END - 59 * MINUTE)).toBe('1 hour left');
    expect(daysLeftText(END, END - 1)).toBe('1 hour left');
    expect(daysLeftText(END, END)).toBeNull();
    expect(daysLeftText(END, END + DAY)).toBeNull();
  });

  // 2.0.4 (review of Task 12): the dye stock asks for the round-up mode; the shop's sale countdown keeps rounding days down.
  it('days_left_text keeps rounding days down by default', () => {
    expect(daysLeftText(END, END - (30 * DAY - 2_000))).toBe('29 days left');
    expect(daysLeftText(END, END - 13.5 * DAY)).toBe('13 days left');
    expect(daysLeftText(END, END - (DAY + 1))).toBe('1 day left');
    expect(daysLeftText(END, END - (30 * DAY - 2_000), { roundUp: false })).toBe('29 days left');
  });

  it('days_left_text rounds days up in round-up mode, so a dye used just now reads its full 30 days', () => {
    const up = (left: number) => daysLeftText(END, END - left, { roundUp: true });
    expect(up(30 * DAY - 2_000)).toBe('30 days left');
    expect(up(13.5 * DAY)).toBe('14 days left');
    expect(up(2 * DAY)).toBe('2 days left');
    expect(up(DAY + 1)).toBe('2 days left');
    expect(up(DAY)).toBe('24 hours left');
    expect(up(90 * MINUTE)).toBe('2 hours left');
    expect(up(1)).toBe('1 hour left');
    expect(up(0)).toBeNull();
    expect(up(-DAY)).toBeNull();
  });

  it('sale_until_text', () => {
    expect(saleUntilText(END)).toBe('On sale until 31 December.');
    expect(untilText(END)).toBe('Until 31 Dec');
    // The UTC day of the last moment of the sale: an end at noon is still that day.
    expect(untilText(Date.UTC(2026, 11, 24, 12))).toBe('Until 24 Dec');
    expect(saleUntilText(Date.UTC(2026, 11, 24, 12))).toBe('On sale until 24 December.');
  });

  it('limited_offers', () => {
    const event = christmas('active');
    expect(limitedOffers(pass('sale'), null)).toEqual({ pass: true, event: null, eventOnSale: false, endMs: END });
    expect(limitedOffers(pass('active'), null)).toEqual({ pass: false, event: null, eventOnSale: false, endMs: null });
    expect(limitedOffers(null, event)).toEqual({ pass: false, event, eventOnSale: true, endMs: END });
    expect(limitedOffers(pass('sale'), christmas('ended'))).toEqual({ pass: true, event: null, eventOnSale: false, endMs: END });
    // Fix round 1: an announced event shows (its block says when it starts) but is not on sale yet, so it gives no end to count to.
    const announced = christmas('announced');
    expect(limitedOffers(null, announced)).toEqual({ pass: false, event: announced, eventOnSale: false, endMs: null });
    expect(limitedOffers(null, null)).toEqual({ pass: false, event: null, eventOnSale: false, endMs: null });
    // The earliest end on sale: a pass sale ending on 27 December comes before the event's end, and the reverse.
    const early = Date.UTC(2026, 11, 27);
    expect(limitedOffers(pass('sale', '2026-12-27T00:00:00Z'), event).endMs).toBe(early);
    expect(limitedOffers(pass('sale'), christmas('active', early)).endMs).toBe(early);
    // An ended or an announced event's end never counts.
    expect(limitedOffers(pass('sale'), christmas('ended', early)).endMs).toBe(END);
    expect(limitedOffers(pass('sale'), christmas('announced', early))).toEqual({ pass: true, event: christmas('announced', early), eventOnSale: false, endMs: END });
  });
});

/** 19 December 2026, 00:00 UTC: 13 days before the end of 31 December. */
const NOW = Date.UTC(2026, 11, 19);
const CATALOG: SupporterShopRead = { checkoutOpen: true, orders: [], catalog: [
  { sku: 'supporter-banner', amountMinor: 299, currency: 'USD', renownPrice: null, maxPerAccount: 1 },
  { sku: 'camp-dog', amountMinor: 399, currency: 'USD', renownPrice: null, maxPerAccount: 1 },
  { sku: 'bag-slots', amountMinor: 199, currency: 'USD', renownPrice: 300, maxPerAccount: 3 },
  // The server's catalog lists every skin; the event's skins are sold only through the event.
  ...Object.values(SKINS).map(({ sku }) => ({ sku, amountMinor: 299, currency: 'USD' as const, renownPrice: null, maxPerAccount: 1 })),
] };
const seasonShop = (read: SeasonPass | null): SeasonShop => ({ pass: read, failed: false, focused: false, onBack() {}, refreshPass: async () => read });
const crossoverShop = (event: CrossoverEvent | null): CrossoverShop => ({ read: { serverNowMs: NOW, event, orders: [], nextOrderCursor: null, returnOrder: null },
  refresh: async () => null, onEvent() {} });
type Props = Parameters<typeof SupporterShop>[0];
function render(props: Partial<Props> = {}) {
  const owner = { ...ownerFixture, wallets: { money: 0, renown: 25 }, reservedFees: { money: 0, renown: 0 } };
  return renderToStaticMarkup(createElement(SupporterShop, { owner, gateway: {} as GameGateway, refresh: async () => {}, openLooks: () => {},
    initialShop: CATALOG, season: seasonShop(pass('sale')), crossovers: crossoverShop(christmas('active')), clock: { now: () => NOW }, ...props }))
    .replace(/<!--.*?-->/g, '');
}
const tabs = (html: string) => [...html.matchAll(/<button[^>]*role="tab"[^>]*>([^<]*)<\/button>/g)];
const selectedTab = (html: string) => tabs(html).filter(match => match[0].includes('aria-selected="true"')).map(match => match[1]);
/** The markup of the one article whose attributes include `marker`. */
const article = (html: string, marker: string) => {
  const start = html.indexOf(marker), open = html.lastIndexOf('<article', start);
  return start < 0 ? '' : html.slice(open, html.indexOf('</article>', start) + '</article>'.length);
};
const count = (html: string, text: string) => html.split(text).length - 1;
const CHRISTMAS = ['Saturnalia Reveler', 'Frostbell Legionary', 'Yule Night Watch'];

describe('the featured Supporter shop (static markup, 19 December)', () => {
  it('opens_on_featured_with_banner_then_limited_time', () => {
    const html = render();
    expect(tabs(html).map(match => match[1])).toEqual(SHOP_TABS.map(tab => tab.label));
    expect(selectedTab(html)).toEqual(['Featured']);
    const panel = html.slice(html.indexOf('role="tabpanel"'));
    expect(panel.match(/<article[^>]*data-sku="([^"]+)"/)?.[1]).toBe('supporter-banner');
    expect(article(panel, 'data-sku="supporter-banner"')).toContain(SUPPORTER_TEXT.heroEyebrow);
    expect(panel.indexOf('data-sku="supporter-banner"')).toBeLessThan(panel.indexOf('Limited time'));
    for (const text of ['Limited time', 'On sale until 31 December.', 'The Christmas skins come back next December.', '13 days left']) expect(panel).toContain(text);
    expect(panel).toContain('<span aria-hidden="true">⏳</span>');
    expect(panel).toContain('>Buy for $4.99</button>');
    expect(panel).toContain('Season pass · until 31 Dec');
    expect(panel).toContain('aria-label="Buy Saturnalia Reveler for $2.99 USD"');
    expect(html).not.toContain('Camp dog');
    expect(html).not.toContain('Coupon code');
  });

  // Fix round 1 (review, Important): only offers on sale now give the sale line, the Christmas line and the days left.
  it('announced_event_adds_no_sale_line_or_countdown', () => {
    const announced = { ...christmas('announced'), startMs: Date.UTC(2026, 11, 20), checkoutOpen: false };
    const alone = render({ season: undefined, crossovers: crossoverShop(announced) });
    const panel = alone.slice(alone.indexOf('role="tabpanel"'));
    for (const text of ['Limited time', 'Limited-time event', '>Christmas</h2>', 'Starts 20 Dec at 00:00 UTC.']) expect(panel).toContain(text);
    for (const text of ['On sale until', 'come back next December', 'days left', '⏳']) expect(panel).not.toContain(text);
    // With the pass on sale, the line and the count are the pass's; the Christmas line waits until the skins are on sale.
    const withPass = render({ crossovers: crossoverShop(announced) });
    for (const text of ['On sale until 31 December.', '13 days left', 'Starts 20 Dec at 00:00 UTC.']) expect(withPass).toContain(text);
    expect(withPass).not.toContain('come back next December');
  });

  // Fix round 1 (the approved mockup): Limited time's cards share one grid, the pass first; the event's header sits above it.
  it('limited_time_is_one_grid_pass_first', () => {
    const html = render(), panel = html.slice(html.indexOf('role="tabpanel"'));
    const event = panel.indexOf('aria-label="Christmas"'), grid = panel.indexOf('data-limited-cards');
    expect(event).toBeGreaterThan(-1);
    expect(grid).toBeGreaterThan(event);
    const header = panel.slice(event, grid);
    for (const text of ['data-event-sale-heading', 'Ends 1 Jan at 00:00 UTC.', '>View event</button>', SUPPORTER_TEXT.skinIntro,
      'You can keep wearing this skin after the event ends.', '</section>']) expect(header).toContain(text);
    expect(header).not.toContain('<article');
    const cards = [...panel.slice(grid).matchAll(/<article[^>]*data-sku="([^"]+)"/g)].map(match => match[1]).slice(0, 4);
    expect(cards).toEqual(['season-pass-winter', 'skin:saturnalia-reveler', 'skin:frostbell-legionary', 'skin:yule-night-watch']);
  });

  it('limited_time_hidden_without_offers', () => {
    for (const html of [render({ season: undefined, crossovers: undefined }), render({ season: seasonShop(pass('active')), crossovers: crossoverShop(christmas('ended')) })]) {
      expect(selectedTab(html)).toEqual(['Featured']);
      expect(html).toContain('data-sku="supporter-banner"');
      expect(html).not.toContain('Limited time');
      expect(html).not.toContain('days left');
      expect(html).not.toContain('Buy for $4.99');
    }
  });

  it('skins_tab_lists_christmas_first', () => {
    const html = render({ initialTab: 'skins' });
    expect(selectedTab(html)).toEqual(['Skins']);
    expect(html).toContain(SUPPORTER_TEXT.skinIntro);
    const group = html.indexOf('>Christmas<'), allYear = html.indexOf(`>${SUPPORTER_TEXT.allYear}<`), ronin = html.indexOf('aria-label="Preview Ashroad Ronin"');
    expect(group).toBeGreaterThan(-1);
    expect(html.slice(group, allYear)).toContain('Until 31 Dec');
    for (const name of CHRISTMAS) {
      const preview = html.indexOf(`aria-label="Preview ${name}"`);
      expect(preview, name).toBeGreaterThan(group);
      expect(preview, name).toBeLessThan(allYear);
      expect(count(html, `aria-label="Preview ${name}"`), name).toBe(1);
    }
    expect(allYear).toBeLessThan(ronin);
    expect(count(html, 'December only · back next December')).toBe(3);
    expect(html).not.toContain('Copper Lantern');
    expect(html).not.toContain('Limited time');
  });

  it('pets_tab_offers_dog_and_deer_from_pass', () => {
    const html = render({ initialTab: 'pets' });
    expect(selectedTab(html)).toEqual(['Pets']);
    expect(html).toContain(SUPPORTER_TEXT.petsLead);
    expect(article(html, 'data-sku="camp-dog"')).toContain('>Buy for $3.99</button>');
    const deer = article(html, 'data-season-pet="christmas-deer"');
    for (const text of ['From the Winter pass', 'Christmas deer', 'Follows your gladiator around the camp.',
      'The Winter pass&#x27;s final reward, at 25 claimed days.', 'With the Winter pass ($4.99)', '>See the Winter pass</button>']) expect(deer).toContain(text);
    // Polish round (Avi, 4 Dec): the whole deer (its idle frame from the pets atlas), not the small reward icon.
    expect(deer).toContain('data-pet-art="christmas-deer"');
    expect(deer).not.toContain('data-reward-icon=');
    expect(deer).not.toContain('Buy');
    for (const without of [render({ initialTab: 'pets', season: seasonShop(pass('active')) }), render({ initialTab: 'pets', season: undefined })]) {
      expect(without).toContain('data-sku="camp-dog"');
      expect(without).not.toContain('Christmas deer');
      expect(without).not.toContain('From the Winter pass');
    }
  });

  it('other_tabs_hold_cosmetics_bag_slots_and_codes', () => {
    const cosmetics = render({ initialTab: 'cosmetics' });
    expect(selectedTab(cosmetics)).toEqual(['Cosmetics']);
    expect(cosmetics).toContain(SUPPORTER_TEXT.cosmeticsLead);
    expect(cosmetics).toContain('data-sku="supporter-banner"');
    expect(cosmetics).not.toContain('Limited time');
    const bag = render({ initialTab: 'bag-slots' });
    expect(selectedTab(bag)).toEqual(['Bag slots']);
    expect(bag).toContain('Available renown 25');
    expect(article(bag, 'data-sku="bag-slots"')).toContain('+10 bag slots');
    const codes = render({ initialTab: 'redeem' });
    expect(selectedTab(codes)).toEqual(['Redeem a code']);
    expect(codes).toContain('Coupon code');
    expect(codes).toContain('>Redeem a code</h3>');
    expect(codes).not.toContain('data-sku=');
  });

  // Polish round (Avi, 4 Dec: "Polish to match the mockup").
  it('skin_cards_put_buy_above_preview_and_draw_the_figure_large', () => {
    const skins = render({ initialTab: 'skins' }), featured = render();
    for (const [html, names] of [[skins, [...CHRISTMAS, 'Ashroad Ronin']], [featured, CHRISTMAS]] as const) {
      for (const name of names) {
        const card = article(html, `aria-label="Preview ${name}"`);
        const buy = card.search(/<button[^>]*>Buy for \$2\.99<\/button>/), preview = card.indexOf('>Preview</button>');
        expect(buy, name).toBeGreaterThan(-1);
        expect(buy, name).toBeLessThan(preview);
        // The figure at twice the art's pixels, as the mockup draws it (128 px for the 64 px frame).
        expect(card, name).toMatch(/data-skin-thumbnail[^>]*>[^]*?width:128px;height:128px/);
      }
    }
  });

  it('visible_prices_read_one_time_without_usd', () => {
    const visible = (html: string) => html.replace(/<[^>]*>/g, ' ');
    for (const tab of ['featured', 'skins'] as const) {
      const html = render({ initialTab: tab });
      for (const name of tab === 'skins' ? [...CHRISTMAS, 'Ashroad Ronin'] : CHRISTMAS) {
        const card = article(html, `aria-label="Preview ${name}"`);
        expect(visible(card), name).toContain('$2.99 · one time');
        expect(visible(card), name).not.toContain('USD');
      }
      expect(visible(html.slice(html.indexOf('role="tabpanel"'))), tab).not.toContain('USD');
    }
    // A screen reader still hears the currency on an event skin's Buy.
    expect(render()).toContain('aria-label="Buy Saturnalia Reveler for $2.99 USD"');
    // The Winter pass offer's price line, as the mockup's: "$4.99 · one time".
    expect(visible(article(render(), 'data-season-product'))).toContain('$4.99 · one time');
  });

  it('pet_cards_draw_the_whole_pet', () => {
    const pets = render({ initialTab: 'pets' });
    expect(article(pets, 'data-sku="camp-dog"')).toContain('data-pet-art="camp-dog"');
    expect(article(pets, 'data-season-pet="christmas-deer"')).toContain('data-pet-art="christmas-deer"');
    const pass = article(render(), 'data-season-product');
    expect(pass).toContain('data-pet-art="christmas-deer"');
    // The pet's idle frame drawn at twice its 64 px.
    for (const html of [pets, pass]) expect(html).toMatch(/data-pet-art="[^"]+"[^>]*width:128px;height:128px/);
  });

  // Polish round 2 (Avi, 4 Dec: "Fix both"): the Winter pass offer is no taller than the skins beside it. Its cosmetic rewards sit in
  // one row (as the mockup's), and the card carries no reach, account or day-count lines (the mockup has none; one line, at Large + Wide,
  // made it taller than the skins). The one line on what is still within reach (the soonest reward) is in its Buy confirmation, and the
  // Season pass's own product keeps every line.
  it('pass_offer_is_compact_and_its_buy_names_the_soonest_reward', () => {
    const progressed = (claimedDays: number, remainingDays: number): SeasonPass => ({ ...pass('sale'), remainingDays, progress: {
      claimedDays, dayClaimable: true, claimedToday: false, access: 'none',
      rewards: REWARDS.map(reward => ({ ...reward, claimed: false, claimable: false })) } });
    const offer = (read: SeasonPass) => {
      const html = article(render({ season: seasonShop(read) }), 'data-season-product');
      const dialog = html.match(/<dialog[\s\S]*?<\/dialog>/)?.[0] ?? '';
      return { card: html.replace(dialog, ''), dialog };
    };
    // Nothing claimed, 15 days left: days 1, 7 and 14 are within reach; the confirmation names the soonest.
    const fresh = offer(pass('sale'));
    expect(count(fresh.dialog, 'You can still'), 'one line').toBe(1);
    expect(fresh.dialog).toContain('<p>You can still reach day 1.</p>');
    expect(fresh.dialog).toContain('<p>Out of reach now: Ember hound (day 21), Christmas deer (day 25).</p>');
    expect(offer(progressed(0, 28)).dialog, 'everything is within reach').not.toContain('Out of reach now');
    // Three claimed: day 1 is earned and days 7 and 14 are within reach; still one line, the soonest.
    const started = offer(progressed(3, 15));
    expect(count(started.dialog, 'You can still'), 'one line').toBe(1);
    expect(started.dialog).toContain('<p>You can still reach day 7.</p>');
    // Nothing left within reach, but rewards earned: the earned line alone.
    const late = offer(progressed(22, 2));
    expect(count(late.dialog, 'You can still'), 'one line').toBe(1);
    expect(late.dialog).toContain('<p>You can still claim rewards you’ve earned.</p>');
    expect(late.dialog).toContain('<p>Out of reach now: Christmas deer (day 25).</p>');
    // A buyer on day 10 with 4 days left reads the soonest reward and that the deer is out of reach.
    const day10 = offer(progressed(10, 4));
    expect(day10.dialog).toContain('<p>You can still reach day 14.</p>');
    expect(day10.dialog).toContain('<p>Out of reach now: Ember hound (day 21), Christmas deer (day 25).</p>');
    for (const { card } of [fresh, started, late]) {
      for (const text of ['You can still', 'Account-bound cosmetics.', 'of 28 days claimed']) expect(card).not.toContain(text);
      const row = card.match(/<ul[^>]*data-offer-rewards=""[^>]*>.*?<\/ul>/)?.[0] ?? '';
      expect([...row.matchAll(/data-season-reward="([^"]+)"/g)].map(match => match[1]), 'the cosmetic track in one row').toEqual(
        ['winter-supporter', 'ember-banner', 'skin:frostbell-legionary', 'ember-hound', 'christmas-deer']);
      // Each reward keeps its name and its day for a screen reader.
      for (const text of ['Winter Supporter', 'Christmas deer', '>Day <', '>25<']) expect(row).toContain(text);
    }
    // Nothing within reach: the card says so and offers no Buy.
    const none = offer(progressed(0, 0));
    expect(none.card).toContain('No cosmetic milestones within reach.');
    expect(none.card).not.toContain('>Buy for $4.99</button>');
    // The Season pass's own product (opened from the Season pass) keeps every line.
    const focused = render({ season: { ...seasonShop(progressed(3, 15)), focused: true } });
    for (const text of ['You can still claim rewards you’ve earned.', 'You can still reach day 7.', 'You can still reach day 14.',
      'Account-bound cosmetics.', '3 of 28 days claimed']) expect(focused).toContain(text);
    expect(focused).not.toContain('data-offer-rewards');
  });

  // Polish round 2: the camp dog's card has no type line, as the mockup's.
  it('camp_dog_card_has_no_type_line', () => {
    const dog = article(render({ initialTab: 'pets' }), 'data-sku="camp-dog"');
    expect(dog).toContain('Camp dog');
    expect(dog).not.toContain('Pet · Cosmetic · Account-bound');
  });

  it('about_paying_text_has_no_receipt_line', () => {
    expect(SUPPORTER_TEXT.aboutPayingText).not.toMatch(/receipt/i);
    for (const tab of SHOP_TABS.map(entry => entry.id) as ShopTab[]) {
      const html = render({ initialTab: tab });
      expect(html, tab).toContain('<summary>About paying</summary>');
      expect(html, tab).toContain(SUPPORTER_TEXT.aboutPayingText);
      expect(html, tab).not.toContain('Each purchase sends a receipt to your Messages.');
      expect(html.indexOf('About paying'), tab).toBeGreaterThan(html.indexOf('role="tabpanel"'));
    }
    // The receipts ruling (3 Dec): the confirmation lines stay word for word.
    expect(SUPPORTER_TEXT.confirmed).toBe('✓ Payment confirmed: it is yours. A receipt is in your Messages.');
    expect(SUPPORTER_TEXT.confirmingHelp).toBe('This takes a few seconds. You can close the menu: the item arrives anyway, with a receipt in your Messages.');
  });
});

describe('Weapon skins and Dyes pages (2.0.4)', () => {
  const dyeCatalog: SupporterShopRead = { ...CATALOG, catalog: [...CATALOG.catalog,
    ...(['firebird', 'frostglass', 'wildthorn'] as const).flatMap(theme => (['sword', 'axe', 'spear', 'bow'] as const)
      .map(kind => ({ sku: `weapon-skin:${theme}-${kind}` as const, amountMinor: 249, currency: 'USD' as const, renownPrice: null, maxPerAccount: 1 }))),
    ...(['bronze', 'silver', 'white', 'black', 'blue', 'platinum', 'gold', 'crimson', 'jade', 'violet', 'emerald'] as const)
      .map(color => ({ sku: `dye:${color}` as const, amountMinor: 99, currency: 'USD' as const, renownPrice: 200, maxPerAccount: 1 })),
    ...(['metals', 'royal', 'nature', 'night-and-day'] as const).map(pack => ({ sku: `dye-pack:${pack}` as const, amountMinor: 199, currency: 'USD' as const, renownPrice: null, maxPerAccount: 1 })),
  ] };
  it('shows twelve weapon skins at $2.49 with Buy and Try this look, and no renown price', () => {
    const html = render({ initialShop: dyeCatalog, initialTab: 'weapon-skins' });
    expect(selectedTab(html)).toEqual(['Weapon skins']);
    expect((html.match(/data-sku="weapon-skin:/g) ?? []).length).toBe(12);
    expect(html).toContain('Sunflare sword skin');
    expect((html.match(/\$2\.49/g) ?? []).length).toBeGreaterThanOrEqual(12);
    expect((html.match(/Try this look/g) ?? []).length).toBeGreaterThanOrEqual(12);
    expect(html).not.toContain('200 renown');
  });
  it('shows eleven dyes at $0.99 or 200 renown and four packs at $1.99 with their three dyes', () => {
    const html = render({ initialShop: dyeCatalog, initialTab: 'dyes' });
    expect(selectedTab(html)).toEqual(['Dyes']);
    expect((html.match(/data-sku="dye:/g) ?? []).length).toBe(11);
    expect((html.match(/data-sku="dye-pack:/g) ?? []).length).toBe(4);
    expect(html).toContain('Gold dye');
    expect(html).toContain('Metals dye pack');
    expect((html.match(/\$0\.99/g) ?? []).length).toBeGreaterThanOrEqual(11);
    expect((html.match(/\$1\.99/g) ?? []).length).toBeGreaterThanOrEqual(4);
    expect(html).not.toContain('✓ Owned');
  });
});

describe('Pets page (2.0.7): the cats, the owl and the coats', () => {
  const PET_COAT_IDS = { 'camp-dog': ['pearl', 'ink', 'honey', 'lagoon', 'amethyst'], 'ember-hound': ['glacier', 'moss', 'plum', 'ink', 'maple'],
    'christmas-deer': ['pearl', 'pine', 'chestnut', 'azure', 'amethyst'], 'winged-cat': ['silver', 'ink', 'sorrel', 'rose', 'amethyst'],
    'tabby-cat': ['silver', 'ink', 'sorrel', 'rose', 'amethyst'], owl: ['snowy', 'night', 'barn', 'rose', 'amethyst'] } as const;
  const petCatalog: SupporterShopRead = { ...CATALOG, catalog: [...CATALOG.catalog,
    ...(['winged-cat', 'tabby-cat', 'owl'] as const).map(sku => ({ sku, amountMinor: 399, currency: 'USD' as const, renownPrice: null, maxPerAccount: 1 })),
    ...Object.entries(PET_COAT_IDS).flatMap(([pet, coats]) => coats.map(coat =>
      ({ sku: `coat:${pet}:${coat}` as SupporterShopRead['catalog'][number]['sku'], amountMinor: 199, currency: 'USD' as const, renownPrice: null, maxPerAccount: 1 }))),
  ] };
  const pets = (owned: string[] = []) => render({ initialShop: petCatalog, initialTab: 'pets',
    owner: { ...ownerFixture, wallets: { money: 0, renown: 25 }, reservedFees: { money: 0, renown: 0 },
      looks: { banner: 'none', pet: null, owned: owned as never, bagSlotsBought: 0 } } });
  it('sells each cat and the owl at $3.99, drawn whole from its own atlas', () => {
    const html = pets();
    for (const [sku, name] of [['winged-cat', 'Winged cat'], ['tabby-cat', 'Tabby cat'], ['owl', 'Owl']]) {
      const card = article(html, `data-sku="${sku}"`);
      expect(card, sku).toContain(`>${name}<`);
      expect(card, sku).toContain('$3.99');
      expect(card, sku).toContain(`data-pet-art="${sku}"`);
    }
    expect(article(html, 'data-sku="owl"')).toContain('data-pet-atlas="owl"');
    expect(article(html, 'data-sku="winged-cat"')).toContain('data-pet-atlas="pets"');
  });
  it('sells every pet\'s five coats at $1.99, and a coat whose pet is not yours says it needs it and cannot be bought', () => {
    const html = pets(['camp-dog']);
    expect((html.match(/data-sku="coat:/g) ?? []).length).toBe(30);
    const pearl = article(html, 'data-sku="coat:camp-dog:pearl"');
    expect(pearl).toContain('$1.99');
    expect(pearl).toContain('data-pet-coat="pearl"');
    expect(pearl).not.toContain('Needs the');
    expect(pearl).toMatch(/<button[^>]*>Buy/);
    const rose = article(html, 'data-sku="coat:winged-cat:rose"');
    expect(rose).toContain('Needs the Winged cat');
    expect(rose).toMatch(/<button[^>]*disabled=""[^>]*>Buy/);
    expect(article(html, 'data-sku="coat:owl:snowy"')).toContain('Needs the Owl');
  });
  it('opens a cat, the owl or a coat on the Pets page', () => {
    for (const sku of ['winged-cat', 'tabby-cat', 'owl', 'coat:camp-dog:ink', 'coat:owl:snowy'] as const) expect(tabForSku(sku), sku).toBe('pets');
  });
});
