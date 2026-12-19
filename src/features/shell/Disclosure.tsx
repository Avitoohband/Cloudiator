// 2.0.4 part 3 (design Decision 3, "Buttons"): the two shared disclosures. `More` holds a view's secondary actions, `Details` its longer help.
// Both are native `<details>` (keyboard, Enter and Space, and the open state come with the element). Prices, limits, blocked reasons and
// confirmations never go inside them: they stay beside the action they explain. Styled in globals.css (`.more`, `.details`).
import type { ReactNode } from 'react';

/** A view's secondary actions, under "More". */
export function More({ children }: { children: ReactNode }) {
  return <details className="more"><summary>More</summary><div className="disclosure-body">{children}</div></details>;
}

/** Longer help, under "Details" (or the summary given). */
export function Details({ summary = 'Details', children }: { summary?: string; children: ReactNode }) {
  return <details className="details"><summary>{summary}</summary><div className="disclosure-body">{children}</div></details>;
}
