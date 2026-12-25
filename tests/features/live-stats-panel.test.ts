import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { RULES_V4 } from '@domain/rules-v4';
import type { OwnerState } from '@contracts/reads';
import { BuildPanel } from '../../src/features/build/BuildPanel';
import { LiveStats } from '../../src/features/build/LiveStats';
import { createDisplayClock } from '../../src/game/display-clock';
import type { GameGateway } from '../../src/lib/api/gateway';
import { ownerFixture } from '../fixtures/domain';

const clock = createDisplayClock();
clock.freeze(1791590400000);
const common = { clock, gateway: {} as GameGateway, refresh: async () => {} };
const render = (owner: OwnerState) => renderToStaticMarkup(createElement(BuildPanel, { ...common, owner, rules: RULES_V4 }));
const LABELS = ['Health', 'Arena health', 'Damage', 'Arena damage', 'Attack speed', 'Arena speed', 'Armor', 'Arena armor', 'Aim · Arena',
  'Critical chance', 'Critical damage', 'Max stamina', 'Stamina after', 'Load', 'Efficiency'];

it('renders_the_live_stats_table_with_before_and_after', () => {
  const html = render({ ...ownerFixture, rulesVersion: 'v4' });
  expect(html).toContain('aria-label="Live stats"');
  expect(html).toContain('>Before</th>');
  expect(html).toContain('>After</th>');
  for (const label of LABELS) expect(html).toMatch(new RegExp(`<th scope="row"[^>]*><button type="button"[^>]*>${label}</button></th>`));
  expect(html).toContain('Raising Endurance increases capacity without restoring current stamina.');
});

it('no_creation_preview_remains', () => {
  expect(render({ ...ownerFixture, rulesVersion: 'v4' })).not.toContain('class="creation-preview"');
});

it('an_invalid_draft_shows_no_rebuilt_table', () => {
  const owner: OwnerState = { ...ownerFixture, rulesVersion: 'v4', inventory: [],
    currentBuild: { ...ownerFixture.currentBuild, equipment: { ...ownerFixture.currentBuild.equipment, weapon: '00000000-0000-4000-8000-0000000000aa' } } };
  const html = render(owner);
  expect(html).toContain('Review your build:');
  expect(html).not.toContain('data-live-stats');
});

it('live_stats_marks_a_change_better_with_an_arrow', () => {
  const html = renderToStaticMarkup(createElement(LiveStats, { stale: false,
    rows: [{ key: 'speed', label: 'Attack speed', before: '1.2 s', after: '1.1 s', change: 'better', arrow: 'down' }] }));
  expect(html).toContain('data-change="better"');
  expect(html).toContain('<b aria-label="better">▼</b>');
});

it('each attribute label in Spend points is a help button outside its field’s label', () => {
  const html = render({ ...ownerFixture, rulesVersion: 'v4' });
  for (const name of ['Strength', 'Agility', 'Vitality', 'Endurance', 'Precision']) {
    expect(html).toMatch(new RegExp(`<button type="button"[^>]*aria-expanded="false"[^>]*>${name}</button>`));
  }
  expect(html).not.toMatch(/<label[^>]*>(?:(?!<\/label>).)*<button/);
});
