import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const source = readFileSync(new URL('../supabase/sql/43-strategy.sql', import.meta.url), 'utf8');
const routines = source.split(/^create or replace function /im).slice(1);

describe('Strategy offline SQL review', () => {
  it('keeps each function body in a complete dollar-quoted statement', () => {
    expect(routines.length).toBeGreaterThan(0);
    for (const routine of routines) {
      const name = routine.split('(')[0];
      const parts = routine.split('$$');
      expect(parts, name).toHaveLength(3);
      expect(parts[0], name).toMatch(/\bas\s+$/i);
      expect(parts[2], name).toMatch(/^\s*;/);
    }
  });

  it('keeps CASE expressions inside parentheses in PL/pgSQL IF conditions', () => {
    for (const routine of routines) {
      const [header, body] = routine.split('$$');
      if (!/\blanguage plpgsql\b/i.test(header)) continue;
      const name = header.split('(')[0];
      let previous = '';
      let inCondition = false;
      let depth = 0;
      // Match comments and quoted text as whole tokens so keywords and parentheses inside them are ignored.
      const tokens = body.matchAll(/--[^\r\n]*|\/\*[\s\S]*?\*\/|'(?:''|[^'])*'|"(?:""|[^"])*"|\w+|[()]/g);
      for (const match of tokens) {
        const token = match[0].toLowerCase();
        if (token.startsWith('--') || token.startsWith('/*')) continue;
        if (inCondition) {
          if (token === '(') depth++;
          if (token === ')') depth--;
          // PL/pgSQL ends the condition at the first THEN outside parentheses.
          if (token === 'case') {
            const line = body.slice(0, match.index).split('\n').length;
            expect(depth, `${name}, function body line ${line}: CASE in IF requires parentheses`).toBeGreaterThan(0);
          }
          if (token === 'then' && depth === 0) inCondition = false;
        } else if ((token === 'if' || token === 'elsif') && previous !== 'end') {
          inCondition = true;
        }
        previous = token;
      }
    }
  });
});
