import { readFileSync } from 'node:fs';
import { parse, type Root } from 'postcss';
import { expect, it } from 'vitest';

function values(stylesheet: Root, selector: string, property: string) {
  const result: string[] = [];
  stylesheet.walkRules(selector, rule => {
    rule.walkDecls(property, declaration => { result.push(declaration.value); });
  });
  return result;
}

it('caps the gift sheet against the measured corner bottom and the viewport safe area', () => {
  const gift = parse(readFileSync(new URL('../../src/features/daily-reward/daily-reward.module.css', import.meta.url), 'utf8'));
  const season = parse(readFileSync(new URL('../../src/features/season-pass/season-pass.module.css', import.meta.url), 'utf8'));
  expect(values(season, '.panel', '--gift-clearance')).toEqual([
    expect.stringContaining('var(--chip-bottom, 0px) + 8px + max(12px, env(safe-area-inset-bottom))'),
  ]);
  expect(values(gift, '.panel', 'max-height')).toEqual([
    'calc(100vh - var(--gift-clearance, 88px))', 'calc(100dvh - var(--gift-clearance, 88px))',
  ]);
});

it('covers actual provider return and advances the live refund fixture through a new world revision', () => {
  const browser = readFileSync(new URL('../browser/season-pass.spec.ts', import.meta.url), 'utf8');
  const providerCase = browser.split("test('real provider return resumes")[1]?.split("\n  test('")[0];
  expect(providerCase).toMatch(/toHaveURL\(payPal\)[\s\S]+data-provider-return[\s\S]+action: 'capture'[\s\S]+action: 'check'/);
  const refundFixture = browser.split("if (next === 'refunded')")[1]?.split('await context.route(payPal')[0];
  expect(refundFixture).toMatch(/live\.setOwner\(structuredClone\(owner\)\)[\s\S]+live\.setWorld\(\{ \.\.\.world, revision:/);
  const refundCase = browser.split("test('a live refund removes both equipped Ember Looks")[1]?.split('\n  for (')[0];
  expect(refundCase).toMatch(/toBe\(true\)[\s\S]+setStatus\('refunded'\)[\s\S]+nextSyncPoll\(\)[\s\S]+toBe\(false\)/);
});
