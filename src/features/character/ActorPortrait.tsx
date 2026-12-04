'use client';

// The profile card's portrait draws the same effective look as camp, with a viewer option to show gear. A DOM sprite uses the idle
// loop facing south-east (a still frame under reduced motion), on the preview's green ground, at scale 2. Decorative: the name and
// the class line say who it is.
import { useEffect, useMemo, useState } from 'react';
import type { PublicActor } from '@contracts/reads';
import { skinHeadFor, skinLayerFor } from '../../game/actors';
import { PREVIEW_ANCHOR, PREVIEW_FRAME_COUNT, PREVIEW_FRAME_MS, actorLayers, frameId, hexColour, layerStyle, nextFrame } from './look-picker';
import { ATLAS_IMAGE, loadAtlas, type Atlas } from './look-atlas';
import { useReducedMotion } from './LookPreview';
import styles from './ProfileCard.module.css';

/** Art pixels to screen pixels in the portrait. */
const SCALE = 2;
/** The frame table once loaded, so a card opened again paints its sprite at once (fix round). */
let loadedAtlas: Atlas | null = null;

export function ActorPortrait({ actor, showGear = false, previewScale }: {
  actor: Pick<PublicActor, 'gladiatorId' | 'appearance' | 'equipmentSilhouettes' | 'looks' | 'botTeam'>;
  showGear?: boolean;
  /** A static, transparent shop preview, at an integer pixel scale. */
  previewScale?: number;
}) {
  const [atlas, setAtlas] = useState<Atlas | null>(loadedAtlas);
  const [frame, setFrame] = useState(0);
  const reduced = useReducedMotion();
  useEffect(() => {
    let live = true;
    if (loadedAtlas) return;
    loadAtlas().then(table => { loadedAtlas = table; if (live) setAtlas(table); }, () => { /* The art did not load: the ground stays. */ });
    return () => { live = false; };
  }, []);
  useEffect(() => {
    setFrame(0);
    if (reduced || previewScale !== undefined) return;
    const timer = setInterval(() => setFrame(current => nextFrame(current, false)), PREVIEW_FRAME_MS);
    return () => clearInterval(timer);
  }, [reduced, previewScale]);
  const appearance = actor.appearance ?? null;
  const requestedSkin = showGear || actor.botTeam === 'ludus-nimbus' ? null : actor.looks?.skin;
  const costume = skinLayerFor(appearance, requestedSkin);
  // The skin is drawn only when every idle frame of its costume and of its head piece (a wreath, a hood) is in the atlas.
  const skinArt = costume ? [costume, skinHeadFor(requestedSkin)?.layer].filter((layer): layer is string => !!layer) : [];
  const skin = costume && atlas && skinArt.every(layer => Array.from({ length: PREVIEW_FRAME_COUNT }, (_, i) => frameId(layer, i)).every(id => atlas.frames[id]))
    ? requestedSkin : null;
  const layers = useMemo(() => actorLayers(appearance, actor.gladiatorId, actor.equipmentSilhouettes, skin),
    [appearance, actor.gladiatorId, actor.equipmentSilhouettes, skin]);
  const scale = previewScale ?? SCALE;
  return <div className={previewScale === undefined ? styles.look : undefined} data-testid={previewScale === undefined ? 'profile-look' : undefined}
    data-skin={skin ?? undefined} data-frame={frame} aria-hidden="true"
    style={previewScale === undefined ? undefined : { position: 'relative', width: scale * 64, height: scale * 64 }}>
    <div className={previewScale === undefined ? styles.lookSprite : undefined}
      style={previewScale === undefined ? { marginLeft: -PREVIEW_ANCHOR.x * scale, marginTop: -PREVIEW_ANCHOR.y * scale } : undefined}>
      {atlas && layers.map(layer => {
        const rect = atlas.frames[frameId(layer.id, frame)]?.frame;
        if (!rect) return null;
        return <span key={layer.id} className={styles.lookLayer} data-layer={layer.id} data-tint={layer.tint === null ? undefined : hexColour(layer.tint)}
          style={layerStyle(layer, rect, atlas.meta.size, ATLAS_IMAGE, scale)} />;
      })}
    </div>
  </div>;
}
