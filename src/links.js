// Follows links inside the site, a few pages only, and reports the ones that do not open.
import { getFollow } from './http.js';
import { looksLikeHtml, tags } from './html.js';
import { isAllowed } from './robots.js';
import { result } from './checks.js';
import { PRODUCT } from './version.js';

export const MAX_PAGES = 50;
export const DEFAULT_PAGES = 25;
const CONCURRENCY = 4;
const MAX_LISTED = 20;

// A GET request should never change anything, but some sites sign out or edit a cart through plain links.
const SKIP = /(?:^|[/_.-])(?:log-?out|sign-?out|unsubscribe|delete|remove|add-to-cart)(?:$|[/_.?-])|[?&](?:add-to-cart|remove_item|action|logout)=/i;
const FILE = /\.(?:jpe?g|png|gif|webp|avif|svg|ico|css|js|mjs|json|woff2?|ttf|mp[34]|webm|mov|zip|gz|rar|7z|dmg|exe|apk|iso)$/i;
// These answers often mean "not for robots" rather than "broken".
const UNCLEAR = new Set([401, 403, 405, 406, 408, 429, 451, 999]);

const bare = (host) => host.toLowerCase().replace(/^www\./, '');

/** Addresses of the site's own pages that `page` links to. */
export function internalLinks(page) {
  let base = page.url;
  try {
    base = new URL(tags(page.body, 'base').find((b) => b.href)?.href ?? '', page.url);
  } catch { /* an unusable <base> is ignored */ }
  const found = new Set();
  for (const { href } of tags(page.body, 'a')) {
    if (!href?.trim()) continue;
    let url;
    try {
      url = new URL(href.trim(), base);
    } catch {
      continue;
    }
    if (!['http:', 'https:'].includes(url.protocol) || bare(url.host) !== bare(page.url.host)) continue;
    if (FILE.test(url.pathname) || SKIP.test(url.pathname + url.search)) continue;
    url.hash = '';
    found.add(url.href);
  }
  return [...found];
}

/**
 * Breadth first from the checked page. `limit` counts requested pages, the first one included.
 * @returns {Promise<{checked: number, found: number, broken: {url: string, status: number | null, from: string}[], unclear: number}>}
 */
export async function crawl(page, robots, { timeout, limit }) {
  const from = new Map([[page.url.href, null]]);
  const queue = [];
  const add = (source) => {
    for (const href of internalLinks(source)) {
      if (from.has(href)) continue;
      from.set(href, source.url.href);
      const url = new URL(href);
      if (isAllowed(robots, PRODUCT, url.pathname + url.search)) queue.push(url);
    }
  };
  add(page);

  let checked = 1;
  let unclear = 0;
  const broken = [];
  const visit = async (url) => {
    const options = { timeout, maxBytes: 1024 * 1024 };
    const load = () => getFollow(url, options).catch(() => null);
    let res = await load();
    // A lost connection or a server error can be bad luck: ask once more.
    if (!res || res.status >= 500) res = (await load()) ?? res;
    if (!res || (res.status >= 400 && !UNCLEAR.has(res.status))) {
      broken.push({ url: url.href, status: res?.status ?? null, from: from.get(url.href) });
    } else if (res.status >= 400) unclear++;
    else if (looksLikeHtml(res) && bare(res.url.host) === bare(page.url.host)) add(res);
  };
  while (queue.length && checked < limit) {
    const batch = queue.splice(0, Math.min(CONCURRENCY, limit - checked));
    checked += batch.length;
    await Promise.all(batch.map(visit));
  }
  return { checked, found: from.size, broken, unclear };
}

export function checkLinks({ checked, found, broken, unclear }) {
  const params = {
    checked,
    found,
    count: broken.length,
    list: broken.slice(0, 3).map(({ url, status }) => `${new URL(url).pathname}${new URL(url).search} (${status ?? 'no answer'})`).join(', '),
    more: Math.max(0, broken.length - 3),
  };
  const data = { pagesChecked: checked, linksFound: found, unclear, broken: broken.slice(0, MAX_LISTED) };
  if (broken.length) return result('links', 'fail', 'links.broken', params, data);
  if (checked === 1) return result('links', 'info', 'links.none', params, data);
  return result('links', 'pass', 'links.ok', params, data);
}
