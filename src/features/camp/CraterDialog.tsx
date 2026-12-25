'use client';

// 2.0.9: what the camp prop behind a clock asks (`open-crater`). The shared small dialog: one line, a link out and "Not now".
import { SupporterDialog } from '../supporter/SupporterDialog';

const LINE = 'Something fell here at night.';
const LINK = { href: 'https://youtube.com/shorts/qA04OEKK_hY', label: 'Watch on YouTube' };

export function CraterDialog({ onClose }: { onClose(): void }) {
  // Closing takes the dialog off the page, so the focus goes back to the camp view.
  return <SupporterDialog open title={LINE} link={LINK} focusFallbackId="main" onClose={onClose}>{null}</SupporterDialog>;
}
