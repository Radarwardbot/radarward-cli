import net from 'node:net';
import tls from 'node:tls';
import { bareHost } from './target.js';

/** Opens a TLS connection and reports what the certificate looks like. */
export function inspectCertificate(url, { timeout }) {
  const host = bareHost(url);
  return new Promise((resolve, reject) => {
    const socket = tls.connect({
      host,
      port: Number(url.port) || 443,
      servername: net.isIP(host) ? undefined : host,
      rejectUnauthorized: false, // validity is read from `authorizationError` below
      autoSelectFamily: true,
      autoSelectFamilyAttemptTimeout: 1000,
    });
    const timer = setTimeout(() => {
      socket.destroy(Object.assign(new Error('timeout'), { code: 'ETIMEDOUT' }));
    }, timeout);
    socket.once('secureConnect', () => {
      clearTimeout(timer);
      const cert = socket.getPeerCertificate();
      const result = {
        host,
        trustError: socket.authorized ? null : String(socket.authorizationError?.code ?? socket.authorizationError),
        nameMatches: !tls.checkServerIdentity(host, cert),
        validFrom: new Date(cert.valid_from),
        validTo: new Date(cert.valid_to),
        issuer: [cert.issuer?.O ?? cert.issuer?.CN ?? ''].flat()[0],
      };
      socket.destroy();
      resolve(result);
    });
    socket.once('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
  });
}
