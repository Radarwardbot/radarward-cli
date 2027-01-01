import http from 'node:http';
import https from 'node:https';
import zlib from 'node:zlib';
import { USER_AGENT } from './version.js';
import { bareHost } from './target.js';

const REDIRECTS = new Set([301, 302, 303, 307, 308]);
const MAX_REDIRECTS = 10;

function decode(buffer, encoding) {
  // Bodies may be cut off at the size limit, so accept incomplete streams.
  const opts = { finishFlush: zlib.constants.Z_SYNC_FLUSH, maxOutputLength: 8 * 1024 * 1024 };
  try {
    if (/gzip/i.test(encoding) || (buffer[0] === 0x1f && buffer[1] === 0x8b)) return zlib.gunzipSync(buffer, opts);
    if (/deflate/i.test(encoding)) return zlib.inflateSync(buffer, opts);
    if (/\bbr\b/i.test(encoding)) {
      return zlib.brotliDecompressSync(buffer, {
        finishFlush: zlib.constants.BROTLI_OPERATION_FLUSH,
        maxOutputLength: opts.maxOutputLength,
      });
    }
  } catch {
    return Buffer.alloc(0);
  }
  return buffer;
}

/** A single GET request without following redirects. `timeout` covers the whole request. */
export function get(url, { timeout, maxBytes = 2 * 1024 * 1024 }) {
  return new Promise((resolve, reject) => {
    const started = performance.now();
    let settled = false;
    let timer;
    const finish = (fn, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      fn(value);
      req.destroy();
    };

    const req = (url.protocol === 'https:' ? https : http).get(
      {
        protocol: url.protocol,
        hostname: bareHost(url),
        port: url.port || undefined,
        path: url.pathname + url.search,
        agent: false,
        autoSelectFamily: true,
        autoSelectFamilyAttemptTimeout: 1000,
        // The certificate is judged by its own check (src/tls.js). Reading the page
        // anyway lets the other checks still report something useful.
        rejectUnauthorized: false,
        headers: {
          'User-Agent': USER_AGENT,
          Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,text/plain;q=0.8,*/*;q=0.7',
          'Accept-Encoding': 'gzip, deflate, br',
        },
      },
      (res) => {
        const ttfb = Math.round(performance.now() - started);
        const chunks = [];
        let size = 0;
        const done = () => {
          const rawValues = (name) =>
            res.rawHeaders.filter((_, i) => i % 2 === 1 && res.rawHeaders[i - 1].toLowerCase() === name);
          finish(resolve, {
            url,
            status: res.statusCode,
            headers: res.headers,
            rawValues,
            body: decode(Buffer.concat(chunks), res.headers['content-encoding'] ?? '').toString('utf8'),
            ttfb,
          });
        };
        res.on('data', (chunk) => {
          chunks.push(chunk);
          size += chunk.length;
          if (size >= maxBytes) done();
        });
        res.on('end', done);
        res.on('error', (err) => finish(reject, err));
      },
    );
    timer = setTimeout(() => {
      finish(reject, Object.assign(new Error('timeout'), { code: 'ETIMEDOUT' }));
    }, timeout);
    req.on('error', (err) => finish(reject, err));
  });
}

/** GET that follows redirects. The result has `hops`: every URL that was requested. */
export async function getFollow(url, options) {
  const hops = [];
  let current = url;
  for (;;) {
    hops.push(current);
    const res = await get(current, options);
    const location = res.headers.location;
    if (!REDIRECTS.has(res.status) || !location) return { ...res, hops };

    let next;
    try {
      next = new URL(location, current);
    } catch {
      return { ...res, hops };
    }
    if (!['http:', 'https:'].includes(next.protocol)) return { ...res, hops };
    next.hash = '';
    if (hops.length > MAX_REDIRECTS) {
      throw Object.assign(new Error('too many redirects'), { code: 'TOO_MANY_REDIRECTS' });
    }
    current = next;
  }
}

/** Node reports several failed address attempts as an AggregateError. */
export const errorCode = (err) => err?.code ?? err?.errors?.[0]?.code ?? err?.message ?? 'UNKNOWN';
