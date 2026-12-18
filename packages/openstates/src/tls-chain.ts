import { X509Certificate } from 'node:crypto';
import http from 'node:http';
import https from 'node:https';
import tls from 'node:tls';

/**
 * Several legislatures' sites (Illinois, Ohio, Michigan, Connecticut…) send their certificate without the intermediate
 * that links it to a trusted root. Browsers fetch the missing intermediate from the address in the certificate
 * (Authority Information Access); Node does not, so its fetch fails. This does what browsers do: the intermediates it
 * downloads are only extra links, and the connection is still verified against Node's own trusted roots.
 */

const CHAIN_ERRORS = new Set(['UNABLE_TO_VERIFY_LEAF_SIGNATURE', 'UNABLE_TO_GET_ISSUER_CERT', 'UNABLE_TO_GET_ISSUER_CERT_LOCALLY']);
const MAX_CERT_BYTES = 64 * 1024;
const MAX_CHAIN_DEPTH = 3;

/** True when a fetch failed because the server's certificate chain is incomplete. */
export function isIncompleteChain(err: unknown): boolean {
  const code = (err as { cause?: { code?: unknown } } | null)?.cause?.code;
  return typeof code === 'string' && CHAIN_ERRORS.has(code);
}

let roots: X509Certificate[] | undefined;
const trustedRoots = () => (roots ??= tls.rootCertificates.map((pem) => new X509Certificate(pem)));

function issuerUrl(cert: X509Certificate): string | null {
  const match = /CA Issuers - URI:(https?:\/\/\S+)/.exec(cert.infoAccess ?? '');
  return match ? match[1]! : null;
}

/** The server's own certificate, read without verifying it (only to learn where its issuer can be downloaded). */
function peerCertificate(host: string, port: number, timeoutMs: number): Promise<X509Certificate> {
  return new Promise((resolve, reject) => {
    const socket = tls.connect({ host, port, servername: host, rejectUnauthorized: false, timeout: timeoutMs }, () => {
      const raw = socket.getPeerCertificate().raw;
      socket.end();
      if (!raw) return reject(new Error('server sent no certificate'));
      resolve(new X509Certificate(raw));
    });
    socket.on('timeout', () => socket.destroy(new Error('TLS handshake timed out')));
    socket.on('error', reject);
  });
}

async function downloadCertificate(url: string, timeoutMs: number): Promise<X509Certificate> {
  const res = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
  if (!res.ok) throw new Error(`issuer certificate HTTP ${res.status}`);
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length > MAX_CERT_BYTES) throw new Error('issuer certificate too large');
  return new X509Certificate(buf);
}

/** The intermediates (PEM) missing between a host's certificate and a trusted root. */
export async function missingIntermediates(host: string, port = 443, timeoutMs = 10_000): Promise<string[]> {
  let cert = await peerCertificate(host, port, timeoutMs);
  const chain: string[] = [];
  for (let depth = 0; depth < MAX_CHAIN_DEPTH; depth++) {
    if (trustedRoots().some((root) => cert.checkIssued(root) && cert.verify(root.publicKey))) return chain;
    const url = issuerUrl(cert);
    if (!url) break;
    const issuer = await downloadCertificate(url, timeoutMs);
    if (!cert.checkIssued(issuer) || !cert.verify(issuer.publicKey)) throw new Error('downloaded issuer did not sign the certificate');
    chain.push(issuer.toString());
    cert = issuer;
  }
  if (trustedRoots().some((root) => cert.checkIssued(root) && cert.verify(root.publicKey))) return chain;
  throw new Error('could not complete the certificate chain');
}

export type GetOptions = { headers: Record<string, string>; timeoutMs: number; maxBytes: number; extraCa: string[] };

/** GET over https with extra intermediates, following up to 5 redirects. Resolves to the body of a 2xx response. */
export function getWithIntermediates(url: string, opts: GetOptions, redirects = 5): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const target = new URL(url);
    const client = target.protocol === 'http:' ? http : https;
    const req = client.get(
      target,
      {
        headers: opts.headers,
        timeout: opts.timeoutMs,
        ...(client === https ? { ca: [...tls.rootCertificates, ...opts.extraCa] } : {}),
      },
      (res) => {
        const status = res.statusCode ?? 0;
        if (status >= 300 && status < 400 && res.headers.location) {
          res.resume();
          if (redirects <= 0) return reject(new Error('too many redirects'));
          return resolve(getWithIntermediates(new URL(res.headers.location, target).href, opts, redirects - 1));
        }
        if (status < 200 || status >= 300) {
          res.resume();
          return reject(new Error(`HTTP ${status}`));
        }
        const declared = Number(res.headers['content-length'] ?? 0);
        if (declared > opts.maxBytes) {
          res.destroy();
          return reject(new Error(`too large (${declared} bytes)`));
        }
        const parts: Buffer[] = [];
        let size = 0;
        res.on('data', (chunk: Buffer) => {
          size += chunk.length;
          if (size > opts.maxBytes) res.destroy(new Error(`too large (${size} bytes)`));
          else parts.push(chunk);
        });
        res.on('end', () => resolve(Buffer.concat(parts)));
        res.on('error', reject);
      },
    );
    req.on('timeout', () => req.destroy(new Error('timed out')));
    req.on('error', reject);
  });
}
