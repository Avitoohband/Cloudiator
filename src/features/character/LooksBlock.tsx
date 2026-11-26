'use client';

import { useEffect, useId, useRef, useState } from 'react';
import type { FreeChangeResult, SetLooksCommand } from '@contracts/commands';
import type { OwnerState } from '@contracts/reads';
import { ACTION_LIMIT_TEXT, DAILY_CHANGES_TEXT, keepsAttempt } from '@/lib/api/command-attempt';
import { ItemIcon } from '../inventory/ItemPresentation';
import { AtlasIcon } from '../shops/ShopArt';
import { isSeasonBanner, SEASON_REWARDS } from '@/lib/api/season-pass';
import { looksCommand, looksFor } from './looks';
import styles from './LooksBlock.module.css';
import { LOOK_PREVIEW } from './look-change';

export function LooksBlock({ owner, send, openShop, openShowoff, preview = false }: { owner: OwnerState; send(command: SetLooksCommand): Promise<FreeChangeResult<unknown>>; openShop(): void; openShowoff?(): void; preview?: boolean }) {
  const looks = looksFor(owner), heading = useId(), attempt = useRef<SetLooksCommand | null>(null), lock = useRef(false), alive = useRef(false);
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  const [previewNotice, setPreviewNotice] = useState(false);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  async function choose(choice: Partial<Pick<SetLooksCommand, 'banner' | 'pet'>>) {
    if (lock.current) return;
    if (preview) { setPreviewNotice(true); return; }
    const fresh = looksCommand(owner, choice, attempt.current?.operationId ?? crypto.randomUUID());
    if (!fresh) return;
    const command = attempt.current?.banner === fresh.banner && attempt.current?.pet === fresh.pet ? attempt.current : { ...fresh, operationId: crypto.randomUUID() };
    attempt.current = command; lock.current = true; setBusy(true); setError('');
    try {
      const result = await send(command);
      if (!alive.current) return;
      if (result.ok) attempt.current = null;
      else {
        if (!keepsAttempt(result.code)) attempt.current = null;
        // Ownership can change with a refund while this menu is open.
        setError(result.code === 'action-limit' ? ACTION_LIMIT_TEXT : result.code === 'daily-limit' ? DAILY_CHANGES_TEXT
          : result.code === 'not-found' ? 'This look is no longer yours. Choose another look.' : 'Your Looks could not be saved. Try again.');
      }
    } catch {
      if (alive.current) setError('Your Looks could not be saved. Try again.');
    } finally { lock.current = false; if (alive.current) setBusy(false); }
  }
  const chip = (label: string, selected: boolean, choice: Partial<Pick<SetLooksCommand, 'banner' | 'pet'>>) =>
    <button key={label} type="button" aria-pressed={selected} aria-disabled={busy || undefined} onClick={() => void choose(choice)}>{label}</button>;
  return <section className={styles.looks} aria-labelledby={heading} aria-busy={busy || undefined}>
    <div className={styles.heading}><h4 id={heading} tabIndex={-1} data-looks-heading="">Looks</h4><span>No combat bonus</span></div>
    <div className={styles.row}>
      <span className={styles.slot} aria-hidden="true">{looks.banner === 'supporter' ? <ItemIcon catalogId="supporter-banner" /> : looks.banner === 'arena' ? '🚩'
        : isSeasonBanner(looks.banner) ? <AtlasIcon frame={looks.banner} size={28} /> : '—'}</span>
      <div className={styles.content}><h5>Banner</h5>
        <p>{isSeasonBanner(looks.banner) ? SEASON_REWARDS[looks.banner].name : looks.supporter ? looks.banner === 'none' ? 'None · you own the Supporter Banner'
          : 'Supporter Banner · on your gladiator card and Showoff card' : looks.banner === 'arena' ? 'Arena banner' : 'None'}</p>
        <div className={styles.chips} role="group" aria-label="Banner">
          {chip('None', looks.banner === 'none', { banner: 'none' })}{looks.arena && chip('Arena banner', looks.banner === 'arena', { banner: 'arena' })}
          {looks.supporter && chip('Supporter Banner', looks.banner === 'supporter', { banner: 'supporter' })}
          {looks.seasonBanners.map(banner => chip(SEASON_REWARDS[banner].name, looks.banner === banner, { banner }))}
        </div>
        {!looks.supporter && <button className={styles.link} type="button" onClick={() => openShop()}>Supporter Banner: in the Supporter shop ›</button>}
      </div>
    </div>
    <div className={styles.row}>
      <span className={styles.slot} aria-hidden="true">{looks.pet === 'camp-dog' ? <ItemIcon catalogId="camp-dog" />
        : looks.pet === 'ember-hound' ? <AtlasIcon frame="ember-hound" size={28} /> : '—'}</span>
      <div className={styles.content}><h5>Pet</h5><p>{looks.pet === 'ember-hound' ? SEASON_REWARDS['ember-hound'].name
        : looks.dog ? looks.pet === 'none' ? 'None · you own the camp dog' : 'Camp dog · follows your gladiator in the camp' : looks.hound ? 'None' : 'No pet yet'}</p>
        <div className={styles.chips} role="group" aria-label="Pet">
          {chip('None', looks.pet === 'none', { pet: 'none' })}
          {looks.dog && chip('Camp dog', looks.pet === 'camp-dog', { pet: 'camp-dog' })}
          {looks.hound && chip(SEASON_REWARDS['ember-hound'].name, looks.pet === 'ember-hound', { pet: 'ember-hound' })}
        </div>
        {!looks.dog && <button className={styles.link} type="button" onClick={() => openShop()}>Camp dog: in the Supporter shop ›</button>}
      </div>
    </div>
    {error && <p role="alert">{error}</p>}
    {previewNotice && <p role="status">{LOOK_PREVIEW}</p>}
    <p className={styles.foot}>Choose None to take one off. Skins and dyes will join them here.</p>
    {openShowoff && <button type="button" className={styles.showoff} onClick={openShowoff}>✦ Open my Showoff card</button>}
  </section>;
}
