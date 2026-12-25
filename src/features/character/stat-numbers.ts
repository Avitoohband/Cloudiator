// The two sentences a tooltip falls back to on My gladiator when there is no breakdown for the figure beside the label (2.0.9 part 1: the
// breakdown, `statTips`, words every number; before it, Patch 1.9 Task 10's sentences and numbers lines were here). Read from the rules the
// card's stats use (`RULES_V1`: resources are the same in v1 and v2). Pure.
import { RULES_V1 } from '@domain/rules-v1';

const r = RULES_V1.resources;
/** A fraction as a percentage ("0.5" is "50%"). */
const pct = (fraction: number) => `${Math.round(fraction * 100_000) / 1000}%`;

/** Sentences for the two bars that are not on the profile card: what stamina is for, and what the load is. */
export const staminaHelp = 'What your activities spend; resting gives it back. Endurance raises it.';
export const loadHelp = `How much your worn gear weighs against what you can carry. Over the limit you fight at lower efficiency (down to ${pct(r.minimumEfficiency)}).`;
