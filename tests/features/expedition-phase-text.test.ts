import { describe, expect, it } from 'vitest';
import { phaseText } from '../../src/features/character/ExpeditionView';

type State = Parameters<typeof phaseText>[0];
const departing = { phase: 'depart', stages: [] } as unknown as State;

describe('the setting-out line names the place once', () => {
  it('adds "the" before a route name', () => {
    expect(phaseText(departing, 'Stormglass Ridge').detail).toBe('Travelling the Stormglass Ridge and searching the trail.');
  });

  it('does not add a second "the" when the name already starts with one (The Deep)', () => {
    expect(phaseText(departing, 'The Deep').detail).toBe('Travelling The Deep and searching the trail.');
  });
});
