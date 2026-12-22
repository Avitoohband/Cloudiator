'use client';

// The raid's moving view (2.0.6 Task 20), started and stopped as the dungeon's viewport is: Phaser and the raid's pictures load only when a raid
// is opened; the game stays up while the raid goes between live and replay; leaving it (or the art failing) takes the canvas away.
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import type { RaidLiveFight } from '@contracts/raids';
import type { WorldSnapshot } from '@contracts/reads';
import { createSceneBridge } from '../../game/bridge';
import { mapBackdropCss } from '../../game/map-backdrops';
import { startGame } from '../../game/phaser-game';
import type { RaidSceneDebug, RaidSceneHandle, RaidSceneInput } from '../../game/raid-scene';
import { appearancesOf, loadLooks, LOOKS_TIMEOUT_MS, lookIdsFor, type LookMap, type LookReader } from '../../game/replay-looks';
import { supportsWebGL } from '../../game/webgl';
import { useReducedMotion } from '../character/LookPreview';
import type { RaidSite } from './raid-state';
import styles from './RaidViewport.module.css';

export type RaidSceneTestHook = { debug(): RaidSceneDebug | null; map(): RaidSite; canvases(): number };
declare global { interface Window { __cloudiatorRaidScene?: RaidSceneTestHook } }

type Props = {
  content: RaidSite; stages: readonly RaidLiveFight[]; ownId: string | null; ownName: string | null; replay: boolean; world: WorldSnapshot | null;
  /** The raid clock now (ms from the raid's start): the display clock live, the replay bar's interpolated position in a replay. */
  time(): number;
  startMs: number;
  /** Changes when the picture jumps (a seek, Next fight, a change of mode): the camera snaps. */
  jump: number;
  /** Reads the party's current looks (one batched public read); without it they are drawn in the look the camp's world holds. */
  readLooks?: LookReader;
  /** The art or the game cannot start: the caller shows the still map. */
  onUnavailable(): void;
};

export function RaidViewport({ content, stages, ownId, ownName, replay, world, time, startMs, jump, readLooks, onUnavailable }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const [bridge] = useState(createSceneBridge);
  const reduced = useReducedMotion();
  const [following, setFollowing] = useState(true);
  const [opened, setOpened] = useState(false);
  const statusId = useId();
  const known = useMemo(() => appearancesOf(world?.actors), [world]);
  // The looks of the party, read once for the gladiators the logs name (and the owner), then added to as a live read names more; the
  // scene waits for the first answer (at most 1.5 s) and draws the camp's look for anyone not answered.
  const [looks, setLooks] = useState<LookMap | null>(null);
  const ids = useMemo(() => [...new Set([...(ownId ? [ownId] : []), ...lookIdsFor(...stages.map(stage => ({ participants: stage.log.participants.filter(unit => unit.side === 0) })))])], [stages, ownId]);
  const missing = ids.filter(id => !looks?.has(id));
  const missingKey = missing.join(',');
  const asked = useRef(new Set<string>());
  useEffect(() => {
    if (looks !== null && !missing.length) return;
    const wanted = looks === null ? ids : missing.filter(id => !asked.current.has(id));
    if (looks !== null && !wanted.length) return;
    wanted.forEach(id => asked.current.add(id));
    const load = loadLooks({ ids: wanted, known, read: readLooks, refreshSkin: true, timeoutMs: LOOKS_TIMEOUT_MS,
      onSettled: answered => setLooks(previous => new Map([...(previous ?? []), ...answered])) });
    return load.cancel;
  }, [missingKey, looks === null, readLooks]);
  const waiting = looks === null;

  const input = useRef<RaidSceneInput | null>(null);
  input.current = { stages, ownId, ownName, replay, reduced, paused: waiting, time, startMs, jump, world, snapshot: looks };
  const callbacks = useRef({ onUnavailable });
  callbacks.current = { onUnavailable };
  useEffect(() => bridge.on('follow-character', ({ gladiatorId }) => setFollowing(gladiatorId !== null)), [bridge]);

  useEffect(() => {
    let stopped = false, failed = false;
    let game: ReturnType<typeof startGame> | null = null, handle: RaidSceneHandle | null = null, hook: RaidSceneTestHook | undefined;
    setOpened(false);
    setFollowing(true);
    const dispose = () => {
      handle?.dispose();
      game?.destroy();
      handle = null; game = null;
      if (hook && window.__cloudiatorRaidScene === hook) delete window.__cloudiatorRaidScene;
    };
    const fail = () => {
      if (stopped || failed) return;
      failed = true;
      dispose();
      callbacks.current.onUnavailable();
    };
    if (!supportsWebGL()) { fail(); return () => { stopped = true; }; }
    (async () => {
      const [P, assets, module] = await Promise.all([import('phaser'), import('../../game/assets'), import('../../game/raid-scene')]);
      if (stopped || !host.current) return;
      const created = module.createRaidScene(P, { content, bridge, manifest: assets.loadAssetManifest(), atlasData: assets.ATLAS_DATA, assetBase: '/assets/',
        input: () => input.current!,
        onReady: () => { if (!stopped && !failed) setOpened(true); },
        onError: () => fail() });
      handle = created.handle;
      game = startGame(P, { type: P.WEBGL, parent: host.current, smoothPixelArt: true, backgroundColor: mapBackdropCss(content), banner: false,
        disableContextMenu: true, input: { keyboard: false }, scale: { mode: P.Scale.RESIZE, width: '100%', height: '100%' }, scene: [created.scene] });
      if (process.env.NEXT_PUBLIC_FIXTURE_ENABLED === 'true') {
        hook = { debug: () => handle?.debug() ?? null, map: () => content, canvases: () => host.current?.querySelectorAll('canvas').length ?? 0 };
        window.__cloudiatorRaidScene = hook;
      }
    })().catch(() => fail());
    return () => { stopped = true; dispose(); };
  }, [bridge, content]);

  const follow = () => bridge.emit('follow-character', { gladiatorId: following ? null : 'raid-party' });
  const zoom = (direction: 'in' | 'out' | 'reset') => bridge.emit('camera-zoom', { direction });
  const keyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    switch (event.key) {
      case 'ArrowLeft': bridge.emit('camera-pan', { dx: 64, dy: 0 }); break;
      case 'ArrowRight': bridge.emit('camera-pan', { dx: -64, dy: 0 }); break;
      case 'ArrowUp': bridge.emit('camera-pan', { dx: 0, dy: 64 }); break;
      case 'ArrowDown': bridge.emit('camera-pan', { dx: 0, dy: -64 }); break;
      case '+': case '=': zoom('in'); break;
      case '-': case '_': zoom('out'); break;
      case '0': zoom('reset'); break;
      case 'f': case 'F': follow(); break;
      default: return;
    }
    event.preventDefault();
  };

  const ready = opened && !waiting;
  return <div className={styles.viewport} data-raid-viewport={content} style={{ background: mapBackdropCss(content) }}>
    <div ref={host} className={styles.canvas} role={ready ? 'application' : undefined} tabIndex={ready ? 0 : -1}
      aria-label={ready ? 'Raid map' : undefined} aria-describedby={statusId} style={ready ? undefined : { visibility: 'hidden' }}
      onKeyDown={ready ? keyDown : undefined} onPointerDown={ready ? () => host.current?.focus({ preventScroll: true }) : undefined} />
    {ready && <div className={styles.controls} role="group" aria-label="Camera controls">
      <button type="button" onClick={() => zoom('in')} aria-label="Zoom in">+</button>
      <button type="button" onClick={() => zoom('out')} aria-label="Zoom out">−</button>
      <button type="button" onClick={() => zoom('reset')} aria-label="Reset zoom">1:1</button>
      <button type="button" aria-pressed={following} onClick={follow} aria-label="Follow the party">Follow</button>
    </div>}
    <p id={statusId} role="status" className={styles.status}>{ready ? '' : 'Opening the raid map…'}</p>
  </div>;
}
