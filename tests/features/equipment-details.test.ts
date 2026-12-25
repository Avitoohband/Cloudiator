import { createElement, isValidElement, type ReactElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { RULES_V4 } from '@domain/rules-v4';
import { CATALOG_V1 } from '@domain/catalog-v1';
import { EquipmentDetails } from '../../src/features/build/EquipmentInspection';
import { ItemStats } from '../../src/features/inventory/ItemPresentation';
import { itemFixture } from '../fixtures/domain';

type Props = { 'aria-live'?: string; 'aria-atomic'?: string; children?: ReactNode };

function elements(node: ReactNode): ReactElement<Props>[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  return isValidElement<Props>(node) ? [node, ...elements(node.props.children)] : [];
}

it('announces the piece and its note on a change, and keeps the stats and their tips out of the live regions', () => {
  const item = itemFixture(CATALOG_V1.items['spear:1:common']);
  const tree = EquipmentDetails({ label: 'Details', item, instance: 'Item 2', empty: 'Nothing', note: 'A note.', detailsRef: null, rules: RULES_V4 });
  const all = elements(tree);
  const live = all.filter(element => element.props['aria-live']);
  expect(all.some(element => element.type === ItemStats)).toBe(true);
  expect(live.flatMap(element => elements(element)).filter(element => element.type === ItemStats)).toEqual([]);
  const announced = live.map(element => renderToStaticMarkup(element)).join('');
  expect(announced).toContain('Item 2');
  expect(announced).toContain('A note.');
  expect(live.every(element => element.props['aria-atomic'] === 'true')).toBe(true);
});

it('keeps the live regions in place with nothing to show, and announces the empty words', () => {
  const tree = createElement(EquipmentDetails, { label: 'Details', empty: 'Nothing worn.', detailsRef: null });
  expect(renderToStaticMarkup(tree)).toMatch(/aria-live="polite"[^>]*><p[^>]*>Nothing worn\.<\/p>/);
});
