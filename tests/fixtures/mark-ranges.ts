// 2.0.8 (SQL75, supabase/sql/75-pet-words.sql): the marks (Unicode general category M: Mn, Mc and Me) that private.stacked_marks lists.
// PostgreSQL's regular expressions have no \p{M}, so SQL75 states every range as \uXXXX (or \UXXXXXXXX above U+FFFF), in string
// literals joined by || between '[' and ']{4}'. These helpers build the same list from the running Node and read it back from SQL.

/** Every code point range [first, last] that matches /\p{M}/u under the running Node, in order. */
export function markRanges(): [number, number][] {
  const mark = /\p{M}/u, ranges: [number, number][] = [];
  for (let cp = 0; cp <= 0x10ffff; cp++) {
    if (!mark.test(String.fromCodePoint(cp))) continue;
    const last = ranges.at(-1);
    if (last && last[1] === cp - 1) last[1] = cp;
    else ranges.push([cp, cp]);
  }
  return ranges;
}

/** A code point as SQL75 writes it in a PostgreSQL bracket expression: \uXXXX up to U+FFFF, \UXXXXXXXX above. */
const escape = (cp: number) => cp <= 0xffff ? '\\u' + cp.toString(16).padStart(4, '0') : '\\U' + cp.toString(16).padStart(8, '0');

/** The ranges as one bracket-expression body: a single code point alone, a run as first-last. */
export const markClass = (ranges: [number, number][]) => ranges.map(([a, b]) => a === b ? escape(a) : `${escape(a)}-${escape(b)}`).join('');

/** The class private.stacked_marks states, joined from its literals: in the source file or in the installed body (pg_proc.prosrc). */
export function sqlMarkClass(text: string): string {
  const found = [...text.matchAll(/ ~ \('\['\n((?: {4}\|\| '[^'\n]*'\n)+) {4}\|\| '\]\{4\}'\)\n/g)];
  if (found.length !== 1) throw Error(`expected one stacked-marks class, found ${found.length}`);
  return [...found[0][1].matchAll(/'([^'\n]*)'/g)].map(literal => literal[1]).join('');
}

/** A class body read back as ranges (the inverse of markClass). */
export function parseMarkClass(body: string): [number, number][] {
  const one = String.raw`\\(?:u([0-9a-f]{4})|U([0-9a-f]{8}))`;
  const ranges: [number, number][] = [];
  let rest = body;
  const item = new RegExp(`^${one}(?:-${one})?`);
  while (rest) {
    const m = rest.match(item);
    if (!m) throw Error(`not a range at: ${rest.slice(0, 30)}`);
    const first = parseInt(m[1] ?? m[2], 16), last = m[3] ?? m[4] ? parseInt(m[3] ?? m[4], 16) : first;
    ranges.push([first, last]);
    rest = rest.slice(m[0].length);
  }
  return ranges;
}
