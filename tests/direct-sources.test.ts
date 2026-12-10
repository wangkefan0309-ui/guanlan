import { expect, it, vi } from 'vitest';
import { createDirectSource, PRESET_SOURCE_PACKS, syncAllDirectSources, syncDirectSource } from '../src/core/direct-sources';
import { assertSafeUrl, formatDirectErrorMessage, type DirectFetchResponse, type HttpTransport } from '../src/core/direct-fetch';
import { ReadingLibrary } from '../src/core/library';
import type { FileStore } from '../src/core/model';

const at = '2026-12-04T10:00:00.000Z';
const now = () => at;

function newLibrary() {
  const texts = new Map<string, string>();
  const store: FileStore = {
    read: async path => texts.get(path) ?? null,
    write: async (path, text) => { texts.set(path, text); },
    readBinary: async () => null,
    writeBinary: async () => { throw new Error('Direct feed import should use text storage'); },
  };
  return new ReadingLibrary(store, 'Subscriptions', now);
}

function xml(link: string, text = 'Full syndication text.') {
  return `<rss version="2.0" xmlns:content="http://purl.org/rss/1.0/modules/content/"><channel><title>Feed</title>
    <item><title>Article</title><link>${link}</link><content:encoded><![CDATA[<p>${text}</p>]]></content:encoded></item>
    </channel></rss>`;
}

it('imports the RSS socket payload with no request to the linked WeChat page and sends validators on a recheck', async () => {
  const library = newLibrary();
  const url = 'http://127.0.0.1:4000/feeds/MP_WXS_example.xml';
  const source = createDirectSource({ url, name: 'WeChat example', kind: 'wechat-rss' });
  const link = 'https://mp.weixin.qq.com/s/abc';
  const lastModified = 'Fri, 04 Dec 2026 09:00:00 GMT';
  const transport = vi.fn<HttpTransport>(async (request): Promise<DirectFetchResponse> => request.headers?.['if-none-match'] === '"v1"'
    ? { status: 304, url: request.url, text: '', headers: { ETag: '"v1"' } }
    : { status: 200, url: request.url, text: xml(link), headers: { ETag: '"v1"', 'Last-Modified': lastModified } });
  const first = await syncDirectSource(source, transport, library, { now, allowLocalhost: true });
  expect(first).toMatchObject({ status: 'ok', imported: 1, skipped: 0, source: { etag: '"v1"', lastModified, lastAttemptAt: at, lastSuccessAt: at, lastImportedCount: 1 } });
  const second = await syncDirectSource(first.source, transport, library, { now, allowLocalhost: true });
  expect(second).toMatchObject({ status: 'not_modified', imported: 0, source: { etag: '"v1"', lastModified, lastImportedCount: 0 } });
  expect(transport.mock.calls.map(([request]) => request.url)).toEqual([url, url]);
  expect(transport.mock.calls[1]?.[0].headers?.['if-modified-since']).toBe(lastModified);
  expect(await library.list()).toMatchObject([{ url: link, body: 'Full syndication text.', coverage: 'full' }]);
});

it('defaults missing topic on legacy/partial DirectSource objects instead of failing with parse error', async () => {
  const library = newLibrary();
  const sourceWithoutTopic = {
    id: 'legacy-no-topic',
    name: 'Legacy Podcast',
    url: 'https://example.org/podcast.xml',
    kind: 'podcast' as const,
    category: 'Podcast',
    enabled: true,
  };
  const transport: HttpTransport = async request => ({
    url: request.url, status: 200, headers: {}, text: xml('https://example.org/ep-1', 'Episode notes'),
  });
  const outcome = await syncDirectSource(sourceWithoutTopic as unknown as Parameters<typeof syncDirectSource>[0], transport, library, { now });
  expect(outcome).toMatchObject({ status: 'ok', imported: 1, skipped: 0 });
});

it('counts duplicates and retired items as skipped, and imports a real changed body as a new version', async () => {
  const library = newLibrary();
  const source = createDirectSource({ url: 'https://example.org/feed' });
  let body = 'Original';
  const transport: HttpTransport = async request => ({
    url: request.url, status: 200, headers: {}, text: xml('https://example.org/article', body),
  });
  expect(await syncDirectSource(source, transport, library, { now })).toMatchObject({ status: 'ok', imported: 1, skipped: 0 });
  expect(await syncDirectSource(source, transport, library, { now })).toMatchObject({ status: 'ok', imported: 0, skipped: 1 });
  body = 'Updated text';
  expect(await syncDirectSource(source, transport, library, { now })).toMatchObject({ status: 'ok', imported: 1, skipped: 0 });
  const items = await library.list();
  expect(items).toHaveLength(2);
  await library.trashItems([items[0]!.id]);
  expect(await syncDirectSource(source, transport, library, { now })).toMatchObject({ status: 'ok', imported: 0, skipped: 1 });
  expect(await library.list()).toEqual([]);
});

it('limits concurrent sources, skips disabled sources, and isolates an HTTP failure', async () => {
  const library = newLibrary();
  const sources = Array.from({ length: 6 }, (_, i) => createDirectSource({ url: `https://example.org/feed/${i}` }));
  sources[4]!.enabled = false;
  sources[1]!.lastSuccessAt = '2026-12-01T10:00:00.000Z';
  let active = 0, peak = 0;
  const transport = vi.fn<HttpTransport>(async ({ url }): Promise<DirectFetchResponse> => {
    peak = Math.max(peak, ++active);
    await new Promise(resolve => setTimeout(resolve, 5));
    active--;
    if (url.endsWith('/1')) return { url, status: 429, headers: { 'Retry-After': '30' }, text: '' };
    return { url, status: 200, headers: {}, text: xml(url.replace('/feed/', '/article/')) };
  });
  const progress = vi.fn();
  const outcomes = await syncAllDirectSources(sources, transport, library, { concurrency: 2, now, onProgress: progress });
  expect(peak).toBe(2);
  expect(transport).toHaveBeenCalledTimes(5);
  expect(outcomes.map(outcome => outcome.status)).toEqual(['ok', 'error', 'ok', 'ok', 'ok']);
  expect(outcomes[1]).toMatchObject({
    errorCode: 'rate_limit', imported: 0,
    source: { lastErrorCode: 'rate_limit', lastAttemptAt: at, lastSuccessAt: sources[1]!.lastSuccessAt },
  });
  expect(progress.mock.calls.map(([done, total]) => [done, total])).toEqual([[1, 5], [2, 5], [3, 5], [4, 5], [5, 5]]);
  expect(await library.listSummaries()).toHaveLength(4);
  expect(sources[0]!.lastAttemptAt).toBeUndefined();
});

it('keeps prior validators after a failed parse and clears the health error on success', async () => {
  const source = createDirectSource({ url: 'https://example.org/feed' });
  source.etag = '"saved"';
  const library = newLibrary();
  const failed = await syncDirectSource(source, async ({ url }) => ({
    url, status: 200, text: '<html>Sign in</html>', headers: { etag: '"bad"' },
  }), library, { now });
  expect(failed).toMatchObject({ status: 'error', errorCode: 'parse', source: { etag: '"saved"', lastErrorCode: 'parse' } });
  const success = await syncDirectSource(failed.source, async ({ url }) => ({
    url, status: 200, text: xml('https://example.org/article'), headers: { etag: '"fixed"' },
  }), library, { now });
  expect(success.source).toMatchObject({ etag: '"fixed"', lastSuccessAt: at, lastImportedCount: 1 });
  expect(success.source.lastErrorCode).toBeUndefined();
  expect(success.source.lastErrorMessage).toBeUndefined();
});

it('ships public, bilingual packs whose sources can all be created', () => {
  expect(new Set(PRESET_SOURCE_PACKS.map(pack => pack.id)).size).toBe(PRESET_SOURCE_PACKS.length);
  const allUrls = new Set<string>();
  for (const pack of PRESET_SOURCE_PACKS) {
    expect(pack.name.zh && pack.name.en && pack.description.zh && pack.description.en).toBeTruthy();
    expect(pack.sources.length).toBeGreaterThan(1);
    for (const entry of pack.sources) {
      expect(assertSafeUrl(entry.url).protocol).toBe('https:');
      expect(allUrls.has(entry.url)).toBe(false);
      allUrls.add(entry.url);
      expect(createDirectSource(entry)).toMatchObject({ ...entry, enabled: true });
    }
  }
});

it('reports storage error code (not parse) on library write failure and localizes English error reasons', async () => {
  const failingStore: FileStore = {
    read: async () => null,
    write: async () => { throw new Error('disk full'); },
    readBinary: async () => null,
    writeBinary: async () => { throw new Error('disk full'); },
  };
  const library = new ReadingLibrary(failingStore, 'Subscriptions', now);
  const source = createDirectSource({ url: 'https://example.org/feed' });
  const outcome = await syncDirectSource(source, async ({ url }) => ({
    url, status: 200, headers: {}, text: xml('https://example.org/article'),
  }), library, { now });
  expect(outcome.status).toBe('error');
  expect(outcome.errorCode).toBe('storage');
  expect(formatDirectErrorMessage(outcome.errorCode, outcome.errorMessage, 'en')).toContain('reading library');
  expect(formatDirectErrorMessage('rate_limit', '中文错误', 'en')).toContain('Rate limited');
  expect(formatDirectErrorMessage('network', '中文错误', 'en')).toContain('Request failed');

  // Round 8 P2: Feed item failing material schema validation (e.g. URL > 4096 chars) MUST report 'parse', not 'storage'
  const okLibrary = newLibrary();
  const oversizedUrl = `https://example.org/a?q=${'x'.repeat(4200)}`;
  const schemaFail = await syncDirectSource(source, async ({ url }) => ({
    url, status: 200, headers: {}, text: xml(oversizedUrl),
  }), okLibrary, { now });
  expect(schemaFail.status).toBe('error');
  expect(schemaFail.errorCode).toBe('parse');
});
