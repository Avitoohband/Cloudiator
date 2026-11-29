import { randomBytes, randomUUID } from 'node:crypto';
import { lstatSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseEnv } from 'node:util';

const design = 'C:\\Avi\\Studies\\Projects\\Cloudiator\\design';
const workdir = 'C:\\Avi\\Studies\\Projects\\Cloudiator\\staging-workdir';
const stagingRef = 'zfjmhzhpzmfomedkxbhl';
const sourceNames = ['PAYPAL_CLIENT_ID', 'PAYPAL_CLIENT_SECRET', 'PAYPAL_MERCHANT_ID'];
const origin = 'https://example.com';

export function selectStagingSecrets(contents, webhookId) {
  const source = parseEnv(contents.replace(/^\uFEFF/, ''));
  if (source.PAYPAL_ENV !== 'sandbox') throw new Error('PAYPAL_ENV');
  for (const name of sourceNames) {
    // Emit only dotenv tokens that survive both Node and the Supabase CLI parser unchanged.
    if (!/^[A-Za-z0-9._+/=-]+$/.test(source[name] ?? '')) throw new Error(name);
  }
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(webhookId ?? '') || webhookId === 'pending-part-b') {
    throw new Error('PAYPAL_WEBHOOK_ID');
  }
  if (!/^[a-f0-9]{64}$/.test(source.PAYMENT_WEBHOOK_SECRET ?? '')) throw new Error('PAYMENT_WEBHOOK_SECRET');
  const selected = {
    PAYPAL_ENV: source.PAYPAL_ENV,
    PAYPAL_CLIENT_ID: source.PAYPAL_CLIENT_ID,
    PAYPAL_CLIENT_SECRET: source.PAYPAL_CLIENT_SECRET,
    PAYPAL_MERCHANT_ID: source.PAYPAL_MERCHANT_ID,
    PAYPAL_WEBHOOK_ID: webhookId,
    PAYMENT_WEBHOOK_SECRET: source.PAYMENT_WEBHOOK_SECRET,
    PAYMENT_RETURN_ORIGIN: origin,
    PAYMENT_RECONCILE_SECRET: randomBytes(32).toString('hex'),
    GAME_ALLOWED_ORIGINS: origin,
  };
  return Object.entries(selected).map(([name, value]) => `${name}=${value}\n`).join('');
}

function main([webhookId, ...extra]) {
  const source = join(design, '.env.edge.sandbox.local');
  const target = join(workdir, '.env.staging.local');
  if (extra.length) throw new Error('PAYPAL_WEBHOOK_ID');
  if (fileURLToPath(new URL('../../', import.meta.url)).toLowerCase() !== `${design}\\`.toLowerCase()
    || !lstatSync(workdir).isDirectory() || realpathSync(workdir).toLowerCase() !== workdir.toLowerCase()) {
    throw new Error('staging-workdir');
  }
  const link = join(workdir, 'supabase', '.temp', 'project-ref');
  const cache = join(workdir, 'supabase', '.temp', 'linked-project.json');
  if (![link, cache, source].every(path => realpathSync(path).toLowerCase() === path.toLowerCase())
    || readFileSync(link, 'utf8').trim() !== stagingRef) {
    throw new Error('staging-workdir');
  }
  const project = JSON.parse(readFileSync(cache, 'utf8'));
  if (project?.ref !== stagingRef || project.name?.toLowerCase() === 'cloudiator') {
    throw new Error('staging-workdir');
  }
  const selected = selectStagingSecrets(readFileSync(source, 'utf8'), webhookId);
  const temporary = `${target}.${randomUUID()}.tmp`;
  try {
    writeFileSync(temporary, selected, { encoding: 'utf8', flag: 'wx', mode: 0o600 });
    renameSync(temporary, target);
  } finally {
    rmSync(temporary, { force: true });
  }
  console.log(Object.keys(parseEnv(selected)).join('\n'));
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main(process.argv.slice(2));
  } catch (error) {
    const names = ['PAYPAL_ENV', ...sourceNames, 'PAYPAL_WEBHOOK_ID', 'PAYMENT_WEBHOOK_SECRET'];
    console.error(names.includes(error?.message) ? error.message : 'Could not write .env.staging.local.');
    process.exitCode = 1;
  }
}
