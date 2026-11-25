import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseEnv } from 'node:util';

export function localTestStatus() {
  const cli = resolve('node_modules/supabase/dist/supabase.js');
  let status;
  try {
    status = JSON.parse(execFileSync(process.execPath, [cli, 'status', '-o', 'json'], {
      encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 30_000,
    }));
  } catch {
    // Both streams can contain credentials.
    throw new Error('Cannot discover the local backend. Start Supabase for this checkout first.');
  }
  for (const key of ['API_URL', 'DB_URL']) {
    const url = URL.parse(status?.[key]);
    if (!url || !['127.0.0.1', 'localhost'].includes(url.hostname)) throw new Error('Tests require a local backend');
  }
  return status;
}

export function localFixtureEnv(status) {
  return { LOCAL_DB_TEST: 'Cloudiator', LOCAL_API_URL: status.API_URL, LOCAL_DB_URL: status.DB_URL,
    LOCAL_ANON_KEY: status.ANON_KEY, LOCAL_SERVICE_KEY: status.SERVICE_ROLE_KEY, LOCAL_JWT_SECRET: status.JWT_SECRET };
}

export function readLocalEdgeEnv(path, { optional = false } = {}) {
  try {
    return optional && !existsSync(path) ? {} : parseEnv(readFileSync(path, 'utf8').replace(/^\uFEFF/, ''));
  } catch {
    throw new Error('Cannot read the selected local Edge environment');
  }
}
