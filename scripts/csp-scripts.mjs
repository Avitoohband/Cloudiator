/** Script text and CSP hash sources shared by the export builder, release scan and browser checks. */
import { createHash } from 'node:crypto';

const JAVASCRIPT_TYPES = new Set([
  'application/ecmascript', 'application/javascript', 'application/x-ecmascript', 'application/x-javascript',
  'text/ecmascript', 'text/javascript', 'text/javascript1.0', 'text/javascript1.1', 'text/javascript1.2',
  'text/javascript1.3', 'text/javascript1.4', 'text/javascript1.5', 'text/jscript', 'text/livescript',
  'text/x-ecmascript', 'text/x-javascript',
]);
const RAW_TEXT = new Set(['style', 'textarea', 'title', 'xmp', 'iframe', 'noembed', 'noframes', 'noscript']);
const HASH_SOURCE = /^'sha256-[A-Za-z0-9+/]{43}='$/;

/**
 * Read attributes without treating quoted > or markup inside a value as tags. Duplicate attributes keep their first value,
 * as HTML does. Refuse malformed tags instead of silently skipping potential scripts or event handlers.
 */
function attributes(html, start, file) {
  const token = /[\t\n\f ]+|\/?>|([^\t\n\f />=]+)(?:[\t\n\f ]*=[\t\n\f ]*(?:"([^"]*)"|'([^']*)'|(?!["'])([^\t\n\f >]*)))?/y;
  const values = new Map();
  let position = start;
  while (position < html.length) {
    token.lastIndex = position;
    const match = token.exec(html);
    if (!match) break;
    position = token.lastIndex;
    if (match[0].endsWith('>')) return { values, end: position, selfClosing: match[0] === '/>' };
    if (match[1] && !values.has(match[1].toLowerCase())) values.set(match[1].toLowerCase(), match[2] ?? match[3] ?? match[4] ?? '');
  }
  throw new Error(`${file}: cannot parse an HTML tag while collecting inline script hashes.`);
}

/** Decode character references that can occur in the ASCII script type/language names. Script text stays undecoded. */
function scriptType(value) {
  const named = { Tab: '\t', NewLine: '\n', sol: '/', period: '.' };
  return value.replace(/&#([xX][\da-fA-F]+|\d+);?|&(Tab|NewLine|sol|period);/g, (_match, number, name) => {
    if (name) return named[name];
    const code = number[0].toLowerCase() === 'x' ? Number.parseInt(number.slice(1), 16) : Number.parseInt(number, 10);
    return code > 0 && code <= 0x10FFFF && !(code >= 0xD800 && code <= 0xDFFF) ? String.fromCodePoint(code) : '\uFFFD';
  }).replace(/^[\t\n\f\r ]+|[\t\n\f\r ]+$/g, '').toLowerCase();
}

function executable(values) {
  let type = values.get('type');
  if (type === undefined) type = values.get('language') ? `text/${values.get('language')}` : '';
  type = scriptType(type);
  // Import maps and speculation rules are JSON syntax, but their inline processing is also controlled by script-src.
  return type === '' || JAVASCRIPT_TYPES.has(type) || ['module', 'importmap', 'speculationrules'].includes(type);
}

/** HTML script-data, escaped and double-escaped states determine which literal </script actually ends the element. */
function scriptEnd(html, start, file) {
  const tokens = /<!---*>|<!--|-->|<\/?script(?=[\t\n\f />])/gi;
  tokens.lastIndex = start;
  let state = 'data';
  for (let token; (token = tokens.exec(html));) {
    const value = token[0].toLowerCase();
    if (value === '<!--' && state === 'data') state = 'escaped';
    else if (value.endsWith('>')) state = 'data';
    else if (value === '<script' && state === 'escaped') state = 'double-escaped';
    else if (value === '</script') {
      if (state === 'double-escaped') state = 'escaped';
      else return { start: token.index, end: attributes(html, tokens.lastIndex, file).end };
    }
  }
  throw new Error(`${file}: unterminated <script> while collecting inline script hashes.`);
}

/**
 * Hash executable inline script elements with HTML input preprocessing (CRLF/CR become LF, null becomes U+FFFD), then UTF-8.
 * Comments, attribute values and raw-text elements cannot contribute fake tags. Event handler attributes fail closed.
 * SVG/MathML scripts require foreign-content parsing, so refuse them explicitly instead of producing an incorrect hash.
 * @param {string} html
 * @param {string} [file]
 * @returns {string[]}
 */
export function inlineScriptHashes(html, file = 'HTML') {
  html = html.replace(/\r\n?/g, '\n').replace(/\0/g, '\uFFFD');
  const tags = /<!--(?:>|->|[\s\S]*?(?:--!?>|$))|<![^>]*>|<\?[^>]*>|<(\/?)([a-z][^\t\n\f />]*)/gi;
  const hashes = [];
  let foreignDepth = 0;
  for (let tag; (tag = tags.exec(html));) {
    if (!tag[2]) continue;
    const name = tag[2].toLowerCase();
    const closing = tag[1] === '/';
    const { values, end, selfClosing } = attributes(html, tags.lastIndex, file);
    tags.lastIndex = end;
    if (name === 'svg' || name === 'math') foreignDepth = Math.max(0, foreignDepth + (closing ? -1 : selfClosing ? 0 : 1));
    if (closing) continue;
    for (const attribute of values.keys()) {
      if (/^on[a-z]+$/.test(attribute)) throw new Error(`${file}: inline event handler ${attribute} cannot be allowed by script hashes. Move it to an external script.`);
    }
    if (name === 'plaintext' && foreignDepth === 0) break;
    if (RAW_TEXT.has(name) && foreignDepth === 0) {
      const close = new RegExp(`</${name}(?=[\\t\\n\\f />])`, 'gi');
      close.lastIndex = end;
      const match = close.exec(html);
      tags.lastIndex = match ? attributes(html, close.lastIndex, file).end : html.length;
    }
    if (name !== 'script') continue;
    if (foreignDepth > 0) throw new Error(`${file}: SVG/MathML <script> elements require foreign-content parsing. Use an external HTML script instead.`);
    const stop = scriptEnd(html, end, file);
    if (!values.has('src') && executable(values)) {
      hashes.push(`'sha256-${createHash('sha256').update(html.slice(end, stop.start), 'utf8').digest('base64')}'`);
    }
    tags.lastIndex = stop.end;
  }
  return hashes;
}

/**
 * Accept only the generated script-src vocabulary. Other directives are checked by comparing the complete generated policy.
 * @param {string} policy
 * @returns {string[]}
 */
export function scriptPolicyHashes(policy) {
  const directives = policy.split(';').map(part => part.trim().split(/\s+/)).filter(parts => parts[0].toLowerCase() === 'script-src');
  if (directives.length !== 1) throw new Error('script-src must appear exactly once in the Content-Security-Policy.');
  const [, self, ...hashes] = directives[0];
  if (self !== "'self'" || hashes.some(hash => !HASH_SOURCE.test(hash))) {
    throw new Error(`script-src must contain only 'self' and SHA-256 hashes. Found ${directives[0].slice(1).join(' ')}.`);
  }
  return hashes;
}
