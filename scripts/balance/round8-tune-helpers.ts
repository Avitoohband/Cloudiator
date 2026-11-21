// Node22, no dependencies or live writes. Run: node scripts/balance/round8-tune-helpers.ts screen <dungeon>
// Then: ... confirm <dungeon>. Optional --out <directory>; default retains task evidence.
import { createHash } from 'node:crypto';
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { CATALOG_V1 } from '../../supabase/functions/_shared/domain/catalog-v1.ts';
import type { Dungeon } from '../../supabase/functions/_shared/domain/types.ts';
import { dungeonScenarios } from './round-four-dungeons.ts';
import { measureRound8Scenario, selectHelperSetting, summarizeHelperCells, type HelperRecipe } from './round-eight-dungeons.ts';

const [mode, id] = process.argv.slice(2), dungeon = CATALOG_V1.dungeons[id as Dungeon['id']];
if (!dungeon || !['screen', 'confirm'].includes(mode)) throw new Error('Use screen|confirm wolf-den|raider-stronghold|troll-hall [--out dir]');
const outIndex = process.argv.indexOf('--out');
if (outIndex >= 0 && !process.argv[outIndex + 1]) throw new Error('Missing --out directory');
const out = resolve(outIndex >= 0 ? process.argv[outIndex + 1] : '.superpowers/balance-round8/t01');
mkdirSync(out, { recursive: true });
const inputPath = join(out, `${id}-screen.json`);
const paths = [...readdirSync('scripts/balance').filter(file => /\.(ts|mjs)$/.test(file)).map(file => `scripts/balance/${file}`),
  ...readdirSync('supabase/functions/_shared/domain').filter(file => file.endsWith('.ts')).map(file => `supabase/functions/_shared/domain/${file}`),
  ...(mode === 'confirm' ? [inputPath] : [])];
const hash = (path: string) => createHash('sha256').update(readFileSync(path)).digest('hex');
const sourceHashes = Object.fromEntries(paths.map(path => [path, hash(path)]));
const manifest = { mode, dungeon: id, node: process.version, base: '9973b5c3d748205f78216f31fe9ac3d05835fce7', sourceHashes,
  seed: 'sim-r4-<classes>-<stances>-<kit>-<dungeon>-<n>', startedAt: new Date().toISOString() };
writeFileSync(join(out, `${id}-${mode}-manifest.json`), JSON.stringify(manifest, null, 2));
const save = (phase: string, data: object) => {
  for (const [path, before] of Object.entries(sourceHashes)) if (hash(path) !== before) throw new Error(`Changed input ${path}`);
  writeFileSync(join(out, `${id}-${phase}.json`), JSON.stringify({ ...manifest, ...data }, null, 2));
};
const compact = (row: ReturnType<typeof measureRound8Scenario>) => {
  const { party: _party, ...cell } = row;
  return cell;
};
type Cell = ReturnType<typeof compact>;
const scenarios = dungeonScenarios();
const median = (values: number[]) => { const a = [...values].sort((x, y) => x - y), m = Math.floor(a.length / 2); return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2; };
const distance = (x: number, lo: number, hi: number) => Math.max(0, lo - x, x - hi);
const rank = <T extends { recipe: HelperRecipe; soloMedian: number; bossTimeouts: number }>(a: T, b: T) =>
  a.bossTimeouts - b.bossTimeouts || Math.abs(a.soloMedian - .1) - Math.abs(b.soloMedian - .1)
  || a.recipe.damageFactor - b.recipe.damageFactor || a.recipe.healthFactor - b.recipe.healthFactor;

if (mode === 'screen') {
  const solos = scenarios.filter(s => s.classes.length === 1);
  const sampleSolo = (recipe: HelperRecipe) => {
    const cells = solos.map(s => compact(measureRound8Scenario(dungeon, s, 200, recipe)));
    return { recipe, soloMedian: median(cells.map(row => row.winRate)), bossTimeouts: cells.reduce((n, row) => n + row.bossTimeouts + row.freshBossTimeouts, 0), cells };
  };
  const factors = id === 'troll-hall' ? { damageFactor: 1.2, healthFactor: .93 } : { damageFactor: 1.12, healthFactor: .93 };
  const kits = [];
  for (const kit of ['light', 'medium', 'heavy'] as const) for (const stance of ['offensive', 'role', 'balanced'] as const) {
    const trial = sampleSolo({ kit, stance, ...factors }); kits.push(trial);
    console.log(JSON.stringify({ phase: 'kit', recipe: trial.recipe, soloMedian: trial.soloMedian }));
  }
  const pairs = [...kits].sort(rank).slice(0, 2).map(row => ({ kit: row.recipe.kit, stance: row.recipe.stance }));
  save('kits', { fights: 200, pairs, trials: kits });
  const grid = [];
  for (const pair of pairs) for (let d = 112; d <= 160; d += 4) for (let h = 93; h <= 120; h += 3) {
    const trial = sampleSolo({ ...pair, damageFactor: d / 100, healthFactor: h / 100 }); grid.push(trial);
    if (grid.length % 20 === 0) console.log(JSON.stringify({ phase: 'grid', complete: grid.length, best: [...grid].sort(rank)[0].soloMedian }));
  }
  save('grid', { fights: 200, pairs, trials: grid });
  const bestFive = [...grid].sort(rank).slice(0, 5), controls = scenarios.filter(s => s.classes.length === 3)
    .map(s => compact(measureRound8Scenario(dungeon, s, 400, bestFive[0].recipe)));
  const finalists = bestFive.map(trial => {
    const helperCells = scenarios.filter(s => s.classes.length < 3).map(s => compact(measureRound8Scenario(dungeon, s, 400, trial.recipe)));
    const cells = [...helperCells, ...controls], summary = summarizeHelperCells(cells, trial.recipe);
    console.log(JSON.stringify({ phase: 'finalist', ...summary })); return { ...summary, cells };
  });
  const selected = selectHelperSetting(finalists);
  // A failed screen is still confirmed as the closest setting, then reported as failure. No target is weakened.
  const closest = [...finalists].sort((a, b) => a.bossTimeouts - b.bossTimeouts
    || distance(a.worstReplacement, -.03, 1) - distance(b.worstReplacement, -.03, 1)
    || distance(a.soloMedian, .08, .12) - distance(b.soloMedian, .08, .12) || rank(a, b))[0];
  save('screen', { fights: 400, pairs, selected: selected?.recipe ?? null, closest: closest.recipe, finalists });
  console.log(JSON.stringify({ phase: 'screen-end', dungeon: id, selected: selected?.recipe ?? null, closest: closest.recipe }));
} else {
  const input = JSON.parse(readFileSync(inputPath, 'utf8')) as { selected: HelperRecipe | null; closest: HelperRecipe };
  const recipe = input.selected ?? input.closest;
  const cells: Cell[] = [];
  for (const scenario of scenarios) {
    cells.push(compact(measureRound8Scenario(dungeon, scenario, 2000, recipe)));
    if (cells.length % 27 === 0) console.log(JSON.stringify({ phase: 'confirm', dungeon: id, complete: cells.length }));
  }
  const summary = summarizeHelperCells(cells, recipe), accepted = selectHelperSetting([summary]) !== null;
  save('confirm', { fights: 2000, recipe, accepted, summary, cells });
  console.log(JSON.stringify({ phase: 'confirm-end', dungeon: id, accepted, ...summary }));
}
