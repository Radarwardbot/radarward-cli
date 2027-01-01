// On-page SEO checks of one page: title, description, canonical and h1.
import { elements, tags } from './html.js';
import { result } from './checks.js';

const TITLE = { min: 10, max: 70 };
const DESCRIPTION = { min: 50, max: 170 };
const length = (text) => [...text].length;

function judgeLength(id, text, { min, max }) {
  const params = { text, count: length(text), min, max };
  const data = { text, length: params.count };
  if (params.count < min) return result(id, 'warn', `${id}.short`, params, data);
  if (params.count > max) return result(id, 'warn', `${id}.long`, params, data);
  return result(id, 'pass', `${id}.ok`, params, data);
}

export function checkTitle(page) {
  // An inline SVG can have its own <title>; the page title is the first one outside of it.
  const text = elements(page.body, 'title', 'svg')[0]?.text ?? '';
  return text ? judgeLength('title', text, TITLE) : result('title', 'fail', 'title.missing');
}

export function checkDescription(page) {
  const meta = tags(page.body, 'meta').find((m) => m.name?.trim().toLowerCase() === 'description');
  const text = (meta?.content ?? '').replace(/\s+/g, ' ').trim();
  return text ? judgeLength('description', text, DESCRIPTION) : result('description', 'warn', 'description.missing');
}

const rels = (value) => (value ?? '').toLowerCase().split(/\s+/);

/** Canonical addresses from <link> tags and the Link header. */
export function canonicals(page) {
  const found = tags(page.body, 'link').filter((l) => rels(l.rel).includes('canonical')).map((l) => l.href ?? '');
  for (const value of page.rawValues('link')) {
    for (const [, href, params] of value.matchAll(/<([^>]*)>([^,]*)/g)) {
      if (rels(params.match(/;\s*rel\s*=\s*"?([^";]+)/i)?.[1]).includes('canonical')) found.push(href);
    }
  }
  return found.map((href) => href.trim());
}

const comparable = (url) => {
  const copy = new URL(url);
  copy.hash = '';
  return copy.href;
};

export function checkCanonical(page) {
  const found = [...new Set(canonicals(page))];
  if (!found.length) return result('canonical', 'warn', 'canonical.missing');
  const urls = [];
  for (const href of found) {
    try {
      const url = new URL(href, page.url);
      if (!href || !['http:', 'https:'].includes(url.protocol)) throw new Error('not a page');
      urls.push(comparable(url));
    } catch {
      return result('canonical', 'fail', 'canonical.invalid', { value: href });
    }
  }
  const data = { canonical: urls[0] };
  if (new Set(urls).size > 1) return result('canonical', 'fail', 'canonical.many', { count: new Set(urls).size }, { canonicals: [...new Set(urls)] });
  if (urls[0] !== comparable(page.url)) return result('canonical', 'warn', 'canonical.other', { url: urls[0] }, data);
  return result('canonical', 'pass', 'canonical.ok', { url: urls[0] }, data);
}

export function checkHeading(page) {
  const found = elements(page.body, 'h1');
  const texts = found.map((h) => h.text || h.alt).filter(Boolean);
  const params = { count: found.length, text: texts[0] };
  const data = { count: found.length, headings: texts.slice(0, 5) };
  if (!found.length) return result('h1', 'warn', 'h1.missing', params, data);
  if (!texts.length) return result('h1', 'warn', 'h1.empty', params, data);
  if (found.length > 1) return result('h1', 'info', 'h1.many', params, data);
  return result('h1', 'pass', 'h1.ok', params, data);
}
