'use client';

import { useLayoutEffect, useRef } from 'react';
import { TITLES_V1 } from '@domain/titles';
import type { ProfileRead } from '../../lib/api/reads';
import { ActorPortrait } from '../character/ActorPortrait';
import { ItemIcon } from '../inventory/ItemPresentation';
import { itemName } from '../inventory/item-presentation';
import { GEAR_SLOTS, SLOT_LABELS } from '../inventory/gear';
import { AtlasIcon, BannerArt, hasAtlasFrame } from '../shops/ShopArt';
import { wornTitleText } from '../titles/title-text';
import { achievementRows, capital, looksText, showoffTitles } from './showoff-text';
import styles from './ShowoffCard.module.css';

/** The Supporter shop will widen this with the paid banner and pet. */
export type ShowoffLooks = { banner: 'arena' | null; pet: null };

export function ShowoffCard({ profile, looks, onClose }: { profile: ProfileRead; looks: ShowoffLooks; onClose(): void }) {
  const dialog = useRef<HTMLDialogElement>(null), close = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    const opener = document.activeElement;
    const element = dialog.current;
    element?.showModal(); close.current?.focus({ preventScroll: true });
    return () => { element?.close(); if (opener instanceof HTMLElement && opener.isConnected) opener.focus({ preventScroll: true }); };
  }, []);
  const { actor } = profile;
  const league = capital(actor.league), title = wornTitleText(actor.title, profile.prestige);
  const titles = showoffTitles(profile.titles, actor.title), lookLine = looksText(looks.banner);
  return <dialog ref={dialog} className={styles.card} aria-label={`${actor.name}, showoff card`} data-showoff=""
    onCancel={event => { event.preventDefault(); event.stopPropagation(); onClose(); }} onKeyDown={event => { if (event.key === 'Escape') event.stopPropagation(); }}>
    <button ref={close} type="button" className={styles.close} aria-label="Close" onClick={onClose}>×</button>
    <p className={styles.eye}>Showoff card · {league} league</p>
    <div className={styles.layout}>
      <div className={styles.stage} aria-hidden="true">
        <span className={styles.shadow} />
        {looks.banner && <div className={styles.banner} data-showoff-banner=""><span className={styles.pole} /><BannerArt size={120} /></div>}
        <div className={styles.portrait}><ActorPortrait actor={actor} /></div>
      </div>
      <div className={styles.content}>
        <h2 className={styles.name}>{actor.name}</h2>
        {title && <p className={styles.title}>{title}</p>}
        <p className={styles.classLine}><AtlasIcon frame={actor.classId} size={18} /> {capital(actor.classId)} · Level {actor.level} · {hasAtlasFrame(actor.league) && <AtlasIcon frame={actor.league} size={18} />} {league} league</p>
        <h3>Worn gear</h3>
        <ul className={styles.gear}>{GEAR_SLOTS.map(slot => {
          const item = profile.build?.equipment[slot];
          return <li key={slot} data-showoff-slot={slot}><span className={styles.gearIcon} data-filled={item ? '' : undefined}>
            {item ? <ItemIcon catalogId={item.catalogId} size={32} /> : <span aria-hidden="true">—</span>}</span>
            <b>{item ? itemName(item) : 'None'}</b><span className={styles.slot}>{slot === 'offHand' ? 'Off hand' : SLOT_LABELS[slot]}</span></li>;
        })}</ul>
        <h3>Titles · {titles.length} of {TITLES_V1.length}</h3>
        {titles.length ? <ul className={styles.titles}>{titles.map(title => <li key={title.id} data-worn={title.id === actor.title ? '' : undefined}>
          {title.id === actor.title ? '★ ' : ''}{title.name}</li>)}</ul> : <p className={styles.none}>No titles yet.</p>}
        <h3>Achievements</h3>
        <dl className={styles.achievements}>{achievementRows(profile.achievements).map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
        {lookLine && <p className={styles.looks}>{lookLine}</p>}
      </div>
    </div>
  </dialog>;
}
