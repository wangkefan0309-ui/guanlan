import { expect, it, vi } from 'vitest';
import { assertSafeUrl, DirectFetchError, safeFetch, utf8ByteLength, utf8Encode, type DirectFetchResponse, type HttpTransport } from '../src/core/direct-fetch';

const origin = 'https://example.org/feed';

it('accepts public HTTP(S) and requires explicit opt-in for loopback', () => {
  expect(assertSafeUrl(origin + '#top').href).toBe(origin);
  expect(assertSafeUrl('http://8.8.8.8/feed').hostname).toBe('8.8.8.8');
  expect(assertSafeUrl('http://[2606:4700::1111]/feed').hostname).toBe('[2606:4700::1111]');
  for (const host of ['localhost', '127.0.0.1', '[::1]']) {
    const url = `http://${host}:9000/feeds/a.xml`;
    expect(() => assertSafeUrl(url)).toThrow(DirectFetchError);
    expect(assertSafeUrl(url, true).hostname).toBe(host);
  }
});

it('blocks credentials, unsupported protocols, and private or special-use host addresses', () => {
  for (const address of [
    'file:///note', 'data:text/plain,hello', 'https://user:pass@example.org/feed',
    'http://127.0.0.2/', 'http://10.0.0.5/', 'http://172.21.0.2/', 'http://192.168.0.1/',
    'http://169.254.0.1/', 'http://100.64.0.1/', 'http://[::ffff:127.0.0.1]/',
    'http://[fc00::1]/', 'http://[fe80::1]/', 'http://[ff00::1]/', 'http://[2001:db8::1]/',
    'http://printer/', 'http://router.home.arpa/', 'http://local.example.local./',
  ]) expect(() => assertSafeUrl(address, true)).toThrow(DirectFetchError);
});

it('sanitizes caller headers and resolves redirects without transferring validators to the next URL', async () => {
  const transport = vi.fn<HttpTransport>(async ({ url }): Promise<DirectFetchResponse> => url === origin
    ? { status: 302, url, headers: { Location: 'https://publisher.org/news' }, text: '' }
    : { status: 200, url, headers: { 'Content-Type': 'application/xml' }, text: '<rss/>' });
  const response = await safeFetch(origin, transport, { headers: {
    Authorization: 'private', Cookie: 'private', 'X-API-Key': 'private', Host: 'unrelated.org',
    'Proxy-Authorization': 'private', Accept: 'application/xml', 'If-None-Match': '"v1"',
    'If-Modified-Since': 'bad\nheader',
  } });
  expect(transport.mock.calls.map(([request]) => request.headers)).toEqual([
    { accept: 'application/xml', 'if-none-match': '"v1"' },
    { accept: 'application/xml' },
  ]);
  expect(response).toMatchObject({ url: 'https://publisher.org/news', headers: { 'content-type': 'application/xml' }, byteLength: 6 });
});

it('rejects unsafe redirects before dispatch and detects an observed implicit redirect', async () => {
  const privateHop = vi.fn<HttpTransport>(async ({ url }) => ({ status: 302, url, headers: { location: 'http://127.0.0.1/feed' }, text: '' }));
  await expect(safeFetch(origin, privateHop, { allowLocalhost: true })).rejects.toMatchObject({ code: 'unsafe_url' });
  expect(privateHop).toHaveBeenCalledTimes(1);
  await expect(safeFetch(origin, async () => ({ status: 200, url: 'https://another.org/', headers: {}, text: 'text' })))
    .rejects.toMatchObject({ code: 'unsafe_url' });
});

it('limits relative redirects and detects repeated URLs', async () => {
  const transport = vi.fn<HttpTransport>(async ({ url }) => ({
    status: 307, url, headers: { location: url.endsWith('/feed') ? '/next' : '/feed' }, text: '',
  }));
  await expect(safeFetch(origin, transport)).rejects.toMatchObject({ code: 'unsafe_url', status: 307 });
  expect(transport.mock.calls.map(([request]) => request.url)).toEqual([origin, 'https://example.org/next']);
  await expect(safeFetch(origin, transport, { maxRedirects: 0 })).rejects.toMatchObject({ code: 'unsafe_url', status: 307 });
});

it('checks advertised, transport-reported, and decoded UTF-8 body sizes', async () => {
  for (const body of [
    { text: 'short', headers: { 'Content-Length': '100' } },
    { text: 'short', byteLength: 100, headers: {} },
    { text: '中文内容', byteLength: 4, headers: {} },
  ]) {
    await expect(safeFetch(origin, async ({ url }) => ({ status: 200, url, ...body, headers: { ...body.headers } as Record<string, string> }), { maxBytes: 8 }))
      .rejects.toMatchObject({ code: 'too_large', status: 200 });
  }
});

it('handles 304 and maps HTTP, empty, network, and timeout failures', async () => {
  const result = (status: number, headers = {}, text = ''): HttpTransport => async ({ url }) => ({ status, url, headers, text });
  await expect(safeFetch(origin, result(304, { ETag: 'v1' }))).resolves.toMatchObject({ status: 304, text: '', headers: { etag: 'v1' } });
  await expect(safeFetch(origin + '?token=private', result(429, { 'Retry-After': '12' })))
    .rejects.toMatchObject({ code: 'rate_limit', status: 429, retryAfterSeconds: 12, url: origin });
  await expect(safeFetch(origin, result(401))).rejects.toMatchObject({ code: 'auth' });
  await expect(safeFetch(origin, result(404))).rejects.toMatchObject({ code: 'not_found' });
  await expect(safeFetch(origin, result(200))).rejects.toMatchObject({ code: 'empty' });
  await expect(safeFetch(origin, async () => { throw new Error('offline'); })).rejects.toMatchObject({ code: 'network' });
  await expect(safeFetch(origin, () => new Promise(() => {}), { timeoutMs: 10 })).rejects.toMatchObject({ code: 'timeout' });
});

it('computes exact UTF-8 byte lengths matching TextEncoder without allocating', () => {
  const encoder = new TextEncoder();
  const samples = [
    '',
    'hello ascii 123',
    'café naïve Ω π',
    '观澜中文测试',
    '🚀🎉👨‍👩‍👧‍👦',
    'unpaired high \uD800 tail',
    'unpaired low \uDC00 tail',
    'trailing high \uD83D',
    '\uD800\uD800\uDC00',
  ];
  for (const sample of samples) {
    const expected = encoder.encode(sample);
    expect(utf8ByteLength(sample)).toBe(expected.length);
    expect(Array.from(utf8Encode(sample))).toEqual(Array.from(expected));
  }
});
