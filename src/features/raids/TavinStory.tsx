'use client';

// 2.0.3 Quicker buttons (approved mockup 2026-12-11): Save Prince Tavin's parts reached, read again inside the quest card one at a time.
// The label line takes the focus when it opens and is announced as the part changes; Back and Next stay in place at the ends
// (`aria-disabled`), so the keyboard never loses its place; Close the story hands the focus back to the quest (its caller).
import { useEffect, useRef, useState } from 'react';
import { RaidArt } from './RaidArt';
import { partLabel, type StoryPart } from './tavin-story';
import styles from './raids.module.css';

export function TavinStory({ parts, onClose }: { parts: readonly StoryPart[]; onClose(): void }) {
  const [index, setIndex] = useState(0);
  const label = useRef<HTMLParagraphElement>(null);
  useEffect(() => { label.current?.focus({ preventScroll: true }); }, []);
  const part = parts[Math.min(index, parts.length - 1)];
  if (!part) return null;
  const first = index === 0, last = index >= parts.length - 1;
  return (
    <section className={styles.story} aria-label="The story so far">
      <p ref={label} tabIndex={-1} aria-live="polite" className={styles.storyLabel}>{partLabel(index, parts.length)}</p>
      <div className={styles.storyDots} aria-hidden="true">{parts.map((each, at) => <i key={each.id} data-on={at === index || undefined} />)}</div>
      <div className={styles.callout}>
        {part.portrait && <RaidArt kind="tavin" width={64} />}
        <strong>{part.title}</strong>
        <p>{part.text}</p>
      </div>
      <div className={`${styles.row} ${styles.storyNav}`} data-story-nav="">
        <button type="button" aria-disabled={first} data-sound={first ? undefined : 'cancel'} onClick={() => { if (!first) setIndex(index - 1); }}>‹ Back</button>
        <button type="button" aria-disabled={last} onClick={() => { if (!last) setIndex(index + 1); }}>Next ›</button>
      </div>
      <button type="button" onClick={onClose} data-sound="close">Close the story</button>
    </section>
  );
}
