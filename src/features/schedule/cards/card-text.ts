// 2.0.4 part 3 (spec Decisions 4, 6 and 9): the schedule cards' words, verbatim from the approved mockup
// (docs/superpowers/specs/references/2026-12-18-2-0-4-ui/schedule.js: "What happens", Preparation and Requirements).
import type { CardKey } from './activity-cards';

const TRIP = ' Win all three fights for loot. Health carries over between fights.';
const DUNGEON = 'Clear three rooms, then fight the boss. Form a party or let the game fill open seats.';

/** The card's one line on what happens there. */
export const CARD_TEXT: Readonly<Record<CardKey, string>> = {
  training: 'Practise in the yard to earn an attribute point. You can train twice per game day, even at the point cap.',
  rest: 'Sit by the fire and recover all your stamina at the end of the slot.',
  arena: 'Fight three different opponents in your league. All bouts appear at minute 60. Rewards arrive at minute 80.',
  deep: 'Survive four fights alone. Keep rewards from fights you win, even if you fall before the end.',
  'cinder-aerie': 'Fight through three rooms to reach Veyr. Bring tier 27 gear and use Frost against the dragon.',
  'ironwake-redoubt': 'Fight across the causeway in five stages. This raid takes your afternoon and evening. Pay stamina once.',
  woodland: `Track a wolf pack through the trees.${TRIP}`,
  outpost: `Fight past the raiders guarding the ruined gates.${TRIP}`,
  mountain: `Cross the snowy pass guarded by trolls.${TRIP}`,
  'slatewater-ford': `Wade through the reeds and face the Slateback.${TRIP}`,
  'cinderstep-pass': `Follow the trail past the kilns to the Ashback.${TRIP}`,
  'stormglass-ridge': `Hunt the Gale stalker along the crystal ridge.${TRIP}`,
  'sunbreak-summit': `Climb the last stretch and take on the sentinel.${TRIP}`,
  'wolf-den': DUNGEON,
  'raider-stronghold': DUNGEON,
  'troll-hall': `${DUNGEON} Bring medium or heavy armor.`,
  'siltgate-cistern': DUNGEON,
  'ashvault-foundry': DUNGEON,
  'skychain-bastion': DUNGEON,
};

/**
 * The Preparation text of the cards that have no `PvePreparation` (the camp cards and the two raids), with three placeholders
 * that `preparationText` fills: Training's `{cap}` (the mockup's `getCap()`), Arena's `{time}` (the mockup's sample "18:40 UTC")
 * and Ironwake's `{end}` (the mockup's sample "7:00 AM"). Show a card's Preparation through `preparationText`, never these
 * strings as they are: a time of day is written by the one clock formatter only (tests/domain/one-clock.test.ts).
 */
export const CARD_PREPARATION: Readonly<Partial<Record<CardKey, string>>> = {
  training: 'Gain a point below the level cap of {cap}. Training at the cap still spends stamina and counts toward the daily limit.',
  rest: 'At the end of the slot, refill to your maximum. Rest uses no stamina.',
  arena: 'Wednesday and Saturday at {time}, opt in before the cutoff. With at least two entrants in your league, a tournament replaces Arena and costs 0 stamina. Otherwise you need 25 base stamina.',
  'cinder-aerie': 'Bring tier 27 gear and Frost. Veyr’s breath hits the whole party. Watch for a wing sweep at half Health and strike when its guard opens. Enter and win the boss fight for your weekly chest.',
  'ironwake-redoubt': 'Start in the afternoon and finish at {end}. Bring tier 25 gear. Two starts a week across Solo and Party, with one chest for a clear.',
};

/** The values a card's Preparation needs; the caller writes both times with `src/lib/time-format.ts`. */
export interface PreparationInput {
  /** Training's level cap, `trainingRoom(...).cap`; null when the player has none (no snapshot yet, or no room left). */
  cap: number | null;
  /** The tournament's time, `utcClockText(rules.tournament.hourUtc, rules.tournament.minuteUtc, clock)`; null when unknown. */
  time: string | null;
  /** When the raid ends, `timeOfDay(<the raid's last slot end>, clock, timeZone)`; null when no start slot is known. */
  end: string | null;
}

/**
 * A card's Preparation with the player's values, or null when the card has none here (the trips, the dungeons and the Deep take
 * theirs from `PvePreparation`). A missing value drops its words, never leaves a placeholder: no cap gives "below the level
 * cap.", no time gives "Wednesday and Saturday, opt in", and no end drops Ironwake's first sentence.
 */
export function preparationText(key: CardKey, input: PreparationInput): string | null {
  const text = CARD_PREPARATION[key];
  if (text === undefined) return null;
  const fill = (from: string, placeholder: string, value: string | null, without: string) =>
    from.replace(value === null ? without : placeholder, () => (value === null ? '' : value));
  const capText = input.cap === null ? null : input.cap.toLocaleString('en-US');
  let filled = fill(text, '{cap}', capText, ' of {cap}');
  filled = fill(filled, '{time}', input.time, ' at {time}');
  filled = fill(filled, '{end}', input.end, 'Start in the afternoon and finish at {end}. ');
  return filled;
}

/** The Schedule's Requirements section. */
export const REQUIREMENTS: { heading: string; lines: readonly string[] } = {
  heading: 'Before departure',
  lines: [
    'Arena runs in the evening. Dungeons run in the afternoon. Two Training activities can run each game day. A third becomes Rest.',
    'Stamina costs depend on your load. If you’re short at departure and automatic potions can’t cover it, you’ll rest instead.',
    'Win a dungeon or depth on Normal to unlock Hard there. Dungeon parties use up to three seats. For The Cinder Aerie and party raids, at least two players must enter.',
  ],
};
