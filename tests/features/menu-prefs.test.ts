import { expect, it } from 'vitest';
import { MENU_SIZES, nextMenuSize, parseMenuPrefs } from '@/features/shell/menu-prefs';

it('reads a 1.9 menu choice as Scroll and Medium, keeping pinned and place (menus 2.0)', () => {
  expect(parseMenuPrefs('{"pinned":true,"place":"right"}')).toEqual({ pinned: true, place: 'right', lists: 'scroll', size: 'medium' });
});

it('keeps each new choice on its own and drops a bad one (menus 2.0)', () => {
  expect(parseMenuPrefs('{"lists":"pages","size":"huge"}')).toEqual({ pinned: false, place: 'left', lists: 'pages', size: 'medium' });
  expect(parseMenuPrefs('{"lists":"bad","size":"small"}')).toEqual({ pinned: false, place: 'left', lists: 'scroll', size: 'small' });
  expect(parseMenuPrefs('{"pinned":true,"place":"bottom","lists":"pages","size":"large"}'))
    .toEqual({ pinned: true, place: 'bottom', lists: 'pages', size: 'large' });
});

it('cycles the size button small, medium, large (menus 2.0)', () => {
  expect(MENU_SIZES).toEqual(['small', 'medium', 'large']);
  expect(nextMenuSize('small')).toBe('medium');
  expect(nextMenuSize('medium')).toBe('large');
  expect(nextMenuSize('large')).toBe('small');
});
