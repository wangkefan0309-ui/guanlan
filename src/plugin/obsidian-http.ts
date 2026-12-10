import http from 'node:http';
import https from 'node:https';
import { lookup as dnsLookup } from 'node:dns/promises';
import net from 'node:net';
import zlib from 'node:zlib';
import { HttpsProxyAgent } from 'https-proxy-agent';
import type { ChatPostTransport } from '../core/reader-chat';
import { apiBase } from '../core/settings';
import {
  assertSafeUrl,
  DirectFetchError,
  githubApiOrigin,
  githubTokenPattern,
  isFakeIpTunAddress,
  isLoopbackIp,
  isPublicIp,
  type DirectFetchRequest,
  type DirectFetchResponse,
  type HttpTransport,
} from '../core/direct-fetch';

const BLOCKED_REQUEST_HEADERS = new Set([
  'authorization',
  'proxy-authorization',
  'cookie',
  'x-api-key',
  'x-goog-api-key',
  'api-key',
  'x-auth-token',
]);

function sanitizeHeaders(url: URL, headers?: Record<string, string>): Record<string, string> {
  const clean: Record<string, string> = {
    'User-Agent': 'Tidepool/1.0 (+https://github.com/wangkefan0309-ui/guanlan)',
    'Accept-Encoding': 'gzip, deflate, br',
  };
  if (!headers) return clean;
  for (const [rawKey, rawValue] of Object.entries(headers)) {
    const key = rawKey.trim();
    const name = key.toLowerCase();
    if (name === 'authorization' && url.origin === githubApiOrigin && rawValue.startsWith('Bearer ')
      && githubTokenPattern.test(rawValue.slice(7))) {
      clean.Authorization = rawValue;
      continue;
    }
    if (!key || BLOCKED_REQUEST_HEADERS.has(name)) continue;
    clean[key] = rawValue;
  }
  return clean;
}

function normalizeHeaders(raw: http.IncomingHttpHeaders): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(raw)) {
    if (value === undefined) continue;
    out[key.toLowerCase()] = Array.isArray(value) ? value.join(', ') : value;
  }
  return out;
}

function isLoopbackHostname(hostname: string): boolean {
  const clean = hostname.toLowerCase().replace(/\.$/, '');
  return clean === 'localhost' || clean === '127.0.0.1' || clean === '[::1]' || clean === '::1';
}

type PinnedAddress = { address: string; family: 4 | 6 };

async function resolvePinnedAddresses(url: URL, allowLocalhost: boolean): Promise<PinnedAddress[]> {
  const host = url.hostname.replace(/^\[|\]$/g, '');
  const ipVersion = net.isIP(host);
  if (ipVersion === 4 || ipVersion === 6) {
    const allowed = allowLocalhost && isLoopbackHostname(url.hostname) ? isLoopbackIp(host) : isPublicIp(host);
    if (!allowed) throw new DirectFetchError('unsafe_url', url.href);
    return [{ address: host, family: ipVersion }];
  }

  let records: Array<{ address: string; family: number }>;
  try {
    records = await dnsLookup(host, { all: true, verbatim: true });
  } catch {
    throw new DirectFetchError('network', url.href);
  }
  if (!records.length) throw new DirectFetchError('network', url.href);

  const allowLoopback = allowLocalhost && isLoopbackHostname(url.hostname);
  const verified: PinnedAddress[] = [];
  for (const record of records) {
    // Public hostnames resolved by desktop Fake-IP TUN proxies map to RFC 2544 (198.18.0.0/15).
    // Literal IP URLs in 198.18.0.0/15 are already rejected upstream by assertSafeUrl / net.isIP branch.
    const ok = allowLoopback
      ? isLoopbackIp(record.address)
      : (isPublicIp(record.address) || isFakeIpTunAddress(record.address));
    if (!ok) {
      throw new DirectFetchError('unsafe_url', url.href, '目标域名解析到了受限或内网地址，已阻止访问。');
    }
    verified.push({ address: record.address, family: record.family === 6 ? 6 : 4 });
  }
  return verified;
}

async function resolvePinnedBeforeDeadline(url: URL, allowLocalhost: boolean, timeoutMs: number): Promise<PinnedAddress[]> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      resolvePinnedAddresses(url, allowLocalhost),
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(new DirectFetchError('timeout', url.href)), timeoutMs);
      }),
    ]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

function matchesNoProxy(hostname: string): boolean {
  const raw = process.env.NO_PROXY || process.env.no_proxy || '';
  if (!raw.trim()) return false;
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
  for (const token of raw.split(',')) {
    const entry = token.trim().toLowerCase().split(':')[0] ?? '';
    if (!entry) continue;
    if (entry === '*') return true;
    const bare = entry.startsWith('.') ? entry.slice(1) : entry;
    if (host === bare || host.endsWith(`.${bare}`)) return true;
  }
  return false;
}

function makePinnedLookup(pinned: readonly PinnedAddress[]): https.RequestOptions['lookup'] {
  return ((_host: string, opts: unknown, cb: (...args: unknown[]) => void) => {
    const all = typeof opts === 'object' && opts !== null && Boolean((opts as { all?: boolean }).all);
    if (all) cb(null, pinned.map(p => ({ address: p.address, family: p.family })));
    else cb(null, pinned[0]!.address, pinned[0]!.family);
  }) as https.RequestOptions['lookup'];
}

function resolveProxyUrl(target: URL): string | undefined {
  if (isLoopbackHostname(target.hostname) || matchesNoProxy(target.hostname)) return undefined;
  const env = process.env;
  const raw = target.protocol === 'https:'
    ? (env.HTTPS_PROXY || env.https_proxy || env.ALL_PROXY || env.all_proxy)
    : (env.HTTP_PROXY || env.http_proxy || env.ALL_PROXY || env.all_proxy);
  const trimmed = raw?.trim();
  if (!trimmed) return undefined;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') return parsed.href;
  } catch {
    // Ignore malformed environment proxy
  }
  return undefined;
}

/**
 * Hardened desktop single-hop HTTP transport for Obsidian (Electron/Node).
 *
 * Enforces every security invariant required by `safeFetch`:
 * 1. Manual redirect handling — never follows 3xx implicitly; returns `status` & `location` to `safeFetch`.
 * 2. Pre-connect DNS resolution + public IP pinning (blocks private/link-local/DNS-rebinding destinations).
 * 3. True streaming byte cap (`maxBytes`) — aborts the underlying socket immediately if exceeded.
 * 4. True timeout cancellation covering DNS + connect + response streaming (`clientReq.destroy()`).
 * 5. Strips ambient credentials and honors explicit `HTTPS_PROXY`/`HTTP_PROXY`/`NO_PROXY` when configured.
 */
export const obsidianHttpTransport: HttpTransport = async (
  req: DirectFetchRequest,
): Promise<DirectFetchResponse> => {
  const startedAt = performance.now();
  const allowLocalhost = Boolean(req.allowLocalhost);
  const url = assertSafeUrl(req.url, allowLocalhost);
  const timeoutMs = Math.max(1_000, Math.min(req.timeoutMs ?? 20_000, 60_000));
  const maxBytes = Math.max(1_024, Math.min(req.maxBytes ?? 5_000_000, 15_000_000));
  const headers = sanitizeHeaders(url, req.headers);

  // Enforce overall deadline including DNS lookup
  const proxyUrl = resolveProxyUrl(url);
  const pinned = proxyUrl ? undefined : await resolvePinnedBeforeDeadline(url, allowLocalhost, timeoutMs);
  const remainingMs = Math.ceil(timeoutMs - (performance.now() - startedAt));
  if (remainingMs <= 0) throw new DirectFetchError('timeout', url.href);

  return new Promise<DirectFetchResponse>((resolve, reject) => {
    let settled = false;
    const proxyAbort = new AbortController();
    let activeSocket: net.Socket | null = null;
    const transportModule = url.protocol === 'https:' ? https : http;
    const agent = proxyUrl
      ? new HttpsProxyAgent(proxyUrl, { signal: proxyAbort.signal } as never)
      : undefined;

    const cleanupProxy = () => {
      try { proxyAbort.abort(); } catch { /* ignore */ }
      try { activeSocket?.destroy(); } catch { /* ignore */ }
      if (agent && 'destroy' in agent && typeof agent.destroy === 'function') {
        try { agent.destroy(); } catch { /* ignore */ }
      }
    };

    const finishError = (err: Error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      cleanupProxy();
      reject(err);
    };
    const finishOk = (resp: DirectFetchResponse) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(resp);
    };

    const options: https.RequestOptions = {
      protocol: url.protocol,
      hostname: url.hostname.replace(/^\[|\]$/g, ''),
      port: url.port || (url.protocol === 'https:' ? 443 : 80),
      path: `${url.pathname}${url.search}`,
      method: req.method ?? 'GET',
      headers,
      agent,
      ...(pinned ? { lookup: makePinnedLookup(pinned) } : {}),
      ...(url.protocol === 'https:' ? { servername: url.hostname.replace(/^\[|\]$/g, '') } : {}),
    };

    const clientReq = transportModule.request(options, res => {
      const status = res.statusCode ?? 0;
      const respHeaders = normalizeHeaders(res.headers);

      // Single-hop: return redirect/304 responses immediately and destroy socket without draining any body
      if ([301, 302, 303, 307, 308].includes(status) || status === 304) {
        res.destroy();
        clientReq.destroy();
        finishOk({ status, url: url.href, headers: respHeaders, text: '', byteLength: 0 });
        return;
      }

      const contentLength = Number(respHeaders['content-length']);
      if (Number.isFinite(contentLength) && contentLength > maxBytes) {
        clientReq.destroy();
        res.destroy();
        finishError(new DirectFetchError('too_large', url.href, undefined, { status }));
        return;
      }

      const encoding = (respHeaders['content-encoding'] || '').toLowerCase().trim();
      let stream: NodeJS.ReadableStream = res;
      if (encoding === 'gzip') {
        const gunzip = zlib.createGunzip();
        res.pipe(gunzip);
        stream = gunzip;
      } else if (encoding === 'deflate') {
        const inflate = zlib.createInflate();
        res.pipe(inflate);
        stream = inflate;
      } else if (encoding === 'br') {
        const brotli = zlib.createBrotliDecompress();
        res.pipe(brotli);
        stream = brotli;
      }

      const chunks: Buffer[] = [];
      let totalBytes = 0;

      stream.on('data', (chunk: Buffer | string) => {
        const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        totalBytes += buf.length;
        if (totalBytes > maxBytes) {
          clientReq.destroy();
          res.destroy();
          if (stream !== res && 'destroy' in stream && typeof stream.destroy === 'function') {
            (stream as zlib.Gunzip).destroy();
          }
          finishError(new DirectFetchError('too_large', url.href, undefined, { status }));
          return;
        }
        chunks.push(buf);
      });

      stream.on('end', () => {
        const bodyBuf = Buffer.concat(chunks, totalBytes);
        const text = bodyBuf.toString('utf8');
        finishOk({ status, url: url.href, headers: respHeaders, text, byteLength: totalBytes });
      });

      stream.on('error', () => {
        finishError(new DirectFetchError('network', url.href, undefined, { status }));
      });
    });

    const timer = setTimeout(() => {
      clientReq.destroy();
      finishError(new DirectFetchError('timeout', url.href));
    }, remainingMs);

    clientReq.on('socket', sock => { activeSocket = sock; });
    clientReq.on('error', () => {
      finishError(new DirectFetchError('network', url.href));
    });

    clientReq.end();
  });
};

/**
 * Single-hop, no-redirect HTTPS/loopback POST transport for AI assistant calls.
 * Never follows redirects so the user's API key cannot be forwarded to another origin,
 * enforces a strict 2 MB response cap, and aborts the underlying socket on timeout.
 */
export const obsidianChatPostTransport: ChatPostTransport = async req => {
  if (/[?#]/.test(req.url)) throw new DirectFetchError('unsafe_url', req.url);
  apiBase(req.url);
  const url = new URL(req.url);
  const timeoutMs = Math.max(1, Math.min(req.timeoutMs || 45_000, 120_000));
  const maxBytes = 2_000_000;
  const startedAt = performance.now();

  // Pin loopback addresses and preserve IPv6/IPv4 fallback across ::1 and 127.0.0.1.
  const pinnedLoopback = isLoopbackHostname(url.hostname)
    ? await resolvePinnedBeforeDeadline(url, true, timeoutMs) : undefined;

  const remainingMs = Math.ceil(timeoutMs - (performance.now() - startedAt));
  if (remainingMs <= 0) throw new DirectFetchError('timeout', url.href);
  const proxyUrl = resolveProxyUrl(url);
  const proxyAbort = new AbortController();
  const agent = proxyUrl
    ? new HttpsProxyAgent(proxyUrl, { timeout: remainingMs, signal: proxyAbort.signal } as never)
    : undefined;
  const transportModule = url.protocol === 'https:' ? https : http;
  const bodyBuf = Buffer.from(req.body, 'utf8');

  return new Promise<{ status: number; text: string }>((resolve, reject) => {
    let settled = false;
    let activeSocket: net.Socket | null = null;
    let activeRes: http.IncomingMessage | null = null;
    let activeStream: NodeJS.ReadableStream | null = null;

    const cleanup = () => {
      try { proxyAbort.abort(); } catch { /* ignore */ }
      try { clientReq.destroy(); } catch { /* ignore */ }
      try { activeSocket?.destroy(); } catch { /* ignore */ }
      try { activeRes?.destroy(); } catch { /* ignore */ }
      if (activeStream && activeStream !== activeRes && 'destroy' in activeStream && typeof activeStream.destroy === 'function') {
        try { (activeStream as zlib.Gunzip).destroy(); } catch { /* ignore */ }
      }
      if (agent && 'destroy' in agent && typeof agent.destroy === 'function') {
        try { agent.destroy(); } catch { /* ignore */ }
      }
    };

    const fail = (err: Error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      cleanup();
      reject(err);
    };
    const ok = (res: { status: number; text: string }) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(res);
    };

    const requestOptions: https.RequestOptions = {
      protocol: url.protocol,
      hostname: url.hostname.replace(/^\[|\]$/g, ''),
      port: url.port || (url.protocol === 'https:' ? 443 : 80),
      path: url.pathname,
      method: 'POST',
      headers: {
        ...req.headers,
        'Content-Length': String(bodyBuf.length),
        'Accept-Encoding': 'gzip, deflate, br',
      },
      agent,
      ...(url.protocol === 'https:' ? { servername: url.hostname.replace(/^\[|\]$/g, '') } : {}),
      ...(pinnedLoopback ? { lookup: makePinnedLookup(pinnedLoopback) } : {}),
    };

    const clientReq = transportModule.request(requestOptions, res => {
      activeRes = res;
      const status = res.statusCode ?? 0;
      if (status >= 300 && status < 400) {
        fail(new DirectFetchError('unsafe_url', url.href, '模型接口返回了重定向，请填写实际接口地址。', { status }));
        return;
      }
      if (Number(res.headers['content-length']) > maxBytes) {
        fail(new DirectFetchError('too_large', url.href, undefined, { status }));
        return;
      }
      const encoding = String(res.headers['content-encoding'] || '').toLowerCase().trim();
      let stream: NodeJS.ReadableStream = res;
      if (encoding === 'gzip') {
        const g = zlib.createGunzip();
        res.pipe(g);
        stream = g;
      } else if (encoding === 'deflate') {
        const i = zlib.createInflate();
        res.pipe(i);
        stream = i;
      } else if (encoding === 'br') {
        const b = zlib.createBrotliDecompress();
        res.pipe(b);
        stream = b;
      }
      activeStream = stream;
      const chunks: Buffer[] = [];
      let total = 0;
      stream.on('data', (chunk: Buffer | string) => {
        const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        total += buf.length;
        if (total > maxBytes) {
          fail(new DirectFetchError('too_large', url.href, undefined, { status }));
          return;
        }
        chunks.push(buf);
      });
      stream.on('end', () => ok({ status, text: Buffer.concat(chunks, total).toString('utf8') }));
      stream.on('error', () => fail(new Error('伴读模型响应读取失败。')));
    });

    const timer = setTimeout(() => {
      const err = new Error('伴读请求超时');
      err.name = 'AbortError';
      fail(err);
    }, remainingMs);

    clientReq.on('socket', sock => { activeSocket = sock; });
    clientReq.on('error', err => fail(err));
    clientReq.write(bodyBuf);
    clientReq.end();
  });
};
