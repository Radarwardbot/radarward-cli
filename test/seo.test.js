import test from 'node:test';
import assert from 'node:assert/strict';
import { checkCanonical, checkDescription, checkHeading, checkTitle } from '../src/seo.js';
import { internalLinks } from '../src/links.js';
import { elements } from '../src/html.js';

const page = (body, { url = 'https://example.com/a', link = [] } = {}) => ({
  url: new URL(url), body, headers: {}, rawValues: (name) => (name === 'link' ? link : []),
});

test('title', () => {
  const of = (body) => checkTitle(page(body));
  assert.equal(of('<title>Tea &amp; coffee from Rize</title>').data.text, 'Tea & coffee from Rize');
  assert.equal(of('<title lang="en">\n A good page\n title </title>').status, 'pass');
  assert.equal(of('<title></title>').status, 'fail');
  assert.equal(of('<svg><title>Icon of a cup</title></svg>').status, 'fail');
  assert.equal(of('<title>Home</title>').status, 'warn');
  assert.equal(of(`<title>${'x'.repeat(71)}</title>`).status, 'warn');
});

test('meta description', () => {
  const of = (text) => checkDescription(page(`<meta name="Description" content="${text}">`)).status;
  assert.equal(of('x'.repeat(120)), 'pass');
  assert.equal(of('x'.repeat(20)), 'warn');
  assert.equal(of('x'.repeat(171)), 'warn');
  assert.equal(of(' '), 'warn');
});

test('canonical', () => {
  const of = (href, extra) => checkCanonical(page(href === null ? '' : `<link rel="canonical" href="${href}">`, extra)).msg[0];
  assert.equal(of('https://example.com/a'), 'canonical.ok');
  assert.equal(of('/a#top'), 'canonical.ok');
  assert.equal(of('https://example.com/b'), 'canonical.other');
  assert.equal(of(''), 'canonical.invalid');
  assert.equal(of('https://'), 'canonical.invalid');
  assert.equal(of(null), 'canonical.missing');
  assert.equal(of(null, { link: ['</style.css>; rel=preload, <https://example.com/a>; rel="canonical"'] }), 'canonical.ok');
  assert.equal(of('/a', { link: ['<https://example.com/b>; rel="canonical"'] }), 'canonical.many');
});

test('h1', () => {
  const of = (body) => checkHeading(page(body)).msg[0];
  assert.equal(of('<h1 class="x">Hello <b>there</b></h1>'), 'h1.ok');
  assert.equal(of('<h1><img src="a.png" alt="Logo of a shop"></h1>'), 'h1.ok');
  assert.equal(of('<h1> </h1>'), 'h1.empty');
  assert.equal(of('<h1>A</h1><h1>B</h1>'), 'h1.many');
  assert.equal(of('<header>x</header><script>"<h1>no</h1>"</script>'), 'h1.missing');
  assert.equal(elements('<h1>Hello <b>there</b></h1>', 'h1')[0].text, 'Hello there');
});

test('internal links', () => {
  const body = `<base href="/docs/"><a href="start">x</a><a href="//www.example.com/b">x</a><a href="https://blog.example.com/">x</a>
    <a href="javascript:void(0)">x</a><a>x</a><a href="/cart?add-to-cart=5">x</a><a href="/logout">x</a><a href="/catalogout">x</a><a href="http://[bad">x</a><area href="/no">`;
  assert.deepEqual(internalLinks(page(body)), [
    'https://example.com/docs/start', 'https://www.example.com/b', 'https://example.com/catalogout',
  ]);
});

test('hostile HTML stays fast', () => {
  const started = Date.now();
  for (const body of ['<h1 '.repeat(50000), '<a href="'.repeat(50000), '<h1>'.repeat(20000), '<!--'.repeat(50000), '<script>'.repeat(20000)]) {
    checkHeading(page(body));
    internalLinks(page(body));
  }
  assert.ok(Date.now() - started < 5000, `${Date.now() - started} ms`);
});

test('letters that grow when lowercased do not shift positions', () => {
  const body = `<title>${'İ'.repeat(40)}</title><SCRIPT>"<h1>no</h1>"</SCRIPT><H1>Yes</H1>`;
  assert.equal(checkHeading(page(body)).data.headings[0], 'Yes');
});
