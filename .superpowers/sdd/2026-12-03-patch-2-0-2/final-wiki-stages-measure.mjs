// Measures the Wiki document after each stage of wiki-2.0.2-pending.md: wiki.draft.json + wiki-2.0-pending.md's Limited titles + stages a, b, c.
// Count = octet_length(document::text) of the jsonb document (", " and ": " separators, raw UTF-8).
import fs from 'node:fs';
const root = 'C:/Avi/Studies/Projects/Cloudiator/design/';
const d = JSON.parse(fs.readFileSync(root + 'docs/game-info/wiki.draft.json', 'utf8'));
const E = (id) => d.entries.find((e) => e.id === id);
const clean = (l) => l.filter((x) => x.trim() && !x.startsWith('*')).join('\n\n');
const sections = (text, mark = '##') => Object.fromEntries(text.split(new RegExp('\n(?=' + mark + ' )')).slice(1).map((p) => {
  const l = p.split('\n'); return [l[0].replace(new RegExp('^' + mark + ' '), '').split(' [')[0], clean(l.slice(1))];
}));
const add = (id, title, body) => { let e = E(id); if (!e) { e = { id, title, body: '' }; d.entries.push(e); } e.body = e.body ? e.body + '\n\n' + body : body; };
function measure() {
  const ser = (v) => Array.isArray(v) ? '[' + v.map(ser).join(', ') + ']' : v && typeof v === 'object' ? '{' + Object.entries(v).map(([k, x]) => JSON.stringify(k) + ': ' + ser(x)).join(', ') + '}' : JSON.stringify(v);
  return { topics: d.entries.length, bytes: Buffer.byteLength(ser(d)) };
}
const report = (label) => { const r = measure(); console.log(label, r, r.bytes <= 40000 && r.topics <= 40 ? 'WITHIN 40 topics / 40,000 bytes' : 'OVER'); };
const s20 = sections(fs.readFileSync(root + 'docs/game-info/wiki-2.0-pending.md', 'utf8'));
const md = fs.readFileSync(root + 'docs/game-info/wiki-2.0.2-pending.md', 'utf8');
const [, a, b, c] = md.split(/\n# Stage \([abc]\)[^\n]*\n/);
const A = sections(a.split('\n## Shortened 2.0 copy')[0]);
const T = sections('\n' + a.split('\n## Shortened 2.0 copy')[1].replace(/^### /gm, '\n## ').replace(/\n### /g, '\n### '));
const removals = a.split('### Tighter wording of published sentences (same facts)')[1].split('\n').filter((l) => l.startsWith('- ')).map((l) => l.slice(2).split(' | '));
const B = sections(b), C = sections(c);
const featuredEntry = () => E('supporter-shop');
const featured = (name, from) => { const e = featuredEntry(); const old = from; if (!e.body.startsWith(old)) throw new Error('featured ' + name); e.body = (name) + e.body.slice(old.length); };
report('draft alone:');
// Stage (a)
add('supporter-shop', 'Supporter shop', T['Supporter shop and payments']);
add('supporter-shop', 'Supporter shop', T['Skins, banners and pets']);
add('titles', 'Titles and profiles', s20['Limited titles']);
add('schedule', '', A['Day plans bookings']);
add('economy', '', A['Merchant Shop']);
{ const e = E('economy'); const p = e.body.split('\n\n'); const i = p.findIndex((x) => x.startsWith('The gift button')); if (i < 0) throw new Error('daily'); p[i] = A['Daily reward']; e.body = p.join('\n\n'); }
let fa;
{ const e = featuredEntry(); const old = 'Open Inventory and shops › Supporter shop.'; if (e.body.includes(old)) e.body = e.body.replace(old, () => ''); fa = A['Featured page and the Shop button']; e.body = fa + ' ' + e.body.trimStart(); }
{ const e = E('friends'); const old = "On another player's card, choose Add friend. "; if (!e.body.startsWith(old)) throw new Error('friends'); e.body = A['Adding friends'] + ' ' + e.body.slice(old.length); }
{ const e = E('camp'); const old = ' Brutus and Livia talk too; click their stalls to open the shops.'; if (!e.body.includes(old)) throw new Error('camp'); e.body = e.body.replace(old, () => ''); }
for (const [title, old, neu] of removals) { const e = d.entries.find((x) => x.title === title); if (!e || !e.body.includes(old)) throw new Error('tighten: ' + old); e.body = e.body.replace(old, () => neu); }
report('after stage (a), release:');
// Stage (b)
add('season-pass', 'Season pass', B['Season pass']);
add('season-pass', '', B['Winter pass rewards']);
add('season-pass', '', B['Christmas deer']);
{ const e = featuredEntry(); const fb = B['Featured page and the Shop button again']; if (!e.body.includes(fa)) throw new Error('fb'); e.body = e.body.replace(fa, () => fb); fa = fb; }
add('supporter-shop', '', B['Limited-time offers']);
report('after stage (b), Winter pass published:');
// Stage (c)
add('supporter-shop', '', C['Christmas skins']);
{ const e = featuredEntry(); const fc = C['Featured page and the Shop button once more']; if (!e.body.includes(fa)) throw new Error('fc'); e.body = e.body.replace(fa, () => fc); }
{ const e = featuredEntry(); const old = B['Limited-time offers']; if (!e.body.includes(old)) throw new Error('lim'); e.body = e.body.replace(old, () => C['Limited-time offers again']); }
{ const e = featuredEntry(); const sk = T['Skins, banners and pets']; if (!e.body.includes(sk)) throw new Error('skins'); e.body = e.body.replace(sk, () => sk + ' ' + C['The Christmas skins mention']); }
report('after stage (c), Christmas event published:');
