import { expect, it } from 'vitest';
import { DEFAULT_MENU_PREFS, MENU_SIZES, nextMenuSize, PANEL_TEXT_ZOOM, parseMenuPrefs } from '@/features/shell/menu-prefs';

it('reads a 1.9 menu choice as Scroll, Medium and Standard, keeping pinned and place', () => {
  expect(parseMenuPrefs('{"pinned":true,"place":"right"}')).toEqual({ pinned: true, place: 'right', lists: 'scroll', size: 'medium', width: 'standard', phoneSheet: 'half' });
});

it('keeps each new choice on its own and drops a bad one (menus 2.0)', () => {
  expect(parseMenuPrefs('{"lists":"pages","size":"huge","width":"wide"}')).toEqual({ pinned: false, place: 'left', lists: 'pages', size: 'medium', width: 'wide', phoneSheet: 'half' });
  expect(parseMenuPrefs('{"lists":"bad","size":"small","width":"huge"}')).toEqual({ pinned: false, place: 'left', lists: 'scroll', size: 'small', width: 'standard', phoneSheet: 'half' });
  expect(parseMenuPrefs('{"pinned":true,"place":"bottom","lists":"pages","size":"large","width":"wide"}'))
    .toEqual({ pinned: true, place: 'bottom', lists: 'pages', size: 'large', width: 'wide', phoneSheet: 'full' });
});

it('cycles the size button small, medium, large (menus 2.0)', () => {
  expect(MENU_SIZES).toEqual(['small', 'medium', 'large']);
  expect(nextMenuSize('small')).toBe('medium');
  expect(nextMenuSize('medium')).toBe('large');
  expect(nextMenuSize('large')).toBe('small');
});

it('reads the phone sheet choice: Half by default, Full for a device saved on Large before it existed (2.0.6)', () => {
  expect(parseMenuPrefs('{"size":"medium"}').phoneSheet).toBe('half');
  expect(parseMenuPrefs('{"size":"large"}')).toMatchObject({ size: 'large', phoneSheet: 'full' });
  expect(parseMenuPrefs('{"size":"large","phoneSheet":"half"}')).toMatchObject({ size: 'large', phoneSheet: 'half' });
  expect(parseMenuPrefs('{"phoneSheet":"full"}').phoneSheet).toBe('full');
  expect(parseMenuPrefs('{"size":"small","phoneSheet":"full"}')).toMatchObject({ size: 'small', phoneSheet: 'full' });
  expect(parseMenuPrefs('{"size":"medium","phoneSheet":"huge"}').phoneSheet).toBe('half');
  expect(parseMenuPrefs('{"size":"large","phoneSheet":7}').phoneSheet).toBe('full');
  expect(parseMenuPrefs(null)).toEqual(DEFAULT_MENU_PREFS);
  expect(DEFAULT_MENU_PREFS.phoneSheet).toBe('half');
});

it('Messages and Game Info scale 0.9, 1 and 1.125 with the menu size; Medium is 1, so an unchanged player sees no change (2.0.6)', () => {
  expect(PANEL_TEXT_ZOOM).toEqual({ small: 0.9, medium: 1, large: 1.125 });
  expect(PANEL_TEXT_ZOOM[DEFAULT_MENU_PREFS.size]).toBe(1);
});
