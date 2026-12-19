// 2.0.4 part 3 (spec Decision 5, design call): the activity picker's last size, Tiles or Big cards, remembered on this device
// under its own key (as the menu preferences are), with Tiles as the default for a missing or unreadable value.
import { deviceStore } from '../../shell/menu-prefs';

export const CARD_PREFS_KEY = 'cloudiator.schedule-cards.v1';
export type CardSize = 'tiles' | 'big';
const DEFAULT_CARD_PREFS: { size: CardSize } = { size: 'tiles' };

export function parseCardPrefs(raw: string | null): { size: CardSize } {
  if (!raw) return DEFAULT_CARD_PREFS;
  let value: unknown;
  try { value = JSON.parse(raw); } catch { return DEFAULT_CARD_PREFS; }
  const size = typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>).size : undefined;
  return size === 'big' ? { size } : DEFAULT_CARD_PREFS;
}

/** The saved size (Tiles on the server and in the first client render), and a setter that saves. */
export const useCardPrefs: () => [{ size: CardSize }, (change: Partial<{ size: CardSize }>) => void] =
  deviceStore(CARD_PREFS_KEY, parseCardPrefs, DEFAULT_CARD_PREFS).useValue;
