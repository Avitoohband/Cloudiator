'use client';

// The profile card's portrait draws the same effective look as camp, with a viewer option to show gear. A DOM sprite uses the idle
// loop facing south-east (a still frame under reduced motion), on the preview's green ground, at scale 2. Decorative: the name and
// the class line say who it is. 2.0.4: the weapon skin, the eyes and the running dyes too (a dyed layer drawn from its own repainted
// frames once they are ready, never undyed); the dyes stop at their end. 2.0.8: a woman in armor asks for her sheet and is drawn in the
// shared cut until its frames are in (and when they do not load).
import { useEffect, useMemo, useState } from 'react';
import type { PublicActor } from '@contracts/reads';
import { skinHeadFor, skinLayerFor } from '../../game/actors';
import { activeExtras, type ActiveExtras } from '../../game/dye-looks';
import { PREVIEW_ANCHOR, PREVIEW_FRAME_COUNT, PREVIEW_FRAME_MS, actorLayers, frameId, frameLayers, hexColour, layerStyle, nextFrame } from './look-picker';
import { atlasImage } from './look-atlas';
import { useDyedFrames } from './dyed-frames';
import { SPRITE_ATLASES, portraitCut, spriteAtlases, useAtlases } from './use-atlases';
import { useDyeClock } from './useDyeClock';
import { useReducedMotion } from './LookPreview';
import styles from './ProfileCard.module.css';

/** Art pixels to screen pixels in the portrait. */
const SCALE = 2;

export function ActorPortrait({ actor, showGear = false, previewScale, extras: given }: {
  actor: Pick<PublicActor, 'gladiatorId' | 'appearance' | 'equipmentSilhouettes' | 'looks' | 'botTeam'>;
  showGear?: boolean;
  /** A static, transparent shop preview, at an integer pixel scale. */
  previewScale?: number;
  /** The extras to draw as they are (the fitting room's preview); without it they come from the actor's worn looks. */
  extras?: ActiveExtras;
}) {
  const nowMs = useDyeClock([actor.looks]);
  const worn = useMemo(() => activeExtras(actor.looks, nowMs), [actor.looks, nowMs]);
  const extras = given ?? worn;
  const [atlasKeys, setAtlasKeys] = useState<readonly string[]>(SPRITE_ATLASES);
  const atlases = useAtlases(atlasKeys);
  const atlas = atlases.get('gladiators') ?? null;
  const [frame, setFrame] = useState(0);
  const reduced = useReducedMotion();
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
  const hers = useMemo(() => actorLayers(appearance, actor.gladiatorId, actor.equipmentSilhouettes, skin, extras),
    [appearance, actor.gladiatorId, actor.equipmentSilhouettes, skin, extras]);
  const cut = portraitCut(atlases);
  const layers = useMemo(() => cut === 'her' ? hers : actorLayers(appearance, actor.gladiatorId, actor.equipmentSilhouettes, skin, extras, 'shared'),
    [cut, hers, appearance, actor.gladiatorId, actor.equipmentSilhouettes, skin, extras]);
  // The pets atlas (weapon skins, eyes, dye boots) and her sheet load only for a look that draws from them.
  const needed = spriteAtlases(hers).join(',');
  useEffect(() => { setAtlasKeys(current => current.join(',') === needed ? current : needed.split(',')); }, [needed]);
  const dyedUrl = useDyedFrames(layers, atlases);
  const scale = previewScale ?? SCALE;
  return <div className={previewScale === undefined ? styles.look : undefined} data-testid={previewScale === undefined ? 'profile-look' : undefined}
    data-skin={skin ?? undefined} data-frame={frame} aria-hidden="true"
    style={previewScale === undefined ? undefined : { position: 'relative', width: scale * 64, height: scale * 64 }}>
    <div className={previewScale === undefined ? styles.lookSprite : undefined}
      style={previewScale === undefined ? { marginLeft: -PREVIEW_ANCHOR.x * scale, marginTop: -PREVIEW_ANCHOR.y * scale } : undefined}>
      {frameLayers(layers, frame, dyedUrl).map(({ layer, url }) => {
        const table = atlases.get(layer.atlas);
        const rect = table?.frames[frameId(layer.id, frame)]?.frame;
        if (!table || !rect) return null;
        return <span key={layer.id} className={styles.lookLayer} data-layer={layer.id} data-tint={layer.tint === null ? undefined : hexColour(layer.tint)}
          data-dye={layer.dye} style={layerStyle(layer, rect, table.meta.size, atlasImage(layer.atlas), scale, url)} />;
      })}
    </div>
  </div>;
}
