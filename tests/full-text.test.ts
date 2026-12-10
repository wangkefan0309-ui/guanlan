import { expect, it, vi } from 'vitest';
import { AnnotationStore, buildTextQuoteAnchor, resolveAnnotationAnchors } from '../src/core/annotations';
import { clipHtmlToMaterial } from '../src/core/direct-clipper';
import type { DirectFetchResponse, HttpTransport } from '../src/core/direct-fetch';
import { createDirectSource, invalidateSourceFullText, syncAllDirectSources, syncDirectSource } from '../src/core/direct-sources';
import { applyFullText, upgradeFullText } from '../src/core/full-text';
import { ReadingLibrary } from '../src/core/library';
import { materialSchema, type FileStore } from '../src/core/model';

const root = 'Full text test';
const index = `${root}/_工作台/state.json`;
const publishedAt = '2026-12-04T08:00:00.000Z';
const now = () => '2026-12-09T12:00:00.000Z';
const url = 'https://publisher.org/news/report';
const summary = 'The survey tracked changes on the coast.';
const article = `<article><h1>Coast survey</h1>
  <p>${summary} The research team compared recordings collected on the northern and southern stretches, then revisited both locations after the spring tides.</p>
  <p>On their second visit the researchers found a distinct change near the harbor. They traced it to a change in the channel and verified their results against a second measuring station.</p></article>`;

class MemoryFiles implements FileStore {
  readonly files = new Map<string, string>();
  beforeWrite?: (path: string) => void;

  async read(path: string) { return this.files.get(path) ?? null; }
  async write(path: string, contents: string, expected?: string | null) {
    this.beforeWrite?.(path);
    if (expected !== undefined && (this.files.get(path) ?? null) !== expected) throw new Error('Conflicting write');
    this.files.set(path, contents);
  }
  async readBinary(path: string) {
    const text = await this.read(path);
    return text === null ? null : new TextEncoder().encode(text);
  }
  async writeBinary(path: string, bytes: Uint8Array) { await this.write(path, new TextDecoder().decode(bytes), null); }
  async remove(path: string) { this.files.delete(path); }
}

function sample(address = url) {
  return materialSchema.parse({
    title: 'Feed title', url: address, identity: address, author: 'Feed author', source: 'Feed publisher',
    sourceId: 'RSS-12345678-1234-1234-1234-123456789abc', categoryId: 'cognition', categoryName: 'Research',
    topic: 'cognition', kind: 'article', capturedAt: now(), publishedAt, body: summary, coverage: 'partial',
    guide: summary, guideKind: 'excerpt', gaps: ['Feed summary'],
    original: { extension: 'html', base64: Buffer.from(`<p>${summary}</p>`).toString('base64') },
  });
}

function reply(url: string, text: string, status = 200, headers: Record<string, string> = {}): DirectFetchResponse {
  return { url, text, status, headers };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(finish => { resolve = finish; });
  return { promise, resolve };
}

function rss(addresses: string[]) {
  return `<rss><channel><title>Feed</title>${addresses.map((address, i) => `<item><title>Post ${i}</title><link>${address}</link>
    <pubDate>2026-12-${String(i + 1).padStart(2, '0')}T08:00:00Z</pubDate><description>${summary}</description></item>`).join('')}</channel></rss>`;
}

it('upgrades the same material after a concurrent progress save and preserves historical files and annotations', async () => {
  const files = new MemoryFiles();
  const library = new ReadingLibrary(files, root, now);
  const previous = await library.import(sample());
  const storedNote = (await files.read(previous.path))! + '\nAn edit to the old note.\n';
  await files.write(previous.path, storedNote);
  const ann = new AnnotationStore(files, root, now);
  const annotation = await ann.add({ materialId: previous.id, bodyVersion: previous.version, color: 'insight', anchor: buildTextQuoteAnchor(previous.body, 0, previous.body.length) });
  const started = deferred<void>();
  const response = deferred<DirectFetchResponse>();
  const transport = vi.fn<HttpTransport>(async () => { started.resolve(); return response.promise; });
  const upgrading = upgradeFullText(library, previous, 'manual', transport);
  await started.promise;
  await library.updateProgress(previous.id, previous.version, 'reading', 'near the coast');
  response.resolve(reply(url, article));

  const result = await upgrading;
  expect(result).toMatchObject({ status: 'updated', item: {
    id: previous.id, identity: previous.identity, title: previous.title, author: previous.author, source: previous.source,
    sourceId: previous.sourceId, categoryId: previous.categoryId, categoryName: previous.categoryName, topic: previous.topic,
    publishedAt, capturedAt: previous.capturedAt, coverage: 'full', gaps: [], progress: 'reading', position: 'near the coast',
  } });
  if (result.status !== 'updated') throw new Error('Expected a full-text upgrade');
  expect(result.item.version).not.toBe(previous.version);
  expect(result.item.path).not.toBe(previous.path);
  expect(await library.readBody(previous.id, previous.version)).toBe(summary);
  const full = await library.readBody(previous.id, result.item.version);
  expect(full).toContain('their second visit');
  expect(await files.read(previous.path)).toBe(storedNote);
  expect(await files.read(previous.originalPath!)).toBe(`<p>${summary}</p>`);
  expect(await ann.list(previous.id)).toEqual([annotation]);
  expect(resolveAnnotationAnchors(full, [annotation], result.item.version)[0]).toMatchObject({ status: 'reanchored' });

  const laterSummary = { ...sample(), body: 'A changed feed summary', guide: 'New feed copy' };
  await expect(library.importDirect([laterSummary])).resolves.toEqual({ imported: 0, skipped: 1 });
  await library.sync({ instance: 'companion', cursor: 1, items: [laterSummary] });
  const saved = await new ReadingLibrary(files, root, now).listSummaries();
  expect(saved.map(item => item.version)).toEqual([previous.version, result.item.version]);
  await expect(upgradeFullText(library, result.item, 'manual', transport)).resolves.toMatchObject({ status: 'already-full' });
  expect(transport).toHaveBeenCalledTimes(1);
});

it.each(['trash', 'new version'] as const)('refuses a late upgrade after %s wins the material race', async change => {
  const library = new ReadingLibrary(new MemoryFiles(), root, now);
  const previous = await library.import(sample());
  const started = deferred<void>();
  const response = deferred<DirectFetchResponse>();
  const pending = upgradeFullText(library, previous, 'manual', async () => { started.resolve(); return response.promise; });
  await started.promise;
  if (change === 'trash') await library.trashItems([previous.id]);
  else await library.importDirect([{ ...sample(), body: 'A newer summary.' }]);
  response.resolve(reply(url, article));
  await expect(pending).resolves.toMatchObject({ status: 'stale' });
  expect((await library.listSummaries()).every(item => item.coverage === 'partial')).toBe(true);
});

it('detects a competing library index CAS and inherits the winning progress on retry', async () => {
  const files = new MemoryFiles();
  const library = new ReadingLibrary(files, root, now);
  const previous = await library.import(sample());
  const other = new ReadingLibrary(files, root, now);
  const clip = clipHtmlToMaterial(article, url);
  await other.updateProgress(previous.id, previous.version, 'later', 'from another reader');
  await expect(applyFullText(library, previous, clip)).resolves.toMatchObject({ status: 'stale' });
  expect((await other.listSummaries()).map(item => item.version)).toEqual([previous.version]);
  await expect(applyFullText(library, previous, clip)).resolves.toMatchObject({ status: 'updated', item: { progress: 'later', position: 'from another reader' } });
});

it('reuses the prepared full-text version after an index write failure and preserves the newest position', async () => {
  const files = new MemoryFiles();
  const library = new ReadingLibrary(files, root, now);
  const previous = await library.import(sample());
  const clip = clipHtmlToMaterial(article, url);
  files.beforeWrite = path => { if (path === index) throw new Error('Temporary index failure'); };
  await expect(applyFullText(library, previous, clip)).resolves.toMatchObject({ status: 'error' });
  expect((await library.listSummaries()).map(item => item.version)).toEqual([previous.version]);
  expect([...files.files.keys()].filter(path => path.includes('/待提交/'))).toHaveLength(1);
  files.beforeWrite = undefined;
  const restarted = new ReadingLibrary(files, root, now);
  await restarted.updateProgress(previous.id, previous.version, 'done', 'end of current summary');
  await expect(applyFullText(restarted, previous, clip)).resolves.toMatchObject({ status: 'updated', item: { progress: 'done', position: 'end of current summary' } });
  expect([...files.files.keys()].filter(path => path.includes('/待提交/'))).toHaveLength(0);
});

it('rejects an address change and a substantial page that does not add enough to the original excerpt', async () => {
  const library = new ReadingLibrary(new MemoryFiles(), root, now);
  const clip = clipHtmlToMaterial(article, url);
  const previous = await library.import({ ...sample(), body: clip.material.body.slice(0, -10) });
  await expect(applyFullText(library, previous, clip)).resolves.toMatchObject({ status: 'incomplete' });
  await expect(applyFullText(library, previous, { ...clip, evidence: { quality: 'public-article', finalUrl: 'https://publisher.org/another' } })).resolves.toMatchObject({ status: 'incomplete' });
  const transport = vi.fn<HttpTransport>(async request => reply(request.url, '', 302, { Location: 'https://publisher.org/another' }));
  await expect(upgradeFullText(library, previous, 'manual', transport)).resolves.toMatchObject({ status: 'incomplete' });
  expect(transport).toHaveBeenCalledTimes(1);
});

it('uses one in-flight attempt for manual and automatic requests and applies a live source guard at commit', async () => {
  const files = new MemoryFiles();
  const library = new ReadingLibrary(files, root, now);
  const address = `${url}?utm_source=feed`;
  const source = createDirectSource({ url: 'https://feeds.example.org/rss', autoFetchFullText: true });
  const started = deferred<void>();
  const response = deferred<DirectFetchResponse>();
  let enabled = true;
  const transport = vi.fn<HttpTransport>(async ({ url: request }) => {
    if (request === source.url) return reply(request, rss([address]), 200, { ETag: '"feed"' });
    started.resolve();
    return response.promise;
  });
  const automatic = syncDirectSource(source, transport, library, { now, canAutoFetchFullText: () => enabled });
  await started.promise;
  const [previous] = await library.listSummaries();
  const manual = upgradeFullText(library, previous!, 'manual', transport);
  enabled = false;
  response.resolve(reply(url, article));
  await expect(manual).resolves.toMatchObject({ status: 'updated' });
  await expect(automatic).resolves.toMatchObject({ status: 'ok', source: { etag: '"feed"' } });
  expect(transport.mock.calls.map(([request]) => request.url)).toEqual([source.url, url]);

  const next = await library.import(sample('https://publisher.org/second'));
  enabled = true;
  files.beforeWrite = path => { if (path.includes('/bodies/')) enabled = false; };
  const second = clipHtmlToMaterial(article, next.url!);
  await expect(applyFullText(library, next, second, () => enabled)).resolves.toMatchObject({ status: 'stale' });
  expect(await library.readFullTextTarget(next)).toMatchObject({ coverage: 'partial' });
});

it('enforces the per-source, per-round and concurrency limits for opted-in 200 responses', async () => {
  const library = new ReadingLibrary(new MemoryFiles(), root, now);
  const sources = Array.from({ length: 6 }, (_, i) => createDirectSource({
    url: `https://feeds.example.org/series/${i}`, autoFetchFullText: i !== 0,
  }));
  const requested: string[] = [];
  const activeDomains = new Set<string>();
  let peak = 0;
  const transport: HttpTransport = async request => {
    const address = new URL(request.url);
    if (address.hostname === 'feeds.example.org') {
      const source = Number(address.pathname.split('/').at(-1));
      const articles = Array.from({ length: 4 }, (_, i) => `https://news${source % 2}.example.org/story/${source}/${i}`);
      return reply(request.url, rss(articles), 200, { ETag: '"ok"' });
    }
    expect(activeDomains.has(address.hostname)).toBe(false);
    activeDomains.add(address.hostname);
    peak = Math.max(peak, activeDomains.size);
    requested.push(address.pathname);
    await new Promise(resolve => setTimeout(resolve, 4));
    activeDomains.delete(address.hostname);
    return reply(request.url, article);
  };
  const outcomes = await syncAllDirectSources(sources, transport, library, { now });
  expect(outcomes.every(outcome => outcome.status === 'ok' && outcome.imported === 4)).toBe(true);
  expect(requested).toHaveLength(12);
  expect(peak).toBe(2);
  expect(requested.some(path => path.startsWith('/story/0/') || path.endsWith('/0'))).toBe(false);
  expect((await library.listSummaries()).filter(item => item.coverage === 'full')).toHaveLength(12);
});

it('discards an in-flight automatic upgrade when the source policy changes and is enabled again', async () => {
  const library = new ReadingLibrary(new MemoryFiles(), root, now);
  const source = createDirectSource({ url: 'https://feeds.example.org/re-enabled', autoFetchFullText: true });
  const started = deferred<void>();
  const response = deferred<DirectFetchResponse>();
  const transport: HttpTransport = async request => {
    if (request.url === source.url) return reply(request.url, rss([url]));
    started.resolve();
    return response.promise;
  };
  const pending = syncDirectSource(source, transport, library, { now, canAutoFetchFullText: () => true });
  await started.promise;
  invalidateSourceFullText(library, source.id);
  invalidateSourceFullText(library, source.id);
  response.resolve(reply(url, article));
  await expect(pending).resolves.toMatchObject({ status: 'ok', imported: 1 });
  expect((await library.listSummaries()).map(item => item.coverage)).toEqual(['partial']);
});

it.each([['90', 90], [undefined, 30]] as const)('keeps the feed healthy and waits for domain cooldown with Retry-After %s', async (retryAfter, seconds) => {
  vi.useFakeTimers({ toFake: ['Date'] });
  try {
    const time = new Date(now()).getTime();
    vi.setSystemTime(time);
    const library = new ReadingLibrary(new MemoryFiles(), root, now);
    const source = createDirectSource({ url: 'https://feeds.example.org/cooldown', autoFetchFullText: true });
    const addresses = ['https://publisher.org/news/first', 'https://publisher.org/news/second'];
    const requests: string[] = [];
    let conditional = false;
    const transport: HttpTransport = async request => {
      if (request.url === source.url) {
        if (conditional && request.headers?.['if-none-match'] === '"ok"') return reply(request.url, '', 304);
        return reply(request.url, rss(addresses), 200, { ETag: '"ok"' });
      }
      requests.push(request.url);
      if (requests.length === 1) return reply(request.url, '', 429, retryAfter ? { 'Retry-After': retryAfter } : {});
      return reply(request.url, article);
    };
    const first = await syncDirectSource(source, transport, library, { now });
    expect(first).toMatchObject({ status: 'ok', imported: 2, source: { etag: '"ok"' } });
    expect(requests).toHaveLength(1);
    vi.setSystemTime(time + (seconds - 1) * 1000);
    await syncDirectSource(first.source, transport, library, { now });
    expect(requests).toHaveLength(1);
    vi.setSystemTime(time + seconds * 1000);
    conditional = true;
    await expect(syncDirectSource(first.source, transport, library, { now })).resolves.toMatchObject({ status: 'not_modified' });
    expect(requests).toHaveLength(1);
    conditional = false;
    await syncDirectSource(first.source, transport, library, { now });
    expect(requests).toHaveLength(3);
  } finally { vi.useRealTimers(); }
});

it.each([401, 403])('stops the current automatic round on HTTP %i and retains subscription health', async status => {
  const library = new ReadingLibrary(new MemoryFiles(), root, now);
  const source = createDirectSource({ url: 'https://feeds.example.org/denied', autoFetchFullText: true });
  const pages = ['https://publisher.org/first', 'https://publisher.org/second', 'https://publisher.org/third'];
  const transport = vi.fn<HttpTransport>(async request => request.url === source.url
    ? reply(request.url, rss(pages), 200, { ETag: '"ok"' })
    : reply(request.url, '', status, status === 403 ? { 'Retry-After': '10' } : {}));
  const outcome = await syncDirectSource(source, transport, library, { now });
  expect(outcome).toMatchObject({ status: 'ok', imported: 3, source: { etag: '"ok"' } });
  expect(transport.mock.calls.map(([request]) => request.url)).toEqual([source.url, pages[2]]);
  expect((await library.listSummaries()).every(item => item.coverage === 'partial')).toBe(true);
});
