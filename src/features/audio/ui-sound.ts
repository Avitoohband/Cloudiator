import type { EffectId } from './sound-manifest';

// 2.0.8 Task 14: which sound a pressed menu control makes. `sound.ts` hears the press; this only reads the control.

/** The words a component writes in `data-sound` for a kind the control does not show by itself (`switch` and `none` aside). */
const NAMED: Readonly<Record<string, EffectId>> = {
  button: 'ui-click', tab: 'ui-tab', open: 'ui-open', close: 'ui-close', confirm: 'ui-confirm', cancel: 'ui-cancel',
  'step-up': 'ui-step-up', 'step-down': 'ui-step-down', refused: 'ui-refused',
};

const CHECKBOX = 'input[type="checkbox"]';
export const RADIO = 'input[type="radio"]';

/** On or off by the state the press turns it to: the browser has already toggled a checkbox, a button switch still shows the old one. */
function switchSound(control: Element): EffectId {
  const on = control.matches(CHECKBOX) ? (control as HTMLInputElement).checked : control.getAttribute('aria-checked') !== 'true';
  return on ? 'ui-switch-on' : 'ui-switch-off';
}

/**
 * The sound of pressing `control`, or null for silence. The first rule that fits wins. Native selects and sliders stay silent (they are
 * no accepted control: a sound for every step of a drag would be noise).
 */
export function uiSoundFor(control: Element): EffectId | null {
  if (control.closest('[data-sound-control]')) return null;
  const word = control.closest('[data-sound]')?.getAttribute('data-sound');
  if (word === 'none') return null;
  if (word === 'switch') return switchSound(control);
  if (word && Object.hasOwn(NAMED, word)) return NAMED[word];
  if (control.getAttribute('aria-disabled') === 'true') return 'ui-refused';
  const role = control.getAttribute('role');
  if (role === 'tab') return control.getAttribute('aria-selected') === 'true' ? null : 'ui-tab';
  if (role === 'radio') return control.getAttribute('aria-checked') === 'true' ? null : 'ui-tab';
  // A native radio is asked about on its `change` alone (`sound.ts`), which the checked one never fires: its `checked` is already set
  // by the time a press is heard, so it cannot tell the two apart.
  if (control.matches(RADIO)) return 'ui-tab';
  if (role === 'switch' || control.matches(CHECKBOX)) return switchSound(control);
  const expanded = control.getAttribute('aria-expanded');
  if (expanded === 'false') return 'ui-open';
  if (expanded === 'true') return 'ui-close';
  if (control.matches('button[type="submit"]')) return 'ui-confirm';
  return 'ui-click';
}
