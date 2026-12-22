'use client';

import { memo, useEffect, useRef } from 'react';
import { loadAssetManifest, type FrameRect } from '../../game/assets';
import { drawSlices } from '../../game/depth';
import { worldToScreen } from '../../game/iso';
import { mapBackdropCss } from '../../game/map-backdrops';
import type { RaidSite } from './raid-state';
import styles from './raids.module.css';

const WIDTH = 560, HEIGHT = 258;
const fetchAtlas = (path: string) => new Promise<HTMLImageElement>((done, fail) => {
  const image = new Image(); image.onload = () => done(image); image.onerror = fail; image.src = `/assets/${path}`;
});

/** Uses the generated terrain, route and landmarks at each reached stage. The timer can move without redrawing the ground. */
export const RaidMap = memo(function RaidMap({ site, ordinal, stopped = false }: { site: RaidSite; ordinal: number; stopped?: boolean }) {
  const target = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const manifest = loadAssetManifest();
    const map = manifest.maps.find(map => map.id === site);
    if (!map?.raid) return;
    const { raid } = map;
    let active = true;
    const tileAtlas = manifest.atlases[map.tilesAtlas], propAtlas = manifest.atlases[map.propsAtlas];
    void Promise.all([fetchAtlas(tileAtlas.image), propAtlas === tileAtlas ? null : fetchAtlas(propAtlas.image)]).then(([tiles, separateProps]) => {
      if (!active) return;
      const canvas = target.current, ctx = canvas?.getContext('2d');
      if (!ctx) return;
      const focal = stopped ? raid.safePoint : raid.stages[ordinal - 1] ?? map.spawn;
      const center = worldToScreen(focal.x, focal.y);
      const left = center.x - WIDTH / 2, top = center.y - HEIGHT / 2 + 12;
      ctx.fillStyle = mapBackdropCss(site); ctx.fillRect(0, 0, WIDTH, HEIGHT); ctx.imageSmoothingEnabled = false;
      const stamp = (image: HTMLImageElement, f: FrameRect, x: number, y: number, crop = 0, width = f.w) => {
        const px = Math.round(x - f.anchorX - left + crop), py = Math.round(y - f.anchorY - top);
        if (px + width <= 0 || py + f.h <= 0 || px >= WIDTH || py >= HEIGHT) return;
        ctx.drawImage(image, f.x + crop, f.y, width, f.h, px, py, width, f.h);
      };
      for (let y = 0; y < map.height; y++) for (let x = 0; x < map.width; x++) {
        const name = map.groundFrames[map.ground[y * map.width + x]], f = tileAtlas.frames[name];
        if (!f) continue;
        const point = worldToScreen(x, y); stamp(tiles, f, point.x, point.y);
      }
      const props = map.props.flatMap(prop => {
        const f = propAtlas.frames[prop.frame];
        if (!f) return [];
        const point = worldToScreen(prop.x, prop.y);
        return drawSlices(prop, { w: f.w, anchorX: f.anchorX }).map(slice => ({ f, point, depth: point.y + slice.depthOffset,
          crop: slice.left + f.anchorX, width: slice.width }));
      });
      props.sort((a, b) => a.depth - b.depth);
      const drawMarker = () => {
        const x = center.x - left, y = center.y - top;
        ctx.fillStyle = '#f6d88c'; ctx.fillRect(x - 2, y - 2, 4, 4);
        ctx.strokeStyle = '#f6d88c'; ctx.strokeRect(x - 5.5, y - 5.5, 11, 11);
      };
      let marker = false;
      for (const prop of props) {
        if (!marker && prop.depth > center.y) { marker = true; drawMarker(); }
        stamp(separateProps ?? tiles, prop.f, prop.point.x, prop.point.y, prop.crop, prop.width);
      }
      if (!marker) drawMarker();
      canvas?.setAttribute('data-ready', 'true');
    }).catch(() => undefined);
    return () => { active = false; };
  }, [site, ordinal, stopped]);
  return <canvas aria-hidden="true" className={styles.map} width={WIDTH} height={HEIGHT} ref={target} data-raid-map={site} />;
});
