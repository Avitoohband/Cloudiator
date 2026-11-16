import { describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { inlineScriptHashes, scriptPolicyHashes } from '../../scripts/csp-scripts.mjs';

const hash = (text: string) => `'sha256-${createHash('sha256').update(text, 'utf8').digest('base64')}'`;
const fixture = (name: string) => readFileSync(new URL(`../fixtures/csp/${name}.html`, import.meta.url), 'utf8');
const FRAMEWORK = '\nself.__next_f = self.__next_f || [];\nself.__next_f.push(["שלום", "&amp;"]);\n';

describe('inline script hashes', () => {
  it('hashes UTF-8 text, whitespace and literal entities, with mixed-case tags and quoted > attributes', () => {
    expect(inlineScriptHashes(fixture('inline'))).toEqual([hash(FRAMEWORK), hash('globalThis.ready = true;')]);
    expect(hash(FRAMEWORK)).not.toBe(hash(FRAMEWORK.trim()));
    expect(hash(FRAMEWORK)).not.toBe(hash(FRAMEWORK.replace('&amp;', '&')));
  });

  it('ignores external scripts and inert data types', () => {
    expect(inlineScriptHashes(fixture('data'))).toEqual([]);
    expect(inlineScriptHashes('<script SRC="">ignored()</script><script data-src="/app.js">run()</script>'))
      .toEqual([hash('run()')]);
  });

  it.each(['', 'text/javascript', 'APPLICATION/JAVASCRIPT', 'text/ecmascript', 'application/x-javascript', 'text/javascript1.5',
    'module', 'importmap', 'speculationrules', 'text&#47;javascript', 'mod&#117;le'])(
    'hashes the CSP-controlled script type %s', type => {
      expect(inlineScriptHashes(`<script type="${type}">run()</script>`)).toEqual([hash('run()')]);
    });

  it('honors legacy language attributes and an explicit empty type', () => {
    expect(inlineScriptHashes('<script language="JavaScript">one()</script><script language="vbscript">ignored()</script>'
      + '<script language="vbscript" type="">two()</script>')).toEqual([hash('one()'), hash('two()')]);
  });

  it('normalizes HTML input newlines and nulls as the browser does before hashing text content', () => {
    expect(inlineScriptHashes(fixture('inline').replace(/\n/g, '\r\n')))
      .toEqual([hash(FRAMEWORK), hash('globalThis.ready = true;')]);
    expect(inlineScriptHashes('<script>\rfirst()\r\nsecond()\0</script>'))).toEqual([hash('\nfirst()\nsecond()\uFFFD')]);
  });

  it('ignores markup in comments, attributes and raw text elements, and preserves script strings', () => {
    const html = '<!-- <script>comment()</script><b onclick="comment()"> -->'
      + '<div data-note="<script>attribute()</script> onclick=attribute()"></div>'
      + '<style>/* <script>style()</script> */</style><textarea><script>textarea()</script></textarea>'
      + '<title><script>title()</script></title><noscript><button onclick="fallback()"></button></noscript>'
      + '<script>const text = "<button onclick=insideScript()>";</script>';
    expect(inlineScriptHashes(html)).toEqual([hash('const text = "<button onclick=insideScript()>";')]);
  });

  it('does not end a script on an escaped closing tag or a longer tag name', () => {
    const text = String.raw`const text = "<\/script>"; const other = "</scripture>";`;
    expect(inlineScriptHashes(`<script>${text}</script>`)).toEqual([hash(text)]);
  });

  it('handles the HTML script double-escaped state', () => {
    const text = '<!--<script>nested()</script>tail()-->';
    expect(inlineScriptHashes(`<script>${text}</script><script>after()</script>`))
      .toEqual([hash(text), hash('after()')]);
  });

  it.each(['<!-->', '<!--->', '<!---->'])('handles an immediately closed script escape %s', escape => {
    const text = `${escape}const text = "<script>";`;
    expect(inlineScriptHashes(`<script>${text}</script><script>after()</script>`))
      .toEqual([hash(text), hash('after()')]);
  });

  it('keeps duplicate scripts for callers to deduplicate across the whole export', () => {
    expect(inlineScriptHashes('<script>run()</script><script>run()</script>')).toEqual([hash('run()'), hash('run()')]);
  });

  it.each(['onclick="run()"', "ONLOAD='run()'", 'onerror=run()', 'onfocus', 'onclick = ""'])(
    'rejects inline event handler attributes %s with the file and attribute name', attribute => {
      expect(() => inlineScriptHashes(`<button ${attribute}>Play</button>`, 'extra/page.html'))
        .toThrow(/extra\/page\.html.*inline event handler.*on(click|load|error|focus)/i);
    });

  it('rejects handlers in SVG elements too', () => {
    expect(() => inlineScriptHashes('<svg><g onload="run()" /></svg>', 'icon.html')).toThrow(/inline event handler.*onload/i);
  });

  it.each(['svg', 'math'])('fails closed for scripts requiring %s foreign-content parsing', element => {
    expect(() => inlineScriptHashes(`<${element}><script>run()</script></${element}>`, 'foreign.html'))
      .toThrow(/foreign\.html.*foreign-content parsing/);
  });

  it('rejects scripts inside foreign-content integration points and after stray closing tags', () => {
    expect(() => inlineScriptHashes('<svg><title><script>run()</script></title></svg>')).toThrow(/foreign-content parsing/);
    expect(() => inlineScriptHashes('</svg><svg><script>run()</script></svg>')).toThrow(/foreign-content parsing/);
  });

  it('refuses unterminated tags and scripts instead of emitting an incomplete hash list', () => {
    expect(() => inlineScriptHashes('<script data-note="unterminated>run()</script>')).toThrow(/cannot parse an HTML tag/);
    expect(() => inlineScriptHashes('<script>run()')).toThrow(/unterminated <script>/);
  });
});

describe('script policy hashes', () => {
  it('accepts a self-only policy and extracts SHA-256 sources from script-src alone', () => {
    expect(scriptPolicyHashes("default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'")).toEqual([]);
    expect(scriptPolicyHashes(`script-src 'self' ${hash('one()')} ${hash('two()')}; style-src 'unsafe-inline'`))
      .toEqual([hash('one()'), hash('two()')]);
  });

  it.each(["'unsafe-inline'", "'unsafe-eval'", "'nonce-test'", 'https://scripts.example', "'sha256-invalid'", "'sha384-test'"])(
    'rejects a widened or malformed script source %s', source => {
      expect(() => scriptPolicyHashes(`script-src 'self' ${source}; style-src 'unsafe-inline'`)).toThrow(/script-src/);
    });

  it('rejects absent or repeated script-src directives', () => {
    expect(() => scriptPolicyHashes("default-src 'self'")).toThrow(/script-src/);
    expect(() => scriptPolicyHashes("script-src 'self'; script-src 'self' 'unsafe-inline'")).toThrow(/script-src/);
  });
});
