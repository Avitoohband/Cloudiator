// Standalone offline 2,000-fight calibration evidence. Does not read search caches.
import { writeFileSync } from 'node:fs';
import { PARTY_CLASSES, PROPOSED, TODAY, measureDuel, simulationFighter, weaponMatchup, type Weapon } from './proposal.ts';
import { classMatrix } from './round-two.ts';
import { rarityMatchup, weaponIdentity } from './round-three.ts';
import { attributeSweep } from './round-four-attributes.ts';
import { ROUND4_WEAPONS, ROUND4_ARENA_RESOURCES, ROUND4_RENOWN_HIT_BONUS, attackRetention } from './round-four-weapons.ts';
const candidate = { ...PROPOSED, id: 'round4-experiment', arenaWeapons: ROUND4_WEAPONS, arenaResources: ROUND4_ARENA_RESOURCES, renownHitBonus: ROUND4_RENOWN_HIT_BONUS };
const pairs: [
    Weapon,
    Weapon
][] = [['sword', 'sword'], ['axe', 'axe'], ['spear', 'spear'], ['bow', 'bow'], ['axe', 'sword'], ['spear', 'sword'], ['bow', 'sword'], ['axe', 'spear'], ['axe', 'bow'], ['spear', 'bow']];
type CalibrationRow = {
    level: number;
    stance: 'balanced' | 'offensive';
    subjectWeapon: Weapon;
    opponentWeapon: Weapon;
    subjectClass: string;
    opponentClass: string;
    winRate: number;
    wins: number;
    fights: number;
    firstSeed: string;
    lastSeed: string;
    todayAttacks: number[];
    proposedAttacks: number[];
    retention: [
        number,
        number
    ];
    todayTimeouts: number;
    proposedTimeouts: number;
};
const rows: CalibrationRow[] = [];
for (const level of [1, 5, 10])
    for (const stance of ['balanced', 'offensive'] as const)
        for (const [a, b] of pairs) {
            const proposed = classMatrix(level, a, b, candidate, 2000, stance), today = classMatrix(level, a, b, TODAY, 2000, stance);
            rows.push(...proposed.map((r, i) => ({ level, stance, subjectWeapon: a, opponentWeapon: b, subjectClass: r.subjectClass, opponentClass: r.opponentClass, winRate: r.winRate, wins: r.wins, fights: r.fights, firstSeed: r.firstSeed, lastSeed: r.lastSeed, todayAttacks: [today[i].attackTotals.attacks, today[i].opponentAttackTotals.attacks], proposedAttacks: [r.attackTotals.attacks, r.opponentAttackTotals.attacks], retention: attackRetention([r.attackTotals.attacks, r.opponentAttackTotals.attacks], [today[i].attackTotals.attacks, today[i].opponentAttackTotals.attacks]), todayTimeouts: today[i].timeouts, proposedTimeouts: r.timeouts })));
        }
const weapons = ['sword', 'axe', 'spear', 'bow'] as const;
const renown = [1, 5, 10].flatMap(level => weapons.map(weapon => ({ ...weaponMatchup(level, weapon, candidate, 2000, true, 'confirm-renown'), weapon })));
const renownClasses = [1, 5, 10].flatMap(level => weapons.flatMap(weapon => PARTY_CLASSES.map(classId => ({ ...measureDuel(`renown-${weapon}-${classId}-L${level}`, level, candidate, simulationFighter(level, candidate, { weapon, classId, renown: true }), simulationFighter(level, candidate, { weapon, classId }), 2000, 'confirm-renown-class'), weapon, classId }))));
const rarity = [1, 5, 10].flatMap(level => weapons.flatMap(weapon => ([['uncommon', 'common'], ['rare', 'uncommon']] as const).map(([a, b]) => rarityMatchup(level, weapon, a, b, candidate, 2000))));
const attributes = attributeSweep(candidate, 2000), identity = weaponIdentity(candidate);
writeFileSync('.superpowers/balance-round4-weapons-evidence.json', JSON.stringify({ fights: 2000, candidate: { arenaResources: ROUND4_ARENA_RESOURCES, renownHitBonus: ROUND4_RENOWN_HIT_BONUS, arenaWeapons: ROUND4_WEAPONS }, rows, renown, renownClasses, rarity, attributes, identity }, null, 2));
const lines = ['# Round 4 weapon calibration evidence', '', 'Candidate uses Arena-only health floor(123 + 3.25 × effective Vitality), Strength damage 0.5, and a shared +1.25pp renown hit bonus. Spear common hit bonus is +0.05pp and Bow common hit bonus +0.40pp. Every matrix cell has 2,000 fights, the classMatrix seed pattern, and the identical matchup/side comparison against TODAY. Retention divides each side’s aggregate attacks by that same side and matchup’s TODAY total; it is a per-cell mean comparison, not individual-fight paired ratios.', '', 'Class order is berserker, guardian, duelist for both subject rows and opponent columns. Percentages are observed rates, not confidence guarantees.', '', '## Spear vs Bow full matrices', ''];
for (const level of [1, 5, 10])
    for (const stance of ['balanced', 'offensive']) {
        const values = rows.filter(r => r.level === level && r.stance === stance && r.subjectWeapon === 'spear' && r.opponentWeapon === 'bow');
        lines.push(`**L${level} ${stance}**`, '', '| Subject \\ opponent | Berserker | Guardian | Duelist |', '|---|---:|---:|---:|');
        for (let i = 0; i < 3; i++)
            lines.push(`| ${values[i * 3].subjectClass} | ${values.slice(i * 3, i * 3 + 3).map(r => (100 * r.winRate).toFixed(2) + '%').join(' | ')} |`);
        lines.push('');
    }
lines.push('## Swing retention by matchup', '', 'Minima are taken independently across nine class cells. Values under 75% fail the per-cell test.', '', '| Level | Stance | Subject | Opponent | Subject minimum | Opponent minimum |', '|---:|---|---|---|---:|---:|');
for (const level of [1, 5, 10])
    for (const stance of ['balanced', 'offensive'])
        for (const [a, b] of pairs) {
            const rr = rows.filter(r => r.level === level && r.stance === stance && r.subjectWeapon === a && r.opponentWeapon === b);
            lines.push(`| ${level} | ${stance} | ${a} | ${b} | ${(100 * Math.min(...rr.map(r => r.retention[0]))).toFixed(2)}% | ${(100 * Math.min(...rr.map(r => r.retention[1]))).toFixed(2)}% |`);
        }
lines.push('', 'The adjacent JSON retains every class cell, seed bounds, wins, both sides’ attack totals, timeouts, rarity controls, fixed-budget attribute sweeps and renown controls. A one-point estimate at a boundary is not proof that the underlying rate lies within it; inspect the associated intervals. Armor-cap behavior in stronger gear remains a separate question.');
writeFileSync('.superpowers/balance-round4-weapons-evidence.md', lines.join('\n') + '\n');
for (const level of [1, 5, 10])
    for (const stance of ['balanced', 'offensive']) {
        const rs = rows.filter(r => r.level === level && r.stance === stance), f = (a: Weapon, b: Weapon) => rs.filter(r => r.subjectWeapon === a && r.opponentWeapon === b);
        const med = (v: number[]) => { const s = v.sort((a, b) => a - b); return s.length % 2 ? s[Math.floor(s.length / 2)] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2; }, stats = (v: typeof rows) => [Math.min(...v.map(r => r.winRate)), med(v.map(r => r.winRate)), Math.max(...v.map(r => r.winRate))];
        const pool = [...f('spear', 'sword'), ...f('bow', 'sword')], sb = f('spear', 'bow');
        console.log(level, stance, JSON.stringify({ pool: stats(pool), bow: stats(f('bow', 'sword')), axeSword: stats(f('axe', 'sword')), axe2h: stats([...f('axe', 'spear'), ...f('axe', 'bow')]), spearBow: stats(sb), sameClass: sb.filter(r => r.subjectClass === r.opponentClass).map(r => r.winRate), minimumRetention: Math.min(...rs.flatMap(r => r.retention)), retentionMisses: rs.filter(r => Math.min(...r.retention) < .75).length }));
    }
console.log('strength', JSON.stringify(attributes.filter(r => r.attribute === 'strength').map(r => ({ id: r.id, delta: r.delta })).sort((a, b) => a.delta - b.delta).slice(0, 5)));
console.log('renown-classless', JSON.stringify(renown.map(r => ({ level: r.level, weapon: r.weapon, rate: r.winRate, low: r.low95, high: r.high95 }))));
console.log('renown-classes', JSON.stringify({ min: Math.min(...renownClasses.map(r => r.winRate)), max: Math.max(...renownClasses.map(r => r.winRate)), outside: renownClasses.filter(r => r.winRate < .52 || r.winRate > .56).map(r => ({ level: r.level, weapon: r.weapon, classId: r.classId, rate: r.winRate })) }));
console.log('timeouts', rows.reduce((n, r) => n + r.todayTimeouts + r.proposedTimeouts, 0), 'identity-duplicates', identity.flatMap(r => r.duplicates).length);
