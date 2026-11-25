import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import postgres from 'postgres';
import { operatorTarget, postgresOptions } from './operator-db.mjs';

const COUPON_CODE = /^[A-Z0-9][A-Z0-9-]{2,30}[A-Z0-9]$/;

async function readCouponCode(stdin) {
  if (stdin.isTTY) throw new Error('Coupon input requires piped stdin.');
  let input = '';
  for await (const chunk of stdin) {
    input += String(chunk);
    if (input.length > 4096) throw new Error('Coupon input is too long.');
  }
  const code = input.replace(/\r?\n$/, '');
  if (!code || /[\r\n\x00]/.test(code)) throw new Error('Coupon input requires one line.');
  return code;
}

export async function runIssueCoupon({ args, databaseUrl, stdin, stdout, stderr }, connect = postgres) {
  try {
    const { values } = parseArgs({ args, options: {
      sku: { type: 'string' }, 'max-redemptions': { type: 'string' }, 'expires-at-ms': { type: 'string' },
      note: { type: 'string' }, 'code-stdin': { type: 'boolean' }, remote: { type: 'boolean' },
    } });
    const { sku, note, 'max-redemptions': cap, 'expires-at-ms': expiresAt } = values;
    const maxRedemptions = Number(cap);
    if (!sku || !note || [...note].length > 200 || !/^\d+$/.test(cap ?? '') || maxRedemptions < 1 || maxRedemptions > 100000
      || !/^\d+$/.test(expiresAt ?? '') || !Number.isSafeInteger(Number(expiresAt)) || Number(expiresAt) <= Date.now()) {
      throw new Error('Invalid issuance options.');
    }
    const target = operatorTarget(databaseUrl, { remote: values.remote === true });
    const providedCode = values['code-stdin'] ? await readCouponCode(stdin) : null;
    const sql = connect({ ...postgresOptions(target), max: 1, connect_timeout: 10, prepare: false, debug: false, onnotice: () => {},
      connection: { application_name: 'cloudiator-issue-coupon' } });
    try {
      const issued = await sql.begin(async tx => {
        await tx`set local statement_timeout = '15s'`;
        await tx`set local lock_timeout = '5s'`;
        // Fail before binding any user input if the session cannot suppress parameter logging.
        await tx`set local log_parameter_max_length_on_error = 0`;
        await tx`set local log_parameter_max_length = 0`;
        const rows = await tx`select code from private.create_coupon(${providedCode}::text, ${sku}::text,
          ${maxRedemptions}::integer, ${expiresAt}::bigint, ${note}::text)`;
        const code = rows[0]?.code;
        if (rows.length !== 1 || typeof code !== 'string' || !COUPON_CODE.test(code)) throw new Error('Unexpected issuance response.');
        return code;
      });
      stdout(issued + '\n');
      return 0;
    } finally {
      await sql.end({ timeout: 5 }).catch(() => {});
    }
  } catch {
    // Driver exceptions can include statements, parameters and connection details.
    stderr('Coupon issuance failed.\n');
    return 2;
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  process.exitCode = await runIssueCoupon({ args: process.argv.slice(2), databaseUrl: process.env.CLOUDIATOR_DB_URL,
    stdin: process.stdin, stdout: line => process.stdout.write(line), stderr: line => process.stderr.write(line) });
}
