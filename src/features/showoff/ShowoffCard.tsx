'use client';

import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { TITLE_CATALOG } from '@domain/titles';
import { isSkinId, type SkinId } from '@domain/skins';
import type { PaidLooks, PublicActor } from '@contracts/reads';
import pets from '../../../public/assets/actors/pets.json';
import banners from '../../../public/assets/ui/looks.json';
import manifest from '../../../public/assets/manifest.json';
import type { ProfileRead } from '../../lib/api/reads';
import { ActorPortrait } from '../character/ActorPortrait';
import { profileBanner } from '../character/looks';
import { useShowGear } from '../character/useShowGear';
import { ItemIcon } from '../inventory/ItemPresentation';
import { itemName } from '../inventory/item-presentation';
import { GEAR_SLOTS, SLOT_LABELS } from '../inventory/gear';
import { AtlasIcon, BannerArt, hasAtlasFrame } from '../shops/ShopArt';
import { wornTitleText } from '../titles/title-text';
import { achievementRows, capital, looksText, showoffTitles } from './showoff-text';
import styles from './ShowoffCard.module.css';

export type ShowoffLooks = { banner: Exclude<PaidLooks['banner'], 'supporter'> | 'supporter-banner'; pet: PaidLooks['pet']; skin?: SkinId | null };

/** Public choices are entitlement-filtered by the server; no private ownership list crosses to a visitor. */
export function showoffLooksOf(looks: PaidLooks | undefined, earnedArena: boolean): ShowoffLooks {
  const banner = profileBanner(looks, earnedArena);
  return { banner: banner === 'supporter' ? 'supporter-banner' : banner, pet: looks?.pet ?? null,
    ...(isSkinId(looks?.skin) ? { skin: looks.skin } : {}) };
}

type Rect = { x: number; y: number; w: number; h: number };
const petAnimations: Record<string, { frames: string[] }> = manifest.animations;
const petFrames: Record<string, { frame: Rect }> = pets.frames;
const bannerFrames: Record<string, { frame: Rect }> = banners.frames;

function spriteStyle(rect: Rect, atlas: { image: string; width: number; height: number }, scale = 1) {
  return {
    width: rect.w * scale, height: rect.h * scale, backgroundImage: `url(/assets/${atlas.image})`,
    backgroundPosition: `${-rect.x * scale}px ${-rect.y * scale}px`, backgroundSize: `${atlas.width * scale}px ${atlas.height * scale}px`,
  };
}

/** Share the profile card's immediate public actor and its on-demand public details. */
export function showoffProfileOf(actor: PublicActor, profile: ProfileRead | null): ProfileRead {
  return { ...(profile ?? { combatStrength: null, rating: 0, prestige: [], build: null, joinedAtMs: null, arenaRecord: null,
    banner: false, titlesEarned: 0, titles: [], achievements: null }), actor: { ...actor, looks: actor.looks ?? profile?.actor.looks } };
}

/** Opens over My gladiator, keeping its Looks button mounted for the dialog's focus return. */
export function OwnShowoff({ actor, reads, children }: {
  actor: PublicActor | null;
  reads: { profile(id: string): Promise<ProfileRead> } | null;
  children(openShowoff: (() => void) | undefined): ReactNode;
}) {
  const [openedFor, setOpenedFor] = useState<string | null>(null), [loaded, setLoaded] = useState<ProfileRead | null>(null);
  const id = actor?.gladiatorId;
  const open = openedFor !== null && openedFor === id;
  // The dialog belongs to the actor that opened it. The panel beneath it keeps its state.
  if (openedFor !== null && !open) setOpenedFor(null);
  const profile = loaded?.actor.gladiatorId === id ? loaded : null;
  if (loaded && !profile) setLoaded(null);
  useEffect(() => {
    if (!open || !id || !reads) return;
    let active = true;
    reads.profile(id).then(profile => { if (active) setLoaded(profile); }, () => { /* The public actor still has a card. */ });
    return () => { active = false; };
  }, [open, id, reads]);
  return <>
    {children(actor && reads ? () => setOpenedFor(actor.gladiatorId) : undefined)}
    {open && actor && reads && <ShowoffCard profile={showoffProfileOf(actor, profile)} onClose={() => setOpenedFor(null)} />}
  </>;
}

export function ShowoffCard({ profile, looks = showoffLooksOf(profile.actor.looks, profile.banner), onClose }: { profile: ProfileRead; looks?: ShowoffLooks; onClose(): void }) {
  const dialog = useRef<HTMLDialogElement>(null), close = useRef<HTMLButtonElement>(null);
  const { showGear, toggleShowGear } = useShowGear();
  useLayoutEffect(() => {
    const opener = document.activeElement;
    const element = dialog.current;
    element?.showModal(); close.current?.focus({ preventScroll: true });
    return () => { element?.close(); if (opener instanceof HTMLElement && opener.isConnected) opener.focus({ preventScroll: true }); };
  }, []);
  const { actor } = profile;
  const league = capital(actor.league), title = wornTitleText(actor.title, profile.prestige);
  const titles = showoffTitles(profile.titles, actor.title), lookLine = looksText(looks);
  const titleTotal = TITLE_CATALOG.filter(entry =>
    !['pioneer-release', 'event-expedition-days', 'deep-depth-30', 'season-pass'].includes(entry.measure) || profile.titles.includes(entry.id)).length;
  const banner = looks.banner ? bannerFrames[looks.banner]?.frame : null;
  const pet = manifest.pets.find(entry => entry.id === looks.pet);
  const petFrame = pet ? petAnimations[pet.animations.sit.se]?.frames[0] : null;
  return <dialog ref={dialog} className={styles.card} aria-label={`${actor.name}, showoff card`} data-showoff=""
    onCancel={event => { event.preventDefault(); event.stopPropagation(); onClose(); }} onKeyDown={event => { if (event.key === 'Escape') event.stopPropagation(); }}>
    <button ref={close} type="button" className={styles.close} aria-label="Close" onClick={onClose}>×</button>
    <p className={styles.eye}>Showoff card · {league} league</p>
    <div className={styles.layout}>
      <div className={styles.stage} aria-hidden="true">
        <span className={styles.shadow} />
        {banner ? <span className={styles.seasonBanner} data-showoff-banner={looks.banner} style={spriteStyle(banner, manifest.atlases.looks, 4)} />
          : looks.banner && <div className={styles.banner} data-showoff-banner={looks.banner}><span className={styles.pole} />
            {looks.banner === 'supporter-banner' ? <AtlasIcon frame="supporter-banner" size={120} data={{ 'data-item-icon': 'supporter-banner' }} /> : <BannerArt size={120} />}</div>}
        <div className={styles.portrait}><ActorPortrait actor={actor} showGear={showGear} /></div>
        {petFrame && petFrames[petFrame] && <span className={styles.pet} data-showoff-pet={looks.pet} data-pet-frame={petFrame}
          style={spriteStyle(petFrames[petFrame].frame, manifest.atlases.pets)} />}
      </div>
      <div className={styles.content}>
        <h2 className={styles.name}>{actor.name}</h2>
        {title && <p className={styles.title}>{title}</p>}
        <p className={styles.classLine}><AtlasIcon frame={actor.classId} size={18} /> {capital(actor.classId)} · Level {actor.level} · {hasAtlasFrame(actor.league) && <AtlasIcon frame={actor.league} size={18} />} {league} league</p>
        {looks.skin && <button className={styles.gearToggle} type="button" aria-pressed={showGear} onClick={toggleShowGear}>Show gear</button>}
        <h3>Worn gear</h3>
        <ul className={styles.gear}>{GEAR_SLOTS.map(slot => {
          const item = profile.build?.equipment[slot];
          return <li key={slot} data-showoff-slot={slot}><span className={styles.gearIcon} data-filled={item ? '' : undefined}>
            {item ? <ItemIcon catalogId={item.catalogId} size={32} /> : <span aria-hidden="true">—</span>}</span>
            <b>{item ? itemName(item) : 'None'}</b><span className={styles.slot}>{slot === 'offHand' ? 'Off hand' : SLOT_LABELS[slot]}</span></li>;
        })}</ul>
        <h3>Titles · {titles.length} of {titleTotal}</h3>
        {titles.length ? <ul className={styles.titles}>{titles.map(title => <li key={title.id} data-worn={title.id === actor.title ? '' : undefined}>
          {title.id === actor.title ? '★ ' : ''}{title.name}</li>)}</ul> : <p className={styles.none}>No titles yet.</p>}
        <h3>Achievements</h3>
        <dl className={styles.achievements}>{achievementRows(profile.achievements).map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
        {lookLine && <p className={styles.looks}>{lookLine}</p>}
      </div>
    </div>
  </dialog>;
}
