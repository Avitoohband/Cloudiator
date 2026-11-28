import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

type Source = { file: string; sql: string };
type Definition = { name: string; key: string; file: string; line: number; volatility: string; calls: string[]; usesClock: boolean };

// Mask comments, strings and dollar-quoted values without changing source positions.
const sqlToken = /--[^\r\n]*|\/\*[\s\S]*?\*\/|'(?:''|[^'])*'|(\$(?:[a-z_]\w*)?\$)[\s\S]*?\1/gi;
function mask(sql: string) {
  return sql.replaceAll(sqlToken, token => token.replace(/[^\r\n]/g, ' '));
}

function definitions({ file, sql }: Source): Definition[] {
  const masked = mask(sql);
  return Array.from(masked.matchAll(/\bcreate\s+(?:or\s+replace\s+)?function\s+((?:[a-z_]\w*\.)?[a-z_]\w*)\s*\(/gi), match => {
    const start = match.index;
    const end = masked.indexOf(';', start);
    const raw = sql.slice(start, end + 1);
    const declaration = masked.slice(start, end + 1);
    const close = declaration.search(/\)\s+returns\b/i);
    if (end < 0 || close < 0) throw new Error(`${file}: could not parse ${match[1]}`);
    const name = match[1].toLowerCase();
    const args = declaration.slice(match[0].length, close)
      .replace(/\b(?:default|=)\s*[^,]*\s*/gi, '')
      .toLowerCase().replace(/\s+/g, ' ').replace(/\s*,\s*/g, ',').trim();
    const header = declaration.slice(close + 1);
    const bodyQuote = Array.from(raw.matchAll(sqlToken)).find(token =>
      (token[1] || token[0].startsWith("'")) && /\bas\s+(?:e)?$/i.test(declaration.slice(0, token.index)));
    const delimiter = bodyQuote?.[1] ?? "'";
    const quotedBody = bodyQuote?.[0].slice(delimiter.length, -delimiter.length) ?? '';
    const inlineBody = header.match(/\b(?:return|begin\s+atomic)\s+([\s\S]*)/i)?.[1] ?? '';
    const code = `${declaration.slice(match[0].length, close)}\n${inlineBody}\n${mask(delimiter === "'" ? quotedBody.replaceAll("''", "'") : quotedBody)}`;
    return {
      name, key: `${name}(${args})`, file, line: sql.slice(0, start).split('\n').length,
      volatility: header.match(/\b(stable|immutable|volatile)\b/i)?.[1].toLowerCase() ?? 'volatile',
      calls: Array.from(code.matchAll(/\b((?:[a-z_]\w*\.)?[a-z_]\w*)\s*\(/gi), call => call[1].toLowerCase()),
      usesClock: /\b(?:clock_timestamp|statement_timestamp|transaction_timestamp|now|timeofday)\s*\(|\b(?:current_timestamp|current_date|current_time|localtimestamp|localtime)\b/i.test(code),
    };
  });
}

function clockViolations(sources: Source[]) {
  const latest = new Map(sources.flatMap(definitions).map(def => [def.key, def]));
  const readers = new Set(['private.planning_now_ms', 'private.cosmetic_event_now', 'planning_now_ms', 'cosmetic_event_now']);
  const callsClock = (def: Definition) => def.usesClock || def.calls.some(call => readers.has(call));
  // A wrapper around another source-owned clock reader also depends on the clock.
  for (let previous = -1; previous !== readers.size;) {
    previous = readers.size;
    for (const def of latest.values()) {
      if (callsClock(def)) {
        readers.add(def.name);
        readers.add(def.name.split('.').at(-1)!);
      }
    }
  }
  return [...latest.values()].filter(def => def.volatility !== 'volatile' && callsClock(def));
}

const directory = 'supabase/sql';
const sources = readdirSync(directory).filter(file => file.endsWith('.sql')).sort()
  .map(file => ({ file, sql: readFileSync(join(directory, file), 'utf8') }));

describe('SQL clock volatility', () => {
  it('requires VOLATILE for every effective source function that reads the clock', () => {
    expect(clockViolations(sources).map(({ name, file, line, volatility }) => `${file}:${line} ${name} ${volatility}`)).toEqual([]);
  });

  it('rejects a planted STABLE function that calls the planning clock', () => {
    const planted = { file: 'planted.sql', sql: 'create function private.planted_clock() returns bigint language sql stable as $$ select private.planning_now_ms() $$;' };
    expect(clockViolations([planted]).map(({ name }) => name)).toEqual(['private.planted_clock']);
  });

  it('checks indirect readers and ignores documentation or quoted clock names', () => {
    const sql = `
      create function private.read_clock() returns timestamptz language sql as $body$ select now() $body$;
      create function private.indirect_read() returns timestamptz language sql immutable as $body$ select private.read_clock() $body$;
      create function private.quoted_body() returns timestamptz language sql stable as 'select pg_catalog.clock_timestamp()';
      create function private.inline_body() returns timestamptz language sql stable return statement_timestamp();
      create function private.comment_only() returns text language sql immutable as $$ select 'now()' -- statement_timestamp()
      $$;`;
    expect(clockViolations([{ file: 'sample.sql', sql }]).map(({ name }) => name))
      .toEqual(['private.indirect_read', 'private.quoted_body', 'private.inline_body']);
  });
});
