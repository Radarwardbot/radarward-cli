import test from 'node:test';
import assert from 'node:assert/strict';
import { checkHeaders, checkIndexing, checkLlms, checkResponseTime, isSitemap, judgeCertificate, xRobotsNoindex } from '../src/checks.js';
import { metaTags } from '../src/html.js';
import { WEIGHTS, countsOf, scoreOf, failure } from '../src/score.js';
import { messages } from '../src/messages.js';
import { parseTarget } from '../src/target.js';
import { buildReport } from '../src/report.js';
import { renderMarkdown, renderTable, supportsColor, supportsUnicode } from '../src/render.js';

const page = ({ headers = {}, body = '', xRobots = [], status = 200, url = 'https://example.com/' } = {}) => ({
  url: new URL(url), status, headers, body, rawValues: () => xRobots,
});
const header = (id, headers, extra) => checkHeaders(page({ headers, ...extra })).find((r) => r.id === id).status;

test('missing headers', () => {
  const results = Object.fromEntries(checkHeaders(page()).map((r) => [r.id, r.status]));
  assert.deepEqual(results, {
    hsts: 'fail', csp: 'warn', 'x-frame-options': 'warn', 'x-content-type-options': 'warn',
    'referrer-policy': 'warn', 'permissions-policy': 'warn',
  });
});

test('Strict-Transport-Security', () => {
  const hsts = (v, extra) => header('hsts', { 'strict-transport-security': v }, extra);
  assert.equal(hsts('max-age=31536000; includeSubDomains'), 'pass');
  assert.equal(hsts('includeSubDomains; max-age="31536000"'), 'pass');
  assert.equal(hsts('max-age=3600'), 'warn');
  assert.equal(hsts('max-age=0'), 'fail');
  assert.equal(hsts('nonsense'), 'fail');
  assert.equal(hsts('max-age=31536000', { url: 'http://example.com/' }), 'fail');
});

test('Content-Security-Policy and X-Frame-Options', () => {
  assert.equal(header('csp', { 'content-security-policy': "default-src 'self'" }), 'pass');
  assert.equal(header('csp', { 'content-security-policy-report-only': "default-src 'self'" }), 'warn');
  assert.equal(header('csp', {}, { body: '<meta http-equiv="Content-Security-Policy" content="default-src \'self\'">' }), 'pass');
  assert.equal(header('x-frame-options', { 'content-security-policy': "default-src 'self'; frame-ancestors 'none'" }), 'pass');
  assert.equal(header('x-frame-options', { 'x-frame-options': 'sameorigin' }), 'pass');
  assert.equal(header('x-frame-options', { 'x-frame-options': 'ALLOW-FROM https://a.com' }), 'warn');
  assert.equal(header('x-frame-options', { 'x-frame-options': 'DENY, SAMEORIGIN' }), 'warn');
});

test('X-Content-Type-Options and Referrer-Policy', () => {
  assert.equal(header('x-content-type-options', { 'x-content-type-options': 'nosniff' }), 'pass');
  assert.equal(header('x-content-type-options', { 'x-content-type-options': 'yes' }), 'warn');
  assert.equal(header('referrer-policy', { 'referrer-policy': 'no-referrer, strict-origin-when-cross-origin' }), 'pass');
  assert.equal(header('referrer-policy', { 'referrer-policy': 'unsafe-url' }), 'warn');
  assert.equal(header('referrer-policy', { 'referrer-policy': 'whatever' }), 'warn');
});

test('meta tags: quoting, entities, comments and scripts', () => {
  assert.deepEqual(metaTags(`<META NAME=robots content='no&#105;ndex'><!-- <meta name="a"> --><script>"<meta name='b'>"</script>`), [
    { name: 'robots', content: 'noindex' },
  ]);
  assert.deepEqual(metaTags('<meta content="a > b" name="description" />'), [{ content: 'a > b', name: 'description' }]);
});

test('meta robots noindex', () => {
  const status = (body) => checkIndexing(page({ body })).status;
  assert.equal(status('<meta name="robots" content="index, follow">'), 'pass');
  assert.equal(status('<meta name="ROBOTS" content="NOINDEX,nofollow">'), 'fail');
  assert.equal(status('<meta content="none" name="robots">'), 'fail');
  assert.equal(status('<meta name="googlebot" content="noindex">'), 'fail');
  assert.equal(status('<!-- <meta name="robots" content="noindex"> -->'), 'pass');
  assert.equal(status('<meta name="description" content="what is noindex">'), 'pass');
});

test('X-Robots-Tag noindex', () => {
  assert.deepEqual(xRobotsNoindex('noindex, nofollow'), ['*']);
  assert.deepEqual(xRobotsNoindex('googlebot: nofollow, noindex'), ['googlebot']);
  assert.deepEqual(xRobotsNoindex('max-snippet: 20, none'), ['*']);
  assert.deepEqual(xRobotsNoindex('unavailable_after: 25 Jun 2030 15:00:00 PST'), []);
  assert.equal(checkIndexing(page({ xRobots: ['noindex'] })).status, 'fail');
  assert.equal(checkIndexing(page({ xRobots: ['otherbot: noindex', 'nofollow'] })).status, 'warn');
});

test('error pages are not indexable', () => {
  assert.equal(checkIndexing(page({ status: 500 })).status, 'fail');
  assert.equal(checkIndexing(page({ status: 403 })).status, 'warn');
});

test('certificate levels', () => {
  const day = 86400000;
  const now = Date.now();
  const judge = (extra) =>
    judgeCertificate({ host: 'a.com', issuer: 'CA', trustError: null, nameMatches: true,
      validFrom: new Date(now - day), validTo: new Date(now + 90.5 * day), ...extra }, now);
  assert.equal(judge().status, 'pass');
  assert.equal(judge().data.daysLeft, 90);
  assert.equal(judge({ validTo: new Date(now + 10 * day) }).status, 'warn');
  assert.equal(judge({ validTo: new Date(now - day), trustError: 'CERT_HAS_EXPIRED' }).msg[0], 'ssl.expired');
  assert.equal(judge({ validFrom: new Date(now + day) }).msg[0], 'ssl.notYet');
  assert.equal(judge({ nameMatches: false }).msg[0], 'ssl.name');
  assert.equal(judge({ trustError: 'SELF_SIGNED' }).msg[0], 'ssl.untrusted');
});

test('sitemap and llms.txt content', () => {
  const res = (body, type = 'text/plain', status = 200) => ({ status, body, headers: { 'content-type': type } });
  assert.equal(isSitemap(res('<?xml version="1.0"?><sitemapindex xmlns="x">')), true);
  assert.equal(isSitemap(res('https://a.com/\nhttps://a.com/b')), true);
  assert.equal(isSitemap(res('<!doctype html><html></html>', 'text/html')), false);
  assert.equal(isSitemap(res('<urlset>', 'text/xml', 404)), false);
  assert.equal(isSitemap(null), false);
  assert.equal(checkLlms(res('# Title')).status, 'pass');
  assert.equal(checkLlms(res('<!DOCTYPE html><html>')).status, 'warn');
  assert.equal(checkLlms(res(' ')).status, 'warn');
  assert.equal(checkLlms(res('', 'text/plain', 404)).status, 'info');
});

test('a slow response is a warning, never a failure', () => {
  assert.equal(checkResponseTime(100, 5000).status, 'pass');
  assert.equal(checkResponseTime(60000, 5000).status, 'warn');
});

test('scoring', () => {
  assert.equal(Object.values(WEIGHTS).reduce((a, b) => a + b), 100);
  const all = (status) => Object.keys(WEIGHTS).map((id) => ({ id, status }));
  assert.equal(scoreOf(all('pass')), 100);
  assert.equal(scoreOf(all('warn')), 50);
  assert.equal(scoreOf(all('fail')), 0);
  assert.equal(scoreOf([{ id: 'ssl', status: 'pass' }, { id: 'llms-txt', status: 'info' }]), 100);
  assert.equal(scoreOf([]), 0);
  assert.deepEqual(countsOf([{ status: 'pass' }, { status: 'info' }]), { pass: 1, warn: 0, fail: 0, info: 1 });
  const fails = (warn, fail, failOn, minScore = null) => failure({ score: 70, summary: { warn, fail } }, { failOn, minScore });
  assert.equal(fails(1, 0, 'fail'), null);
  assert.equal(fails(1, 0, 'warn'), 'level');
  assert.equal(fails(0, 1, 'warn'), 'level');
  assert.equal(fails(1, 1, 'none'), null);
  assert.equal(fails(0, 0, 'none', 70), null);
  assert.equal(fails(0, 0, 'none', 71), 'score');
});

test('every check has a title and a weight', () => {
  assert.deepEqual(Object.keys(messages.titles).sort(), Object.keys(WEIGHTS).sort());
});

test('addresses', () => {
  assert.equal(parseTarget('example.com').href, 'https://example.com/');
  assert.equal(parseTarget('http://example.com/a?b#c').href, 'http://example.com/a?b');
  assert.equal(parseTarget('localhost:8080').port, '8080');
  assert.equal(parseTarget('bücher.example').hostname, 'xn--bcher-kva.example');
  assert.equal(parseTarget('http://[::1]:80/').hostname, '[::1]');
  for (const bad of ['', 'foo', 'foo bar', 'ftp://example.com', 'https://user:pw@example.com', 'a..com', '-a.com', 'javascript:alert(1)']) {
    assert.throws(() => parseTarget(bad), { code: 'invalid_domain' }, bad);
  }
});

const report = (value = 'x') =>
  buildReport({ url: 'https://example.com/', checkedAt: '2026-01-01T00:00:00.000Z',
    results: [{ id: 'referrer-policy', status: 'warn', msg: ['header.invalid', { value }] }] });

test('text from the site cannot control the terminal, Markdown or workflow commands', () => {
  const hostile = report('\u001b[31m\n::error::x | <img src=x> [a](b)');
  const table = renderTable(hostile, { color: false });
  assert.doesNotMatch(table, /\u001b/);
  const markdown = renderMarkdown(hostile);
  assert.doesNotMatch(markdown, /<img|\[a\]/);
  assert.equal(markdown.split('\n').filter((l) => l.startsWith('| Referrer')).length, 1);
});

test('table symbols and call to action', () => {
  const ascii = renderTable(report(), { unicode: false });
  assert.match(ascii, /! WARN/);
  assert.match(ascii.trimEnd(), /24\/7 for free -> https:\/\/radarward\.com\/\?utm_source=cli\S+$/);
  assert.match(renderTable(report()).trimEnd(), /▲ WARN[\s\S]*24\/7 for free → https:\/\/radarward\.com\/\?utm_source=cli\S+$/);
  assert.match(renderTable(report(), { color: true }), /\u001b\[33m/);
  assert.match(renderMarkdown(report()).trimEnd(), /24\/7 for free → https:\/\/radarward\.com\/\?utm_source=cli\S+$/);
});

test('color and symbol detection', () => {
  assert.equal(supportsColor({ isTTY: true }, {}), true);
  assert.equal(supportsColor({ isTTY: true }, { NO_COLOR: '1' }), false);
  assert.equal(supportsColor({ isTTY: false }, {}), false);
  assert.equal(supportsUnicode({}, 'win32'), false);
  assert.equal(supportsUnicode({ WT_SESSION: 'x' }, 'win32'), true);
  assert.equal(supportsUnicode({}, 'linux'), true);
});
