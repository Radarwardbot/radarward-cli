import http from 'node:http';
import https from 'node:https';
import { execFile, execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const root = fileURLToPath(new URL('..', import.meta.url));

/** Creates a throwaway self-signed certificate for localhost, so no key is stored in the repository. */
export function createCertificate() {
  const dir = mkdtempSync(join(tmpdir(), 'radarward-cli-'));
  const key = join(dir, 'key.pem');
  const cert = join(dir, 'cert.pem');
  const gitOpenssl = 'C:\\Program Files\\Git\\usr\\bin\\openssl.exe';
  const args = ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '365', '-subj', '/CN=localhost',
    '-addext', 'subjectAltName=DNS:localhost', '-keyout', key, '-out', cert];
  try {
    execFileSync('openssl', args, { stdio: 'pipe' });
  } catch (err) {
    if (!existsSync(gitOpenssl)) throw err;
    execFileSync(gitOpenssl, args, { stdio: 'pipe' });
  }
  return { key: readFileSync(key), cert: readFileSync(cert), certPath: cert };
}

const listen = (server) =>
  new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server.address().port)));

/**
 * Starts an HTTPS site and a plain HTTP server that redirects to it.
 * `routes` maps paths to { status, headers, body } and can be changed between tests.
 */
export async function startSite(certificate) {
  const site = { routes: {}, httpRedirects: true };
  const answer = (req, res) => {
    site.onRequest?.(req.url);
    const route = site.routes[req.url];
    res.writeHead(route?.status ?? (route ? 200 : 404), { 'content-type': 'text/html', ...route?.headers });
    res.end(route?.body ?? '');
  };
  const secure = https.createServer(certificate, answer);
  const plain = http.createServer((req, res) => {
    if (!site.httpRedirects) return answer(req, res);
    res.writeHead(301, { location: `https://localhost:${site.httpsPort}${req.url}` });
    res.end();
  });
  site.httpsPort = await listen(secure);
  site.httpPort = await listen(plain);
  site.url = `http://localhost:${site.httpPort}`;
  site.close = () => {
    secure.close();
    plain.close();
  };
  return site;
}

export const goodRoutes = () => ({
  '/': {
    headers: {
      'strict-transport-security': 'max-age=31536000; includeSubDomains',
      'content-security-policy': "default-src 'self'; frame-ancestors 'none'",
      'x-content-type-options': 'nosniff',
      'referrer-policy': 'strict-origin-when-cross-origin',
      'permissions-policy': 'camera=()',
    },
    body: `<!doctype html><html><head><title>A good page title</title>
<meta name="description" content="A description that is long enough to be useful in the search results.">
<link rel="canonical" href="/"></head><body><h1>Welcome</h1><a href="/about">About</a></body></html>`,
  },
  '/about': { body: '<!doctype html><title>About</title><a href="/">Home</a>' },
  '/robots.txt': { headers: { 'content-type': 'text/plain' }, body: 'User-agent: *\nDisallow: /admin\nSitemap: /sitemap.xml' },
  '/sitemap.xml': { headers: { 'content-type': 'application/xml' }, body: '<?xml version="1.0"?><urlset></urlset>' },
  '/llms.txt': { headers: { 'content-type': 'text/plain' }, body: '# Site' },
});

/** Runs a script of this package in a new process. */
export function run(script, args = [], env = {}) {
  const { NO_COLOR, FORCE_COLOR, GITHUB_ACTIONS, ...clean } = process.env;
  return new Promise((resolve) => {
    execFile(process.execPath, [join(root, script), ...args], { env: { ...clean, ...env } }, (err, stdout, stderr) => {
      resolve({ code: err ? err.code : 0, stdout, stderr });
    });
  });
}
export const cli = (args, env) => run('bin/radarward.js', args, env);
