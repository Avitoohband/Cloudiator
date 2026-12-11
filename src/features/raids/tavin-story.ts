// 2.0.3 Quicker buttons (Avi, 2026-12-04, idea 154: "Option to read it again, and all the part back"; approved mockup 2026-12-11): the
// parts of Save Prince Tavin, in the quest card's own words. The card shows each while its step is current; Read the story again shows the
// parts reached, one at a time. A part not reached is never shown, so nothing is spoiled.

export type StoryPart = { id: 'note' | 'message' | 'meeting'; title: string; text: string; portrait: boolean };

export const TAVIN_STORY: readonly StoryPart[] = [
  { id: 'note', title: 'Watchkeeper’s note', text: 'The survey crew made it down. Prince Tavin stayed behind. Look for his lamp above Skychain Bastion.', portrait: false },
  { id: 'message', title: 'Tavin’s message', text: 'I’ve knotted a rope through the hatch. When Veyr falls, follow the lamp.', portrait: false },
  { id: 'meeting', title: 'Prince Tavin', text: 'You found the hatch. I’ll light the upper road again.', portrait: true },
];

/** The step from which each part is reached: the note once read (1), Tavin's message (2), the meeting at the hatch (3). */
const REACHED_AT: Record<StoryPart['id'], number> = { note: 1, message: 2, meeting: 3 };

export const storyReached = (step: number): readonly StoryPart[] => TAVIN_STORY.filter(part => step >= REACHED_AT[part.id]);
/** From Tavin's message on, an earlier part has left the card, so the story can be read again. */
export const canReread = (step: number) => step >= REACHED_AT.message;
export const partLabel = (index: number, count: number) => `The story so far · Part ${index + 1} of ${count}`;
