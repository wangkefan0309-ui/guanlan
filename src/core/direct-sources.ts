import { fullTextArticleUrl } from './direct-clipper';
import { detectSourceKind, normalizeFeedUrl, parseDirectFeedAsync, type DirectSourceKind, type ParsedFeedItem } from './direct-feed';
import { DirectFetchError, safeFetch, type DirectFetchErrorCode, type HttpTransport } from './direct-fetch';
import { upgradeAutomaticFullText, type AutomaticFullTextCandidate } from './full-text';
import type { ReadingLibrary } from './library';
import { categoryIdSchema, materialSchema, type Material, type Topic } from './model';

export interface DirectSource {
  id: string;
  name: string;
  url: string;
  kind: DirectSourceKind;
  category: string;
  topic: Topic;
  enabled: boolean;
  autoFetchFullText?: boolean;
  etag?: string;
  lastModified?: string;
  lastAttemptAt?: string;
  lastSuccessAt?: string;
  lastErrorCode?: DirectFetchErrorCode;
  lastErrorMessage?: string;
  lastImportedCount?: number;
}

export interface PresetPack {
  id: string;
  name: { zh: string; en: string };
  description: { zh: string; en: string };
  sources: Array<{
    name: string;
    url: string;
    kind: DirectSourceKind;
    category: string;
    topic: Topic;
  }>;
}

export interface DirectSyncOutcome {
  source: DirectSource;
  status: 'ok' | 'not_modified' | 'error';
  imported: number;
  skipped: number;
  errorCode?: DirectFetchErrorCode;
  errorMessage?: string;
}

export const PRESET_SOURCE_PACKS: PresetPack[] = [
  {
    id: 'technology',
    name: { zh: '科技与开发', en: 'Technology and development' },
    description: { zh: '科技新闻与软件开发动态。', en: 'Technology news and software development updates.' },
    sources: [
      { name: 'BBC Technology', url: 'https://feeds.bbci.co.uk/news/technology/rss.xml', kind: 'rss', category: 'Technology', topic: 'headlines' },
      { name: 'GitHub Blog', url: 'https://github.blog/feed/', kind: 'rss', category: 'Development', topic: 'ai-learning' },
    ],
  },
  {
    id: 'science',
    name: { zh: '科学与数学', en: 'Science and mathematics' },
    description: { zh: '科学报道、数学讲解和研究分享。', en: 'Science reporting, mathematics explainers, and research discussions.' },
    sources: [
      { name: 'Quanta Magazine', url: 'https://www.quantamagazine.org/feed/', kind: 'rss', category: 'Science', topic: 'cognition' },
      { name: '3Blue1Brown', url: 'https://www.youtube.com/feeds/videos.xml?channel_id=UCYO_jab_esuFRV4b17AJtAw', kind: 'youtube', category: 'Mathematics', topic: 'cognition' },
      { name: 'MIT Technology Review', url: 'https://www.technologyreview.com/feed/', kind: 'rss', category: 'Science', topic: 'cognition' },
    ],
  },
  {
    id: 'everyday',
    name: { zh: '日常与生活', en: 'Everyday life' },
    description: { zh: '生活方式文章与实用播客。', en: 'Lifestyle articles and practical podcasts.' },
    sources: [
      { name: '少数派', url: 'https://sspai.com/feed', kind: 'rss', category: 'Lifestyle', topic: 'leisure' },
      { name: 'NPR Life Kit', url: 'https://feeds.npr.org/510338/podcast.xml', kind: 'podcast', category: 'Lifestyle', topic: 'leisure' },
    ],
  },
];

export function createDirectSource(input: { name?: string; url: string; kind?: DirectSourceKind; category?: string; topic?: Topic; autoFetchFullText?: boolean }): DirectSource {
  const url = normalizeFeedUrl(input.url);
  const kind = input.kind ?? detectSourceKind(url);
  const prefix = kind === 'wechat-rss' ? 'WX' : kind === 'youtube' ? 'YT' : 'RSS';
  return {
    id: `${prefix}-${crypto.randomUUID()}`,
    name: input.name?.trim().slice(0, 160) || new URL(url).hostname,
    url, kind, category: input.category?.trim().slice(0, 60) || 'Subscriptions',
    topic: input.topic ?? 'headlines', enabled: true,
    ...(input.autoFetchFullText !== undefined ? { autoFetchFullText: input.autoFetchFullText } : {}),
  };
}

function feedMaterial(item: ParsedFeedItem, source: DirectSource, capturedAt: string): Material {
  const audio = item.audioUrl ? `[播放音频](<${item.audioUrl}>)` : '';
  const body = [item.bodyMarkdown, audio].filter(Boolean).join('\n\n');
  if (body.length > 1_500_000) throw new DirectFetchError('too_large', item.url);
  const coverage = item.hasFullBody ? 'full' : body ? 'partial' : 'metadata';
  const guide = item.summary.slice(0, 240);
  const author = item.author?.trim() ? item.author.trim().slice(0, 200) : undefined;
  return materialSchema.parse({
    title: item.title, ...(author ? { author } : {}), source: source.name, url: item.url, identity: item.identity,
    sourceId: /^(WX|YT|RSS)-[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/.test(source.id) ? source.id : undefined,
    categoryId: categoryIdSchema.safeParse(source.category).data,
    categoryName: source.category || undefined,
    topic: source.topic ?? 'headlines', kind: 'article', publishedAt: item.publishedAt, capturedAt,
    body, coverage, gaps: coverage === 'full' ? [] : [coverage === 'partial' ? '订阅返回摘要或节目简介。' : '订阅没有提供正文。'],
    guide, guideKind: guide ? 'excerpt' : 'none',
  });
}

interface SyncOptions {
  allowLocalhost?: boolean;
  now?: () => string;
  maxItemsPerSync?: number;
  canAutoFetchFullText?: (source: DirectSource) => boolean;
}

const fullTextPolicy = new WeakMap<ReadingLibrary, Map<string, symbol>>();

export function invalidateSourceFullText(library: ReadingLibrary, id: string): void {
  let revisions = fullTextPolicy.get(library);
  if (!revisions) {
    revisions = new Map();
    fullTextPolicy.set(library, revisions);
  }
  revisions.set(id, Symbol());
}

function fullTextGuard(library: ReadingLibrary, source: DirectSource, options: SyncOptions): () => boolean {
  const revision = fullTextPolicy.get(library)?.get(source.id);
  return () => fullTextPolicy.get(library)?.get(source.id) === revision && (options.canAutoFetchFullText?.(source) ?? true);
}

function sanitizeValidator(value: string | undefined, maxLen: number): string | undefined {
  if (!value) return undefined;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > maxLen || /[\r\n\0]/.test(trimmed)) return undefined;
  return trimmed;
}

async function importSourceFeed(source: DirectSource, transport: HttpTransport, library: ReadingLibrary, options: SyncOptions, candidates: AutomaticFullTextCandidate[], canApply: () => boolean): Promise<DirectSyncOutcome> {
  if (!source.enabled) return { source: { ...source }, status: 'not_modified', imported: 0, skipped: 0 };
  const now = options.now ?? (() => new Date().toISOString());
  const attempt = { ...source, lastAttemptAt: now() };
  const healthy = { ...attempt, lastErrorCode: undefined, lastErrorMessage: undefined };
  try {
    const headers: Record<string, string> = { Accept: 'application/rss+xml, application/atom+xml, application/xml, text/xml, */*;q=0.1' };
    const reqEtag = sanitizeValidator(source.etag, 512);
    const reqLastMod = sanitizeValidator(source.lastModified, 256);
    if (reqEtag) headers['If-None-Match'] = reqEtag;
    if (reqLastMod) headers['If-Modified-Since'] = reqLastMod;
    const response = await safeFetch(source.url, transport, { headers, allowLocalhost: options.allowLocalhost });
    const etag = sanitizeValidator(response.headers.etag, 512);
    const lastModified = sanitizeValidator(response.headers['last-modified'], 256);
    if (response.status === 304) {
      if (!reqEtag && !reqLastMod) throw new DirectFetchError('network', source.url, '来源返回了未请求的 304 响应。');
      return {
        source: { ...healthy, etag: etag ?? reqEtag, lastModified: lastModified ?? reqLastMod, lastSuccessAt: now(), lastImportedCount: 0 },
        status: 'not_modified', imported: 0, skipped: 0,
      };
    }
    const maxItems = Number.isFinite(options.maxItemsPerSync) ? Math.max(0, Math.floor(options.maxItemsPerSync!)) : 30;
    const feed = await parseDirectFeedAsync(response.text, response.url, source.kind, { maxItems });
    const selected = feed.items.sort((a, b) => (Date.parse(b.publishedAt ?? '') || 0) - (Date.parse(a.publishedAt ?? '') || 0)).slice(0, maxItems);
    const updated = { ...healthy, kind: feed.kind };
    let materials: Material[];
    try {
      materials = selected.map(item => feedMaterial(item, updated, attempt.lastAttemptAt));
    } catch (error) {
      if (error instanceof DirectFetchError) throw error;
      throw new DirectFetchError('parse', source.url);
    }
    const collect = response.status === 200 && source.autoFetchFullText === true && feed.kind !== 'youtube' && canApply();
    const { imported, skipped, candidates: current } = await library.importDirect(materials, collect);
    if (current) {
      candidates.push(...current.filter(item => fullTextArticleUrl(item, options.allowLocalhost)).slice(0, 3).map(item => ({ item, canApply })));
    }
    const totalEntries = Math.max(feed.items.length, feed.totalEntries ?? feed.items.length);
    return {
      source: { ...updated, etag, lastModified, lastSuccessAt: now(), lastImportedCount: imported },
      status: 'ok', imported, skipped: skipped + Math.max(0, totalEntries - selected.length),
    };
  } catch (error) {
    const failure = error instanceof DirectFetchError ? error : new DirectFetchError('storage', source.url, '订阅正文无法保存，请检查阅读库后重试。');
    return {
      source: { ...attempt, lastErrorCode: failure.code, lastErrorMessage: failure.userMessage },
      status: 'error', imported: 0, skipped: 0, errorCode: failure.code, errorMessage: failure.userMessage,
    };
  }
}

export async function syncDirectSource(source: DirectSource, transport: HttpTransport, library: ReadingLibrary, options: SyncOptions = {}): Promise<DirectSyncOutcome> {
  const candidates: AutomaticFullTextCandidate[] = [];
  const snapshot = { ...source };
  const outcome = await importSourceFeed(snapshot, transport, library, options, candidates, fullTextGuard(library, snapshot, options));
  await upgradeAutomaticFullText(library, candidates, transport, options.allowLocalhost);
  return outcome;
}

export async function syncAllDirectSources(sources: DirectSource[], transport: HttpTransport, library: ReadingLibrary, options: SyncOptions & {
  concurrency?: number;
  onProgress?: (done: number, total: number, outcome: DirectSyncOutcome) => void;
} = {}): Promise<DirectSyncOutcome[]> {
  const enabled = sources.filter(source => source.enabled).map(source => ({ ...source }));
  const limit = Number.isFinite(options.concurrency) ? Math.max(1, Math.floor(options.concurrency!)) : 3;
  const outcomes: DirectSyncOutcome[] = new Array(enabled.length);
  const candidates = enabled.map((): AutomaticFullTextCandidate[] => []);
  const guards = enabled.map(source => fullTextGuard(library, source, options));
  let next = 0;
  let done = 0;
  async function worker() {
    while (next < enabled.length) {
      const index = next++;
      const outcome = await importSourceFeed(enabled[index]!, transport, library, options, candidates[index]!, guards[index]!);
      outcomes[index] = outcome;
      options.onProgress?.(++done, enabled.length, outcome);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, enabled.length) }, worker));
  await upgradeAutomaticFullText(library, candidates.flat(), transport, options.allowLocalhost);
  return outcomes;
}
