const ENTITIES = {
  quot: '"', apos: "'", amp: '&', lt: '<', gt: '>', nbsp: ' ', ndash: '–', mdash: '—', rsquo: '’', lsquo: '‘', hellip: '…',
};

const decodeEntities = (s) =>
  s.replace(/&(?:#(\d{1,7})|#x([0-9a-f]{1,6})|(\w{1,10}));/gi, (all, dec, hex, name) => {
    if (name) return ENTITIES[name.toLowerCase()] ?? all;
    const code = dec ? Number(dec) : parseInt(hex, 16);
    return code <= 0x10ffff ? String.fromCodePoint(code) : all;
  });

/** The content of these is not markup of the page. */
const OPAQUE = new Set(['script', 'style', 'template', 'noscript']);

/** Index of the ">" that ends the tag starting at `from`; quoted ">" characters do not count. */
function tagEnd(html, from) {
  let quote = '';
  for (let i = from; i < html.length; i++) {
    const c = html[i];
    if (quote) {
      if (c === quote) quote = '';
    } else if (c === '>') return i;
    // A quote only opens a value right after "=".
    else if ((c === '"' || c === "'") && /=\s*$/.test(html.slice(Math.max(from, i - 8), i))) quote = c;
  }
  return -1;
}

function readAttributes(text) {
  const map = {};
  for (const [, name, dq, sq, bare] of text.matchAll(/([^\s=/"'>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g)) {
    map[name.toLowerCase()] ??= decodeEntities(dq ?? sq ?? bare ?? '');
  }
  return map;
}

/** One pass over the page: its tags in order, without comments, scripts and styles. The last page is remembered. */
let last = { html: null, tokens: [] };
function tokens(html) {
  if (last.html === html) return last.tokens;
  const found = [];
  // Only ASCII letters: toLowerCase() makes some others, such as "İ", longer and would shift the positions.
  const lower = html.replace(/[A-Z]+/g, (s) => s.toLowerCase());
  let pos = 0;
  while ((pos = html.indexOf('<', pos)) >= 0) {
    if (html.startsWith('<!--', pos)) {
      const end = html.indexOf('-->', pos + 4);
      if (end < 0) break;
      found.push({ name: '', start: pos, end: end + 3 });
      pos = end + 3;
      continue;
    }
    const closing = html[pos + 1] === '/';
    const name = lower.slice(pos + (closing ? 2 : 1), pos + 32).match(/^[a-z][a-z0-9-]*/)?.[0];
    if (!name) {
      pos++;
      continue;
    }
    const close = tagEnd(html, pos + 1);
    if (close < 0) break;
    const token = { name, closing, start: pos, end: close + 1, text: html.slice(pos + 1 + name.length, close) };
    pos = token.end;
    if (!closing && OPAQUE.has(name)) {
      const end = lower.indexOf(`</${name}`, pos);
      if (end < 0) break;
      const stop = lower.indexOf('>', end);
      pos = token.end = stop < 0 ? html.length : stop + 1;
      token.name = '';
    }
    found.push(token);
  }
  last = { html, tokens: found };
  return found;
}

/** Opening tags with this name as attribute maps. */
export const tags = (html, name) =>
  tokens(html).filter((t) => t.name === name && !t.closing).map((t) => readAttributes(t.text));
export const metaTags = (html) => tags(html, 'meta');

/** Elements with this name outside of `except`: their text and the alt text of the first image in them. */
export function elements(html, name, except) {
  const out = [];
  let open = null;
  let skipping = 0;
  for (const token of tokens(html)) {
    if (token.name === except) skipping = Math.max(0, skipping + (token.closing ? -1 : 1));
    if (skipping && !open) continue;
    if (open) {
      open.text += html.slice(open.from, token.start) + ' ';
      open.from = token.end;
      if (token.name === 'img' && !open.alt) open.alt = readAttributes(token.text).alt?.trim() ?? '';
      if (token.name === name && token.closing) {
        out.push({ text: decodeEntities(open.text).replace(/\s+/g, ' ').trim(), alt: open.alt });
        open = null;
      }
    } else if (token.name === name && !token.closing) open = { text: '', alt: '', from: token.end };
  }
  return out;
}

export const looksLikeHtml = (res) =>
  /\bhtml\b/i.test(res.headers['content-type'] ?? '') || /^\s*<(!--|!doctype\s+html|html|head|body)/i.test(res.body.slice(0, 2000));
