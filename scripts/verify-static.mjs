/**
 * The release scan of a static export (Task 23.6): `npm run verify:static [-- <export directory>] [--origin <url>]`.
 * `--origin <url>` (Task 24.1, plan Decision 12): `_headers`' connect-src must name exactly that origin (a hosted project
 * `https://<project>.supabase.co` or a loopback URL, given as an origin or a project URL), so a deploy build scanned with its
 * project's URL fails when it carries another project's origin or none.
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { GALLERY, connectOrigin, headersFile } from './build-headers.mjs';
import { inlineScriptHashes, scriptPolicyHashes } from './csp-scripts.mjs';
import { FIXED_ROUTES, forbiddenMaterial } from './release-scan.mjs';

const failures = [];
let directory, required = null;
for (let i = 2; i < process.argv.length; i++) {
  const arg = process.argv[i];
  if (arg === '--origin') {
    const value = process.argv[++i];
    if (!value || value.startsWith('--')) { failures.push('--origin needs a URL: the project origin the export must connect to.'); continue; }
    try { required = connectOrigin(value); } catch { failures.push(`--origin ${value} is not a hosted project (https://<project>.supabase.co) or a loopback URL.`); }
  } else if (arg.startsWith('--')) failures.push(`Unknown option ${arg}`);
  else if (directory === undefined) directory = arg;
  else failures.push(`Unexpected argument ${arg}: give one export directory.`);
}
const root = resolve(directory ?? 'out');
for (const route of FIXED_ROUTES) {
  if (!existsSync(join(root, route))) failures.push(`Missing fixed route: ${route}`);
}
// Task 23.6 (plan Decision 7): the export carries exactly the `_headers` scripts/build-headers.mjs generates for one allowed
// connect-src origin (or none), with only SHA-256 hashes besides 'self' in script-src. The asset scan below checks that the
// hash list exactly covers all executable inline scripts. Other directives, headers and rules remain pinned to the generator.
let connect = 'none';
let policyHashes = [];
const headersPath = join(root, '_headers');
if (!existsSync(headersPath)) failures.push('Missing _headers: build with npm run build (scripts/build-headers.mjs).');
else {
  const text = readFileSync(headersPath, 'utf8');
  const origin = /^ {2}Content-Security-Policy: .*\bconnect-src 'self'(?: (\S+?))?;/m.exec(text)?.[1] ?? null;
  let expected = null;
  let allowedOrigin;
  try { allowedOrigin = connectOrigin(origin ?? undefined); } catch { failures.push(`Unexpected connect-src origin in _headers: ${origin}`); }
  if (allowedOrigin !== undefined) {
    try {
      const policy = /^ {2}Content-Security-Policy: (.*)$/m.exec(text)?.[1] ?? '';
      policyHashes = scriptPolicyHashes(policy);
      expected = headersFile(allowedOrigin, policyHashes);
    } catch (error) { failures.push(`Unexpected _headers content: ${error.message}`); }
  }
  if (expected !== null && text !== expected) failures.push('Unexpected _headers content: it must be exactly what scripts/build-headers.mjs writes.');
  if (origin) connect = origin;
  if (required && origin !== required) failures.push(`_headers' connect-src names ${origin ?? 'no origin'}, not the required ${required} (--origin).`);
}
// Plan Decision 2: the hand-written art gallery is a development tool, never part of a production export.
if (existsSync(join(root, GALLERY))) failures.push(`Development-only art gallery in the export: ${GALLERY}`);
// The forbidden-material patterns and the fixture preview markers: scripts/release-scan.mjs (shared with the deployed checks).
let scanned = 0;
const usedHashes = new Map();
function scan(directory) {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const file = join(directory, entry.name);
    if (entry.isSymbolicLink()) { failures.push(`Unexpected symlink: ${relative(root, file)}`); continue; }
    if (entry.isDirectory()) { scan(file); continue; }
    scanned++;
    // Search every asset, including sourcemaps, JSON, and binary files with embedded strings.
    const content = readFileSync(file).toString('utf8');
    if (/\.html?$/i.test(entry.name)) {
      try {
        for (const hash of inlineScriptHashes(content, relative(root, file))) usedHashes.set(hash, relative(root, file));
      } catch (error) { failures.push(error.message); }
    }
    const found = forbiddenMaterial(content);
    if (found.includes('backend')) failures.push(`Forbidden backend material in ${relative(root, file)}`);
    if (found.includes('fixture')) failures.push(`Fixture preview data in ${relative(root, file)}`);
  }
}
if (existsSync(root)) scan(root);
const allowedHashes = new Set(policyHashes);
for (const [hash, file] of usedHashes) {
  if (!allowedHashes.has(hash)) failures.push(`Missing inline script hash in _headers for ${file}: ${hash}`);
}
for (const hash of allowedHashes) {
  if (!usedHashes.has(hash)) failures.push(`Unused inline script hash in _headers: ${hash}`);
}
if (failures.length) {
  console.error(failures.join('\n'));
  process.exitCode = 1;
} else {
  console.log(`Static export verified: ${FIXED_ROUTES.length} fixed routes; _headers as generated (connect-src 'self'${connect === 'none' ? '' : ` ${connect}`}`
    + `${required ? ', as required by --origin' : ''}); `
    + `no art gallery; ${scanned} assets scanned; no forbidden backend material; no fixture preview data.`);
}
