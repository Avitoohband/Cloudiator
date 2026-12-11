import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { TavinStory } from '../../src/features/raids/TavinStory';
import { canReread, partLabel, storyReached, TAVIN_STORY } from '../../src/features/raids/tavin-story';

// 2.0.3 Quicker buttons (Avi, 2026-12-04, idea 154: "Option to read it again, and all the part back"; approved mockup 2026-12-11): Save
// Prince Tavin's parts reached, read again one at a time with Back and Next; a part not reached is never shown.

describe('the story parts', () => {
  it('are the quest’s own words', () => {
    expect(TAVIN_STORY.map(part => [part.id, part.title, part.text, part.portrait])).toEqual([
      ['note', 'Watchkeeper’s note', 'The survey crew made it down. Prince Tavin stayed behind. Look for his lamp above Skychain Bastion.', false],
      ['message', 'Tavin’s message', 'I’ve knotted a rope through the hatch. When Veyr falls, follow the lamp.', false],
      ['meeting', 'Prince Tavin', 'You found the hatch. I’ll light the upper road again.', true],
    ]);
  });

  it('are reached step by step: the note, then the message, then the meeting', () => {
    expect(storyReached(0)).toHaveLength(0);
    expect(storyReached(1).map(part => part.id)).toEqual(['note']);
    expect(storyReached(2).map(part => part.id)).toEqual(['note', 'message']);
    expect(storyReached(3).map(part => part.id)).toEqual(['note', 'message', 'meeting']);
    expect(storyReached(4).map(part => part.id)).toEqual(['note', 'message', 'meeting']);
  });

  it('can be read again once a part has left the card (Tavin’s message reached)', () => {
    expect([0, 1, 2, 3, 4].map(canReread)).toEqual([false, false, true, true, true]);
    expect(partLabel(1, 3)).toBe('The story so far · Part 2 of 3');
  });
});

describe('the reader', () => {
  const html = renderToStaticMarkup(createElement(TavinStory, { parts: storyReached(3), onClose() {} }));
  const button = (label: string) => new RegExp(`<button[^>]*>${label}</button>`).exec(html)?.[0] ?? '';
  it('opens on the first part, with Back held, Next and Close the story', () => {
    expect(html).toContain('The story so far · Part 1 of 3');
    expect(html).toContain('Watchkeeper’s note');
    expect(html).not.toContain('Tavin’s message');
    expect(button('‹ Back')).toContain('aria-disabled="true"');
    expect(button('Next ›')).not.toContain('aria-disabled="true"');
    expect(button('Close the story')).not.toBe('');
  });

  it('repeats no action button of the quest', () => {
    for (const label of ['Read the note', 'Choose party', 'Meet Tavin at camp', 'View schedule']) expect(html).not.toContain(label);
  });
});
