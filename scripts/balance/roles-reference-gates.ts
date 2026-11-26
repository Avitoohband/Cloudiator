type Payouts = Record<'xp' | 'gold' | 'salvage' | 'gear', number>;
type Run = { bossCleared: boolean; memberOutcomes: Payouts[] };
type RoleSample = { v3: readonly Run[]; pve: readonly Run[] };

const rewards = ['xp', 'gold', 'salvage', 'gear'] as const;
const average = (values: readonly number[]) => values.reduce((total, value) => total + value, 0) / values.length;
const percentage = (value: number) => `${(100 * value).toFixed(2)}%`;

export function rolesReferenceGates(rows: readonly RoleSample[]) {
  const full = 1;
  const fullPartyRange = [.20, .30] as const;
  const payoutLimit = .10;
  const baselineRate = average(rows.map(row => Number(row.v3[full].bossCleared)));
  const candidateRate = average(rows.map(row => Number(row.pve[full].bossCleared)));
  // Pair outcomes by seed. Within a fixture, worn gear and stamina are identical between versions.
  const buildMeans = (key: 'v3' | 'pve', reward: keyof Payouts) => rows.map(row => average(row[key][full].memberOutcomes.map(member => member[reward])));
  const payouts = rewards.map(reward => {
    const old = buildMeans('v3', reward), current = buildMeans('pve', reward);
    const baseline = average(old), candidate = average(current);
    const change = candidate / baseline - 1;
    const influence = current.map((value, index) => (value - (1 + change) * old[index]) / baseline);
    const error = Math.sqrt(influence.reduce((total, value) => total + value ** 2, 0) / (rows.length * (rows.length - 1)));
    return { reward, baseline, candidate, change, paired95: [change - 1.959964 * error, change + 1.959964 * error] };
  });
  const failures = [
    ...(candidateRate < fullPartyRange[0] || candidateRate > fullPartyRange[1] ? [
      `The matched medium-armor full party cleared ${percentage(candidateRate)} of Troll Hall runs under the enabled profile. The reference band is 20–30%.`,
    ] : []),
    ...payouts.filter(row => Math.abs(row.change) > payoutLimit).map(row =>
      `Full-party ${row.reward} per equal stamina changed by ${percentage(row.change)} from retained v3. The tolerance is ±10%.`),
  ];
  return { fullPartyRange, payoutLimit, baselineRate, candidateRate, payouts, failures };
}
