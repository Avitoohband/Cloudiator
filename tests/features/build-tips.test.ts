import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { RULES_V2 } from '@domain/rules-v2';
import { RULES_V4 } from '@domain/rules-v4';
import type { OwnerState } from '@contracts/reads';
import { BuildPanel } from '../../src/features/build/BuildPanel';
import { SchedulePanel } from '../../src/features/schedule/SchedulePanel';
import { createDisplayClock } from '../../src/game/display-clock';
import type { GameGateway } from '../../src/lib/api/gateway';
import { ownerFixture } from '../fixtures/domain';

const clock = createDisplayClock();
clock.freeze(1791590400000);
const common = { clock, gateway: {} as GameGateway, refresh: async () => {} };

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
