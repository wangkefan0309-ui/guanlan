import { describe, expect, it, vi } from 'vitest';
import { buildTasteMemoryLines, collectDiscoveryCandidates, DEFAULT_DISCOVERY_FEEDS, DiscoveryV2Store, parseDiscoveryFeedsSetting, runDiscoveryV2Pipeline, type DiscoveryCandidate, type DiscoveryFeedback, type DiscoveryV2Params } from '../src/core/discovery-v2';
import type { HttpTransport } from '../src/core/direct-fetch';
import type { ChatPostTransport } from '../src/core/reader-chat';
import { CasFiles, httpReply, jsonCompletion, modelConfig } from './phase3-fixtures';

const created = new Date('2026-12-04T09:15:00Z');
const date = '2026-12-04';
const statePath = 'Guanlan/_工作台/discovery-v2/state.json';
const candidate = (i: number): DiscoveryCandidate => ({
  url: 'https://publisher.example.org/articles/' + i,
  title: 'Story ' + i, source: 'Publisher', snippet: 'Feed excerpt ' + i,
});
const featured = (id: number, topic = 'Systems') => ({
  id, coreTakeaway: 'A concrete example for reader ' + id, whyForYou: 'You asked for implementation lessons.', topic, readingMinutes: 8,
});
const html = '<html><head><title>Article headline</title></head><body><article><h1>Actual article</h1><p>' +
  'This is evidence from the independently retrieved article. '.repeat(110) + '</p></article></body></html>';
const bodyTransport: HttpTransport = async ({ url }) => httpReply(url, html, { headers: { 'content-type': 'text/html' } });
const params = (post: ChatPostTransport, candidates = [candidate(1)]): DiscoveryV2Params => ({
  date, language: 'en', candidates, llmConfig: modelConfig, chatTransport: post, transport: bodyTransport,
});
const model = () => vi.fn<ChatPostTransport>()
  .mockResolvedValueOnce(jsonCompletion({ ids: [1] }))
  .mockResolvedValueOnce(jsonCompletion({ items: [featured(1)], shortfallReason: 'Only one item met the bar.' }));

describe('candidate supply', () => {
  it('mixes bilingual RSS/Atom and Hacker News across a bounded pool and canonicalizes exclusions', async () => {
    const hn = 'https://hn.algolia.com/api/v1/search?tags=front_page';
    const rss = 'https://chinese.example.org/feed';
    const atom = 'https://journal.example.org/atom';
    const transport = vi.fn<HttpTransport>(async ({ url }) => {
      if (url === hn) return httpReply(url, { hits: Array.from({ length: 35 }, (_, i) => ({
        url: 'https://publisher.example.org/articles/' + i + '?utm_medium=hn', title: 'HN ' + i, objectID: String(i),
      })) });
      if (url === rss) return httpReply(url, '<rss><channel><title>中文来源</title>'
        + Array.from({ length: 40 }, (_, i) => '<item><title>研究 ' + i + '</title><link>https://publisher.example.org/articles/' + (i + 30)
          + '</link><description>事实摘要</description></item>').join('') + '</channel></rss>');
      if (url === atom) return httpReply(url, '<feed><title>Research Journal</title>'
        + Array.from({ length: 35 }, (_, i) => '<entry><title>Field report ' + i + '</title><link href="https://research.example.org/' + i
          + '?access_token=atlas-secret"/><summary>Summary</summary></entry>').join('') + '</feed>');
      throw new Error('unexpected URL');
    });
    const items = await collectDiscoveryCandidates(transport, {
      feeds: [
        { url: hn, name: 'Hacker News', kind: 'hn-algolia' }, { url: rss, name: '中文来源' }, { url: atom, name: 'Research Journal' },
      ],
      limit: 100, excludeUrls: [candidate(0).url + '?utm_source=x#aside'],
      shownUrls: [candidate(1).url + '?from=hn'], dismissedUrls: [candidate(2).url],
    });
    expect(items).toHaveLength(80);
    expect(new Set(items.map(item => item.url)).size).toBe(80);
    expect(items.map(item => item.url)).not.toContain(candidate(0).url);
    expect(items.map(item => item.url)).not.toContain(candidate(1).url);
    expect(items.map(item => item.url)).not.toContain(candidate(2).url);
    expect(JSON.stringify(items)).not.toContain('atlas-secret');
    expect(new Set(items.slice(0, 8).map(item => item.source))).toEqual(new Set(['Hacker News', '中文来源', 'Research Journal']));
    expect(DEFAULT_DISCOVERY_FEEDS.some(feed => /[\u4e00-\u9fff]/.test(feed.name))).toBe(true);
  });

  it('falls back to official HN Firebase JSON and isolates a failing or unsafe feed', async () => {
    const transport = vi.fn<HttpTransport>(async ({ url }) => {
      if (url.includes('algolia')) return httpReply(url, '', { status: 503 });
      if (url.endsWith('/topstories.json')) return httpReply(url, [18, 19, 20, 'bad']);
      if (url.endsWith('/18.json')) return httpReply(url, { id: 18, type: 'story', title: 'Mechanisms', time: 1_800_000_000, url: 'https://good.example.org/case' });
      if (url.endsWith('/19.json')) return httpReply(url, { id: 19, type: 'job', title: 'Recruiting' });
      if (url.endsWith('/20.json')) return httpReply(url, { id: 20, type: 'story', title: 'No external link', text: '<p>HN discussion.</p>' });
      return httpReply(url, 'invalid feed');
    });
    const items = await collectDiscoveryCandidates(transport, { feeds: [
      { name: 'HN', kind: 'hn-algolia', url: 'https://hn.algolia.com/api/v1/search' },
      { name: 'Bad feed', url: 'https://broken.example.org/feed' },
      { name: 'Private feed', url: 'http://127.0.0.1/feed' },
    ] });
    expect(items).toMatchObject([
      { url: 'https://good.example.org/case', title: 'Mechanisms' },
      { url: 'https://news.ycombinator.com/item?id=20', snippet: 'HN discussion.' },
    ]);
    expect(transport.mock.calls.some(([request]) => request.url.includes('127.0.0.1'))).toBe(false);
  });
});

describe('three-stage recommendation', () => {
  it('calls the model twice, clips at concurrency three, caps body evidence, and admits a shortfall', async () => {
    const candidates = Array.from({ length: 45 }, (_, i) => ({ ...candidate(i + 1), snippet: ('Excerpt ' + (i + 1) + ' ').repeat(100) }));
    const post = vi.fn<ChatPostTransport>()
      .mockResolvedValueOnce(jsonCompletion({ ids: [1, 2, 3, 4, 5, 6, 6, 400] }))
      .mockResolvedValueOnce(jsonCompletion({ items: [featured(2), featured(200), featured(1), featured(2)], shortfallReason: 'Only two delivered evidence relevant to technical work.' }));
    let inFlight = 0;
    let peak = 0;
    const transport = vi.fn<HttpTransport>(async ({ url }) => {
      peak = Math.max(peak, ++inFlight);
      await new Promise(resolve => setTimeout(resolve, 5));
      inFlight--;
      if (url.endsWith('/2')) return httpReply(url, '', { status: 403 });
      return bodyTransport({ url });
    });
    const result = await runDiscoveryV2Pipeline({
      ...params(post, candidates), transport, interests: 'technology and organizations',
      tasteMemory: 'More studies\nLess announcements\nMore concrete cases\nMore interviews\nLess announcements\nDo not send line six',
    });
    expect(post).toHaveBeenCalledTimes(2);
    expect(peak).toBe(3);
    expect(transport).toHaveBeenCalledTimes(6);
    const compact = JSON.parse(JSON.parse(post.mock.calls[0]![0].body).messages[1].content);
    expect(compact).toHaveLength(45);
    expect(compact[0][3].length).toBeLessThanOrEqual(250);
    const ranking = JSON.parse(JSON.parse(post.mock.calls[1]![0].body).messages[1].content);
    expect(ranking.tasteMemory.split('\n')).toHaveLength(5);
    expect(ranking.interests).toBe('technology and organizations');
    expect(ranking.articles[0].text).toContain('independently retrieved article');
    expect(ranking.articles[0].text.length).toBeLessThanOrEqual(2_000);
    // Candidate 2 returned 403 and must NOT qualify from its feed snippet alone
    expect(ranking.articles).toHaveLength(5);
    expect(ranking.articles.every((a: { coverage: string }) => a.coverage === 'article')).toBe(true);
    expect(result).toMatchObject({
      topN: 5, candidateCount: 45, shortlistedCount: 6, fetchedBodyCount: 5,
      shortfallReason: 'Only two delivered evidence relevant to technical work.',
      items: [{ url: candidate(1).url, coverage: 'article' }],
    });
  });

  it('aborts before Stage-3 ranking when all shortlisted body fetches fail, never filling Top-N from snippets alone', async () => {
    const candidates = Array.from({ length: 6 }, (_, i) => candidate(i + 1));
    const post = vi.fn<ChatPostTransport>().mockResolvedValueOnce(jsonCompletion({ ids: [1, 2, 3, 4, 5] }));
    const result = await runDiscoveryV2Pipeline({
      ...params(post, candidates),
      topN: 5,
      transport: async ({ url }) => httpReply(url, '', { status: 403 }),
    });
    expect(post).toHaveBeenCalledTimes(1);
    expect(result.fetchedBodyCount).toBe(0);
    expect(result.items).toEqual([]);
    expect(result.shortfallReason).toContain('snippet-only');
  });

  it('parses configurable discovery feed pool lines and rejects invalid URLs', () => {
    const feeds = parseDiscoveryFeedsSetting([
      'HN | https://hn.algolia.com/api/v1/search?tags=front_page',
      'https://jvns.ca/atom.xml',
    ].join('\n'));
    expect(feeds).toEqual([
      { name: 'HN', url: 'https://hn.algolia.com/api/v1/search?tags=front_page', kind: 'hn-algolia' },
      { name: 'jvns.ca', url: 'https://jvns.ca/atom.xml', kind: 'rss' },
    ]);
    expect(() => parseDiscoveryFeedsSetting('Bad | javascript:alert(1)')).toThrow('无效链接');
  });

  it('won’t rank URL aliases that resolve to a dismissed or previously shown link', async () => {
    const post = vi.fn<ChatPostTransport>().mockResolvedValueOnce(jsonCompletion({ ids: [1] }));
    const trashed = 'https://publisher.example.org/dismissed';
    const transport: HttpTransport = async ({ url }) => url === trashed
      ? bodyTransport({ url })
      : httpReply(url, '', { status: 302, headers: { location: trashed } });
    const result = await runDiscoveryV2Pipeline({ ...params(post), transport, dismissedUrls: [trashed] });
    expect(post).toHaveBeenCalledTimes(1);
    expect(result).toMatchObject({ items: [], shortfallReason: expect.stringContaining('excluded') });
  });

  it('bounds either model stage, never pads, and avoids paid work for an empty candidate pool', async () => {
    const post = vi.fn<ChatPostTransport>()
      .mockResolvedValueOnce(jsonCompletion({ ids: Array.from({ length: 23 }, (_, i) => i + 1) }))
      .mockResolvedValueOnce(jsonCompletion({ items: Array.from({ length: 20 }, (_, i) => featured(i + 1)) }));
    const result = await runDiscoveryV2Pipeline({ ...params(post, Array.from({ length: 30 }, (_, i) => candidate(i + 1))), topN: 3 });
    expect(result.shortlistedCount).toBe(20);
    expect(result.items).toHaveLength(3);
    expect(result.shortfallReason).toBeUndefined();
    const empty = await runDiscoveryV2Pipeline(params(post, []));
    expect(empty.items).toHaveLength(0);
    expect(empty.shortfallReason).toBeTruthy();
    expect(post).toHaveBeenCalledTimes(2);
  });

  it('keeps candidates with neither body nor snippet out of the paid ranking stage', async () => {
    const post = vi.fn<ChatPostTransport>().mockResolvedValueOnce(jsonCompletion({ ids: [1] }));
    const result = await runDiscoveryV2Pipeline({
      ...params(post, [{ ...candidate(1), snippet: '' }]),
      transport: async ({ url }) => httpReply(url, '', { status: 503 }),
    });
    expect(result).toMatchObject({ shortlistedCount: 1, items: [], shortfallReason: expect.stringContaining('readable body or feed snippet') });
    expect(post).toHaveBeenCalledTimes(1);
  });
});

describe('discovery persistence', () => {
  it('keeps a paid result pending after save failure and reuses it without re-fetching or re-billing', async () => {
    const files = new CasFiles();
    const store = new DiscoveryV2Store(files, 'Guanlan', () => created);
    const post = model();
    files.beforeWrite = (_path, contents) => {
      if (JSON.parse(contents).runs.length) throw new Error('Storage failure ' + modelConfig.apiKey);
    };
    await expect(store.run(params(post))).rejects.toThrow('保存失败');
    expect(store.pendingRun?.items).toHaveLength(1);
    expect((await store.load()).attempts[0]?.status).toBe('started');
    expect(await files.read(statePath)).not.toContain(modelConfig.apiKey);
    files.beforeWrite = undefined;
    const saved = await store.retryPendingSave();
    expect(saved?.items[0]?.url).toBe(candidate(1).url);
    expect(store.pendingRun).toBeNull();
    expect((await store.load()).runs).toEqual([saved]);
    await expect(store.run(params(post))).resolves.toEqual(saved);
    expect(post).toHaveBeenCalledTimes(2);
    expect(files.writes.every(write => write.path === statePath)).toBe(true);
  });

  it('persists a timeout as unknown across instances and resends only after explicit retry', async () => {
    const files = new CasFiles();
    const first = new DiscoveryV2Store(files, 'Guanlan', () => created);
    const post = vi.fn<ChatPostTransport>(() => new Promise(() => {}));
    await expect(first.run({ ...params(post), llmConfig: { ...modelConfig, timeoutMs: 10 } })).rejects.toThrow('timed out');
    expect((await first.load()).attempts[0]).toMatchObject({ date, status: 'unknown' });
    const second = new DiscoveryV2Store(files, 'Guanlan', () => created);
    await expect(second.run(params(post))).rejects.toThrow('outcome is unknown');
    await expect(second.run({ ...params(post), language: 'zh' })).rejects.toThrow('结果未知');
    expect(post).toHaveBeenCalledTimes(1);
    const deliberate = vi.fn<ChatPostTransport>().mockResolvedValue(jsonCompletion({ ids: [] }));
    await expect(second.run(params(deliberate), { retryUnknown: true })).resolves.toMatchObject({ items: [] });
    expect(deliberate).toHaveBeenCalledTimes(1);
  });

  it('retries a failed timeout-state write before accepting a pending request again', async () => {
    const files = new CasFiles();
    const store = new DiscoveryV2Store(files, 'Guanlan', () => created);
    const post = vi.fn<ChatPostTransport>(() => new Promise(() => {}));
    files.beforeWrite = (_path, contents) => {
      if (JSON.parse(contents).attempts[0]?.status === 'unknown') throw new Error('Storage failure');
    };
    await expect(store.run({ ...params(post), llmConfig: { ...modelConfig, timeoutMs: 10 } })).rejects.toThrow('timed out');
    expect((await store.load()).attempts[0]?.status).toBe('started');
    files.beforeWrite = undefined;
    await expect(store.run(params(post))).rejects.toThrow('outcome is unknown');
    expect((await store.load()).attempts[0]?.status).toBe('unknown');
    expect(post).toHaveBeenCalledTimes(1);
  });

  it('claims a paid run across store instances and respects a dismissal made while it is running', async () => {
    const files = new CasFiles();
    const first = new DiscoveryV2Store(files, 'Guanlan', () => created);
    const second = new DiscoveryV2Store(files, 'Guanlan', () => created);
    let release!: (data: ReturnType<typeof jsonCompletion>) => void;
    let started!: () => void;
    const sent = new Promise<void>(resolve => { started = resolve; });
    const post = vi.fn<ChatPostTransport>().mockResolvedValueOnce(jsonCompletion({ ids: [1] }))
      .mockImplementationOnce(() => new Promise(resolve => { release = resolve; started(); }));
    const work = first.run(params(post));
    await sent;
    await expect(second.run(params(post))).rejects.toThrow('still in progress');
    await expect(second.run({ ...params(post), language: 'zh' })).rejects.toThrow('已暂停重发');
    await second.dismiss(candidate(1).url + '?utm_source=dismiss');
    release(jsonCompletion({ items: [featured(1)], shortfallReason: 'Only one substantive story.' }));
    await expect(work).resolves.toMatchObject({ items: [], shortfallReason: expect.stringContaining('dismissed') });
    expect(post).toHaveBeenCalledTimes(2);
    expect((await first.load()).dismissedUrls).toEqual([candidate(1).url]);
  });

  it('records and persists vote changes, feeds them into the next run, and excludes previously shown articles', async () => {
    const files = new CasFiles();
    const store = new DiscoveryV2Store(files, 'Guanlan', () => created);
    await store.run(params(model()));
    await expect(store.recordFeedback(candidate(1).url, 'up', 'en')).resolves.toContain('Show more Systems');
    await expect(store.recordFeedback(candidate(1).url + '#reader', 'down', 'en')).resolves.toContain('Show less Systems');
    const state = await store.load();
    expect(state.feedback).toHaveLength(1);
    expect(state.tasteMemory).toContain('Show less Systems');
    const next = model();
    await expect(store.run({ ...params(next, [candidate(1), candidate(2)]), date: '2026-12-05' }))
      .resolves.toMatchObject({ items: [{ url: candidate(2).url }] });
    expect(next.mock.calls[0]?.[0].body).not.toContain('Story 1');
    expect(next.mock.calls[1]?.[0].body).toContain('Show less Systems');
  });

  it('keeps at most five single-line taste entries, with the latest vote winning for a canonical URL', () => {
    const feedback: DiscoveryFeedback[] = Array.from({ length: 7 }, (_, i) => ({
      url: candidate(i + 1).url, topic: 'Topic ' + i + '\ncontinued', vote: 'up',
      at: '2026-12-04T00:00:0' + i + '.000Z',
    }));
    feedback.push({ ...feedback[6]!, url: feedback[6]!.url + '?utm_source=again', vote: 'down', at: '2026-12-04T00:00:07.000Z' });
    const memory = buildTasteMemoryLines(feedback, 'en').split('\n');
    expect(memory).toHaveLength(5);
    expect(memory[0]).toContain('Show less Topic 6 continued');
    expect(memory.join('\n')).not.toContain('Show more Topic 6');
  });

  it('Round 3 P1-10 + P2-3: resumes Stage 3 after 429 without replaying Stage 1, throws on all-feed outage, and does not count dedup as failed extraction', async () => {
    // 1. Ranking 429 followed by retry uses saved Stage-1+2 checkpoint -> 3 POSTs total (not 4)
    const files = new CasFiles();
    const store = new DiscoveryV2Store(files, 'Guanlan', () => created);
    const post = vi.fn<ChatPostTransport>()
      .mockResolvedValueOnce(jsonCompletion({ ids: [1] }))
      .mockResolvedValueOnce({ status: 429, text: 'rate limited' })
      .mockResolvedValueOnce(jsonCompletion({
        items: [{ id: 1, coreTakeaway: 'Recovered takeaway', whyForYou: 'Fits', topic: 'Systems', readingMinutes: 6 }],
        shortfallReason: 'Only one qualified.',
      }));
    await expect(store.run(params(post))).rejects.toThrow();
    expect(post).toHaveBeenCalledTimes(2);
    const retried = await store.run(params(post), { retryFailed: true });
    expect(retried.items).toHaveLength(1);
    expect(post).toHaveBeenCalledTimes(3);

    // 2. All-feed outage fails attempt instead of persisting a 0-pick completed run; recovery succeeds on same day
    const files2 = new CasFiles();
    const store2 = new DiscoveryV2Store(files2, 'Guanlan', () => created);
    let online = false;
    const outageTransport: HttpTransport = async ({ url }) => {
      if (!online) throw new Error('offline');
      if (url.includes('feed.xml')) {
        return httpReply(url, '<rss><channel><item><title>Story 1</title><link>https://example.org/story-1</link><description>Summary</description></item></channel></rss>');
      }
      return httpReply(url, '<article><h1>Story 1</h1><p>' + 'Substantive article text. '.repeat(20) + '</p></article>', { headers: { 'content-type': 'text/html' } });
    };
    const feedParams = {
      transport: outageTransport,
      feeds: [{ name: 'Blog', url: 'https://example.org/feed.xml', kind: 'rss' as const }],
      llmConfig: modelConfig,
      chatTransport: model(),
      date: '2026-12-04',
      language: 'en' as const,
      topN: 3,
    };
    await expect(store2.run(feedParams)).rejects.toThrow(/unavailable|不可用/i);
    expect((await store2.load()).runs).toHaveLength(0);
    online = true;
    const recovered = await store2.run(feedParams, { retryFailed: true });
    expect(recovered.items).toHaveLength(1);

    // 3. P2-3: Two aliases redirecting to the same article both succeed -> 0 failed extractions in shortfallReason
    const canonical = 'https://example.org/canonical';
    const aliasTransport: HttpTransport = async ({ url }) => {
      if (url.endsWith('/alias-a') || url.endsWith('/alias-b')) {
        return httpReply(url, '', { status: 302, headers: { location: canonical } });
      }
      return httpReply(url, '<article><h1>Canonical</h1><p>' + 'Real body content here. '.repeat(25) + '</p></article>', { headers: { 'content-type': 'text/html' } });
    };
    const aliasPost = vi.fn<ChatPostTransport>()
      .mockResolvedValueOnce(jsonCompletion({ ids: [1, 2] }))
      .mockResolvedValueOnce(jsonCompletion({
        items: [{ id: 1, coreTakeaway: 'Key', whyForYou: 'Fit', topic: 'Tech', readingMinutes: 5 }],
        shortfallReason: '',
      }));
    const dedupRun = await runDiscoveryV2Pipeline({
      transport: aliasTransport,
      candidates: [
        { url: 'https://example.org/alias-a', title: 'Alias A', source: 'S', snippet: 'A' },
        { url: 'https://example.org/alias-b', title: 'Alias B', source: 'S', snippet: 'B' },
      ],
      llmConfig: modelConfig,
      chatTransport: aliasPost,
      date: '2026-12-04',
      language: 'en',
      topN: 3,
    });
    expect(dedupRun.shortfallReason).not.toContain('failed body extraction');

    // 4. Round 4 P1-6 + P1-7: final save failure stages durably across restart (0 extra ranking POSTs),
    // and all-429 shortlisted body fetches fail attempt rather than locking the day at 0.
    const files3 = new CasFiles();
    const store3 = new DiscoveryV2Store(files3, 'Guanlan', () => created);
    const post3 = model();
    files3.beforeWrite = (p, contents) => {
      if (p === statePath && JSON.parse(contents).runs.length > 0) throw new Error('disk busy');
    };
    await expect(store3.run(params(post3))).rejects.toThrow();
    expect(post3).toHaveBeenCalledTimes(2);
    files3.beforeWrite = undefined;
    const restartedStore3 = new DiscoveryV2Store(files3, 'Guanlan', () => created);
    const recovered3 = await restartedStore3.run(params(post3));
    expect(recovered3.items).toHaveLength(1);
    expect(post3).toHaveBeenCalledTimes(2);

    const files4 = new CasFiles();
    const store4 = new DiscoveryV2Store(files4, 'Guanlan', () => created);
    let body429 = true;
    const bodyOutageTransport: HttpTransport = async ({ url }) =>
      body429 ? httpReply(url, 'rate limited', { status: 429 }) : bodyTransport({ url });
    const post4 = vi.fn<ChatPostTransport>()
      .mockResolvedValueOnce(jsonCompletion({ ids: [1] }))
      .mockResolvedValueOnce(jsonCompletion({ items: [featured(1)] }));
    await expect(store4.run({ ...params(post4), transport: bodyOutageTransport })).rejects.toThrow(/transiently|受限/i);
    expect((await store4.load()).runs).toHaveLength(0);
    body429 = false;
    const recovered4 = await store4.run({ ...params(post4), transport: bodyOutageTransport }, { retryFailed: true });
    expect(recovered4.items).toHaveLength(1);
    expect(post4).toHaveBeenCalledTimes(2);
  });

  it('Round 5 P1-5 & P1-6: recovers pending paid runs across midnight via state.json or pending.json, fails on mixed 404/429 zero-body outage, and ignores invalid-JSON Firebase 200 replies', async () => {
    // 1. Midnight rollover recovery via state.json
    const filesState = new CasFiles();
    let clock = new Date('2026-12-04T23:59:00.000Z');
    const day1Store = new DiscoveryV2Store(filesState, 'Guanlan', () => clock);
    const postState = model();
    filesState.beforeWrite = (p, contents) => {
      if (p === statePath && JSON.parse(contents).runs.length > 0) throw new Error('disk full');
    };
    await expect(day1Store.run({ ...params(postState), date: '2026-12-04' })).rejects.toThrow();
    filesState.beforeWrite = undefined;
    clock = new Date('2026-12-05T00:05:00.000Z');
    const day2Store = new DiscoveryV2Store(filesState, 'Guanlan', () => clock);
    expect((await day2Store.loadPendingRun())?.date).toBe('2026-12-04');
    const savedFromState = await day2Store.retryPendingSave();
    expect(savedFromState?.date).toBe('2026-12-04');
    expect(savedFromState?.items).toHaveLength(1);
    expect(postState).toHaveBeenCalledTimes(2);

    // 2. Midnight rollover recovery via fallback pending.json when state.json itself rejects
    const filesFallback = new CasFiles();
    let clock2 = new Date('2026-12-04T23:59:00.000Z');
    const day1Fallback = new DiscoveryV2Store(filesFallback, 'Guanlan', () => clock2);
    const postFallback = model();
    let failStateSaves = false;
    filesFallback.beforeWrite = (p, contents) => {
      if (p === statePath && (failStateSaves || JSON.parse(contents).runs.length > 0)) {
        failStateSaves = true;
        throw new Error('state.json locked');
      }
    };
    await expect(day1Fallback.run({ ...params(postFallback), date: '2026-12-04' })).rejects.toThrow();
    filesFallback.beforeWrite = undefined;
    clock2 = new Date('2026-12-05T00:10:00.000Z');
    const day2Fallback = new DiscoveryV2Store(filesFallback, 'Guanlan', () => clock2);
    expect((await day2Fallback.loadPendingRun())?.date).toBe('2026-12-04');
    const savedFromFallback = await day2Fallback.retryPendingSave();
    expect(savedFromFallback?.date).toBe('2026-12-04');
    expect(postFallback).toHaveBeenCalledTimes(2);

    // 3. Mixed 404 + 429 zero-body outage marks attempt failed instead of locking day at 0
    const filesMixed = new CasFiles();
    const storeMixed = new DiscoveryV2Store(filesMixed, 'Guanlan', () => created);
    const postMixed = vi.fn<ChatPostTransport>().mockResolvedValueOnce(jsonCompletion({ ids: [1, 2] }));
    const mixedTransport: HttpTransport = async ({ url }) =>
      url === candidate(1).url
        ? httpReply(url, 'not found', { status: 404 })
        : httpReply(url, 'rate limited', { status: 429 });
    await expect(storeMixed.run({
      ...params(postMixed, [candidate(1), candidate(2)]),
      transport: mixedTransport,
    })).rejects.toThrow(/transiently|受限/i);
    expect((await storeMixed.load()).runs).toHaveLength(0);

    // 4. Firebase HTTP 200 with invalid JSON must NOT count as storySuccesses
    const filesFb = new CasFiles();
    const storeFb = new DiscoveryV2Store(filesFb, 'Guanlan', () => created);
    const badFbTransport: HttpTransport = async ({ url }) => {
      if (url.includes('algolia.com')) return httpReply(url, 'down', { status: 503 });
      if (url.includes('topstories.json')) return httpReply(url, '[101, 102]');
      return httpReply(url, '<html>gateway error</html>', { status: 200 });
    };
    await expect(storeFb.run({
      transport: badFbTransport,
      feeds: [{ name: 'HN', url: 'https://hn.algolia.com/api/v1/search?tags=front_page', kind: 'hn-algolia' }],
      llmConfig: modelConfig,
      chatTransport: model(),
      date,
      language: 'en',
      topN: 3,
    })).rejects.toThrow(/unavailable|不可用/i);
    expect((await storeFb.load()).runs).toHaveLength(0);
  });

  it('Round 6 P1-4, P1-5, P1-6: recovers legacy pending-YYYY-MM-DD.json by default, rejects Firebase HTTP 200 JSON error objects, and checkpoints Stage 1 shortlist before Stage 2 body failure', async () => {
    // 1. P1-4: Upgrade compatibility for legacy pending-YYYY-MM-DD.json (same day & across midnight, no date arg)
    const filesLegacy = new CasFiles();
    const attemptId = '11111111-1111-4111-8111-111111111111';
    const legacyRun = {
      date: '2026-12-04',
      generatedAt: '2026-12-04T23:55:00.000Z',
      language: 'en' as const,
      topN: 3,
      candidateCount: 2,
      shortlistedCount: 1,
      fetchedBodyCount: 1,
      items: [{
        url: candidate(1).url,
        title: candidate(1).title,
        source: candidate(1).source,
        coreTakeaway: 'Saved across upgrade',
        whyForYou: 'Matches interest',
        topic: 'Systems',
        readingMinutes: 5,
        coverage: 'article' as const,
      }],
      shortfallReason: 'Only 1 item',
    };
    filesLegacy.files.set(statePath, JSON.stringify({
      schema: 1,
      runs: [],
      feedback: [],
      dismissedUrls: [],
      tasteMemory: '',
      attempts: [{ date: '2026-12-04', id: attemptId, status: 'started', expiresAt: '2026-12-05T02:00:00.000Z' }],
    }));
    filesLegacy.files.set(
      'Guanlan/_工作台/discovery-v2/pending-2026-12-04.json',
      JSON.stringify({ schema: 1, pending: { attemptId, run: legacyRun } }),
    );
    // Same-day default loadPendingRun()
    const sameDayStore = new DiscoveryV2Store(filesLegacy, 'Guanlan', () => new Date('2026-12-04T23:58:00.000Z'));
    expect((await sameDayStore.loadPendingRun())?.date).toBe('2026-12-04');
    // Cross-midnight default loadPendingRun() & retryPendingSave()
    const nextDayStore = new DiscoveryV2Store(filesLegacy, 'Guanlan', () => new Date('2026-12-05T08:00:00.000Z'));
    expect((await nextDayStore.loadPendingRun())?.date).toBe('2026-12-04');
    const savedLegacy = await nextDayStore.retryPendingSave();
    expect(savedLegacy?.date).toBe('2026-12-04');
    expect(savedLegacy?.items).toHaveLength(1);
    expect((await nextDayStore.load()).runs).toHaveLength(1);

    // 2. P1-5: Firebase HTTP 200 JSON error objects must NOT count as valid items or lock the day at 0
    const filesFbErr = new CasFiles();
    const storeFbErr = new DiscoveryV2Store(filesFbErr, 'Guanlan', () => created);
    const errObjTransport: HttpTransport = async ({ url }) => {
      if (url.includes('algolia.com')) return httpReply(url, 'down', { status: 503 });
      if (url.includes('topstories.json')) return httpReply(url, '[101, 102]');
      return httpReply(url, JSON.stringify({ error: 'Permission denied' }), { status: 200 });
    };
    await expect(storeFbErr.run({
      transport: errObjTransport,
      feeds: [{ name: 'HN', url: 'https://hn.algolia.com/api/v1/search?tags=front_page', kind: 'hn-algolia' }],
      llmConfig: modelConfig,
      chatTransport: model(),
      date,
      language: 'en',
      topN: 3,
    })).rejects.toThrow(/unavailable|不可用/i);
    expect((await storeFbErr.load()).runs).toHaveLength(0);

    // 3. P1-6: Mixed 404/429 Stage-2 body outage persists Stage-1 shortlist so retry makes ONLY 2 total model POSTs
    const filesStage1 = new CasFiles();
    const storeStage1 = new DiscoveryV2Store(filesStage1, 'Guanlan', () => created);
    const postStage1 = vi.fn<ChatPostTransport>()
      .mockResolvedValueOnce(jsonCompletion({ ids: [1, 2] }))
      .mockResolvedValueOnce(jsonCompletion({ items: [featured(2)] }));
    let rateLimited = true;
    const mixedRecoveryTransport: HttpTransport = async ({ url }) => {
      if (url === candidate(1).url) return httpReply(url, 'not found', { status: 404 });
      if (rateLimited) return httpReply(url, 'rate limited', { status: 429 });
      return httpReply(url, html, { headers: { 'content-type': 'text/html' } });
    };
    await expect(storeStage1.run({
      ...params(postStage1, [candidate(1), candidate(2)]),
      transport: mixedRecoveryTransport,
    })).rejects.toThrow(/transiently|受限/i);
    expect(postStage1).toHaveBeenCalledTimes(1);

    rateLimited = false;
    const restartedStage1 = new DiscoveryV2Store(filesStage1, 'Guanlan', () => created);
    const recoveredStage1 = await restartedStage1.run({
      ...params(postStage1, [candidate(1), candidate(2)]),
      transport: mixedRecoveryTransport,
    }, { retryFailed: true });
    expect(recoveredStage1.items).toHaveLength(1);
    expect(postStage1).toHaveBeenCalledTimes(2);
  });

  it('Round 7 P1-2, P1-7, P1-10, P2-1, P2-2, P2-3: fails closed on checkpoint storage failure, rejects nav-only pages, wires Reddit/Podcast/web-search, rejects malformed Firebase arrays, filters excluded resumed shortlists before fetch, and allows rating pending picks', async () => {
    // P1-2: Allow initial attempt write, fail every subsequent write -> stops after Stage 1 (1 model POST, never bills Stage 3)
    const filesNoCp = new CasFiles();
    const storeNoCp = new DiscoveryV2Store(filesNoCp, 'Guanlan', () => created);
    let writeCount = 0;
    filesNoCp.beforeWrite = () => {
      writeCount++;
      if (writeCount > 1) throw new Error('disk read-only');
    };
    const postNoCp = model();
    await expect(storeNoCp.run(params(postNoCp))).rejects.toThrow(/disk read-only|保存失败/);
    expect(postNoCp).toHaveBeenCalledTimes(1);

    // P1-7: Navigation-only 3-link page must NOT count as a fetched article body or trigger paid ranking
    const navHtml = '<html><head><title>Nav</title></head><body><nav><a href="/a">Navigation Home Link</a> <a href="/b">Navigation Docs Link</a> <a href="/c">Navigation Pricing Link</a></nav></body></html>';
    const bareLinksHtml = '<html><head><title>Menu</title></head><body><ul><li><a href="/a">First Menu Destination</a></li><li><a href="/b">Second Menu Destination</a></li><li><a href="/c">Third Menu Destination</a></li></ul></body></html>';
    const postNav = vi.fn<ChatPostTransport>().mockResolvedValueOnce(jsonCompletion({ ids: [1, 2] }));
    const navRun = await runDiscoveryV2Pipeline({
      ...params(postNav, [candidate(1), candidate(2)]),
      transport: async ({ url }) => httpReply(url, url === candidate(1).url ? navHtml : bareLinksHtml, { headers: { 'content-type': 'text/html' } }),
    });
    expect(navRun.fetchedBodyCount).toBe(0);
    expect(navRun.items).toHaveLength(0);
    expect(postNav).toHaveBeenCalledTimes(1);

    // P1-10: Default feed pool includes Podcast feeds (broken unauthenticated Reddit .rss removed from defaults; custom Reddit feeds still recognized), and optional webSearchCandidates mixes into pool
    expect(DEFAULT_DISCOVERY_FEEDS.some(f => f.kind === 'podcast')).toBe(true);
    expect(parseDiscoveryFeedsSetting('Reddit · LocalLLaMA | https://www.reddit.com/r/LocalLLaMA/.rss')[0]?.kind).toBe('reddit');
    const mixedPool = await collectDiscoveryCandidates(
      async ({ url }) => httpReply(url, '<rss><channel><title>Feed</title><item><title>RSS Item</title><link>https://rss.example.org/1</link><description>Body</description></item></channel></rss>'),
      {
        feeds: [{ name: 'RSS', url: 'https://rss.example.org/feed.xml', kind: 'rss' }],
        webSearchCandidates: async () => [{
          url: 'https://web.example.org/found', title: 'Web Search Pick', source: 'DeepSeek Web', snippet: 'Fresh evidence',
        }],
      },
    );
    expect(mixedPool.map(c => c.url)).toEqual(expect.arrayContaining(['https://rss.example.org/1', 'https://web.example.org/found']));

    // P2-1: Firebase malformed topstories [null, "invalid", -1] throws instead of empty successful run
    const filesMalformed = new CasFiles();
    const storeMalformed = new DiscoveryV2Store(filesMalformed, 'Guanlan', () => created);
    await expect(storeMalformed.run({
      transport: async ({ url }) => url.includes('algolia.com')
        ? httpReply(url, 'down', { status: 503 })
        : httpReply(url, '[null,"invalid",-1]'),
      feeds: [{ name: 'HN', url: 'https://hn.algolia.com/api/v1/search?tags=front_page', kind: 'hn-algolia' }],
      llmConfig: modelConfig,
      chatTransport: model(),
      date,
      language: 'en',
      topN: 3,
    })).rejects.toThrow(/unavailable|不可用/i);

    // P2-2: Resumed Stage-1 shortlist filters excluded URL BEFORE fetching so a redirect cannot bypass exclusion
    const fetchedUrls: string[] = [];
    const postResumeExcl = vi.fn<ChatPostTransport>();
    const resumedExclRun = await runDiscoveryV2Pipeline({
      ...params(postResumeExcl),
      excludeUrls: [candidate(1).url],
      checkpoint: {
        candidateCount: 1,
        shortlistedCount: 1,
        failedExtractionCount: 0,
        previews: [],
        shortlisted: [{ id: 1, candidate: candidate(1) }],
      },
      transport: async ({ url }) => {
        fetchedUrls.push(url);
        return httpReply(url, html, { headers: { 'content-type': 'text/html' } });
      },
    });
    expect(fetchedUrls).toHaveLength(0);
    expect(resumedExclRun.items).toHaveLength(0);
    expect(postResumeExcl).toHaveBeenCalledTimes(0);

    // P2-3: Pending Discovery picks can be rated via recordFeedback without "Could not find the recommendation to rate"
    const filesPendVote = new CasFiles();
    const storePendVote = new DiscoveryV2Store(filesPendVote, 'Guanlan', () => created);
    const postPendVote = model();
    filesPendVote.beforeWrite = (p, contents) => {
      if (p === statePath && JSON.parse(contents).runs.length > 0) throw new Error('temp save failure');
    };
    await expect(storePendVote.run(params(postPendVote))).rejects.toThrow();
    filesPendVote.beforeWrite = undefined;
    const taste = await storePendVote.recordFeedback(candidate(1).url, 'up', 'en');
    expect(taste).toContain('Show more Systems');
  });

  it('Round 8 P0-2 & P1-6: marks paid web-search timeout as unknown, checkpoints web-search candidates across Stage 1 429, and rejects cookie consent boilerplate as article evidence', async () => {
    // P0-2 (A): Paid web-search timeout + feed outage persists status='unknown' so ordinary retry cannot re-bill
    const filesWsTimeout = new CasFiles();
    const storeWsTimeout = new DiscoveryV2Store(filesWsTimeout, 'Guanlan', () => created);
    let wsCalls = 0;
    const timeoutWs = async () => {
      wsCalls++;
      throw new Error('联网检索响应超时，结果未知且可能计费；本批不自动重发');
    };
    const downFeedTransport: HttpTransport = async ({ url }) => httpReply(url, 'down', { status: 503 });
    await expect(storeWsTimeout.run({
      transport: downFeedTransport,
      feeds: [{ name: 'RSS', url: 'https://rss.example.org/feed.xml', kind: 'rss' }],
      webSearchCandidates: timeoutWs,
      llmConfig: modelConfig,
      chatTransport: model(),
      date,
      language: 'en',
      topN: 3,
    })).rejects.toThrow(/超时/);
    expect((await storeWsTimeout.load()).attempts[0]?.status).toBe('unknown');
    expect(wsCalls).toBe(1);
    // Ordinary retry (retryFailed: true, retryUnknown: false) MUST be blocked with 0 extra web-search calls
    await expect(storeWsTimeout.run({
      transport: downFeedTransport,
      feeds: [{ name: 'RSS', url: 'https://rss.example.org/feed.xml', kind: 'rss' }],
      webSearchCandidates: timeoutWs,
      llmConfig: modelConfig,
      chatTransport: model(),
      date,
      language: 'en',
      topN: 3,
    }, { retryFailed: true })).rejects.toThrow(/unknown/i);
    expect(wsCalls).toBe(1);

    // P0-2 (B): Successful paid web search + Stage 1 429 checkpoints candidates so retry makes ONLY 1 web search call
    const filesWs429 = new CasFiles();
    const storeWs429 = new DiscoveryV2Store(filesWs429, 'Guanlan', () => created);
    let wsSuccessCalls = 0;
    const goodWs = async () => {
      wsSuccessCalls++;
      return [candidate(1)];
    };
    const post429ThenOk = vi.fn<ChatPostTransport>()
      .mockResolvedValueOnce({ status: 429, text: 'rate limit' })
      .mockResolvedValueOnce(jsonCompletion({ ids: [1] }))
      .mockResolvedValueOnce(jsonCompletion({ items: [featured(1)] }));
    await expect(storeWs429.run({
      transport: async ({ url }) => url.includes('feed.xml')
        ? httpReply(url, 'down', { status: 503 })
        : bodyTransport({ url }),
      feeds: [{ name: 'RSS', url: 'https://rss.example.org/feed.xml', kind: 'rss' }],
      webSearchCandidates: goodWs,
      llmConfig: modelConfig,
      chatTransport: post429ThenOk,
      date,
      language: 'en',
      topN: 3,
    })).rejects.toThrow();
    expect(wsSuccessCalls).toBe(1);
    const recoveredWs = await storeWs429.run({
      transport: async ({ url }) => url.includes('feed.xml')
        ? httpReply(url, 'down', { status: 503 })
        : bodyTransport({ url }),
      feeds: [{ name: 'RSS', url: 'https://rss.example.org/feed.xml', kind: 'rss' }],
      webSearchCandidates: goodWs,
      llmConfig: modelConfig,
      chatTransport: post429ThenOk,
      date,
      language: 'en',
      topN: 3,
    }, { retryFailed: true });
    expect(recoveredWs.items).toHaveLength(1);
    expect(wsSuccessCalls).toBe(1);

    // P1-6: Empty article shell with cookie consent dialog must NOT count as fetchedBodyCount or reach Stage 3 ranking
    const cookieHtml = '<html><head><title>Article</title></head><body><article></article><div role="dialog" class="cookie-banner"><p>We use cookies to improve your browsing experience and personalize content. Click Accept All Cookies or Manage Cookie Preferences.</p><p>Your privacy choices include necessary cookies, analytics cookies, and marketing cookies.</p></div></body></html>';
    const postConsent = vi.fn<ChatPostTransport>().mockResolvedValueOnce(jsonCompletion({ ids: [1] }));
    const consentRun = await runDiscoveryV2Pipeline({
      ...params(postConsent, [candidate(1)]),
      transport: async ({ url }) => httpReply(url, cookieHtml, { headers: { 'content-type': 'text/html' } }),
    });
    expect(consentRun.fetchedBodyCount).toBe(0);
    expect(consentRun.items).toHaveLength(0);
    expect(postConsent).toHaveBeenCalledTimes(1);
  });

  it('Round 9 P0-1, P0-2, P0-3, P1-5, P1-6, P1-7: blocks ambiguous HTTP 408/502/504 search retries, marks dual checkpoint loss unknown, stops superseded Stage 3, preserves Kubernetes prose, drops JS shells, and rejects out-of-range shortlist IDs', async () => {
    // P0-1: HTTP 408 / 502 / 504 from DeepSeek search + feed outage persists status='unknown' and blocks ordinary retry
    for (const status of [408, 502, 504] as const) {
      const filesAmb = new CasFiles();
      const storeAmb = new DiscoveryV2Store(filesAmb, 'Guanlan', () => created);
      let calls = 0;
      const wsAmb = async () => {
        calls++;
        throw new Error(`DeepSeek联网检索返回HTTP ${status}；本批不自动重发`);
      };
      const downFeed: HttpTransport = async ({ url }) => httpReply(url, 'down', { status: 503 });
      await expect(storeAmb.run({
        transport: downFeed,
        feeds: [{ name: 'RSS', url: 'https://rss.example.org/feed.xml', kind: 'rss' }],
        webSearchCandidates: wsAmb,
        llmConfig: modelConfig,
        chatTransport: model(),
        date,
        language: 'en',
        topN: 3,
      })).rejects.toThrow();
      expect((await storeAmb.load()).attempts[0]?.status).toBe('unknown');
      // Fresh store after restart rejects ordinary retry with 0 extra web-search POSTs
      const reopened = new DiscoveryV2Store(filesAmb, 'Guanlan', () => created);
      await expect(reopened.run({
        transport: downFeed,
        feeds: [{ name: 'RSS', url: 'https://rss.example.org/feed.xml', kind: 'rss' }],
        webSearchCandidates: wsAmb,
        llmConfig: modelConfig,
        chatTransport: model(),
        date,
        language: 'en',
        topN: 3,
      }, { retryFailed: true })).rejects.toThrow(/unknown/i);
      expect(calls).toBe(1);
    }

    // P0-2: Stage 1 returns -> both checkpoint writes fail -> failure-status write succeeds -> fresh store MUST block ordinary retry (status='unknown')
    const filesCpFail = new CasFiles();
    const storeCpFail = new DiscoveryV2Store(filesCpFail, 'Guanlan', () => created);
    const postCpFail = vi.fn<ChatPostTransport>()
      .mockResolvedValueOnce(jsonCompletion({ ids: [1] }))
      .mockResolvedValueOnce(jsonCompletion({ ids: [1] }));
    let allowFailureWrite = false;
    let stateWriteCount = 0;
    filesCpFail.beforeWrite = (p) => {
      if (p === statePath) {
        stateWriteCount++;
        if (stateWriteCount === 1) return; // allow initial claim
        if (!allowFailureWrite) {
          allowFailureWrite = true; // fail checkpoint write on state.json, allow subsequent saveFailure
          throw new Error('transient checkpoint write failure');
        }
      }
      if (p.includes('checkpoint-')) {
        throw new Error('fallback checkpoint write failure');
      }
    };
    await expect(storeCpFail.run(params(postCpFail, [candidate(1)]))).rejects.toThrow();
    filesCpFail.beforeWrite = undefined;
    expect(postCpFail).toHaveBeenCalledTimes(1);
    expect((await storeCpFail.load()).attempts[0]?.status).toBe('unknown');
    const reopenedCp = new DiscoveryV2Store(filesCpFail, 'Guanlan', () => created);
    await expect(reopenedCp.run(params(postCpFail, [candidate(1)]), { retryFailed: true })).rejects.toThrow(/unknown/i);
    expect(postCpFail).toHaveBeenCalledTimes(1);

    // P0-3: Superseded attempt A paused during body extraction MUST NOT send Stage 3 POST after B finishes
    const filesSup = new CasFiles();
    let supClock = new Date('2026-12-04T06:00:00.000Z');
    const storeA = new DiscoveryV2Store(filesSup, 'Guanlan', () => supClock);
    const storeB = new DiscoveryV2Store(filesSup, 'Guanlan', () => supClock);
    let releaseBodyA!: () => void;
    const bodyGateA = new Promise<void>(r => { releaseBodyA = r; });
    let enteredBodyA!: () => void;
    const bodyEnteredA = new Promise<void>(r => { enteredBodyA = r; });
    const postA = vi.fn<ChatPostTransport>()
      .mockResolvedValueOnce(jsonCompletion({ ids: [1] }))
      .mockResolvedValueOnce(jsonCompletion({ items: [featured(1)] }));
    const runAPromise = storeA.run({
      ...params(postA, [candidate(1)]),
      transport: async ({ url }) => {
        enteredBodyA();
        await bodyGateA;
        return httpReply(url, html, { headers: { 'content-type': 'text/html' } });
      },
    });
    await bodyEnteredA;
    // Advance clock past A's lease expiry and let B take over with retryUnknown: true and finish
    supClock = new Date('2026-12-04T09:00:00.000Z');
    const postB = vi.fn<ChatPostTransport>()
      .mockResolvedValueOnce(jsonCompletion({ items: [featured(1)] }));
    const runB = await storeB.run(params(postB, [candidate(1)]), { retryUnknown: true });
    expect(runB.items).toHaveLength(1);
    releaseBodyA();
    await expect(runAPromise).rejects.toThrow(/superseded|取代/i);
    expect(postA).toHaveBeenCalledTimes(1); // Only Stage 1 before being superseded; ZERO Stage 3 POST!

    // P1-5: Substantive single-paragraph Kubernetes article mentioning "manage settings" is NOT dropped as consent boilerplate
    const k8sHtml = '<html><head><title>Kubernetes Controllers</title></head><body><main><p>Kubernetes operators use reconciliation loops to manage settings across distributed clusters, continuously comparing observed pod states with desired manifests and rolling out declarative configuration updates without downtime.</p></main></body></html>';
    const postK8s = vi.fn<ChatPostTransport>()
      .mockResolvedValueOnce(jsonCompletion({ ids: [1] }))
      .mockResolvedValueOnce(jsonCompletion({ items: [featured(1)] }));
    const k8sRun = await runDiscoveryV2Pipeline({
      ...params(postK8s, [candidate(1)]),
      transport: async ({ url }) => httpReply(url, k8sHtml, { headers: { 'content-type': 'text/html' } }),
    });
    expect(k8sRun.fetchedBodyCount).toBe(1);
    expect(k8sRun.items).toHaveLength(1);

    // P1-6: JavaScript-required shell page inside <main> MUST NOT count as extracted body or reach Stage 3 ranking
    const jsShellHtml = '<html><head><title>App</title></head><body><main><p>Please enable JavaScript in your browser to view this application. Try refreshing the page or contact support if the problem persists.</p></main></body></html>';
    const postJs = vi.fn<ChatPostTransport>().mockResolvedValueOnce(jsonCompletion({ ids: [1] }));
    const jsRun = await runDiscoveryV2Pipeline({
      ...params(postJs, [candidate(1)]),
      transport: async ({ url }) => httpReply(url, jsShellHtml, { headers: { 'content-type': 'text/html' } }),
    });
    expect(jsRun.fetchedBodyCount).toBe(0);
    expect(jsRun.items).toHaveLength(0);
    expect(postJs).toHaveBeenCalledTimes(1);

    // P1-7: Invalid out-of-range shortlist IDs ({"ids":[999]}) reject instead of finalizing a zero-result daily run
    const filesBadId = new CasFiles();
    const storeBadId = new DiscoveryV2Store(filesBadId, 'Guanlan', () => created);
    const postBadId = vi.fn<ChatPostTransport>().mockResolvedValueOnce(jsonCompletion({ ids: [999] }));
    await expect(storeBadId.run(params(postBadId, [candidate(1)]))).rejects.toThrow(/usable discovery result|可用的跨界精选/);
    expect((await storeBadId.load()).runs).toHaveLength(0);

    // Round 10 hardening: Chinese HTTP 401/429 falls back cleanly to healthy RSS (NOT unknown), legitimate JS/cookie technical prose survives, and all-invalid Stage 3 IDs reject instead of finalizing
    const files401 = new CasFiles();
    const store401 = new DiscoveryV2Store(files401, 'Guanlan', () => created);
    const post401 = model();
    const run401 = await store401.run({
      transport: async ({ url }) => url.includes('feed.xml')
        ? httpReply(url, '<rss version="2.0"><channel><title>T</title><item><title>Good</title><link>https://example.org/post-1</link><description>Body</description></item></channel></rss>', { headers: { 'content-type': 'application/rss+xml' } })
        : bodyTransport({ url }),
      feeds: [{ name: 'RSS', url: 'https://rss.example.org/feed.xml', kind: 'rss' }],
      webSearchCandidates: async () => { throw new Error('DeepSeek联网检索返回HTTP 429；本批不自动重发'); },
      llmConfig: modelConfig,
      chatTransport: post401,
      date,
      language: 'zh',
      topN: 3,
    });
    expect(run401.items).toHaveLength(1);

    for (const [title, prose] of [
      ['Browser Benchmark', 'JavaScript is disabled in the benchmark browser so the harness can measure how streaming HTML alone affects startup latency. Without JavaScript enabled, p95 startup fell from 810 to 460 milliseconds across ten cold runs.'],
      ['Load Testing', 'We use cookies as test identifiers in our load harness to distinguish a warm edge hit from a fresh connection; tracking each sample this way reduced the measured variance by 35 percent.'],
    ] as const) {
      const pModel = model();
      const pRun = await runDiscoveryV2Pipeline({
        ...params(pModel, [candidate(1)]),
        transport: async ({ url }) => httpReply(url, `<html><head><title>${title}</title></head><body><article><p>${prose}</p></article></body></html>`, { headers: { 'content-type': 'text/html' } }),
      });
      expect(pRun.fetchedBodyCount).toBe(1);
      expect(pRun.items).toHaveLength(1);
    }

    const filesBadStage3 = new CasFiles();
    const storeBadStage3 = new DiscoveryV2Store(filesBadStage3, 'Guanlan', () => created);
    const postBadStage3 = vi.fn<ChatPostTransport>()
      .mockResolvedValueOnce(jsonCompletion({ ids: [1] }))
      .mockResolvedValueOnce(jsonCompletion({ items: [featured(999)] }));
    await expect(storeBadStage3.run(params(postBadStage3, [candidate(1)]))).rejects.toThrow(/usable discovery result|可用的跨界精选/);
    expect((await storeBadStage3.load()).runs).toHaveLength(0);

    // Round 11 P0-1, P1-1, P1-2:
    // P0-1: Two adjacent dates staging pending runs on state.json write outage MUST BOTH recover after restart
    const filesAdj = new CasFiles();
    filesAdj.beforeWrite = (p, data) => {
      if (p === statePath) {
        const parsed = JSON.parse(data);
        if (parsed.runs.length > 0 || parsed.attempts.some((a: { pendingRun?: unknown }) => Boolean(a.pendingRun))) {
          throw new Error('state write outage');
        }
      }
    };
    const storeDay1 = new DiscoveryV2Store(filesAdj, 'Guanlan', () => new Date('2026-12-05T06:00:00.000Z'));
    const storeDay2 = new DiscoveryV2Store(filesAdj, 'Guanlan', () => new Date('2026-12-06T06:00:00.000Z'));
    await expect(storeDay1.run({ ...params(model(), [candidate(1)]), date: '2026-12-05' })).rejects.toThrow();
    await expect(storeDay2.run({ ...params(model(), [candidate(2)]), date: '2026-12-06' })).rejects.toThrow();
    filesAdj.beforeWrite = undefined;
    const reopen1 = new DiscoveryV2Store(filesAdj, 'Guanlan', () => new Date('2026-12-06T07:00:00.000Z'));
    const rec1 = await reopen1.retryPendingSave('2026-12-05');
    const rec2 = await new DiscoveryV2Store(filesAdj, 'Guanlan', () => new Date('2026-12-06T07:00:00.000Z')).retryPendingSave('2026-12-06');
    expect(rec1?.date).toBe('2026-12-05');
    expect(rec2?.date).toBe('2026-12-06');

    // P1-1: Superseded attempt A writing fallback checkpoint during state-read outage CANNOT replace active attempt B's shortlist
    const filesCpRace = new CasFiles();
    let cpClock = new Date('2026-12-06T06:00:00.000Z');
    const stCpA = new DiscoveryV2Store(filesCpRace, 'Guanlan', () => cpClock);
    const stCpB = new DiscoveryV2Store(filesCpRace, 'Guanlan', () => cpClock);
    let releaseStage1A!: () => void;
    const stage1GateA = new Promise<void>(r => { releaseStage1A = r; });
    let enteredStage1A!: () => void;
    const stage1EnteredA = new Promise<void>(r => { enteredStage1A = r; });
    const postCpA = vi.fn<ChatPostTransport>().mockImplementationOnce(async () => {
      enteredStage1A();
      await stage1GateA;
      return jsonCompletion({ ids: [1] });
    });
    const runCpA = stCpA.run(params(postCpA, [candidate(1), candidate(2)]));
    await stage1EnteredA;
    cpClock = new Date('2026-12-06T09:00:00.000Z');
    // B takes over, stages candidate 2 shortlist to fallback while state.json write fails, then fails body fetch
    filesCpRace.beforeWrite = (p, data) => {
      if (p === statePath && JSON.parse(data).attempts.some((a: { checkpoint?: unknown }) => Boolean(a.checkpoint))) {
        throw new Error('state checkpoint write outage');
      }
    };
    const postCpB = vi.fn<ChatPostTransport>().mockResolvedValueOnce(jsonCompletion({ ids: [2] }));
    await expect(stCpB.run({
      ...params(postCpB, [candidate(1), candidate(2)]),
      transport: async ({ url }) => httpReply(url, 'down', { status: 503 }),
    }, { retryUnknown: true })).rejects.toThrow();
    // Inject state-read outage while A's late Stage 1 returns and writes fallback checkpoint for candidate 1
    const origReadCp = filesCpRace.read.bind(filesCpRace);
    filesCpRace.read = async p => {
      if (p === statePath) throw new Error('state read outage');
      return origReadCp(p);
    };
    releaseStage1A();
    await expect(runCpA).rejects.toThrow();
    filesCpRace.read = origReadCp;
    filesCpRace.beforeWrite = undefined;
    // Fresh retry MUST resume B's shortlisted candidate 2, NOT A's candidate 1!
    const postCpRetry = vi.fn<ChatPostTransport>().mockResolvedValueOnce(jsonCompletion({ items: [featured(2)] }));
    const resumedCp = await new DiscoveryV2Store(filesCpRace, 'Guanlan', () => cpClock)
      .run(params(postCpRetry, [candidate(1), candidate(2)]), { retryFailed: true, retryUnknown: true });
    expect(resumedCp.items.map(i => i.url)).toEqual([candidate(2).url]);

    // P1-2: Short browser/JS disabled notice and short cookie/privacy notice are BOTH rejected before Stage 3
    for (const noticeHtml of [
      '<html><head><title>App</title></head><body><main><p>JavaScript is disabled in your browser. Page unavailable.</p></main></body></html>',
      '<html><head><title>Site</title></head><body><main><p>We use cookies on this website. Read our privacy statement.</p></main></body></html>',
    ]) {
      const pNotice = vi.fn<ChatPostTransport>().mockResolvedValueOnce(jsonCompletion({ ids: [1] }));
      const noticeRun = await runDiscoveryV2Pipeline({
        ...params(pNotice, [candidate(1)]),
        transport: async ({ url }) => httpReply(url, noticeHtml, { headers: { 'content-type': 'text/html' } }),
      });
      expect(noticeRun.fetchedBodyCount).toBe(0);
      expect(noticeRun.items).toHaveLength(0);
      expect(pNotice).toHaveBeenCalledTimes(1);
    }

    // Round 12 P1-1, P1-2, P1-3:
    // P1-1: Loading Dec 4 and calling retryPendingSave('2026-12-05') commits Dec 5, NOT Dec 4
    const filesDates = new CasFiles();
    filesDates.beforeWrite = (p, data) => {
      if (p === statePath) {
        const parsed = JSON.parse(data);
        if (parsed.runs.length > 0 || parsed.attempts.some((a: { pendingRun?: unknown }) => Boolean(a.pendingRun))) {
          throw new Error('state write outage');
        }
      }
    };
    await expect(new DiscoveryV2Store(filesDates, 'Guanlan', () => new Date('2026-12-04T06:00:00.000Z'))
      .run({ ...params(model(), [candidate(1)]), date: '2026-12-04' })).rejects.toThrow();
    await expect(new DiscoveryV2Store(filesDates, 'Guanlan', () => new Date('2026-12-05T06:00:00.000Z'))
      .run({ ...params(model(), [candidate(2)]), date: '2026-12-05' })).rejects.toThrow();
    filesDates.beforeWrite = undefined;
    const mixedStore = new DiscoveryV2Store(filesDates, 'Guanlan', () => new Date('2026-12-05T07:00:00.000Z'));
    expect((await mixedStore.loadPendingRun('2026-12-04'))?.date).toBe('2026-12-04');
    const committedDec5 = await mixedStore.retryPendingSave('2026-12-05');
    expect(committedDec5?.date).toBe('2026-12-05');
    expect((await mixedStore.load()).runs.map(r => r.date)).toEqual(['2026-12-05']);

    // P1-2: After Dec 5 commits cleanly while fallback cleanup fails, reopening does NOT offer Dec 5 as pending or block Dec 6
    const filesCleanFail = new CasFiles();
    let failStateSave = true;
    filesCleanFail.beforeWrite = (p, data) => {
      if (failStateSave && p === statePath) {
        const parsed = JSON.parse(data);
        if (parsed.runs.length > 0 || parsed.attempts.some((a: { pendingRun?: unknown }) => Boolean(a.pendingRun))) {
          throw new Error('state write outage');
        }
      }
    };
    await expect(new DiscoveryV2Store(filesCleanFail, 'Guanlan', () => new Date('2026-12-05T06:00:00.000Z'))
      .run({ ...params(model(), [candidate(1)]), date: '2026-12-05' })).rejects.toThrow();
    // Allow state.json commit, but fail fallback pending-2026-12-05.json cleanup write!
    failStateSave = false;
    filesCleanFail.beforeWrite = p => {
      if (p.includes('pending-2026-12-05.json')) throw new Error('fallback cleanup failed');
    };
    const committedClean = await new DiscoveryV2Store(filesCleanFail, 'Guanlan', () => new Date('2026-12-05T07:00:00.000Z'))
      .retryPendingSave('2026-12-05');
    expect(committedClean?.date).toBe('2026-12-05');
    filesCleanFail.beforeWrite = undefined;
    const reopenedClean = new DiscoveryV2Store(filesCleanFail, 'Guanlan', () => new Date('2026-12-06T06:00:00.000Z'));
    expect(await reopenedClean.loadPendingRun()).toBeNull();
    const dec6Run = await reopenedClean.run({ ...params(model(), [candidate(2)]), date: '2026-12-06' });
    expect(dec6Run.date).toBe('2026-12-06');

    // P1-3: Troubleshooting article about JavaScript permissions, hydration, and import maps survives,
    // while a JS-required screen with generic reload + status-page instructions is discarded before Stage 3
    const techArticleHtml = '<html><head><title>Debugging Hydration and Import Maps</title></head><body><article><p>When JavaScript is disabled or restricted by a browser permissions policy, client hydration fails and import maps never resolve module specifiers. Profiling the SSR boundary in production showed that deferring non-critical modules cut script parse time by 42%.</p></article></body></html>';
    const postTech = model();
    const techRun = await runDiscoveryV2Pipeline({
      ...params(postTech, [candidate(1)]),
      transport: async ({ url }) => httpReply(url, techArticleHtml, { headers: { 'content-type': 'text/html' } }),
    });
    expect(techRun.fetchedBodyCount).toBe(1);
    expect(techRun.items).toHaveLength(1);

    const statusShellHtml = '<html><head><title>Unavailable</title></head><body><main><p>JavaScript is required to use this app. Please reload this page or check our status page for updates.</p></main></body></html>';
    const postStatusShell = vi.fn<ChatPostTransport>().mockResolvedValueOnce(jsonCompletion({ ids: [1] }));
    const statusShellRun = await runDiscoveryV2Pipeline({
      ...params(postStatusShell, [candidate(1)]),
      transport: async ({ url }) => httpReply(url, statusShellHtml, { headers: { 'content-type': 'text/html' } }),
    });
    expect(statusShellRun.fetchedBodyCount).toBe(0);
    expect(statusShellRun.items).toHaveLength(0);
    expect(postStatusShell).toHaveBeenCalledTimes(1);

    // Round 13 P0-3, P1-1, P1-2:
    // P0-3: Retrying Dec 6 from disk MUST NOT discard Dec 5's in-memory-only output held after dual write outage
    const filesDualDate = new CasFiles();
    // Seed Dec 6 as pending on disk first (from another store instance during state outage)
    filesDualDate.beforeWrite = (p, data) => {
      if (p === statePath) {
        const parsed = JSON.parse(data);
        if (parsed.runs.length > 0 || parsed.attempts.some((a: { pendingRun?: unknown }) => Boolean(a.pendingRun))) {
          throw new Error('state write outage');
        }
      }
    };
    await expect(new DiscoveryV2Store(filesDualDate, 'Guanlan', () => new Date('2026-12-06T06:00:00.000Z'))
      .run({ ...params(model(), [candidate(2)]), date: '2026-12-06' })).rejects.toThrow();
    // Now run Dec 5 in `sharedStore` while BOTH state.json result write AND pending-2026-12-05.json write fail!
    filesDualDate.beforeWrite = (p, data) => {
      if (p === statePath) {
        const parsed = JSON.parse(data);
        if (parsed.runs.length > 0 || parsed.attempts.some((a: { pendingRun?: unknown }) => Boolean(a.pendingRun))) {
          throw new Error('state write outage');
        }
      }
      if (p.includes('pending-2026-12-05.json')) throw new Error('fallback write outage');
    };
    const sharedStore = new DiscoveryV2Store(filesDualDate, 'Guanlan', () => new Date('2026-12-05T06:00:00.000Z'));
    await expect(sharedStore.run({ ...params(model(), [candidate(1)]), date: '2026-12-05' })).rejects.toThrow();
    // Storage recovers -> retry Dec 6 first, then Dec 5 in the SAME process: BOTH must succeed!
    filesDualDate.beforeWrite = undefined;
    const savedDec6 = await sharedStore.retryPendingSave('2026-12-06');
    expect(savedDec6?.date).toBe('2026-12-06');
    const savedDec5 = await sharedStore.retryPendingSave('2026-12-05');
    expect(savedDec5?.date).toBe('2026-12-05');
    expect((await sharedStore.load()).runs.map(r => r.date).sort()).toEqual(['2026-12-05', '2026-12-06']);

    // P1-1 (A): Concurrent retryPendingSave('2026-12-06') while Dec 5 is saving returns Dec 6's result (NOT Dec 5's!)
    const filesConc = new CasFiles();
    filesConc.beforeWrite = (p, data) => {
      if (p === statePath) {
        const parsed = JSON.parse(data);
        if (parsed.runs.length > 0 || parsed.attempts.some((a: { pendingRun?: unknown }) => Boolean(a.pendingRun))) {
          throw new Error('state write outage');
        }
      }
    };
    await expect(new DiscoveryV2Store(filesConc, 'Guanlan', () => new Date('2026-12-05T06:00:00.000Z'))
      .run({ ...params(model(), [candidate(1)]), date: '2026-12-05' })).rejects.toThrow();
    await expect(new DiscoveryV2Store(filesConc, 'Guanlan', () => new Date('2026-12-06T06:00:00.000Z'))
      .run({ ...params(model(), [candidate(2)]), date: '2026-12-06' })).rejects.toThrow();
    filesConc.beforeWrite = undefined;
    const concStore = new DiscoveryV2Store(filesConc, 'Guanlan', () => new Date('2026-12-06T07:00:00.000Z'));
    let releaseDec5Write!: () => void;
    const dec5WriteGate = new Promise<void>(r => { releaseDec5Write = r; });
    let enteredDec5Write!: () => void;
    const dec5WriteEntered = new Promise<void>(r => { enteredDec5Write = r; });
    const origConcWrite = filesConc.write.bind(filesConc);
    let pausedOnce = false;
    filesConc.write = async (p, content, expected) => {
      if (!pausedOnce && p === statePath && content.includes('"2026-12-05"')) {
        pausedOnce = true;
        enteredDec5Write();
        await dec5WriteGate;
      }
      return origConcWrite(p, content, expected);
    };
    const pDec5 = concStore.retryPendingSave('2026-12-05');
    await dec5WriteEntered;
    const pDec6 = concStore.retryPendingSave('2026-12-06');
    releaseDec5Write();
    const [rDec5, rDec6] = await Promise.all([pDec5, pDec6]);
    expect(rDec5?.date).toBe('2026-12-05');
    expect(rDec6?.date).toBe('2026-12-06');
    filesConc.write = origConcWrite;

    // P1-1 (B): Delayed loadPendingRun reading a fallback from before Dec 5 committed MUST NOT revive Dec 5 in memory or block Dec 6
    const filesRevive = new CasFiles();
    filesRevive.beforeWrite = (p, data) => {
      if (p === statePath) {
        const parsed = JSON.parse(data);
        if (parsed.runs.length > 0 || parsed.attempts.some((a: { pendingRun?: unknown }) => Boolean(a.pendingRun))) {
          throw new Error('state write outage');
        }
      }
    };
    await expect(new DiscoveryV2Store(filesRevive, 'Guanlan', () => new Date('2026-12-05T06:00:00.000Z'))
      .run({ ...params(model(), [candidate(1)]), date: '2026-12-05' })).rejects.toThrow();
    filesRevive.beforeWrite = undefined;
    const reviveStore = new DiscoveryV2Store(filesRevive, 'Guanlan', () => new Date('2026-12-06T06:00:00.000Z'));
    let releaseRevRead!: () => void;
    const revReadGate = new Promise<void>(r => { releaseRevRead = r; });
    let enteredRevRead!: () => void;
    const revReadEntered = new Promise<void>(r => { enteredRevRead = r; });
    const origRevRead = filesRevive.read.bind(filesRevive);
    let armedRev = true;
    filesRevive.read = async p => {
      const res = await origRevRead(p);
      if (armedRev && p.includes('pending-2026-12-05.json')) {
        armedRev = false;
        enteredRevRead();
        await revReadGate;
      }
      return res;
    };
    const delayedLoad = reviveStore.loadPendingRun('2026-12-05');
    await revReadEntered;
    // Commit Dec 5 via another store while delayedLoad is paused!
    await new DiscoveryV2Store(filesRevive, 'Guanlan', () => new Date('2026-12-06T06:00:00.000Z')).retryPendingSave('2026-12-05');
    releaseRevRead();
    await delayedLoad;
    filesRevive.read = origRevRead;
    // Running Dec 6 in reviveStore MUST NOT be blocked by a revived Dec 5 in memory!
    const dec6AfterDelayed = await reviveStore.run({ ...params(model(), [candidate(2)]), date: '2026-12-06' });
    expect(dec6AfterDelayed.date).toBe('2026-12-06');

    // P1-2: JS-only gate mentioning "troubleshooting" is rejected, while timer tutorial beginning "Enable JavaScript to observe..." survives
    const troubleshootGateHtml = '<html><head><title>App</title></head><body><main><p>JavaScript is required to use this app. See our troubleshooting guide or reload this page.</p></main></body></html>';
    const postTsGate = vi.fn<ChatPostTransport>().mockResolvedValueOnce(jsonCompletion({ ids: [1] }));
    const tsGateRun = await runDiscoveryV2Pipeline({
      ...params(postTsGate, [candidate(1)]),
      transport: async ({ url }) => httpReply(url, troubleshootGateHtml, { headers: { 'content-type': 'text/html' } }),
    });
    expect(tsGateRun.fetchedBodyCount).toBe(0);
    expect(tsGateRun.items).toHaveLength(0);
    expect(postTsGate).toHaveBeenCalledTimes(1);

    const timerTutorialHtml = '<html><head><title>Timer Drift Tutorial</title></head><body><article><p>Enable JavaScript to observe how browser timers drift when a background tab loses focus. Each tick logs the elapsed wall-clock delta so you can compare active foreground cadence against throttled intervals.</p></article></body></html>';
    const postTutorial = model();
    const tutorialRun = await runDiscoveryV2Pipeline({
      ...params(postTutorial, [candidate(1)]),
      transport: async ({ url }) => httpReply(url, timerTutorialHtml, { headers: { 'content-type': 'text/html' } }),
    });
    expect(tutorialRun.fetchedBodyCount).toBe(1);
    expect(tutorialRun.items).toHaveLength(1);

    // Round 14 P1-5 & P2-1:
    // P1-5: "This application requires JavaScript for hydration and navigation. Reload or contact support."
    //       MUST be rejected as a JS gate (fetchedBodyCount = 0, never reaches Stage 3 ranking)
    const hydrationGateHtml = '<html><head><title>App</title></head><body><main><p>This application requires JavaScript for hydration and navigation. Reload the page or contact support if the problem persists.</p></main></body></html>';
    const postHydrationGate = vi.fn<ChatPostTransport>().mockResolvedValueOnce(jsonCompletion({ ids: [1] }));
    const hydrationGateRun = await runDiscoveryV2Pipeline({
      ...params(postHydrationGate, [candidate(1)]),
      transport: async ({ url }) => httpReply(url, hydrationGateHtml, { headers: { 'content-type': 'text/html' } }),
    });
    expect(hydrationGateRun.fetchedBodyCount).toBe(0);
    expect(hydrationGateRun.items).toHaveLength(0);
    expect(postHydrationGate).toHaveBeenCalledTimes(1);

    // P2-1: Delayed loadPendingRun reading fallback from BEFORE Dec 5 committed MUST return null (NOT briefly report Dec 5)
    const filesP21 = new CasFiles();
    filesP21.beforeWrite = (p, data) => {
      if (p === statePath) {
        const parsed = JSON.parse(data);
        if (parsed.runs.length > 0 || parsed.attempts.some((a: { pendingRun?: unknown }) => Boolean(a.pendingRun))) {
          throw new Error('state write outage');
        }
      }
    };
    await expect(new DiscoveryV2Store(filesP21, 'Guanlan', () => new Date('2026-12-05T06:00:00.000Z'))
      .run({ ...params(model(), [candidate(1)]), date: '2026-12-05' })).rejects.toThrow();
    filesP21.beforeWrite = undefined;
    const p21Store = new DiscoveryV2Store(filesP21, 'Guanlan', () => new Date('2026-12-06T06:00:00.000Z'));
    let releaseP21Read!: () => void;
    const p21ReadGate = new Promise<void>(r => { releaseP21Read = r; });
    let enteredP21Read!: () => void;
    const p21ReadEntered = new Promise<void>(r => { enteredP21Read = r; });
    const origP21Read = filesP21.read.bind(filesP21);
    let armedP21 = true;
    filesP21.read = async p => {
      const res = await origP21Read(p);
      if (armedP21 && p.includes('pending-2026-12-05.json')) {
        armedP21 = false;
        enteredP21Read();
        await p21ReadGate;
      }
      return res;
    };
    const delayedP21 = p21Store.loadPendingRun('2026-12-05');
    await p21ReadEntered;
    await new DiscoveryV2Store(filesP21, 'Guanlan', () => new Date('2026-12-06T06:00:00.000Z')).retryPendingSave('2026-12-05');
    releaseP21Read();
    expect(await delayedP21).toBeNull();
    filesP21.read = origP21Read;
  });
});
