'use client';

// The live preview of the creation dialog's look step: the gladiator as the camp draws it with no gear, on a small green
// ground with its name above. A DOM sprite, no Phaser: one element per layer, each cropped from the gladiator atlas by its
// frame rectangle and tinted by multiply (see `layerStyle`). Decorative: the look is said in words by `LookPicker`.
// The idle animation loops four frames at 260 ms; under `prefers-reduced-motion` it is one still frame.
import { useEffect, useState } from 'react';
import type { Appearance } from '@domain/appearance';
import {
  PREVIEW_ANCHOR, PREVIEW_FRAME_MS, PREVIEW_SCALE, frameId, hexColour, layerStyle, nextFrame, previewLayers,
} from './look-picker';
import { atlasImage } from './look-atlas';
import { useAtlases } from './use-atlases';
import styles from './LookPicker.module.css';

/** The preview draws the base body only (no gear), so only the gladiator frame table is loaded. */
const PREVIEW_ATLASES = ['gladiators'] as const;

/** Where the feet stand on the ground, from the top of the stage, in screen pixels. */
const FEET_Y = 150;

export function useReducedMotion() {
  const [reduced, setReduced] = useState(() => typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);
  useEffect(() => {
    const query = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    if (!query) return;
    const update = () => setReduced(query.matches);
    update();
    query.addEventListener('change', update);
    return () => query.removeEventListener('change', update);
  }, []);
  return reduced;
}

export function LookPreview({ look, name }: { look: Appearance; name: string }) {
  const atlases = useAtlases(PREVIEW_ATLASES);
  const [frame, setFrame] = useState(0);
  const reduced = useReducedMotion();
  useEffect(() => {
    setFrame(0);
    if (reduced) return;
    const timer = setInterval(() => setFrame(current => nextFrame(current, false)), PREVIEW_FRAME_MS);
    return () => clearInterval(timer);
  }, [reduced]);
  const label = name.trim() || 'Your gladiator';
  return <div className={styles.stage} data-testid="look-preview" data-frame={frame} data-motion={reduced ? 'still' : 'animated'} aria-hidden="true">
    <span className={styles.stageName}>{label}</span>
    <div className={styles.sprite} style={{ top: FEET_Y - PREVIEW_ANCHOR.y * PREVIEW_SCALE, marginLeft: -PREVIEW_ANCHOR.x * PREVIEW_SCALE }}>
      {previewLayers(look).map(layer => {
        const atlas = atlases.get(layer.atlas);
        const rect = atlas?.frames[frameId(layer.id, frame)]?.frame;
        if (!atlas || !rect) return null;
        return <span key={layer.id} className={styles.layer} data-layer={layer.id} data-tint={layer.tint === null ? undefined : hexColour(layer.tint)}
          style={layerStyle(layer, rect, atlas.meta.size, atlasImage(layer.atlas))} />;
      })}
    </div>
  </div>;
}
