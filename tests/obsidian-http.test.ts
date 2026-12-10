import http from 'node:http';
import net from 'node:net';
import { lookup } from 'node:dns/promises';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { DirectFetchError, isFakeIpTunAddress, isPublicIp, safeFetch } from '../src/core/direct-fetch';
import { obsidianChatPostTransport, obsidianHttpTransport } from '../src/plugin/obsidian-http';

vi.mock('node:dns/promises', async importOriginal => {
  const dns = await importOriginal<typeof import('node:dns/promises')>();
  return { ...dns, lookup: vi.fn(dns.lookup) };
});

describe('obsidianHttpTransport security & streaming guardrails', () => {
  let server: http.Server;
  let baseUrl = '';
  let secondHopHits = 0;
  let streamAborted = false;

  beforeAll(async () => {
    server = http.createServer((req, res) => {
      if (req.url === '/ok') {
        res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('hello safe world');
        return;
      }
      if (req.url === '/redirect-private') {
        res.writeHead(302, { Location: 'http://169.254.169.254/latest/meta-data/' });
        res.end();
        return;
      }
      if (req.url === '/redirect-hop2') {
        secondHopHits++;
        res.writeHead(200, { 'Content-Type': 'text/plain' });
        res.end('should not be followed implicitly');
        return;
      }
      if (req.url === '/model-redirect') {
        res.writeHead(307, { Location: '/redirect-hop2' });
        res.end();
        return;
      }
      if (req.url === '/redirect-same-origin') {
        res.writeHead(302, { Location: '/ok' });
        res.end();
        return;
      }
      if (req.url === '/huge-stream') {
        res.writeHead(200, { 'Content-Type': 'text/plain' });
        let sent = 0;
        const interval = setInterval(() => {
          if (res.destroyed || req.destroyed) {
            streamAborted = true;
            clearInterval(interval);
            return;
          }
          res.write('x'.repeat(16_384));
          sent += 16_384;
          if (sent > 200_000) {
            clearInterval(interval);
            res.end();
          }
        }, 5);
        req.on('close', () => {
          streamAborted = true;
          clearInterval(interval);
        });
        return;
      }
      if (req.url === '/slow') {
        res.writeHead(200, { 'Content-Type': 'text/plain' });
        res.write('partial');
        // Intentionally never ends before timeout
        return;
      }
      res.writeHead(404);
      res.end('not found');
    });
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address() as { port: number };
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  afterAll(async () => {
    await new Promise<void>(resolve => server.close(() => resolve()));
  });

  it('rejects private IPv4 and IPv4-mapped IPv6 addresses', () => {
    expect(isPublicIp('127.0.0.1')).toBe(false);
    expect(isPublicIp('169.254.169.254')).toBe(false);
    expect(isPublicIp('10.0.0.1')).toBe(false);
    expect(isPublicIp('192.168.1.1')).toBe(false);
    expect(isPublicIp('::1')).toBe(false);
    expect(isPublicIp('::ffff:127.0.0.1')).toBe(false);
    expect(isPublicIp('::ffff:7f00:1')).toBe(false);
    expect(isPublicIp('93.184.216.34')).toBe(true);
    expect(isPublicIp('2606:2800:220:1:248:1893:25c8:1946')).toBe(true);
    expect(isPublicIp('198.18.0.179')).toBe(false);
    expect(isFakeIpTunAddress('198.18.0.179')).toBe(true);
    expect(isFakeIpTunAddress('127.0.0.1')).toBe(false);
    expect(isFakeIpTunAddress('192.168.1.1')).toBe(false);
  });

  it('does not implicitly follow redirects and blocks redirects to private destinations via safeFetch', async () => {
    // Direct transport returns 302 untouched
    const raw = await obsidianHttpTransport({ url: `${baseUrl}/redirect-private`, allowLocalhost: true });
    expect(raw.status).toBe(302);
    expect(raw.headers.location).toBe('http://169.254.169.254/latest/meta-data/');

    // safeFetch validates each hop and rejects redirect to private IP
    await expect(
      safeFetch(`${baseUrl}/redirect-private`, obsidianHttpTransport, { allowLocalhost: true }),
    ).rejects.toMatchObject({ code: 'unsafe_url' });

    // Same-origin loopback redirect succeeds hop-by-hop when allowLocalhost is true
    const ok = await safeFetch(`${baseUrl}/redirect-same-origin`, obsidianHttpTransport, { allowLocalhost: true });
    expect(ok.status).toBe(200);
    expect(ok.text).toBe('hello safe world');
    expect(secondHopHits).toBe(0);
  });

  it('blocks loopback when allowLocalhost is false', async () => {
    await expect(
      obsidianHttpTransport({ url: `${baseUrl}/ok`, allowLocalhost: false }),
    ).rejects.toBeInstanceOf(DirectFetchError);
  });

  it('aborts streaming downloads immediately once maxBytes is exceeded', async () => {
    streamAborted = false;
    await expect(
      safeFetch(`${baseUrl}/huge-stream`, obsidianHttpTransport, { allowLocalhost: true, maxBytes: 10_000 }),
    ).rejects.toMatchObject({ code: 'too_large' });
    await new Promise(r => setTimeout(r, 30));
    expect(streamAborted).toBe(true);
  });

  it('aborts stalled responses when timeoutMs elapses', async () => {
    await expect(
      safeFetch(`${baseUrl}/slow`, obsidianHttpTransport, { allowLocalhost: true, timeoutMs: 1_100 }),
    ).rejects.toMatchObject({ code: 'timeout' });
  });

  it('supports http://localhost chat POST with pinned lookup on Node v24 (P1-1)', async () => {
    const addr = server.address() as { port: number };
    const res = await obsidianChatPostTransport({
      url: `http://localhost:${addr.port}/ok`,
      headers: { 'Content-Type': 'application/json' },
      body: '{"ping":true}',
      timeoutMs: 3_000,
    });
    expect(res.status).toBe(200);
    expect(res.text).toBe('hello safe world');
  });

  it('refuses to forward model credentials across POST redirects or use query credentials', async () => {
    const request = { headers: { 'x-goog-api-key': 'synthetic-test-key' }, body: '{}', timeoutMs: 3_000 };
    await expect(obsidianChatPostTransport({ ...request, url: `${baseUrl}/model-redirect` })).rejects.toMatchObject({ code: 'unsafe_url', status: 307 });
    expect(secondHopHits).toBe(0);
    await expect(obsidianChatPostTransport({ ...request, url: `${baseUrl}/ok?key=synthetic-test-key` })).rejects.toThrow();
    await expect(obsidianChatPostTransport({ ...request, url: 'http://models.example.org/v1/messages' })).rejects.toThrow();
  });

  it('rejects all plaintext localhost addresses when any DNS answer is outside loopback', async () => {
    const lookupAll: (hostname: string, options: { all: true; verbatim: true }) => Promise<{ address: string; family: number }[]> = lookup;
    vi.mocked(lookupAll).mockResolvedValueOnce([
      { address: '127.0.0.1', family: 4 }, { address: '192.0.2.10', family: 4 },
    ]);
    const addr = server.address() as { port: number };
    await expect(obsidianChatPostTransport({
      url: `http://localhost:${addr.port}/ok`, headers: { 'x-api-key': 'synthetic-test-key' }, body: '{}', timeoutMs: 3_000,
    })).rejects.toMatchObject({ code: 'unsafe_url' });
  });

  it('closes hanging HTTPS proxy CONNECT sockets cleanly when chat POST times out (P1-1)', async () => {
    let proxySocketClosed = false;
    const proxyServer = net.createServer(sock => {
      sock.on('close', () => {
        proxySocketClosed = true;
      });
      // Read CONNECT request and intentionally never reply
      sock.on('data', () => {});
    });
    await new Promise<void>(resolve => proxyServer.listen(0, '127.0.0.1', resolve));
    const proxyPort = (proxyServer.address() as { port: number }).port;
    const prevHttpsProxy = process.env.HTTPS_PROXY;
    const prevNoProxy = process.env.NO_PROXY;
    process.env.HTTPS_PROXY = `http://127.0.0.1:${proxyPort}`;
    delete process.env.NO_PROXY;
    try {
      await expect(
        obsidianChatPostTransport({
          url: 'https://api.example.com/v1/chat/completions',
          headers: { 'Content-Type': 'application/json' },
          body: '{}',
          timeoutMs: 1_000,
        }),
      ).rejects.toMatchObject({ name: 'AbortError' });
      await new Promise(r => setTimeout(r, 80));
      expect(proxySocketClosed).toBe(true);
    } finally {
      if (prevHttpsProxy === undefined) delete process.env.HTTPS_PROXY;
      else process.env.HTTPS_PROXY = prevHttpsProxy;
      if (prevNoProxy !== undefined) process.env.NO_PROXY = prevNoProxy;
      await new Promise<void>(resolve => proxyServer.close(() => resolve()));
    }
  });
});
