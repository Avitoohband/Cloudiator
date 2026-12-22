'use client';

import { useEffect, useRef, useState } from 'react';
import type { RaidCueId, RaidRunRead } from '@contracts/raids';
import { RULES_V4 } from '@domain/rules-v4';
import type { DisplayClock } from '../../game/display-clock';
import { mapBackdropCss } from '../../game/map-backdrops';
import { reducePartyReplay } from '../../game/party-replay';
import { GatewayReadError, type GameGateway } from '../../lib/api/gateway';
import { ReplayBar } from '../replay/ReplayBar';
import { RaidArt, type DragonPose } from './RaidArt';
import { RaidMap } from './RaidMap';
import { RaidDots, RaidLog } from './RaidWatch';
import { cueAt, raidFrame, raidName, raidStages } from './raid-state';
import { entranceDots, movingTo, ownIndex, ownTarget, partyBeforeFirstFight, raidDots, raidLogLines, rosterOrder } from './raid-watch';
import styles from './raids.module.css';

const cues: Record<RaidCueId, { line: string; move?: string; pose?: DragonPose }> = {
  'chain-warning': { line: 'The keeper raises its chain.' },
  'chain-sweep': { line: 'The keeper sweeps with its chain.' },
  'breath-warning': { line: 'Veyr draws a breath.', move: 'Ember breath', pose: 'inhale' },
  breath: { line: 'Veyr breathes across the party.', move: 'Ember breath', pose: 'breath' },
  'wing-warning': { line: 'Veyr spreads its wings.', move: 'Wing sweep', pose: 'wing' },
  'wing-sweep': { line: 'Veyr sweeps the ledge.', move: 'Wing sweep', pose: 'wing' },
  'guard-open': { line: 'Veyr’s chest is exposed.', move: 'Open guard', pose: 'open' },
  'guard-close': { line: 'Veyr closes its guard.', pose: 'idle' },
};

export function RaidRun({ gateway, activityId, clock, play, onPlay, onResults, ownGladiatorId = null, ownName = null }: {
  gateway: GameGateway; activityId: string; clock: DisplayClock; play: boolean; onPlay(value: boolean): void; onResults?(): void;
  /** The signed-in player's gladiator (fix E): its entry, lines and dot are marked "You"; null or absent for a visitor. */
  ownGladiatorId?: string | null;
  /** Its name, for the entrance before the first fight when no fight is read yet (fix round 1). */
  ownName?: string | null;
}) {
  const [read, setRead] = useState<RaidRunRead | null>(null);
  const [unavailable, setUnavailable] = useState<string | null>(null);
  const [refresh, setRefresh] = useState(0);
  const [now, setNow] = useState(() => clock.now());
  const [position, setPosition] = useState(0);
  const [playing, setPlaying] = useState(false);
  const request = useRef(0);
  const session = useRef(0);

  useEffect(() => {
    const reset = gateway.subscribeSession?.(() => { session.current++; setRead(null); setUnavailable('Detailed replay no longer kept.'); });
    return reset;
  }, [gateway]);
  useEffect(() => {
    const load = gateway.raidRun;
    if (!load) return;
    let mounted = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const watch = async () => {
      if (document.hidden) return;
      clearTimeout(timer);
      const generation = ++request.current, account = session.current;
      let interval = 12_000;
      try {
        const next = await load(activityId);
        if (mounted && request.current === generation && session.current === account) {
          setRead(next); setUnavailable(null);
          if (next.stage === 'active') {
            const minutes = next.content === 'ironwake-redoubt' ? [16, 40, 64, 104, 144] : [16, 32, 48, 64];
            const due = next.startSlotIndex * RULES_V4.clock.slotMs + (minutes[next.stages.length] ?? 160) * 60_000 - clock.now();
            interval = next.stages.at(-1)?.won === null ? 2500 : Math.min(12_000, Math.max(2500, due));
          } else interval = Number.POSITIVE_INFINITY;
        }
      } catch (error) {
        if (!mounted || request.current !== generation || session.current !== account) return;
        if (error instanceof GatewayReadError && ['not-found','replay-expired','expired','unauthenticated'].includes(error.code)) {
          setRead(null); setUnavailable('Detailed replay no longer kept.');
          interval = Number.POSITIVE_INFINITY;
        } else setUnavailable('Could not load the replay. Try again.');
      } finally {
        if (mounted && request.current === generation && session.current === account && Number.isFinite(interval)) {
          timer = setTimeout(() => void watch(), interval);
        }
      }
    };
    void watch();
    document.addEventListener('visibilitychange', watch);
    return () => { mounted = false; clearTimeout(timer); document.removeEventListener('visibilitychange', watch); };
  }, [gateway, activityId, refresh, clock]);

  useEffect(() => {
    if (play) return;
    const sample = () => setNow(clock.now());
    sample();
    const off = clock.subscribe(sample), timer = setInterval(sample, 400);
    return () => { off(); clearInterval(timer); };
  }, [clock, play]);
  const start = (read?.startSlotIndex ?? 0) * RULES_V4.clock.slotMs;
  const available = read?.stage === 'active' ? Math.max(0, Math.min(now, read.endAtMs) - start) : Math.max(0, (read?.endAtMs ?? start) - start);
  const ms = play ? Math.min(position, available) : available;
  const frame = read ? raidFrame(read.content, ms, read.stages) : null;
  const last = frame?.reached.at(-1);
  const lastTime = last ? Math.max(0, Math.min(last.log.durationMs, ms - last.offsetMs)) : 0;
  const inFight = !!last && lastTime < last.log.durationMs;
  const safePoint = !!frame?.stopped && !inFight;
  useEffect(() => {
    if (!play || !playing || !read) return;
    const timer = setInterval(() => {
      setPosition(current => {
        if (current >= available) return current;
        const step = inFight ? 120 : 18_000;
        const next = read.stages.find(st => st.offsetMs > current)?.offsetMs ?? available;
        return Math.min(available, current + step, next);
      });
    }, 120);
    return () => clearInterval(timer);
  }, [play, playing, available, inFight, read]);
  if (!read || !frame) return <section className={styles.run}><h2>Raid</h2>
    <p role="status">{unavailable ?? 'Loading the replay…'}</p>
    {unavailable && <button type="button" onClick={() => setRefresh(value => value + 1)}>Try again</button>}</section>;

  const ironwake = read.content === 'ironwake-redoubt', names = raidStages(read.content);
  const stageName = last ? names[last.ordinal - 1] : 'Travelling to the first fight';
  const boss = !ironwake && last?.ordinal === 4;
  const bossFell = boss && !inFight && last.won === true;
  // Between fights the party is on its way: say where, and leave the finished fight's last boss cue behind.
  const moving = movingTo(names, last?.ordinal ?? 0, inFight, frame.stopped);
  const cue = bossFell || moving ? null : last && cueAt(last.cues, lastTime);
  const shownCue = cue ? cues[cue.cue] : undefined;
  const log = last?.log;
  const battle = log ? reducePartyReplay(log, lastTime) : null;
  const mine = log ? ownIndex(log, ownGladiatorId) : -1;
  const target = log && inFight ? ownTarget(log, lastTime, ownGladiatorId) : null;
  // Before the first fight: the party at the entrance (fix round 1).
  const waiting = last ? [] : partyBeforeFirstFight(read.stages[0]?.log, ownGladiatorId, ownName);
  const lines = last ? raidLogLines(last.log, last.cues.map(({ elapsedMs, cue: id }) => ({ elapsedMs, text: cues[id].line })), lastTime, ownGladiatorId) : [];
  const next = read.stages.find(stage => stage.offsetMs > ms && !safePoint);
  const completed = read.stage !== 'active' && ms >= available;
  const stageMinutes = ironwake ? [16, 40, 64, 104, 144] : [16, 32, 48, 64];
  return <section className={styles.run}>
    <header className={styles.runHeader}><div><p className="eyebrow">{ironwake ? 'Raid' : 'Party dungeon'}</p><h2>{raidName(read.content)}</h2></div>
      <p>{play ? 'Replay' : read.stage === 'active' ? 'Watch live' : null}</p></header>
    <div className={styles.stage} style={{ background: mapBackdropCss(read.content) }}>
      <RaidMap site={read.content} ordinal={last?.ordinal ?? 0} stopped={safePoint} />
      {boss && !safePoint && <span className={styles.dragon}><RaidArt kind={bossFell ? 'defeat' : shownCue?.pose ?? 'idle'} width={340} /></span>}
      <RaidDots dots={battle && log ? raidDots(log, battle.hp, ownGladiatorId, inFight) : entranceDots(waiting)} />
      <p className={styles.mapCaption}>{stageName}</p>
    </div>
    <div className={styles.callout}><strong>{shownCue?.move ?? stageName}</strong>
      <p>{safePoint ? ironwake ? 'You returned to the safe point. Your evening is still reserved.' : 'The party left the aerie.'
        : bossFell ? 'Veyr falls.' : shownCue?.line ?? moving ?? 'Fights play automatically.'}</p>
      {target && <p>Your target: {target}</p>}</div>
    {battle && log ? <ul className={styles.roster} aria-label="Fighters">{rosterOrder(log, ownGladiatorId).map(index => {
      const fighter = log.participants[index];
      return <li key={fighter.id} data-own={index === mine ? '' : undefined}>
        <span className={styles.who}><strong>{fighter.name}</strong>{index === mine && <span className={styles.badge}>You</span>}</span>
        <progress aria-label={fighter.name} max={battle.maxHp[index]} value={battle.hp[index]} />
        <small>{battle.hp[index]} / {battle.maxHp[index]}</small></li>;
    })}</ul> : waiting.length ? <ul className={styles.roster} aria-label="Fighters">{waiting.map(member => <li key={member.id} data-own={member.own ? '' : undefined}>
      <span className={styles.who}><strong>{member.name}</strong>{member.own && <span className={styles.badge}>You</span>}</span>
      {member.hp !== null && member.maxHp !== null && <><progress aria-label={member.name} max={member.maxHp} value={member.hp} />
        <small>{member.hp} / {member.maxHp}</small></>}</li>)}</ul> : null}
    <section className={styles.timeline}><h3>Minute {frame.minute} of {frame.duration}</h3>
      <p>{ironwake ? frame.evening ? 'Evening continuation' : 'Evening follows at minute 80.' : 'Afternoon only'}</p>
      <progress aria-label="Raid" max={frame.duration} value={frame.minute} />
      <ol>{names.map((name, index) => <li key={name} aria-current={last?.ordinal === index + 1 ? 'step' : undefined}>
        <small>{stageMinutes[index]}m</small>{name}</li>)}</ol></section>
    {/* A new fight starts its log on the newest line, even if the reader had scrolled back in the last one (fix round 1). */}
    <RaidLog key={last?.ordinal ?? 0} lines={lines} />
    {play ? <ReplayBar label="Replay" time={`Minute ${frame.minute} of ${frame.duration}`}
      play={{ playing: playing && position < available, onToggle: () => { if (position >= available) { setPosition(0); setPlaying(true); } else setPlaying(value => !value); } }}
      previous={{ name: 'Watch from the start', disabled: ms === 0, onClick: () => { setPosition(0); setPlaying(false); } }}
      next={{ name: 'Next fight', disabled: !next, onClick: () => { if (next) { setPosition(next.offsetMs); setPlaying(false); } } }}
      track={<input type="range" aria-label="Replay" value={position} min={0} max={available} step={1}
        onChange={event => { setPosition(Number(event.currentTarget.value)); setPlaying(false); }} />}
      tail={read.stage === 'active' ? <button type="button" onClick={() => { setPlaying(false); onPlay(false); }}>Back to live</button> : undefined} />
      : read.stage !== 'active' && <button type="button" onClick={() => { setPosition(0); setPlaying(true); onPlay(true); }}>Watch from the start</button>}
    {completed && <div className={styles.row}><strong>{ironwake ? read.stage === 'victory' ? 'Raid cleared' : 'Raid ended'
      : read.stage === 'victory' ? 'Boss defeated' : 'Party defeated'}</strong>
      {onResults && <button type="button" onClick={onResults}>Results</button>}</div>}
  </section>;
}
