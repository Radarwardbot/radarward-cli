import test, { after, before, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { cli, createCertificate, goodRoutes, root, startSite } from './helpers.js';

import { GROUPS } from '../src/score.js';

const CTA = 'Monitor this 24/7 for free → https://radarward.com/?utm_source=cli&utm_medium=terminal&utm_campaign=check';
let certificate;
let site;
let trusted;

before(async () => {
  certificate = createCertificate();
  trusted = { NODE_EXTRA_CA_CERTS: certificate.certPath };
  site = await startSite(certificate);
});
after(() => site.close());
beforeEach(() => {
  site.routes = goodRoutes();
  site.httpRedirects = true;
});

const check = async (args = [], env = trusted) => {
  const out = await cli(['check', site.url, '--json', ...args], env);
  const report = JSON.parse(out.stdout);
  return { ...out, report, byId: Object.fromEntries(report.checks.map((c) => [c.id, c])) };
};

test('a good site passes everything', async () => {
  const { code, report } = await check(['--fail-on', 'warn']);
  assert.deepEqual(report.checks.filter((c) => c.status !== 'pass'), []);
  assert.equal(report.score, 100);
  assert.equal(code, 0);
});

test('JSON shape', async () => {
  const { stdout, report } = await check();
  assert.deepEqual(Object.keys(report), ['url', 'checkedAt', 'score', 'summary', 'checks', 'cta']);
  assert.equal(report.url, `https://localhost:${site.httpsPort}/`);
  assert.equal(new Date(report.checkedAt).toISOString(), report.checkedAt);
  assert.deepEqual(report.summary, { pass: 19, warn: 0, fail: 0, info: 0 });
  assert.deepEqual(report.checks.map((c) => c.id), Object.values(GROUPS).flat());
  assert.deepEqual([...new Set(report.checks.map((c) => c.group))], ['seo', 'security', 'speed']);
  for (const c of report.checks) for (const key of ['id', 'status', 'title', 'detail']) assert.equal(typeof c[key], 'string');
  assert.equal(report.cta, CTA);
  assert.doesNotMatch(stdout, /\u001b/);
});

test('an untrusted certificate fails, the other checks still run', async () => {
  const { byId } = await check([], {});
  assert.equal(byId.ssl.status, 'fail');
  assert.equal(byId.csp.status, 'pass');
});

test('a site without HTTPS', async () => {
  site.httpRedirects = false;
  const { byId } = await check();
  assert.equal(byId.ssl.status, 'fail');
  assert.equal(byId['https-redirect'].status, 'fail');
  assert.equal(byId.hsts.status, 'fail');
});

test('noindex and a blocking robots.txt are reported', async () => {
  site.routes['/'].headers['x-robots-tag'] = 'noindex, nofollow';
  site.routes['/robots.txt'].body = 'User-agent: *\nDisallow: /';
  const { byId } = await check();
  assert.equal(byId.indexing.status, 'fail');
  assert.equal(byId.robots.status, 'fail');
  assert.equal(byId['ai-crawlers'].status, 'warn');
});

test('a missing or broken sitemap is a warning', async () => {
  delete site.routes['/sitemap.xml'];
  assert.match((await check()).byId.sitemap.detail, /HTTP 404/);
  site.routes['/robots.txt'].body = '';
  assert.equal((await check()).byId.sitemap.status, 'warn');
});

test('sitemaps on other hosts are not requested', async () => {
  site.routes['/robots.txt'].body = 'Sitemap: https://sitemap.invalid/s.xml';
  assert.equal((await check()).byId.sitemap.status, 'info');
});

test('--fail-on exit codes', async () => {
  delete site.routes['/'].headers['permissions-policy'];
  assert.equal((await check()).code, 0);
  assert.equal((await check(['--fail-on', 'fail'])).code, 0);
  assert.equal((await check(['--fail-on=warn'])).code, 1);
  delete site.routes['/'].headers['strict-transport-security'];
  assert.equal((await check()).code, 0);
  assert.equal((await check(['--fail-on', 'fail'])).code, 1);
});

test('terminal output and colors', async () => {
  const en = await cli([site.url], trusted);
  assert.match(en.stdout, /Check +Status +Detail/);
  assert.match(en.stdout, /Score: 100\/100/);
  assert.match(en.stdout.trimEnd(), /utm_campaign=check$/);
  assert.ok(en.stdout.indexOf('SEO') < en.stdout.indexOf('Security') && en.stdout.indexOf('Security') < en.stdout.indexOf('Speed'));
  assert.doesNotMatch(en.stdout, /\u001b/);
  assert.match((await cli([site.url], { ...trusted, FORCE_COLOR: '1' })).stdout, /\u001b\[32m/);
  assert.doesNotMatch((await cli([site.url, '--no-color'], { ...trusted, FORCE_COLOR: '1' })).stdout, /\u001b/);
});

test('--help and --version', async () => {
  const help = await cli(['--help']);
  assert.equal(help.code, 0);
  assert.match(help.stdout, /--fail-on/);
  const { version } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
  assert.equal((await cli(['--version'])).stdout.trim(), version);
});

test('wrong usage exits with 2', async () => {
  for (const args of [[], ['a.com', 'b.com'], ['a.com', '--nope'], ['a.com', '--fail-on', 'x'],
    ['a.com', '--timeout', 'soon'], ['a.com', '--timeout'], ['check'], ['chek', 'a.com'], ['a.com', '--pages', '51'],
    ['a.com', '--pages', '0'], ['a.com', '--min-score', '101'], ['a.com', '--min-score']]) {
    const { code, stdout, stderr } = await cli(args);
    assert.equal(code, 2, args.join(' '));
    assert.equal(stdout, '');
    assert.match(stderr, /^Error: /);
  }
});

test('sites that cannot be checked exit with 2', async () => {
  const invalid = await cli(['foo bar']);
  assert.equal(invalid.code, 2);
  assert.match(invalid.stderr, /not a valid domain/);

  const closed = net.createServer();
  const port = await new Promise((r) => closed.listen(0, '127.0.0.1', () => r(closed.address().port)));
  await new Promise((r) => closed.close(r));
  const refused = await cli([`https://localhost:${port}`, '--json']);
  assert.equal(refused.code, 2);
  const report = JSON.parse(refused.stdout);
  assert.equal(report.error.code, 'unreachable');
  assert.equal(report.score, null);
  assert.equal(report.cta, CTA);

  const silent = net.createServer(() => {});
  const silentPort = await new Promise((r) => silent.listen(0, '127.0.0.1', () => r(silent.address().port)));
  const slow = await cli([`http://localhost:${silentPort}`, '--json', '--timeout', '300']);
  silent.close();
  assert.equal(JSON.parse(slow.stdout).error.code, 'timeout');
});

test('redirect loops stop', async () => {
  site.routes['/'] = { status: 302, headers: { location: '/' } };
  const { code, stdout } = await cli([site.url, '--json'], trusted);
  assert.equal(code, 2);
  assert.equal(JSON.parse(stdout).error.code, 'too_many_redirects');
});


test('the command word is optional', async () => {
  assert.equal((await cli([site.url], trusted)).code, 0);
  assert.equal((await cli(['check', site.url], trusted)).code, 0);
});

test('--ci and --min-score', async () => {
  delete site.routes['/'].headers['permissions-policy'];
  assert.equal((await check(['--ci'])).code, 0);
  assert.equal((await check(['--min-score', '90'])).code, 0);
  const low = await check(['--min-score=100']);
  assert.equal(low.code, 1);
  assert.match(low.stderr, /below the minimum of 100/);
  delete site.routes['/'].headers['strict-transport-security'];
  assert.equal((await check(['--ci'])).code, 1);
  assert.equal((await check(['--ci', '--fail-on', 'none'])).code, 0);
});

test('broken links: found on deeper pages, retried, private and external links left alone', async () => {
  const asked = [];
  site.onRequest = (url) => asked.push(url);
  site.routes['/'].body += '<a href="/login-only">x</a><a href="/logout">x</a><a href="https://other.invalid/">x</a><a href="/file.zip">x</a><a href="/hidden">x</a><a href="mailto:a@b.c">x</a><!-- <a href="/comment">x</a> -->';
  site.routes['/login-only'] = { status: 403 };
  site.routes['/about'].body += '<a href="/gone?a=1&amp;b=2#part">x</a><a href="/flaky">x</a>';
  site.routes['/robots.txt'].body = 'User-agent: *\nDisallow: /hidden\nSitemap: /sitemap.xml';
  let tries = 0;
  Object.defineProperty(site.routes, '/flaky', { get: () => ({ status: tries++ ? 200 : 500 }) });
  const { byId, code } = await check(['--ci']);
  site.onRequest = null;
  assert.equal(code, 1);
  assert.equal(byId.links.status, 'fail');
  assert.deepEqual(byId.links.data.broken, [
    { url: `https://localhost:${site.httpsPort}/gone?a=1&b=2`, status: 404, from: `https://localhost:${site.httpsPort}/about` },
  ]);
  assert.equal(byId.links.data.unclear, 1);
  for (const url of ['/logout', '/file.zip', '/hidden', '/comment']) assert.ok(!asked.includes(url), url);
});

test('the page limit holds', async () => {
  site.routes['/'].body += Array.from({ length: 60 }, (_, i) => `<a href="/p${i}">x</a>`).join('');
  for (let i = 0; i < 60; i++) site.routes[`/p${i}`] = { body: '<html></html>' };
  assert.equal((await check(['--pages', '7'])).byId.links.data.pagesChecked, 7);
  assert.equal((await check()).byId.links.data.pagesChecked, 25);
  assert.equal((await check(['--pages', '1'])).byId.links, undefined);
});
