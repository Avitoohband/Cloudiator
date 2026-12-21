import { describe, expect, it, vi } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { ownerFixture } from '../fixtures/domain';
import { DUMMY_LOOK, dummySide, ownSide, practiceFight, practiceSeed, presetSetup } from '@/features/practice/practice';
import { PRACTICE_DUMMY_ID, PracticeResult, practiceLooks } from '@/features/practice/PracticeResult';
import { RULES_V4 } from '@domain/rules-v4';
import type { LookMap } from '@/game/replay-looks';

const seen: { looks?: { known?: LookMap | null; read?: unknown } }[] = [];
vi.mock('@/features/arena/BattleReplay', () => ({ BattleReplay: (props: { looks?: { known?: LookMap | null; read?: unknown } }) => { seen.push(props); return null; } }));

const owner = structuredClone(ownerFixture);
const rules = RULES_V4;
const mine = ownSide(owner, rules);
const dummy = () => practiceFight('dummy', mine, dummySide(presetSetup('balanced', 1), rules, 'arena'));

describe('practice replay looks', () => {
  it('a dummy fight knows the dummy and the owner, and reads the owner from the reader without the stand-in id', async () => {
    const asked: string[][] = [];
    const fresh: LookMap = new Map([[mine.gladiatorId!, { appearance: mine.look, skin: null }]]);
    const read = async (ids: readonly string[]) => { asked.push([...ids]); return fresh; };
    const fight = dummy();
    const looks = practiceLooks(fight, read);
    expect(looks.known!.get(PRACTICE_DUMMY_ID)).toEqual(DUMMY_LOOK);
    expect(looks.known!.get(mine.gladiatorId!)).toEqual(mine.look);
    expect(looks.read).toBeTypeOf('function');
    expect(await looks.read!([PRACTICE_DUMMY_ID, mine.gladiatorId!])).toBe(fresh);
    expect(asked).toEqual([[mine.gladiatorId]]);
    expect((await looks.read!([PRACTICE_DUMMY_ID])).size).toBe(0);
    expect(asked).toHaveLength(1);
  });
  it('has no reader when none is given, so the replay keeps the appearance only', () => {
    expect(practiceLooks(dummy(), null).read).toBeNull();
  });
  it('hands BattleReplay the reader', () => {
    const read = async () => new Map() as LookMap;
    renderToStaticMarkup(createElement(PracticeResult, { fight: dummy(), back: { label: 'x', go() {} }, again() {}, change: { label: 'y', go() {} }, looks: read }));
    expect(seen.at(-1)!.looks!.read).toBeTypeOf('function');
    expect(seen.at(-1)!.looks!.known!.has(PRACTICE_DUMMY_ID)).toBe(true);
  });
});
