'use client';

// 2.0.4 part 3 (design Decision 4): the Schedule's Requirements section, the rules a planned activity needs before it departs (the
// mockup's words, `REQUIREMENTS`), with links to the places that change them. Each link goes through an existing opener; a link whose
// opener the shell does not pass (no PvE roles yet, a preview) is not shown.
import { useId } from 'react';
import { REQUIREMENTS } from './cards/card-text';

type Link = { label: string; open(opener: HTMLElement): void };

export function RequirementsSection({ onOpenRoles, onOpenBattlePlan, onOpenPotions, onOpenHome, onTournaments }: {
  onOpenRoles?(opener: HTMLElement): void; onOpenBattlePlan?(): void; onOpenPotions?(): void; onOpenHome?(): void; onTournaments?(): void;
}) {
  const heading = useId();
  const links = [
    onOpenRoles && { label: 'Change role', open: (opener: HTMLElement) => onOpenRoles(opener) },
    onOpenBattlePlan && { label: 'Battle plan', open: () => onOpenBattlePlan() },
    onOpenPotions && { label: 'Potions', open: () => onOpenPotions() },
    onOpenHome && { label: 'Home', open: () => onOpenHome() },
    onTournaments && { label: 'Tournaments', open: () => onTournaments() },
  ].filter((link): link is Link => !!link);
  return <section className="schedule-requirements" aria-labelledby={heading}>
    <h3 id={heading}>{REQUIREMENTS.heading}</h3>
    {REQUIREMENTS.lines.map(line => <p key={line}>{line}</p>)}
    {links.length > 0 && <div className="schedule-requirements-links">
      {links.map(link => <button key={link.label} type="button" className="outline-button" onClick={event => link.open(event.currentTarget)}>{link.label}</button>)}
    </div>}
  </section>;
}
