import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { RULES_V2 } from '@domain/rules-v2';
import { RULES_V4 } from '@domain/rules-v4';
import { CATALOG_V2 } from '@domain/catalog-v2';
import type { Rules } from '@domain/types';
import type { OwnerState } from '@contracts/reads';
import { prepareBuild } from '../../supabase/functions/_shared/backend/database';
import { BuildPanel } from '../../src/features/build/BuildPanel';
import { SchedulePanel } from '../../src/features/schedule/SchedulePanel';
import { createDisplayClock } from '../../src/game/display-clock';
import type { GameGateway } from '../../src/lib/api/gateway';
import { itemFixture, ownerFixture } from '../fixtures/domain';

const clock = createDisplayClock();
clock.freeze(1791590400000);
const common = { clock, gateway: {} as GameGateway, refresh: async () => {} };

it('renders a valid v4 build preview with a worn drop-only weapon', () => {
  const blade = { ...itemFixture(CATALOG_V2.items['siltgate-blade:17:uncommon']), catalogVersion: 'v2', origin: 'expedition' as const };
  const owner: OwnerState = { ...ownerFixture, rulesVersion: 'v4', inventory: [blade],
    progression: { ...ownerFixture.progression, level: 17 },
    currentBuild: { ...ownerFixture.currentBuild, equipment: { ...ownerFixture.currentBuild.equipment, weapon: blade.id } } };
  const { classId, stance, allocations, equipment } = owner.currentBuild;
  const command = { kind: 'queue-build', classId, stance, allocation: allocations, equipment,
    operationId: 'd76246ef-597c-41c1-aef6-9d3d92e56cb0', expectedVersion: owner.buildVersion } as const;
  const prepared = prepareBuild(command, owner);
  expect(prepared?.snapshot).toMatchObject({ rulesVersion: 'v4', equipment: { weapon: blade } });
  expect(prepareBuild(command, { ...owner, rulesVersion: 'v3' })).toBeNull();

  const render = (rules: Rules) => renderToStaticMarkup(createElement(BuildPanel, { ...common, owner, rules }));
  expect(render(RULES_V4)).toMatch(/<button class="primary-button" type="submit">Queue build<\/button>/);
  const max = String(prepared!.staminaMaximum);
  expect(render(RULES_V4)).toMatch(new RegExp(`<th scope="row"[^>]*><button[^>]*>Max stamina</button></th><td>${max}</td><td>${max}</td>`));
  expect(render(RULES_V2)).toContain('Review your build: item.');
});

it.each([
  ['guardian', 'Build Vitality and Endurance. A shield helps in long fights.'],
  ['berserker', 'Build Strength for damage. Add Vitality for longer runs and Endurance for your gear.'],
  ['duelist', 'Build Agility and Precision. Add Vitality for longer runs and Endurance for your gear.'],
] as const)('shows the %s PvE build tip with every point spent', (classId, tip) => {
  const owner: OwnerState = { ...ownerFixture, currentBuild: { ...ownerFixture.currentBuild, classId } };
  const html = renderToStaticMarkup(createElement(BuildPanel, { ...common, owner, rules: RULES_V4 }));
  expect(html).toContain('PvE build tip');
  expect(html).toContain(tip);
  expect(html.indexOf(tip)).toBeGreaterThan(html.indexOf('class="build-counter-row"'));
  expect(html.indexOf(tip)).toBeLessThan(html.indexOf('class="build-points"'));
  expect(renderToStaticMarkup(createElement(BuildPanel, { ...common, owner, rules: RULES_V2 }))).not.toContain(tip);
});

it('renders one collapsed Preparation disclosure in the afternoon PvE card', () => {
  const html = renderToStaticMarkup(createElement(SchedulePanel, { ...common, owner: ownerFixture, rules: RULES_V4 }));
  expect(html.match(/>Preparation<\/button>/g) ?? []).toHaveLength(1);
  expect(html).toMatch(/aria-expanded="false"[^>]*>Preparation<\/button>/);
  const rest = { ...ownerFixture, schedule: { ...ownerFixture.schedule, afternoon: { kind: 'rest' as const } } };
  expect(renderToStaticMarkup(createElement(SchedulePanel, { ...common, owner: rest, rules: RULES_V4 }))).not.toContain('>Preparation</button>');
});

it('recommends the tested starter armor for a Duelist preparing for Slatewater Ford', () => {
  const tip = 'For a Duelist using a spear or bow, try a level-10 Iron helmet and level-5 Heavy armor from the Gold shop.';
  const schedule = (expeditionId: 'slatewater-ford' | 'mountain') => ({
    ...ownerFixture.schedule, afternoon: { kind: 'expedition' as const, expeditionId },
  });
  const duelist: OwnerState = { ...ownerFixture, currentBuild: { ...ownerFixture.currentBuild, classId: 'duelist' },
    schedule: schedule('slatewater-ford') };
  const render = (owner: OwnerState) => renderToStaticMarkup(createElement(SchedulePanel, { ...common, owner, rules: RULES_V4 }));
  expect(render(duelist)).toContain(tip);
  expect(render({ ...duelist, schedule: schedule('mountain') })).not.toContain(tip);
  expect(render({ ...duelist, currentBuild: { ...duelist.currentBuild, classId: 'guardian' } })).not.toContain(tip);
});
