import { CheckError, parseTarget } from './target.js';
import { errorCode, get, getFollow } from './http.js';
import { inspectCertificate } from './tls.js';
import {
  SLOW_MS, checkAiCrawlers, checkHeaders, checkIndexing, checkLlms, checkResponseTime, checkRobots,
  isSitemap, judgeCertificate, readRobots, result,
} from './checks.js';
import { DEFAULT_PAGES, checkLinks, crawl } from './links.js';
import { checkCanonical, checkDescription, checkHeading, checkTitle } from './seo.js';

export { CheckError };

const SEVERITY = { fail: 3, warn: 2, info: 1, pass: 0 };
const MAX_SITEMAPS = 3;

async function loadHomepage(target, options) {
  const plain = new URL(target);
  plain.protocol = 'http:';
  // An explicit http:// address with its own port has no HTTPS counterpart to guess.
  const candidates = target.protocol === 'http:' && target.port ? [target] : [Object.assign(new URL(target), { protocol: 'https:' })];
  if (!target.port) candidates.push(plain);

  let firstError;
  for (const url of candidates) {
    try {
      return { page: await getFollow(url, options), httpsError: firstError };
    } catch (err) {
      firstError ??= err;
    }
  }
  const code = errorCode(firstError);
  if (code === 'ENOTFOUND' || code === 'EAI_NONAME') throw new CheckError('dns_not_found', { host: target.hostname });
  if (code === 'ETIMEDOUT') throw new CheckError('timeout', { host: target.host, ms: options.timeout });
  if (code === 'TOO_MANY_REDIRECTS') throw new CheckError('too_many_redirects', { host: target.host });
  throw new CheckError('unreachable', { host: target.host, code });
}

async function checkSsl(page, httpsError, options) {
  // Both the entered host and the host it redirects to need a good certificate.
  const hosts = new Map(page.hops.filter((u) => u.protocol === 'https:').map((u) => [u.host, u]));
  const entry = hosts.values().next().value;
  if (!entry) return result('ssl', 'fail', 'ssl.none', { code: httpsError ? errorCode(httpsError) : '' });
  const urls = new Set([entry, hosts.get(page.url.host) ?? entry]);
  const results = await Promise.all(
    [...urls].map(async (url) => {
      try {
        return judgeCertificate(await inspectCertificate(url, options));
      } catch (err) {
        return result('ssl', 'fail', 'ssl.error', { host: url.host, code: errorCode(err) });
      }
    }),
  );
  return results.sort((a, b) => SEVERITY[b.status] - SEVERITY[a.status])[0];
}

async function checkRedirect(target, page, options) {
  const id = 'https-redirect';
  if (page.url.protocol !== 'https:' && page.hops.some((u) => u.protocol === 'https:')) {
    return result(id, 'fail', 'redirect.downgrade', { url: page.url.href });
  }
  if (target.protocol === 'https:' && target.port) return result(id, 'info', 'redirect.port');

  let url = new URL(`http://${target.host}/`);
  let status;
  try {
    for (let i = 0; i < 6; i++) {
      const res = await get(url, { ...options, maxBytes: 1 });
      status ??= res.status;
      const location = res.status >= 300 && res.status < 400 && res.headers.location;
      if (!location) return result(id, res.status >= 400 ? 'warn' : 'fail', 'redirect.none', { status: res.status });
      url = new URL(location, url);
      if (url.protocol === 'https:') return result(id, 'pass', 'redirect.ok', { status, url: url.origin });
      if (url.protocol !== 'http:') break;
    }
  } catch (err) {
    return result(id, 'info', 'redirect.closed', { code: errorCode(err) });
  }
  return result(id, 'fail', 'redirect.none', { status });
}

const domainOf = (host) => host.replace(/^www\./, '');
const sameSite = (host, sites) => sites.some((s) => host === domainOf(s) || host.endsWith(`.${domainOf(s)}`));

async function checkSitemap(robots, target, page, fetchFile) {
  const id = 'sitemap';
  const declared = [];
  for (const value of new Set(robots.sitemaps)) {
    try {
      const url = new URL(value, page.url.origin);
      if (['http:', 'https:'].includes(url.protocol)) declared.push(url);
    } catch { /* not a URL: ignore the line */ }
  }
  if (declared.length) {
    const local = declared.filter((u) => sameSite(u.hostname, [target.hostname, page.url.hostname])).slice(0, MAX_SITEMAPS);
    // Only the checked site is contacted; a sitemap on another host is reported, not fetched.
    if (!local.length) return result(id, 'info', 'sitemap.external', { url: declared[0].href });
    const answers = await Promise.all(local.map(fetchFile));
    const index = answers.findIndex((res) => !isSitemap(res));
    const broken = local[index];
    const params = { url: (broken ?? local[0]).href, count: declared.length, status: answers[index]?.status };
    const data = { declared: declared.map((u) => u.href) };
    return broken ? result(id, 'warn', 'sitemap.broken', params, data) : result(id, 'pass', 'sitemap.ok', params, data);
  }
  for (const path of ['/sitemap.xml', '/sitemap_index.xml']) {
    if (isSitemap(await fetchFile(new URL(path, page.url.origin)))) return result(id, 'pass', 'sitemap.undeclared', { path });
  }
  return result(id, 'warn', 'sitemap.missing');
}

/**
 * Runs every check once. Only sends GET requests. `pages` is the most pages that are opened to find broken links.
 * @returns {Promise<{url: string, checkedAt: string, results: object[]}>}
 */
export async function checkSite(input, { timeout = 10000, pages = DEFAULT_PAGES } = {}) {
  const target = parseTarget(input);
  const options = { timeout };
  const checkedAt = new Date().toISOString();
  const { page, httpsError } = await loadHomepage(target, options);
  const path = page.url.pathname + page.url.search;
  const fetchFile = (url) => getFollow(url, { timeout, maxBytes: 512 * 1024 }).catch(() => null);

  const robotsReady = fetchFile(new URL('/robots.txt', page.url.origin)).then(readRobots);
  const [ssl, redirect, robots, llms, sitemap, ms, links] = await Promise.all([
    checkSsl(page, httpsError, options),
    checkRedirect(target, page, options),
    robotsReady,
    fetchFile(new URL('/llms.txt', page.url.origin)),
    robotsReady.then((r) => checkSitemap(r.robots, target, page, fetchFile)),
    // One slow answer can be bad luck: measure again and keep the better value.
    page.ttfb > SLOW_MS ? get(page.url, options).then((r) => Math.min(r.ttfb, page.ttfb), () => page.ttfb) : page.ttfb,
    // One page means the links are not followed.
    pages > 1 ? robotsReady.then((r) => crawl(page, r.robots, { timeout, limit: pages })) : null,
  ]);

  return {
    url: page.url.href,
    checkedAt,
    results: [
      checkTitle(page),
      checkDescription(page),
      checkHeading(page),
      checkCanonical(page),
      checkIndexing(page),
      checkRobots(robots, path),
      sitemap,
      ...(links ? [checkLinks(links)] : []),
      checkAiCrawlers(robots, path),
      checkLlms(llms),
      ssl,
      redirect,
      ...checkHeaders(page),
      checkResponseTime(ms, Buffer.byteLength(page.body)),
    ],
  };
}
