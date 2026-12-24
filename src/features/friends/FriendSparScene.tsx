'use client';

import { useLayoutEffect, useMemo, useRef } from 'react';
import type { FriendSparReplay } from '@contracts/friends';
import type { ReplayView } from '../../game/replay';
import type { LookReader } from '../../game/replay-looks';
import { BattleReplay } from '../arena/BattleReplay';
import { SoundSpeaker } from '../audio/SoundControls';
import shell from '../shell/shell.module.css';
import { FRIENDLY_SPAR } from './friend-text';

export function FriendSparScene({ replay, readLooks, onClose }: { replay: FriendSparReplay; readLooks?: LookReader; onClose(): void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const back = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    const element = dialog.current;
    if (!element) return;
    if (!element.open) element.showModal();
    back.current?.focus({ preventScroll: true });
    return () => { if (element.open) element.close(); };
  }, []);
  const looks = useMemo(() => ({ known: new Map(Object.entries(replay.looks)), read: readLooks }), [replay.looks, readLooks]);
  const view = useMemo<ReplayView>(() => ({
    kind: 'replay', selected: 0, summary: null,
    battles: [{ stage: { id: replay.id, kind: 'bout', revealedAtMs: 0, startedAtMs: 0, endsAtMs: replay.log.durationMs, label: FRIENDLY_SPAR }, log: replay.log }],
  }), [replay]);
  return <dialog ref={dialog} className={shell.scene} aria-label={FRIENDLY_SPAR}
    onCancel={event => { event.preventDefault(); onClose(); }}>
    <div className={shell.sceneTop}>
      <button ref={back} type="button" className={shell.sceneBack} data-scene-back="" data-sound-click="" data-sound="cancel" onClick={onClose}>← Friends</button>
      <SoundSpeaker className={shell.sceneSpeaker} />
    </div>
    <div className={shell.sceneBody}>
      <BattleReplay view={view} headingLevel={2} viewerId={null} looks={looks} takeFocus friendly />
    </div>
  </dialog>;
}
