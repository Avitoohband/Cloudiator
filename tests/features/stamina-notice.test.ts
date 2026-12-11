import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { StaminaNotice } from '../../src/features/shell/StaminaNotice';

// 2.0.3 Quicker buttons (approved mockup 2026-12-11): Drink a stamina potion is the gold button beside an outlined Open schedule, with how
// many are held and drunk under them; without an offer the notice is as before, one gold Open schedule.

const text = 'Not enough stamina for your next Expedition (starts in 55 min). Your gladiator will rest instead.';
const render = (props: Partial<Parameters<typeof StaminaNotice>[0]>) =>
  renderToStaticMarkup(createElement(StaminaNotice, { text, onOpen() {}, onDismiss() {}, ...props }));
const buttons = (html: string) => [...html.matchAll(/<button([^>]*)>([^<]*)/g)].map(([, attributes, label]) => ({ attributes, label }));
const classOf = (attributes: string) => /class="([^"]*)"/.exec(attributes)?.[1] ?? '';

describe('the stamina notice', () => {
  it('offers Drink a stamina potion before an outlined Open schedule, with the count under them', () => {
    const html = render({ offer: { units: 3, drunkToday: 0 }, onDrink() {} });
    const [drink, open, dismiss] = buttons(html);
    expect([drink.label, open.label, dismiss.label]).toEqual(['Drink a stamina potion', 'Open schedule', '×']);
    expect(html).toContain('3 stamina potions · 0 of 2 drunk this game day');
    const plain = buttons(render({}))[0];
    expect(classOf(drink.attributes)).toBe(classOf(plain.attributes));
    expect(classOf(open.attributes)).not.toBe(classOf(plain.attributes));
    expect(drink.attributes).not.toContain('aria-disabled');
  });

  it('is as before without an offer: one gold Open schedule', () => {
    const html = render({ offer: null });
    expect(buttons(html).map(button => button.label)).toEqual(['Open schedule', '×']);
    expect(html).not.toContain('drunk this game day');
  });

  it('shows a confirmation without buttons, a note, an error, and a busy drink', () => {
    expect(buttons(render({ actions: false })).map(button => button.label)).toEqual(['×']);
    expect(render({ note: 'You drank a stamina potion: +30 stamina. Stamina 35 / 104.' })).toContain('Stamina 35 / 104.');
    expect(render({ offer: { units: 3, drunkToday: 0 }, onDrink() {}, error: 'Your stamina is full.' })).toContain('Your stamina is full.');
    expect(buttons(render({ offer: { units: 3, drunkToday: 0 }, onDrink() {}, busy: true }))[0].attributes).toContain('aria-disabled="true"');
  });
});
