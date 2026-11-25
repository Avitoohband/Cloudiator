import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';

const script = '../../scripts/issue-coupon.mjs';
const ownerUrl = 'postgresql://postgres:fixture-owner-password@127.0.0.1:54322/postgres';
const options = ['--sku', 'camp-dog', '--max-redemptions', '2', '--expires-at-ms', '1893456000000', '--note', 'Launch giveaway'];
const generated = 'CAMP-0123-4567-89AB-CDEF';
const custom = '  custom- c4mp  ';

function fixture({ issued = generated, failAt = '', failCommit = false } = {}) {
  const queries: Array<{ statement: string; sqlValues: unknown[] }> = [];
  const connections: unknown[] = [];
  let closed = false;
  const connect = (config: unknown) => {
    connections.push(config);
    return {
      begin: async (run: (tx: (parts: TemplateStringsArray, ...sqlValues: unknown[]) => Promise<unknown>) => Promise<unknown>) => {
        const result = await run(async (parts, ...sqlValues) => {
          const statement = parts.reduce((query, part, index) => query + (index ? `$${index}` : '') + part, '').replace(/\s+/g, ' ').trim();
          queries.push({ statement, sqlValues });
          if (failAt && statement.includes(failAt)) throw new Error(`driver detail: ${custom} ${issued} ${ownerUrl}`);
          return statement.startsWith('select code from private.create_coupon(') ? [{ code: issued }] : [];
        });
        if (failCommit) throw new Error(`connection closed during commit: ${issued}`);
        return result;
      },
      end: async () => { closed = true; },
    };
  };
  return { queries, connections, connect, isClosed: () => closed };
}

async function run(database: ReturnType<typeof fixture>, args = options, input = '', databaseUrl = ownerUrl) {
  const { runIssueCoupon } = await import(script);
  let stdout = '', stderr = '';
  const exit = await runIssueCoupon({ args, databaseUrl, stdin: Readable.from([Buffer.from(input)]),
    stdout: (line: string) => { stdout += line; }, stderr: (line: string) => { stderr += line; } }, database.connect);
  return { exit, stdout, stderr };
}

describe('issue-coupon operator CLI', () => {
  it('requests a generated coupon with a bound null code and outputs one issued code', async () => {
    const database = fixture();
    const result = await run(database);
    expect(result).toEqual({ exit: 0, stdout: `${generated}\n`, stderr: '' });
    expect(database.queries.at(-1)).toEqual({
      statement: 'select code from private.create_coupon($1::text, $2::text, $3::integer, $4::bigint, $5::text)',
      sqlValues: [null, 'camp-dog', 2, '1893456000000', 'Launch giveaway'],
    });
    expect(database.connections).toEqual([expect.objectContaining({ host: ['127.0.0.1'], port: [54322], pass: 'fixture-owner-password',
      ssl: false, debug: false, onnotice: expect.any(Function) })]);
    expect(database.isClosed()).toBe(true);
  });

  it('binds an input code from stdin after disabling parameter logging and prints only the normalized response', async () => {
    const database = fixture({ issued: 'CUSTOM-C4MP' });
    const result = await run(database, [...options, '--code-stdin'], `${custom}\r\n`);
    expect(result).toEqual({ exit: 0, stdout: 'CUSTOM-C4MP\n', stderr: '' });
    const statements = database.queries.map(query => query.statement);
    expect(statements.slice(0, -1)).toEqual(expect.arrayContaining([
      'set local log_parameter_max_length = 0', 'set local log_parameter_max_length_on_error = 0',
    ]));
    expect(statements.join('\n')).not.toContain(custom.trim());
    expect(database.queries.at(-1)?.sqlValues[0]).toBe(custom);
  });

  it('refuses argv codes, invalid stdin and unintended remote targets before opening a connection', async () => {
    const database = fixture();
    for (const result of [await run(database, [...options, '--code', custom]),
      await run(database, [...options, '--code-stdin'], `${custom}\nextra\n`),
      await run(database, options, '', 'postgresql://postgres:fixture-owner-password@db.example.test/postgres')]) {
      expect(result).toEqual({ exit: 2, stdout: '', stderr: expect.any(String) });
      expect(result.stderr).not.toMatch(/custom|extra|db\.example\.test|fixture-owner-password/i);
    }
    expect(database.connections).toEqual([]);
  });

  it('fails closed if parameter logging cannot be disabled', async () => {
    const database = fixture({ failAt: 'log_parameter_max_length_on_error' });
    const result = await run(database, [...options, '--code-stdin'], custom);
    expect(result).toEqual({ exit: 2, stdout: '', stderr: 'Coupon issuance failed.\n' });
    expect(database.queries.every(query => query.sqlValues.length === 0)).toBe(true);
    expect(database.isClosed()).toBe(true);
  });

  it('prints neither a returned coupon nor driver details when issuance or commit fails', async () => {
    for (const database of [fixture({ failAt: 'private.create_coupon(' }), fixture({ failCommit: true })]) {
      const result = await run(database, [...options, '--code-stdin'], custom);
      expect(result).toEqual({ exit: 2, stdout: '', stderr: 'Coupon issuance failed.\n' });
      expect(database.isClosed()).toBe(true);
    }
  });
});
