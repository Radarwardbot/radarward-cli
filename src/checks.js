// Every check returns { id, status, msg: [key, params], data? }.
// Texts live in src/messages.js, weights in src/score.js.
import { isAllowed, parseRobots } from './robots.js';
import { looksLikeHtml, metaTags } from './html.js';

const DAY = 24 * 60 * 60 * 1000;
export const CERT_WARN_DAYS = 30;
/** Google's "good" limit for the first byte. */
export const SLOW_MS = 800;
const HSTS_MIN_AGE = 180 * 24 * 60 * 60;

export const AI_CRAWLERS = [
  { name: 'GPTBot', operator: 'OpenAI', purpose: 'training' },
  { name: 'OAI-SearchBot', operator: 'OpenAI', purpose: 'search' },
  { name: 'ChatGPT-User', operator: 'OpenAI', purpose: 'user' },
  { name: 'ClaudeBot', operator: 'Anthropic', purpose: 'training' },
  { name: 'Claude-SearchBot', operator: 'Anthropic', purpose: 'search' },
  { name: 'PerplexityBot', operator: 'Perplexity', purpose: 'search' },
  { name: 'Google-Extended', operator: 'Google', purpose: 'training' },
  { name: 'Applebot-Extended', operator: 'Apple', purpose: 'training' },
  { name: 'meta-externalagent', operator: 'Meta', purpose: 'training' },
  { name: 'Bytespider', operator: 'ByteDance', purpose: 'training' },
  { name: 'CCBot', operator: 'Common Crawl', purpose: 'training' },
];
const SEARCH_ENGINES = ['Googlebot', 'Bingbot'];

const result = (id, status, key, params = {}, data) => ({ id, status, msg: [key, params], ...(data && { data }) });

/* ---------- SSL ---------- */

export function judgeCertificate(cert, now = Date.now()) {
  const days = Math.floor((cert.validTo - now) / DAY);
  const params = {
    host: cert.host,
    issuer: cert.issuer,
    days,
    date: Number.isNaN(cert.validTo.getTime()) ? '?' : cert.validTo.toISOString().slice(0, 10),
    code: cert.trustError,
  };
  const data = { host: cert.host, issuer: cert.issuer, validTo: params.date, daysLeft: days };
  const make = (status, key) => result('ssl', status, key, params, data);
  if (cert.validTo <= now) return make('fail', 'ssl.expired');
  if (cert.validFrom > now) return make('fail', 'ssl.notYet');
  if (!cert.nameMatches) return make('fail', 'ssl.name');
  if (cert.trustError) return make('fail', 'ssl.untrusted');
  if (days < CERT_WARN_DAYS) return make('warn', 'ssl.soon');
  return make('pass', 'ssl.ok');
}

/* ---------- Security headers ---------- */

const REFERRER_POLICIES = new Set([
  'no-referrer', 'no-referrer-when-downgrade', 'origin', 'origin-when-cross-origin',
  'same-origin', 'strict-origin', 'strict-origin-when-cross-origin', 'unsafe-url',
]);

export function checkHeaders(page) {
  const h = page.headers;
  const list = (name) => (h[name] ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  const csp = h['content-security-policy'];
  const out = [];

  const hsts = h['strict-transport-security'];
  if (page.url.protocol !== 'https:') out.push(result('hsts', 'fail', 'hsts.noHttps'));
  else if (!hsts) out.push(result('hsts', 'fail', 'hsts.missing'));
  else {
    const age = Number(hsts.split(',')[0].match(/(?:^|;)\s*max-age\s*=\s*"?(\d+)/i)?.[1] ?? 0);
    const params = { value: hsts, days: Math.floor(age / 86400) };
    if (!age) out.push(result('hsts', 'fail', 'hsts.off', params));
    else if (age < HSTS_MIN_AGE) out.push(result('hsts', 'warn', 'hsts.short', params));
    else out.push(result('hsts', 'pass', 'hsts.ok', params));
  }

  if (csp) out.push(result('csp', 'pass', 'csp.ok'));
  else if (metaTags(page.body).some((m) => m['http-equiv']?.toLowerCase() === 'content-security-policy' && m.content)) {
    out.push(result('csp', 'pass', 'csp.meta'));
  } else if (h['content-security-policy-report-only']) out.push(result('csp', 'warn', 'csp.reportOnly'));
  else out.push(result('csp', 'warn', 'header.missing'));

  const xfo = list('x-frame-options').map((v) => v.toUpperCase());
  if (/(^|[;,])\s*frame-ancestors\s/i.test(csp ?? '')) out.push(result('x-frame-options', 'pass', 'xfo.csp'));
  else if (!xfo.length) out.push(result('x-frame-options', 'warn', 'xfo.missing'));
  else if (new Set(xfo).size === 1 && ['DENY', 'SAMEORIGIN'].includes(xfo[0])) {
    out.push(result('x-frame-options', 'pass', 'header.value', { value: xfo[0] }));
  } else out.push(result('x-frame-options', 'warn', 'header.invalid', { value: xfo.join(', ') }));

  const xcto = list('x-content-type-options');
  if (!xcto.length) out.push(result('x-content-type-options', 'warn', 'header.missing'));
  else if (xcto[0].toLowerCase() === 'nosniff') out.push(result('x-content-type-options', 'pass', 'header.value', { value: 'nosniff' }));
  else out.push(result('x-content-type-options', 'warn', 'header.invalid', { value: xcto.join(', ') }));

  // Browsers use the last value they understand.
  const referrer = list('referrer-policy').map((v) => v.toLowerCase());
  const effective = referrer.filter((v) => REFERRER_POLICIES.has(v)).pop();
  if (!referrer.length) out.push(result('referrer-policy', 'warn', 'header.missing'));
  else if (!effective) out.push(result('referrer-policy', 'warn', 'header.invalid', { value: referrer.join(', ') }));
  else if (effective === 'unsafe-url') out.push(result('referrer-policy', 'warn', 'referrer.unsafe'));
  else out.push(result('referrer-policy', 'pass', 'header.value', { value: effective }));

  if (h['permissions-policy']) out.push(result('permissions-policy', 'pass', 'header.present'));
  else out.push(result('permissions-policy', 'warn', 'header.missing'));

  return out;
}

/* ---------- robots.txt and AI crawlers ---------- */

/** `res` is the robots.txt response, or null when the request failed. */
export function readRobots(res) {
  if (!res) return { state: 'error', robots: parseRobots('') };
  if (res.status >= 500 || res.status === 429) return { state: 'error', status: res.status, robots: parseRobots('') };
  if (res.status !== 200) return { state: 'missing', status: res.status, robots: parseRobots('') };
  if (looksLikeHtml(res)) return { state: 'html', robots: parseRobots('') };
  return { state: 'ok', robots: parseRobots(res.body) };
}

export function checkRobots({ state, status, robots }, path) {
  if (state === 'error') return result('robots', 'warn', 'robots.error', { status });
  if (state === 'html') return result('robots', 'warn', 'robots.html');
  if (state === 'missing') return result('robots', 'warn', 'robots.missing', { status });
  const blocked = SEARCH_ENGINES.filter((bot) => !isAllowed(robots, bot, path));
  const allBlocked = !isAllowed(robots, '*', path);
  const params = { path, bots: blocked.join(', ') };
  const data = { blocksAll: allBlocked, blockedSearchEngines: blocked };
  if (allBlocked && blocked.length === SEARCH_ENGINES.length) return result('robots', 'fail', 'robots.all', params, data);
  if (blocked.length) return result('robots', 'fail', 'robots.engines', params, data);
  if (allBlocked) return result('robots', 'warn', 'robots.others', params, data);
  return result('robots', 'pass', 'robots.ok', params, data);
}

export function checkAiCrawlers({ state, robots }, path) {
  if (state === 'error') return result('ai-crawlers', 'info', 'ai.unknown');
  const crawlers = AI_CRAWLERS.map((c) => ({ ...c, allowed: isAllowed(robots, c.name, path) }));
  const blocked = crawlers.filter((c) => !c.allowed);
  const params = {
    total: crawlers.length,
    allowed: crawlers.length - blocked.length,
    bots: blocked.map((c) => c.name).join(', '),
  };
  const make = (status, key) => result('ai-crawlers', status, key, params, { crawlers });
  if (!blocked.length) return make('pass', 'ai.ok');
  if (blocked.length === crawlers.length) return make('warn', 'ai.all');
  // Blocking only model-training crawlers is a common, deliberate choice.
  if (blocked.every((c) => c.purpose === 'training')) return make('info', 'ai.training');
  return make('warn', 'ai.some');
}

/* ---------- Sitemap and llms.txt ---------- */

export function isSitemap(res) {
  if (!res || res.status !== 200) return false;
  if (/<(?:[\w-]+:)?(urlset|sitemapindex|rss|feed)[\s>]/i.test(res.body.slice(0, 20000))) return true;
  // Plain text sitemaps (one URL per line) are valid too.
  return !looksLikeHtml(res) && /^\uFEFF?https?:\/\/\S+\s*(\r?\n|$)/i.test(res.body);
}

export function checkLlms(res) {
  if (!res || res.status !== 200) return result('llms-txt', 'info', 'llms.missing');
  if (looksLikeHtml(res)) return result('llms-txt', 'warn', 'llms.html');
  if (!res.body.trim()) return result('llms-txt', 'warn', 'llms.empty');
  return result('llms-txt', 'pass', 'llms.ok');
}

/* ---------- Indexing ---------- */

const DIRECTIVE_WITH_VALUE = /^(unavailable_after|max-snippet|max-image-preview|max-video-preview)$/i;
const blocksIndexing = (directive) => /^(noindex|none)$/i.test(directive.trim());

/** Crawler names ("*" for all) that an X-Robots-Tag header line keeps from indexing. */
export function xRobotsNoindex(value) {
  let agent = '*';
  const agents = new Set();
  for (const part of value.split(',')) {
    let directive = part.trim();
    const prefix = directive.match(/^([^\s:]+)\s*:\s*(.*)$/);
    if (prefix && !DIRECTIVE_WITH_VALUE.test(prefix[1])) {
      agent = prefix[1].toLowerCase();
      directive = prefix[2];
    }
    if (blocksIndexing(directive)) agents.add(agent);
  }
  return [...agents];
}

export function checkIndexing(page) {
  const found = [];
  for (const meta of metaTags(page.body)) {
    const name = meta.name?.trim().toLowerCase();
    if (['robots', 'googlebot', 'bingbot'].includes(name) && (meta.content ?? '').split(/[,\s]+/).some(blocksIndexing)) {
      found.push({ source: `<meta name="${name}">`, agent: name === 'robots' ? '*' : name });
    }
  }
  for (const value of page.rawValues('x-robots-tag')) {
    for (const agent of xRobotsNoindex(value)) found.push({ source: 'X-Robots-Tag', agent });
  }
  const params = {
    sources: [...new Set(found.map((f) => f.source))].join(', '),
    agents: [...new Set(found.map((f) => f.agent))].join(', '),
    status: page.status,
  };
  const data = { noindex: found };
  if (found.some((f) => ['*', 'googlebot', 'bingbot'].includes(f.agent))) return result('indexing', 'fail', 'index.noindex', params, data);
  if ([401, 403, 429].includes(page.status)) return result('indexing', 'warn', 'index.denied', params, data);
  if (page.status >= 400) return result('indexing', 'fail', 'index.httpError', params, data);
  if (found.length) return result('indexing', 'warn', 'index.other', params, data);
  return result('indexing', 'pass', 'index.ok', params, data);
}

export const checkResponseTime = (ms, bytes) =>
  result('ttfb', ms > SLOW_MS ? 'warn' : 'pass', ms > SLOW_MS ? 'time.slow' : 'time.ok', { ms, kb: Math.max(1, Math.round(bytes / 1024)) }, { ms, htmlBytes: bytes });

export { result };
