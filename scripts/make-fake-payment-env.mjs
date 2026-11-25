import { randomBytes, randomUUID } from 'node:crypto';
import { readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';

const source = '.env.edge.local';
const target = '.env.edge.fake.local';
const assignment = /^[\t ]*(?:export[\t ]+)?([A-Za-z_][A-Za-z0-9_]*)[\t ]*=[\t ]*/;
const paymentName = /^(?:PAYPAL|PAYMENT)_/;

function copyNonPaymentLines(contents) {
  let copied = '';
  let quote;
  let keep = true;
  for (const line of contents.match(/[^\n]*\n|[^\n]+$/g) ?? []) {
    if (quote) {
      if (keep) copied += line;
      if (line.includes(quote)) quote = undefined;
      continue;
    }

    const match = assignment.exec(line);
    const commented = /^\s*#\s*/.exec(line);
    const name = match?.[1] ?? (commented && assignment.exec(line.slice(commented[0].length))?.[1]);
    keep = !name || !paymentName.test(name);
    if (keep) copied += line;
    if (match) {
      const value = line.slice(match[0].length);
      const delimiter = value[0];
      if (['"', "'", '`'].includes(delimiter) && !value.includes(delimiter, 1)) quote = delimiter;
    }
  }
  if (quote) throw Error('Unclosed quotation in the Edge environment');
  return copied;
}

try {
  const contents = readFileSync(source, 'utf8');
  const bom = contents.startsWith('\uFEFF') ? '\uFEFF' : '';
  const newline = contents.includes('\r\n') ? '\r\n' : '\n';
  const copied = copyNonPaymentLines(contents.slice(bom.length));
  const fake = {
    PAYPAL_ENV: 'fake',
    PAYPAL_API_BASE: 'http://host.docker.internal:54399',
    PAYPAL_CHECKOUT_ORIGIN: 'http://127.0.0.1:54399',
    PAYPAL_CLIENT_ID: 'fake-client',
    PAYPAL_CLIENT_SECRET: randomBytes(32).toString('hex'),
    PAYPAL_WEBHOOK_ID: 'fake-webhook',
    PAYPAL_MERCHANT_ID: 'FAKEMERCHANT01',
    PAYMENT_RETURN_ORIGIN: 'http://127.0.0.1:3000',
    PAYMENT_RECONCILE_SECRET: randomBytes(24).toString('hex'),
  };
  const entries = Object.entries(fake).map(([name, value]) => `${name}=${value}`).join(newline);
  const separator = copied && !copied.endsWith('\n') ? newline : '';
  const temporary = `${target}.${randomUUID()}.tmp`;
  try {
    writeFileSync(temporary, `${bom}${copied}${separator}${entries}${newline}`, { flag: 'wx', mode: 0o600 });
    renameSync(temporary, target);
  } finally {
    rmSync(temporary, { force: true });
  }
  console.log(Object.keys(fake).join('\n'));
} catch {
  console.error('Could not generate the local fake payment environment.');
  process.exitCode = 1;
}
