import test from 'node:test';
import assert from 'node:assert/strict';
import { isAllowed, parseRobots, pathMatches } from '../src/robots.js';
import { checkAiCrawlers, checkRobots, readRobots } from '../src/checks.js';

const allowed = (text, agent, path) => isAllowed(parseRobots(text), agent, path);
const response = (status, body, type = 'text/plain') => ({ status, body, headers: { 'content-type': type } });

test('no rules or an empty Disallow allow everything', () => {
  assert.equal(allowed('', 'GPTBot', '/'), true);
  assert.equal(allowed('User-agent: *\nDisallow:', 'GPTBot', '/'), true);
});

test('a specific group overrides the * group', () => {
  const text = 'User-agent: *\nDisallow: /\n\nUser-agent: GPTBot\nAllow: /';
  assert.equal(allowed(text, 'GPTBot', '/'), true);
  assert.equal(allowed(text, 'CCBot', '/'), false);
  assert.equal(allowed('User-agent: *\nDisallow: /a\n\nUser-agent: GPTBot\nDisallow: /b', 'GPTBot', '/a'), true);
});

test('user-agent names ignore case and version, but are not prefixes', () => {
  assert.equal(allowed('user-AGENT: gptbot/1.2\ndisallow: /', 'GPTBot', '/'), false);
  assert.equal(allowed('User-agent: Applebot\nDisallow: /', 'Applebot-Extended', '/'), true);
  assert.equal(allowed('User-agent: Google\nDisallow: /', 'Googlebot', '/'), true);
});

test('several user-agent lines share rules, also with other lines between them', () => {
  const text = 'User-agent: GPTBot\nCrawl-delay: 5\nUser-agent: CCBot\nDisallow: /';
  assert.equal(allowed(text, 'GPTBot', '/'), false);
  assert.equal(allowed(text, 'CCBot', '/'), false);
  assert.equal(allowed(text, 'ClaudeBot', '/'), true);
});

test('repeated groups for one crawler are merged', () => {
  const text = 'User-agent: GPTBot\nDisallow: /a\nUser-agent: *\nDisallow: /\nUser-agent: GPTBot\nDisallow: /b';
  assert.deepEqual(['/a', '/b', '/c'].map((p) => allowed(text, 'GPTBot', p)), [false, false, true]);
});

test('the longest match wins and Allow wins a tie', () => {
  assert.equal(allowed('User-agent: *\nDisallow: /\nAllow: /public', 'x', '/public/a'), true);
  assert.equal(allowed('User-agent: *\nAllow: /shop\nDisallow: /shop/cart', 'x', '/shop/cart'), false);
  assert.equal(allowed('User-agent: *\nDisallow: /page\nAllow: /page', 'x', '/page'), true);
  assert.equal(allowed('User-agent: *\nAllow: /$\nDisallow: /', 'x', '/'), true);
  assert.equal(allowed('User-agent: *\nAllow: /$\nDisallow: /', 'x', '/en/'), false);
});

test('wildcards * and $', () => {
  const cases = [
    ['/file.pdf', '/*.pdf$', true],
    ['/file.pdf?x', '/*.pdf$', false],
    ['/file.pdf?x', '/*.pdf', true],
    ['/a/b/c', '/a/*/c', true],
    ['/a/c', '/a/*/c', false],
    ['/', '*', true],
    ['/', '/$', true],
    ['/x', '/$', false],
    ['/abab', '/*ab$', true],
    ['/ab', '/ab*ab$', false],
    ['/ab', '/ab*$', true],
    ['/fish', '/fish*', true],
  ];
  for (const [path, pattern, expected] of cases) assert.equal(pathMatches(path, pattern), expected, `${path} ${pattern}`);
});

test('many wildcards stay fast', () => {
  const started = Date.now();
  pathMatches(`/${'a'.repeat(5000)}`, `/${'*a'.repeat(2000)}b`);
  assert.ok(Date.now() - started < 500);
});

test('percent-encoding is normalized', () => {
  assert.equal(allowed('User-agent: *\nDisallow: /übü', 'x', '/%c3%bcb%C3%BC'), false);
});

test('comments, BOM, CR line ends and sitemaps', () => {
  const robots = parseRobots('\uFEFFUser-agent: * # all\r\nDisallow: /x # no\r\nSitemap: https://a.com/s.xml\r\nsitemap: /b.xml');
  assert.equal(isAllowed(robots, 'x', '/x'), false);
  assert.deepEqual(robots.sitemaps, ['https://a.com/s.xml', '/b.xml']);
});

test('robots check levels', () => {
  const status = (text) => checkRobots(readRobots(response(200, text)), '/').status;
  assert.equal(status('User-agent: *\nDisallow: /'), 'fail');
  assert.equal(status('User-agent: Googlebot\nDisallow: /'), 'fail');
  assert.equal(status('User-agent: *\nDisallow: /\nUser-agent: Googlebot\nUser-agent: Bingbot\nAllow: /'), 'warn');
  assert.equal(status('User-agent: *\nDisallow: /admin'), 'pass');
  assert.equal(readRobots(response(404, '')).state, 'missing');
  assert.equal(readRobots(response(200, '<!doctype html><html>', 'text/html')).state, 'html');
  assert.equal(readRobots(response(503, '')).state, 'error');
  assert.equal(readRobots(null).state, 'error');
});

test('AI crawler levels', () => {
  const check = (text) => checkAiCrawlers(readRobots(response(200, text)), '/');
  assert.equal(check('').status, 'pass');
  assert.equal(check('User-agent: *\nDisallow: /').status, 'warn');
  assert.equal(check('User-agent: OAI-SearchBot\nDisallow: /').status, 'warn');
  const training = check('User-agent: CCBot\nUser-agent: GPTBot\nDisallow: /');
  assert.equal(training.status, 'info');
  assert.deepEqual(training.data.crawlers.filter((c) => !c.allowed).map((c) => c.name), ['GPTBot', 'CCBot']);
  for (const name of ['GPTBot', 'OAI-SearchBot', 'ChatGPT-User', 'ClaudeBot', 'PerplexityBot', 'Google-Extended', 'CCBot',
    'Applebot-Extended', 'Bytespider', 'meta-externalagent']) {
    assert.ok(training.data.crawlers.some((c) => c.name === name), name);
  }
});
