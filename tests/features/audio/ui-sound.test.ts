import { describe, expect, it } from 'vitest';
import { uiSoundFor } from '../../../src/features/audio/ui-sound';

// The unit tests run without a DOM (no DOM package in the project), so this stands in for the few `Element` members the classifier
// reads: `closest` and `matches` over `tag[attr="value"]` selectors, `getAttribute` and a checkbox's `checked`. The real elements
// are pressed in tests/browser/sound.spec.ts.
type Fake = { tag: string; attributes: Record<string, string>; parent: Fake | null; checked: boolean };

function matches(node: Fake, selector: string): boolean {
  return selector.split(',').some(part => {
    const [, tag, rest] = /^\s*([a-z]*)((?:\[[^\]]+\])*)\s*$/.exec(part)!;
    if (tag && tag !== node.tag) return false;
    return [...rest.matchAll(/\[([a-z-]+)(?:="([^"]*)")?\]/g)].every(([, name, value]) =>
      name in node.attributes && (value === undefined || node.attributes[name] === value));
  });
}

function element(tag: string, attributes: Record<string, string> = {}, parent: Element | null = null, checked = false): Element {
  const node = { tag, attributes, parent: parent as unknown as Fake | null, checked } as Fake & Record<string, unknown>;
  node.getAttribute = (name: string) => node.attributes[name] ?? null;
  node.matches = (selector: string) => matches(node, selector);
  node.closest = (selector: string) => {
    for (let at: Fake | null = node; at; at = at.parent) if (matches(at, selector)) return at;
    return null;
  };
  return node as unknown as Element;
}
const button = (attributes: Record<string, string> = {}, parent: Element | null = null) => element('button', { type: 'button', ...attributes }, parent);

describe('the sound of a menu control', () => {
  it('a plain button plays the click', () => {
    expect(uiSoundFor(button())).toBe('ui-click');
    expect(uiSoundFor(element('a', { href: '/game/' }))).toBe('ui-click');
    expect(uiSoundFor(element('div', { role: 'button' }))).toBe('ui-click');
    expect(uiSoundFor(button({ 'data-sound': 'button', 'aria-expanded': 'false' }))).toBe('ui-click');
    expect(uiSoundFor(button({ 'aria-disabled': 'false' }))).toBe('ui-click');
  });

  it('a tab plays the tab sound, and the selected tab plays nothing', () => {
    expect(uiSoundFor(button({ role: 'tab', 'aria-selected': 'false' }))).toBe('ui-tab');
    expect(uiSoundFor(button({ role: 'tab', 'aria-selected': 'true' }))).toBeNull();
    expect(uiSoundFor(button({ 'data-sound': 'tab' }))).toBe('ui-tab');
  });

  it('a radio plays the tab sound, and the checked one plays nothing', () => {
    expect(uiSoundFor(element('div', { role: 'radio', 'aria-checked': 'false' }))).toBe('ui-tab');
    expect(uiSoundFor(element('div', { role: 'radio', 'aria-checked': 'true' }))).toBeNull();
    // A native radio reaches the classifier on `change` only, so it is always a new choice; the checked one's silence is the
    // browser's (no change), pressed in tests/browser/sound.spec.ts.
    expect(uiSoundFor(element('input', { type: 'radio' }, null, true))).toBe('ui-tab');
    expect(uiSoundFor(element('input', { type: 'radio', 'aria-disabled': 'true' }))).toBe('ui-refused');
  });

  it('a switch plays on or off by the state it turns to', () => {
    // A button switch still shows its old state when the press is heard.
    expect(uiSoundFor(button({ role: 'switch', 'aria-checked': 'false' }))).toBe('ui-switch-on');
    expect(uiSoundFor(button({ role: 'switch', 'aria-checked': 'true' }))).toBe('ui-switch-off');
    // The browser has already toggled a checkbox when its click reaches a listener, so `checked` is the new state.
    expect(uiSoundFor(element('input', { type: 'checkbox' }, null, true))).toBe('ui-switch-on');
    expect(uiSoundFor(element('input', { type: 'checkbox' }, null, false))).toBe('ui-switch-off');
    expect(uiSoundFor(element('input', { type: 'checkbox', role: 'switch' }, null, true))).toBe('ui-switch-on');
    expect(uiSoundFor(button({ 'data-sound': 'switch', 'aria-checked': 'true' }))).toBe('ui-switch-off');
  });

  it('opening and closing play open and close', () => {
    expect(uiSoundFor(button({ 'aria-expanded': 'false' }))).toBe('ui-open');
    expect(uiSoundFor(button({ 'aria-expanded': 'true' }))).toBe('ui-close');
    expect(uiSoundFor(button({ 'data-sound': 'open' }))).toBe('ui-open');
    expect(uiSoundFor(button({ 'data-sound': 'close' }))).toBe('ui-close');
  });

  it('confirm and cancel', () => {
    expect(uiSoundFor(element('button', { type: 'submit' }))).toBe('ui-confirm');
    expect(uiSoundFor(button({ 'data-sound': 'confirm' }))).toBe('ui-confirm');
    expect(uiSoundFor(button({ 'data-sound': 'cancel' }))).toBe('ui-cancel');
    // The nearest ancestor's word counts for a control with none of its own.
    expect(uiSoundFor(button({}, element('div', { 'data-sound': 'cancel' })))).toBe('ui-cancel');
    expect(uiSoundFor(button({ 'data-sound': 'confirm' }, element('div', { 'data-sound': 'none' })))).toBe('ui-confirm');
  });

  it('steppers play up and down', () => {
    expect(uiSoundFor(button({ 'data-sound': 'step-up' }))).toBe('ui-step-up');
    expect(uiSoundFor(button({ 'data-sound': 'step-down' }))).toBe('ui-step-down');
  });

  it('an aria-disabled control plays refused', () => {
    expect(uiSoundFor(button({ 'aria-disabled': 'true' }))).toBe('ui-refused');
    // Refused comes before what the control would have done: a tab, a switch, an opener, a submit.
    expect(uiSoundFor(button({ 'aria-disabled': 'true', role: 'tab', 'aria-selected': 'true' }))).toBe('ui-refused');
    expect(uiSoundFor(button({ 'aria-disabled': 'true', role: 'switch', 'aria-checked': 'true' }))).toBe('ui-refused');
    expect(uiSoundFor(element('button', { type: 'submit', 'aria-disabled': 'true' }))).toBe('ui-refused');
    expect(uiSoundFor(button({ 'data-sound': 'refused' }))).toBe('ui-refused');
    // A `data-sound` word comes first, so a component drops its word while the control is unavailable.
    expect(uiSoundFor(button({ 'data-sound': 'step-up', 'aria-disabled': 'true' }))).toBe('ui-step-up');
  });

  it('a control with its own sound stays silent here', () => {
    expect(uiSoundFor(button({ 'data-sound-control': '' }))).toBeNull();
    expect(uiSoundFor(button({ 'data-sound': 'confirm' }, element('section', { 'data-sound-control': '' })))).toBeNull();
  });

  it('data-sound="none" silences a control', () => {
    expect(uiSoundFor(button({ 'data-sound': 'none' }))).toBeNull();
    expect(uiSoundFor(button({ 'aria-expanded': 'false' }, element('div', { 'data-sound': 'none' })))).toBeNull();
  });
});
