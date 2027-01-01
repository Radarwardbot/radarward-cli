import net from 'node:net';

export class CheckError extends Error {
  /** @param {string} code stable machine-readable code, also the message key */
  constructor(code, params = {}) {
    super(code);
    this.name = 'CheckError';
    this.code = code;
    this.params = params;
  }
}

const LABEL = /^[a-z0-9_]([a-z0-9_-]{0,61}[a-z0-9_])?$/i;

/** Turns user input ("example.com", "https://example.com/page") into a URL. */
export function parseTarget(input) {
  const raw = String(input ?? '').trim();
  const invalid = () => new CheckError('invalid_domain', { input: raw });
  if (!raw || /\s/.test(raw)) throw invalid();

  const hasScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(raw);
  let url;
  try {
    url = new URL(hasScheme ? raw : `https://${raw}`);
  } catch {
    throw invalid();
  }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw invalid();

  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (!net.isIP(host) && host !== 'localhost') {
    const labels = host.replace(/\.$/, '').split('.');
    if (labels.length < 2 || host.length > 253 || !labels.every((l) => LABEL.test(l))) throw invalid();
  }
  url.hash = '';
  return url;
}

/** Hostname usable with net/tls (no IPv6 brackets). */
export const bareHost = (url) => url.hostname.replace(/^\[|\]$/g, '');
