// Run the archived v3 verifier using the current source, without replacing its archived reports.
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));
const verifier = 'scripts/balance/verify-v3.ts';
const evidence = resolve(root, process.argv[2] ?? '.superpowers/pve30/control');
const within = relative(root, evidence).replaceAll('\\', '/');
if (!within.startsWith('.superpowers/pve30/')) throw new Error('Use a new PvE30 evidence directory');

const sourceCommit = execFileSync('git', ['-c', `safe.directory=${resolve(root).replaceAll('\\', '/')}`, 'rev-parse', 'HEAD'], {
  cwd: root, encoding: 'utf8', windowsHide: true,
}).trim();
const original = readFileSync(resolve(root, verifier), 'utf8');
const imports = relative(evidence, resolve(root, 'supabase')).replaceAll('\\', '/');
function replaceOnce(source, before, after) {
  if (source.split(before).length !== 2) throw new Error(`Unexpected verifier source around ${before}`);
  return source.replace(before, () => after);
}

let control = original.replaceAll("'../../supabase/", `'${imports}/`);
control = replaceOnce(control, "resolve(fileURLToPath(new URL('../../', import.meta.url)))", `resolve(${JSON.stringify(root)})`);
control = replaceOnce(control, 'if (head !== BASE_COMMIT)', `if (head !== ${JSON.stringify(sourceCommit)})`);
control = replaceOnce(control, "['scripts/balance', 'supabase/functions/_shared/domain', 'supabase/functions/_shared/contracts']",
  "['supabase/functions/_shared/domain', 'supabase/functions/_shared/contracts']");
control = replaceOnce(control, 'const paths = [PROPOSAL', `const paths = [${JSON.stringify(verifier)}, PROPOSAL`);
control = replaceOnce(control, "[out, resolve(ROOT, 'docs/balance')]", '[out]');
const copy = resolve(evidence, 'verify-current-v3.ts');
const sha256 = content => createHash('sha256').update(content).digest('hex');
const workers = process.argv[3] ?? '4';
if (!/^[1-8]$/.test(workers)) throw new Error('Use one to eight workers');
mkdirSync(evidence, { recursive: true });
writeFileSync(copy, control, { flag: 'wx' });
writeFileSync(resolve(evidence, 'control-inputs.json'), JSON.stringify({
  sourceCommit, node: process.version, workers,
  sampler: { launcher: sha256(readFileSync(fileURLToPath(import.meta.url))), original: sha256(original), adapted: sha256(control) },
}, null, 2) + '\n', { flag: 'wx' });
execFileSync(process.execPath, ['--disable-warning=ExperimentalWarning', copy, '--out', evidence, '--workers', workers], {
  cwd: root, stdio: 'inherit', windowsHide: true,
});
