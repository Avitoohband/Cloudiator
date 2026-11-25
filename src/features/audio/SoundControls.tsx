'use client';

import { useCallback, useId, useLayoutEffect, useRef } from 'react';
import { useSound, useSoundScene } from './sound';
import styles from './SoundControls.module.css';

const soundAction = (soundOn: boolean) => soundOn ? 'Turn sound off' : 'Turn sound on';

export function SoundSpeaker({ className }: { className?: string }) {
  useSoundScene(null);
  const { preferences, blocked, toggle, retry } = useSound();
  const { soundOn, musicVolume, musicMuted, effectsVolume, effectsMuted } = preferences;
  const sounding = soundOn && !blocked && ((!musicMuted && musicVolume > 0) || (!effectsMuted && effectsVolume > 0));
  const action = blocked ? 'Start sound' : soundAction(soundOn);
  return <button type="button" className={className ? `${styles.speaker} ${className}` : styles.speaker}
    data-testid="sound-speaker" data-sound-control="" data-sounding={sounding} data-blocked={blocked}
    aria-label={action} title={action} onClick={event => (blocked ? retry : toggle)(event.nativeEvent.isTrusted)}>
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7"
      strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M3.5 9h4l5-4v14l-5-4h-4z" />
      {sounding ? <path d="M16 9a4 4 0 0 1 0 6m2.3-8.6a8 8 0 0 1 0 11.2" /> : <path d="m16 10 5 5m0-5-5 5" />}
    </svg>
  </button>;
}

function Channel({ name, volume, muted, onVolume, onMute }: {
  name: 'Music' | 'Sound effects'; volume: number; muted: boolean; onVolume(volume: number, trusted: boolean): void; onMute(trusted: boolean): void;
}) {
  const id = useId();
  const value = `${volume}%`;
  const action = muted ? 'Unmute' : 'Mute';
  return <div className={styles.channel} data-muted={muted}>
    <div className={styles.channelHead}>
      <label htmlFor={id}>{name}</label>
      <span aria-hidden="true">{value}</span>
      <button type="button" className={styles.action} aria-label={`${action} ${name.toLowerCase()}`}
        onClick={event => onMute(event.nativeEvent.isTrusted)}>{action}</button>
    </div>
    <input id={id} type="range" min={0} max={100} step={1} value={volume}
      aria-label={`${name} volume`} aria-valuetext={value} onChange={event => onVolume(event.currentTarget.valueAsNumber, event.nativeEvent.isTrusted)} />
  </div>;
}

export function SoundSettings() {
  const heading = useId();
  const master = useRef<HTMLButtonElement>(null);
  const restoreRetryFocus = useRef(false);
  const { preferences, blocked, update, toggle, retry } = useSound();
  const { soundOn, musicVolume, musicMuted, effectsVolume, effectsMuted } = preferences;
  const retryButton = useCallback((button: HTMLButtonElement | null) => {
    if (!button) return;
    return () => { restoreRetryFocus.current = button.ownerDocument.activeElement === button; };
  }, []);
  useLayoutEffect(() => {
    if (!blocked && restoreRetryFocus.current) {
      restoreRetryFocus.current = false;
      master.current?.focus({ preventScroll: true });
    }
  }, [blocked]);
  return <section className={styles.settings} aria-labelledby={heading} data-sound-control="">
    <h3 id={heading}>Sound</h3>
    <div className={styles.master}>
      <span>{soundOn ? 'Sound is on' : 'Sound is off'}</span>
      <button type="button" className={`${styles.action} ${styles.primary}`} ref={master}
        onClick={event => toggle(event.nativeEvent.isTrusted)}>{soundAction(soundOn)}</button>
    </div>
    <div className={blocked ? styles.note : styles.emptyNote}>
      <p role="status" className={blocked ? undefined : styles.sr}>{blocked ? 'Sound paused by your browser.' : ''}</p>
      {blocked && <button type="button" className={styles.action} ref={retryButton}
        onClick={event => retry(event.nativeEvent.isTrusted)}>Start sound</button>}
    </div>
    <Channel name="Music" volume={musicVolume} muted={musicMuted}
      onVolume={(volume, trusted) => update({ musicVolume: volume }, trusted)} onMute={trusted => update({ musicMuted: !musicMuted }, trusted)} />
    <Channel name="Sound effects" volume={effectsVolume} muted={effectsMuted}
      onVolume={(volume, trusted) => update({ effectsVolume: volume }, trusted)} onMute={trusted => update({ effectsMuted: !effectsMuted }, trusted)} />
  </section>;
}
