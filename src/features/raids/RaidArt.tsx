import { loadAssetManifest } from '../../game/assets';
import styles from './raids.module.css';

export type DragonPose = 'idle' | 'inhale' | 'breath' | 'wing' | 'open' | 'defeat';

export function RaidArt({ kind, width }: { kind: DragonPose | 'tavin'; width: number }) {
  const manifest = loadAssetManifest();
  const art = manifest.raidArt;
  if (!art) return null;
  const atlas = manifest.atlases[art.atlas];
  const frame = atlas.frames[kind === 'tavin' ? art.tavin : art.dragon[kind]];
  if (!frame) return null;
  const scale = width / frame.w;
  return <svg aria-hidden="true" className={styles.pixelArt} role="presentation" viewBox={`${frame.x} ${frame.y} ${frame.w} ${frame.h}`}
    width={width} height={frame.h * scale} data-dragon-pose={kind}>
    <image href={`/assets/${atlas.image}`} width={atlas.width} height={atlas.height} />
  </svg>;
}
