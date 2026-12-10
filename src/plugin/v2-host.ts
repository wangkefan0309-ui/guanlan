import type { App } from 'obsidian';
import {
  AnnotationStore,
  buildTextQuoteAnchor,
  resolveAnnotationAnchors,
} from '../core/annotations';
import { clipHtmlToMaterial, clipUrl } from '../core/direct-clipper';
import { exportOpml, parseOpml } from '../core/direct-feed';
import { DirectFetchError, githubApiOrigin, type HttpTransport } from '../core/direct-fetch';
import {
  createDirectSource,
  invalidateSourceFullText,
  PRESET_SOURCE_PACKS,
  syncAllDirectSources,
  syncDirectSource,
  type DirectSource,
} from '../core/direct-sources';
import { beijingDate } from '../core/daily';
import { DiscoveryV2Store, parseDiscoveryFeedsSetting, type DiscoveryCandidate } from '../core/discovery-v2';
import { DistillStore } from '../core/distill-store';
import { upgradeFullText } from '../core/full-text';
import { GithubTeardownStore, type GithubCandidate, type GithubTeardown } from '../core/github-teardown';
import type { ReadingLibrary } from '../core/library';
import { localDate } from '../core/local-date';
import { materialSchema, type FileStore, type ReadingItem } from '../core/model';
import { askReaderAssistant, buildReaderClipboardBundle, ChatCompletionError, type LlmConfig } from '../core/reader-chat';
import {
  computeContentHash,
  generateReadingCard,
  sanitizeVaultNoteName,
  saveReadingCardToVault,
  type ReadingCardDraft,
  type ReadingCardOverwriteTarget,
} from '../core/reading-card';
import { renderSafeReaderMarkdown } from '../core/safe-markdown';
import type { DirectSourceSetting, Settings } from '../core/settings';
import { cleanGeneratedMarkdown, readNoteScalar, renderVaultNote, splitVaultNote, trimMarkdownEdgeLines, vaultNotePath } from '../core/vault-notes';
import {
  applyWikiFusionToVault,
  parseWikiIndex,
  planWikiFusion,
  selectRelatedWikiTopics,
} from '../core/wiki-fusion';
import {
  buildYtDlpArgs,
  extractYoutubeVideoId,
  fetchYoutubeSubtitlesDirect,
  formatTimestamp,
  groupTranscriptParagraphs,
  parseSubtitleText,
  TranscriptStore,
} from '../core/youtube-subtitles';
import type { ExplorationRecommendation } from '../core/exploration';
import type { WorkbenchNativeActions } from '../core/phase35-contract';
import type { HistoryArchive } from '../core/history';
import type { ProjectReportRun } from '../core/project-report';
import { readerLanguage } from '../ui/i18n';
import type { CachedWikiFusionPlan, ImmersiveReaderHost } from '../ui/immersive-reader';
import type { OnboardingHost, OnboardingPresetPack } from '../ui/onboarding';
import type {
  DiscoveryV2Snapshot,
  GithubV2Snapshot,
  WorkbenchV2Host,
  WorkbenchV2Source,
  WorkbenchV2Summary,
} from '../ui/workbench-v2';
import { obsidianChatPostTransport, obsidianHttpTransport } from './obsidian-http';
import { fetchSubtitlesViaYtDlp } from './yt-dlp-bridge';
import type { SettingsSection } from '../ui/workbench';

export interface PluginV2Bridge {
  app: App;
  settings: Settings;
  library: ReadingLibrary;
  configurationIssue: string;
  guideConfigured: boolean;
  claudianReason: string;
  subscriptionSummary: string;
  syncSummary?: string;
  clearDirectSyncError?(): void;
  beginSourceSync?(sourceIds: readonly string[]): Map<string, number>;
  canApplySourceOutcome?(sourceId: string, token: number, isError: boolean): boolean;
  recordCommittedSourceOutcomes?(commits: readonly { id: string; token: number; isError: boolean }[]): void;
  libraryDisplayPath: string;
  saveSettings(): Promise<void>;
  updateSettings?(updater: (current: Settings) => Settings | null, onCommitted?: () => void): Promise<void>;
  applySettings(next: Settings, migration?: ReadingLibrary, options?: { githubTokenTouched?: boolean }): Promise<void>;
  filesFor(library: ReadingLibrary): FileStore;
  discoveryV2For?(library: ReadingLibrary): DiscoveryV2Store;
  githubV2For?(library: ReadingLibrary): GithubTeardownStore;
  vaultNoteStoreFor?(dir: string): FileStore;
  openVaultNote?(notePath: string): Promise<void>;
  libraryKey?(library: ReadingLibrary): string;
  openOriginal(url: string): void;
  openFile(path: string): Promise<void>;
  configure(section?: SettingsSection): void;
  pickFile(accept?: string): Promise<File | null>;
  downloadTextFile(filename: string, contents: string, mime?: string): void;
  readHistoryHighlights(library: ReadingLibrary): Promise<HistoryArchive>;
  readExploration(library: ReadingLibrary): Promise<ExplorationRecommendation[]>;
  exploreNow(): Promise<string>;
  collectExploration(item: ExplorationRecommendation): Promise<string>;
  dismissExploration(id: string): Promise<void>;
  readProjectReport(library: ReadingLibrary, date: string): Promise<ProjectReportRun | undefined>;
  generateProject(): Promise<string>;
  syncCompanion(): Promise<string>;
  handoffKnowledge(item: ReadingItem, library: ReadingLibrary): Promise<string>;
  searchDiscoveryV2Candidates?(settings: Settings): Promise<readonly DiscoveryCandidate[]>;
  nativeActions?: WorkbenchNativeActions;
  isLibraryCurrent?(library: ReadingLibrary): boolean;
}

function toDirectSource(setting: DirectSourceSetting): DirectSource {
  return {
    ...setting,
    lastErrorCode: setting.lastErrorCode as DirectSource['lastErrorCode'],
  };
}

function toSettingSource(source: DirectSource): DirectSourceSetting {
  return {
    id: source.id,
    name: source.name,
    url: source.url,
    kind: source.kind,
    category: source.category,
    topic: source.topic,
    enabled: source.enabled,
    autoFetchFullText: source.autoFetchFullText,
    etag: source.etag && source.etag.length <= 512 ? source.etag : undefined,
    lastModified: source.lastModified && source.lastModified.length <= 256 ? source.lastModified : undefined,
    lastAttemptAt: source.lastAttemptAt,
    lastSuccessAt: source.lastSuccessAt,
    lastErrorCode: source.lastErrorCode,
    lastErrorMessage: source.lastErrorMessage?.slice(0, 500),
    lastImportedCount: source.lastImportedCount,
  };
}

function toPresetPackView(pack: (typeof PRESET_SOURCE_PACKS)[number]): OnboardingPresetPack {
  return {
    id: pack.id,
    name: pack.name,
    description: pack.description,
    sources: pack.sources.map(s => ({
      name: s.name,
      url: s.url,
      kind: s.kind,
      category: s.category,
    })),
  };
}

interface DistillLibraryState {
  cardDraftCache: Map<string, ReadingCardDraft>;
  cardInFlight: Map<string, Promise<ReadingCardDraft>>;
  cardCacheSeq: Map<string, number>;
  wikiPlanCache: Map<string, CachedWikiFusionPlan>;
  wikiPlanInFlight: Map<string, Promise<CachedWikiFusionPlan>>;
  wikiCacheSeq: Map<string, number>;
}

interface GithubRateLimitEntry {
  limit: number;
  remaining: number;
  reset?: number;
  resource?: string;
}

function mergeGithubRateLimit(
  prev: GithubRateLimitEntry | undefined,
  next: GithubRateLimitEntry | undefined,
): GithubRateLimitEntry | undefined {
  if (!next) return prev;
  if (!prev) return next;
  const sameResource = !prev.resource || !next.resource || prev.resource === next.resource;
  if (sameResource && prev.limit === next.limit) {
    if (prev.reset !== undefined && next.reset !== undefined) {
      if (next.reset < prev.reset) return prev;
      if (next.reset > prev.reset) return next;
      // Within the exact same quota window, remaining quota only decreases monotonically;
      // a late older response (e.g. 1/5000) must never overwrite a lower observed remaining (e.g. 0/5000).
      return next.remaining <= prev.remaining ? next : prev;
    }
    if (prev.remaining === 0 && next.remaining > 0 && next.reset === undefined) {
      return prev;
    }
  }
  return next;
}

// Shared across WorkbenchView recreations for the same ReadingLibrary instance so reopening
// the workbench never fires a duplicate paid Distill request.
interface GithubTokenVerificationEntry {
  status: 'verified' | 'rejected' | 'unverified';
  rateLimit?: GithubRateLimitEntry;
}

interface GithubTokenObservation {
  status?: 'verified' | 'rejected';
  rateLimit?: GithubRateLimitEntry;
}

const sharedDistillStateByLibrary = new WeakMap<ReadingLibrary, DistillLibraryState>();
const sharedGithubTokenVerification = new WeakMap<object, Map<string, GithubTokenVerificationEntry>>();

function getSharedDistillState(library: ReadingLibrary): DistillLibraryState {
  let state = sharedDistillStateByLibrary.get(library);
  if (!state) {
    state = {
      cardDraftCache: new Map(),
      cardInFlight: new Map(),
      cardCacheSeq: new Map(),
      wikiPlanCache: new Map(),
      wikiPlanInFlight: new Map(),
      wikiCacheSeq: new Map(),
    };
    sharedDistillStateByLibrary.set(library, state);
  }
  return state;
}

function setCardCache(distill: DistillLibraryState, key: string, draft: ReadingCardDraft): void {
  distill.cardCacheSeq.set(key, (distill.cardCacheSeq.get(key) ?? 0) + 1);
  distill.cardDraftCache.set(key, draft);
}

function setWikiCache(distill: DistillLibraryState, key: string, plan: CachedWikiFusionPlan): void {
  distill.wikiCacheSeq.set(key, (distill.wikiCacheSeq.get(key) ?? 0) + 1);
  distill.wikiPlanCache.set(key, plan);
}

function deleteWikiCache(distill: DistillLibraryState, key: string): void {
  distill.wikiCacheSeq.set(key, (distill.wikiCacheSeq.get(key) ?? 0) + 1);
  distill.wikiPlanCache.delete(key);
}

function observeGithubTokenTransport(base: HttpTransport, token: string): {
  transport: HttpTransport;
  getOutcome: () => GithubTokenObservation | null;
} {
  if (!token) {
    return { transport: base, getOutcome: () => null };
  }
  let sawVerified = false;
  let sawRejected = false;
  let observedRateLimit: GithubRateLimitEntry | undefined;
  const expectedAuth = 'Bearer ' + token;
  const transport: HttpTransport = async request => {
    let isAuthedGithubApi = false;
    try {
      const origin = new URL(request.url).origin;
      const authHeader = request.headers?.authorization ?? request.headers?.Authorization;
      isAuthedGithubApi = origin === githubApiOrigin && authHeader === expectedAuth;
    } catch {
      isAuthedGithubApi = false;
    }
    try {
      const res = await base(request);
      if (isAuthedGithubApi) {
        const normHeaders = Object.fromEntries(Object.entries(res.headers).map(([k, v]) => [k.toLowerCase(), v]));
        const lim = Number(normHeaders['x-ratelimit-limit']);
        const rem = Number(normHeaders['x-ratelimit-remaining']);
        if (Number.isFinite(lim) && lim > 0 && Number.isFinite(rem) && rem >= 0) {
          const resetRaw = Number(normHeaders['x-ratelimit-reset']);
          const reset = Number.isFinite(resetRaw) && resetRaw > 0 ? Math.floor(resetRaw) : undefined;
          const resource = normHeaders['x-ratelimit-resource']?.trim().toLowerCase() || undefined;
          observedRateLimit = mergeGithubRateLimit(observedRateLimit, {
            limit: Math.floor(lim),
            remaining: Math.floor(rem),
            ...(reset !== undefined ? { reset } : {}),
            ...(resource ? { resource } : {}),
          });
        }
        if (res.status === 401) sawRejected = true;
        else if (res.status >= 200 && res.status < 300) sawVerified = true;
      }
      return res;
    } catch (err) {
      if (isAuthedGithubApi && err instanceof DirectFetchError && err.status === 401) {
        sawRejected = true;
      }
      throw err;
    }
  };
  return {
    transport,
    getOutcome: () => sawRejected
      ? { status: 'rejected', rateLimit: observedRateLimit }
      : sawVerified
        ? { status: 'verified', rateLimit: observedRateLimit }
        : observedRateLimit
          ? { rateLimit: observedRateLimit }
          : null,
  };
}

export function createWorkbenchV2Host(bridge: PluginV2Bridge): WorkbenchV2Host {
  const annotationStores = new WeakMap<ReadingLibrary, AnnotationStore>();
  const transcriptStores = new WeakMap<ReadingLibrary, TranscriptStore>();
  const distillStores = new WeakMap<ReadingLibrary, DistillStore>();
  const isLibraryCurrent = (library: ReadingLibrary) => bridge.isLibraryCurrent?.(library) ?? (bridge.library === library);
  const upgradeInLibrary = (library: ReadingLibrary, id: string, version: string) =>
    upgradeFullText(library, { id, version }, 'manual', obsidianHttpTransport, { canApply: () => isLibraryCurrent(library) });
  const canAutoFetchFullText = (library: ReadingLibrary) => (snapshot: DirectSource) =>
    isLibraryCurrent(library) && bridge.settings.directSources.some(source => source.id === snapshot.id
      && source.url === snapshot.url && source.enabled && source.autoFetchFullText);

  const getAnnotationStore = (library: ReadingLibrary): AnnotationStore => {
    let store = annotationStores.get(library);
    if (!store) {
      store = new AnnotationStore(bridge.filesFor(library), library.root);
      annotationStores.set(library, store);
    }
    return store;
  };

  const getTranscriptStore = (library: ReadingLibrary): TranscriptStore => {
    let store = transcriptStores.get(library);
    if (!store) {
      store = new TranscriptStore(bridge.filesFor(library), library.root);
      transcriptStores.set(library, store);
    }
    return store;
  };

  const getDistillStore = (library: ReadingLibrary): DistillStore => {
    let store = distillStores.get(library);
    if (!store) {
      store = new DistillStore(bridge.filesFor(library), library.root);
      distillStores.set(library, store);
    }
    return store;
  };

  const updateSettingsSafe = async (updater: (current: Settings) => Settings | null, onCommitted?: () => void) => {
    if (bridge.updateSettings) {
      await bridge.updateSettings(updater, onCommitted);
      return;
    }
    const next = updater(bridge.settings);
    if (!next) return;
    bridge.settings = next;
    await bridge.saveSettings();
    onCommitted?.();
  };

  const persistDirectSources = async (sources: DirectSource[]) => {
    const mapped = sources.map(toSettingSource);
    await updateSettingsSafe(current => ({
      ...current,
      directSources: mapped,
    }));
  };

  /** Merge only runtime sync metadata into the LATEST settings list if still on the same library. */
  const mergeSyncMetadataById = async (
    targetLibrary: ReadingLibrary,
    updatedSources: DirectSource[],
    syncTokens?: Map<string, number>,
  ) => {
    if (bridge.library !== targetLibrary) return;
    const byId = new Map(updatedSources.map(s => [s.id, s]));
    let pendingCommits: Array<{ id: string; token: number; isError: boolean }> = [];
    await updateSettingsSafe(
      current => {
        if (bridge.library !== targetLibrary) return null;
        pendingCommits = [];
        const latest = current.directSources.map(toDirectSource);
        const merged = latest.map(item => {
          const synced = byId.get(item.id);
          if (!synced) return item;
          const isError = Boolean(synced.lastErrorCode);
          const token = syncTokens?.get(item.id);
          if (token !== undefined && bridge.canApplySourceOutcome && !bridge.canApplySourceOutcome(item.id, token, isError)) {
            return item;
          }
          if (token !== undefined) pendingCommits.push({ id: item.id, token, isError });
          if (isError) {
            // Preserve previously committed success receipt so an error started from an older snapshot
            // never clears lastSuccessAt / etag / lastModified / lastImportedCount.
            return {
              ...item,
              lastAttemptAt: synced.lastAttemptAt,
              lastErrorCode: synced.lastErrorCode,
              lastErrorMessage: synced.lastErrorMessage,
            };
          }
          return {
            ...item,
            kind: synced.kind,
            etag: synced.etag,
            lastModified: synced.lastModified,
            lastAttemptAt: synced.lastAttemptAt,
            lastSuccessAt: synced.lastSuccessAt,
            lastErrorCode: undefined,
            lastErrorMessage: undefined,
            lastImportedCount: synced.lastImportedCount,
          };
        });
        return { ...current, directSources: merged.map(toSettingSource) };
      },
      () => bridge.recordCommittedSourceOutcomes?.(pendingCommits),
    );
  };

  const addSourcesDedup = async (candidates: DirectSource[]): Promise<number> => {
    let added = 0;
    await updateSettingsSafe(current => {
      const existing = current.directSources.map(toDirectSource);
      const seen = new Set(existing.map(s => s.url.toLowerCase()));
      added = 0;
      for (const src of candidates) {
        if (seen.has(src.url.toLowerCase())) continue;
        if (existing.length >= 500) {
          throw new Error('订阅源数量已达到上限（500 个），请先精简后再导入。');
        }
        seen.add(src.url.toLowerCase());
        existing.push(src);
        added++;
      }
      if (added === 0) return null;
      return { ...current, directSources: existing.map(toSettingSource) };
    });
    return added;
  };

  const importOpmlImpl = async (): Promise<number> => {
    const file = await bridge.pickFile('.opml,.xml');
    if (!file) return 0;
    const entries = parseOpml(await file.text());
    const candidates = entries.map(entry =>
      createDirectSource({
        name: entry.title,
        url: entry.xmlUrl,
        category: entry.category || 'OPML',
      }),
    );
    return addSourcesDedup(candidates);
  };

  const applyPresetPackImpl = async (packId: string): Promise<number> => {
    const pack = PRESET_SOURCE_PACKS.find(p => p.id === packId);
    if (!pack) return 0;
    const candidates = pack.sources.map(s =>
      createDirectSource({
        name: s.name,
        url: s.url,
        kind: s.kind,
        category: s.category,
        topic: s.topic,
      }),
    );
    return addSourcesDedup(candidates);
  };

  const syncAllImpl = async (
    onProgress?: (done: number, total: number, name: string, imported: number, status: 'ok' | 'not_modified' | 'error', errorMessage?: string) => void,
  ) => {
    const targetLibrary = bridge.library;
    const snapshot = bridge.settings.directSources.map(toDirectSource);
    const syncTokens = bridge.beginSourceSync?.(snapshot.filter(s => s.enabled).map(s => s.id));
    const outcomes = await syncAllDirectSources(snapshot, obsidianHttpTransport, targetLibrary, {
      concurrency: 3,
      canAutoFetchFullText: canAutoFetchFullText(targetLibrary),
      onProgress: (done, total, outcome) => {
        onProgress?.(done, total, outcome.source.name, outcome.imported, outcome.status, outcome.errorMessage);
      },
    });
    await mergeSyncMetadataById(targetLibrary, outcomes.map(o => o.source), syncTokens);
    const errors = outcomes.filter(o => o.status === 'error').length;
    if (bridge.library === targetLibrary) {
      bridge.clearDirectSyncError?.();
    }
    return {
      totalSources: outcomes.length,
      totalImported: outcomes.reduce((sum, o) => sum + o.imported, 0),
      errors,
    };
  };

  const onboardingAiConfig = () => ({
    guideUrl: bridge.settings.guideUrl,
    guideModel: bridge.settings.guideModel,
    guideProtocol: bridge.settings.guideProtocol,
    guidePreset: bridge.settings.guidePreset,
    hasKey: Boolean(bridge.settings.guideKey),
  });

  const onboardingHost = (): OnboardingHost => ({
    presetPacks: PRESET_SOURCE_PACKS.map(toPresetPackView),
    initialAiConfig: onboardingAiConfig(),
    applySelectedPacks: async (packIds, customUrl) => {
      let added = 0;
      for (const id of packIds) added += await applyPresetPackImpl(id);
      if (customUrl?.trim()) {
        added += await addSourcesDedup([createDirectSource({ url: customUrl.trim() })]);
      }
      return added;
    },
    importOpmlFile: importOpmlImpl,
    runInitialSync: async onProgress =>
      syncAllImpl((done, total, sourceName, imported, status, errorMessage) => {
        onProgress({ done, total, sourceName, imported, status, errorMessage });
      }),
    saveOptionalAiConfig: async (cfg: Parameters<OnboardingHost['saveOptionalAiConfig']>[0] & Partial<Pick<Settings, 'guideProtocol' | 'guidePreset'>>) => {
      const current = bridge.settings;
      const guideUrl = cfg.guideUrl || current.guideUrl;
      const guideProtocol = cfg.guideProtocol ?? current.guideProtocol;
      const sameScope = guideProtocol === current.guideProtocol && URL.canParse(guideUrl) && URL.canParse(current.guideUrl)
        && new URL(guideUrl).origin === new URL(current.guideUrl).origin;
      const next: Settings = {
        ...current,
        guideUrl,
        guideModel: cfg.guideModel || current.guideModel,
        guideProtocol,
        guidePreset: cfg.guidePreset ?? current.guidePreset,
        guideKey: cfg.guideKey || (sameScope ? current.guideKey : ''),
      };
      await bridge.applySettings(next, undefined, { githubTokenTouched: false });
    },
    finishOnboarding: async () => {
      bridge.settings = { ...bridge.settings, onboardingCompleted: true };
      await bridge.saveSettings();
    },
  });

  const toSummary = async (library: ReadingLibrary, item: ReadingItem): Promise<WorkbenchV2Summary> => {
    const summaries = await library.listSummaries();
    const match = summaries.find(s => s.id === item.id && s.version === item.version);
    if (match) return match;
    const { body, ...rest } = item;
    return { ...rest, bodyLength: body.length, excerpt: body.slice(0, 240) };
  };

  const fallbackDiscoveryStores = new Map<string, DiscoveryV2Store>();
  const fallbackGithubStores = new Map<string, GithubTeardownStore>();
  const tokenScopeKey = (bridge.app as object | undefined) ?? bridge;

  const getGithubTokenVerification = (): GithubTokenVerificationEntry | null => {
    const token = bridge.settings.githubToken.trim();
    if (!token) return null;
    return sharedGithubTokenVerification.get(tokenScopeKey)?.get(token) ?? null;
  };

  const getGithubTokenStatus = (): GithubV2Snapshot['githubTokenStatus'] => {
    const token = bridge.settings.githubToken.trim();
    if (!token) return 'none';
    return getGithubTokenVerification()?.status ?? 'unverified';
  };

  const recordGithubTokenOutcome = (token: string, outcome: GithubTokenObservation | null) => {
    if (!token || !outcome) return;
    let map = sharedGithubTokenVerification.get(tokenScopeKey);
    if (!map) {
      map = new Map();
      sharedGithubTokenVerification.set(tokenScopeKey, map);
    }
    const prev = map.get(token);
    map.set(token, {
      status: outcome.status ?? prev?.status ?? 'unverified',
      rateLimit: mergeGithubRateLimit(prev?.rateLimit, outcome.rateLimit),
    });
  };

  const getLibKey = (lib: ReadingLibrary) => (bridge.libraryKey ? bridge.libraryKey(lib) : lib.root);
  const currentLlmConfig = (settings = bridge.settings): LlmConfig => ({
    endpointUrl: settings.guideUrl,
    model: settings.guideModel,
    apiKey: settings.guideKey,
    protocol: settings.guideProtocol,
    timeoutMs: 90_000,
  });
  const getVaultNoteStore = (dir: string): FileStore => {
    if (!bridge.vaultNoteStoreFor) throw new Error('Vault 笔记存储未配置');
    return bridge.vaultNoteStoreFor(dir);
  };

  const getDiscoveryV2Store = (lib: ReadingLibrary): DiscoveryV2Store => {
    if (bridge.discoveryV2For) return bridge.discoveryV2For(lib);
    const key = getLibKey(lib);
    let store = fallbackDiscoveryStores.get(key);
    if (!store) {
      store = new DiscoveryV2Store(bridge.filesFor(lib), lib.root);
      fallbackDiscoveryStores.set(key, store);
    }
    return store;
  };

  const getGithubV2Store = (lib: ReadingLibrary): GithubTeardownStore => {
    if (bridge.githubV2For) return bridge.githubV2For(lib);
    const key = getLibKey(lib);
    let store = fallbackGithubStores.get(key);
    if (!store) {
      store = new GithubTeardownStore(bridge.filesFor(lib), lib.root);
      fallbackGithubStores.set(key, store);
    }
    return store;
  };

  const buildPhase3ActionsFor = (targetLibrary: ReadingLibrary) => {
    const discStore = getDiscoveryV2Store(targetLibrary);
    const ghStore = getGithubV2Store(targetLibrary);

    const importGithubTeardownMaterial = async (candidate: GithubCandidate, teardown: GithubTeardown): Promise<ReadingItem> => {
      const material = materialSchema.parse({
        title: `GitHub 拆解 · ${teardown.repoFullName}`,
        source: 'GitHub',
        url: candidate.url,
        identity: `github:${teardown.repoFullName.toLowerCase()}@${teardown.commitSha.slice(0, 12)}`,
        topic: 'ai-learning',
        kind: 'markdown',
        publishedAt: candidate.pushedAt,
        capturedAt: teardown.generatedAt,
        body: teardown.markdown,
        coverage: 'full',
        gaps: [],
        guide: teardown.painPoint.slice(0, 240),
        guideKind: 'excerpt',
      });
      // Use targetLibrary.import() so Trash conflicts throw explicitly and the exact
      // newly imported (id, version, body) ReadingItem is returned directly.
      return targetLibrary.import(material);
    };

    const saveGithubTeardownToLibrary = async (candidate: GithubCandidate, teardown: GithubTeardown): Promise<WorkbenchV2Summary> => {
      const saved = await importGithubTeardownMaterial(candidate, teardown);
      return toSummary(targetLibrary, saved);
    };

    return {
      readDiscoveryV2: async (): Promise<DiscoveryV2Snapshot> => ({
        state: await discStore.load(),
        pendingRun: await discStore.loadPendingRun(),
        topN: bridge.settings.discoveryTopN,
        interests: bridge.settings.discoveryInterests,
      }),
      runDiscoveryV2: async (options?: { date?: string; retryFailed?: boolean; retryUnknown?: boolean }) => {
        const settings = structuredClone(bridge.settings);
        const language = readerLanguage() === 'en' ? 'en' : 'zh';
        const customFeeds = settings.discoveryFeeds.trim()
          ? parseDiscoveryFeedsSetting(settings.discoveryFeeds)
          : [];
        const existingUrls = await targetLibrary.materialUrls(false).catch(() => []);
        return discStore.run(
          {
            transport: obsidianHttpTransport,
            llmConfig: currentLlmConfig(settings),
            chatTransport: obsidianChatPostTransport,
            feeds: customFeeds.length > 0 ? customFeeds : undefined,
            webSearchCandidates: settings.discoveryWebSearch && bridge.searchDiscoveryV2Candidates
              ? () => bridge.searchDiscoveryV2Candidates!(settings)
              : undefined,
            excludeUrls: existingUrls,
            interests: settings.discoveryInterests || settings.learningGoals,
            topN: settings.discoveryTopN,
            language,
            date: options?.date,
          },
          options,
        );
      },
      retryDiscoveryV2Save: () => discStore.retryPendingSave(),
      voteDiscoveryV2: (url: string, vote: 'up' | 'down') =>
        discStore.recordFeedback(url, vote, readerLanguage() === 'en' ? 'en' : 'zh'),
      dismissDiscoveryV2: (url: string) => discStore.dismiss(url),
      collectDiscoveryV2Item: async (url: string) => {
        const clipped = await clipUrl(url, obsidianHttpTransport);
        const saved = await targetLibrary.import(clipped.material);
        return { item: await toSummary(targetLibrary, saved), degraded: clipped.degraded, reason: clipped.reason };
      },

      readGithubV2: async (): Promise<GithubV2Snapshot> => {
        const state = await ghStore.load();
        const board = await ghStore.getBoard();
        const pendingTeardowns = await ghStore.loadPendingTeardowns();
        const verification = getGithubTokenVerification();
        return {
          board,
          teardowns: state.teardowns,
          failures: state.failures,
          attempts: state.attempts,
          pendingTeardowns,
          hasGithubToken: Boolean(bridge.settings.githubToken.trim()),
          githubTokenStatus: getGithubTokenStatus(),
          githubRateLimit: verification?.rateLimit,
        };
      },
      refreshGithubCandidates: async (forceRefresh = false) => {
        const settings = structuredClone(bridge.settings);
        const token = settings.githubToken.trim();
        const observer = observeGithubTokenTransport(obsidianHttpTransport, token);
        try {
          return await ghStore.refreshCandidates(observer.transport, {
            githubToken: token,
            interests: settings.discoveryInterests || settings.projectInterests,
            refresh: forceRefresh,
          });
        } finally {
          recordGithubTokenOutcome(token, observer.getOutcome());
        }
      },
      teardownGithubRepo: async (candidate: GithubCandidate, refresh = false, retryUnknown = false) => {
        const settings = structuredClone(bridge.settings);
        const token = settings.githubToken.trim();
        const language = readerLanguage() === 'en' ? 'en' : 'zh';
        const observer = observeGithubTokenTransport(obsidianHttpTransport, token);
        try {
          return await ghStore.runTeardown(
            candidate,
            observer.transport,
            currentLlmConfig(settings),
            obsidianChatPostTransport,
            {
              githubToken: token,
              language,
              refresh,
              retryUnknown,
            },
          );
        } finally {
          // Derived solely from real https://api.github.com responses for `token`;
          // a model-provider 401 never falsely rejects a valid GitHub PAT.
          recordGithubTokenOutcome(token, observer.getOutcome());
        }
      },
      retryGithubTeardownSave: (repoFullName: string) => ghStore.retryPendingSave(repoFullName),
      dismissGithubRepo: (repoFullName: string) => ghStore.dismissRepo(repoFullName),
      saveGithubTeardownToLibrary,
      handoffGithubTeardownToClaudian: async (candidate: GithubCandidate, teardown: GithubTeardown): Promise<string> => {
        const saved = await importGithubTeardownMaterial(candidate, teardown);
        return bridge.handoffKnowledge(saved, targetLibrary);
      },
      saveGithubTeardownCardToVault: async (
        candidate: GithubCandidate,
        teardown: GithubTeardown,
        onConflict: 'abort' | 'rename' | 'overwrite' = 'abort',
        overwriteTarget?: ReadingCardOverwriteTarget,
      ) => {
        const readingsDir = bridge.settings.readingsDirectory;
        const vaultStore = getVaultNoteStore(readingsDir);
        const owner = teardown.repoFullName.split('/')[0] ?? 'GitHub';
        const cleanedBody = cleanGeneratedMarkdown(teardown.markdown);
        const contentHash = computeContentHash(cleanedBody);
        const metadata = {
          title: `${teardown.repoFullName} 源码拆解`,
          author: owner,
          source: 'GitHub',
          url: candidate.url,
          published: candidate.pushedAt ?? null,
          saved: teardown.generatedAt,
          tags: ['github', ...(candidate.language ? [candidate.language.toLowerCase()] : [])],
          content_hash: contentHash,
          card_hash: contentHash,
          material_id: `github-${teardown.repoFullName.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`,
          body_version: teardown.commitSha,
          highlight_count: 0,
        };
        const draft: ReadingCardDraft = {
          frontmatter: { schema: 'guanlan-reading-card-v2', ...metadata },
          bodyMarkdown: cleanedBody,
          markdown: renderVaultNote('guanlan-reading-card-v2', metadata, cleanedBody),
          suggestedFilename: sanitizeVaultNoteName(metadata.title) + '.md',
          metrics: {
            sourceChars: cleanedBody.length,
            cardChars: cleanedBody.length,
            ratio: 1,
            targetMinChars: 0,
            targetMaxChars: cleanedBody.length,
            withinTarget: true,
            trimmedForLength: false,
          },
        };
        return saveReadingCardToVault(vaultStore, readingsDir, draft, {
          onConflict,
          overwriteTarget,
          language: readerLanguage() === 'en' ? 'en' : 'zh',
        });
      },
    };
  };

  const buildImmersiveHostFor = (
    targetLibrary: ReadingLibrary,
    callbacks: Parameters<NonNullable<WorkbenchV2Host['createImmersiveHost']>>[0],
  ): ImmersiveReaderHost => {
    const annStore = getAnnotationStore(targetLibrary);
    const trStore = getTranscriptStore(targetLibrary);
    const distill = getSharedDistillState(targetLibrary);
    const distillStore = getDistillStore(targetLibrary);

    return {
      nativeActions: bridge.nativeActions,
      upgradeFullText: item => upgradeInLibrary(targetLibrary, item.id, item.version),
      get guideConfigured() {
        return bridge.guideConfigured;
      },
      get claudianAvailable() {
        return !bridge.claudianReason;
      },
      extractYoutubeId: url => (url ? extractYoutubeVideoId(url) : null),
      formatTimestamp,
      groupTranscript: cues => groupTranscriptParagraphs(cues),
      buildAnchor: buildTextQuoteAnchor,
      resolveAnnotations: (plainText, list, version) =>
        resolveAnnotationAnchors(plainText, list, version),

      listAnnotations: materialId => annStore.list(materialId),
      addAnnotation: input => annStore.add(input),
      updateAnnotation: (materialId, annotationId, patch, options) =>
        annStore.update(materialId, annotationId, patch, options),
      removeAnnotation: (materialId, annotationId, options) =>
        annStore.remove(materialId, annotationId, options),

      readTranscript: (materialId, version) => trStore.read(materialId, version),

      fetchYoutubeTranscriptDirect: async (item, videoId, options) => {
        const result = await fetchYoutubeSubtitlesDirect(videoId, obsidianHttpTransport, {
          materialId: item.id,
        });
        if (result.ok && result.transcript) {
          const wrote = await trStore.save(item.id, item.version, result.transcript, {
            onlyIfEmpty: options?.onlyIfEmpty,
            expectedFetchedAt: options?.expectedFetchedAt,
            expectedFingerprint: options?.expectedFingerprint,
          });
          if (!wrote && (options?.onlyIfEmpty || options?.expectedFetchedAt !== undefined || options?.expectedFingerprint !== undefined)) {
            const existing = await trStore.read(item.id, item.version);
            if (existing) return { ok: true, transcript: existing, stale: true };
          }
          return { ok: true, transcript: result.transcript };
        }
        return { ok: false, message: result.userMessage };
      },

      fetchYoutubeTranscriptYtDlp: async (item, videoId, options) => {
        const res = await fetchSubtitlesViaYtDlp(videoId, buildYtDlpArgs);
        if (!res.ok || !res.rawText) {
          return { ok: false, message: res.errorMessage };
        }
        const cues = parseSubtitleText(res.rawText);
        if (cues.length === 0) {
          return { ok: false, message: 'yt-dlp 下载的字幕文件为空或无法解析。' };
        }
        const stored = {
          schema: 1 as const,
          materialId: item.id,
          videoId,
          language: res.language || 'unknown',
          source: 'yt-dlp' as const,
          isAutoGenerated: Boolean(res.isAutoGenerated),
          fetchedAt: new Date().toISOString(),
          cues,
        };
        const wrote = await trStore.save(item.id, item.version, stored, {
          onlyIfEmpty: options?.onlyIfEmpty,
          expectedFetchedAt: options?.expectedFetchedAt,
          expectedFingerprint: options?.expectedFingerprint,
        });
        if (!wrote && (options?.onlyIfEmpty || options?.expectedFetchedAt !== undefined || options?.expectedFingerprint !== undefined)) {
          const existing = await trStore.read(item.id, item.version);
          if (existing) return { ok: true, transcript: existing, stale: true };
        }
        return { ok: true, transcript: stored };
      },

      importSubtitleFile: async (item, videoId) => {
        const file = await bridge.pickFile('.srt,.vtt,.xml,.json');
        if (!file) return { ok: false };
        if (file.size > 5_000_000) {
          return { ok: false, message: '字幕文件超过 5 MB 上限，无法导入。' };
        }
        const cues = parseSubtitleText(await file.text());
        if (cues.length === 0) {
          return { ok: false, message: '字幕文件中没有可解析的时间戳内容，请确认格式为 .srt 或 .vtt。' };
        }
        const stored = {
          schema: 1 as const,
          materialId: item.id,
          videoId,
          language: readerLanguage() === 'en' ? 'en' : 'zh',
          source: 'manual-upload' as const,
          isAutoGenerated: false,
          fetchedAt: new Date().toISOString(),
          cues,
        };
        await trStore.save(item.id, item.version, stored);
        return { ok: true, transcript: stored };
      },

      importSubtitleText: async (item, videoId, rawText) => {
        if (rawText.length > 5_000_000) {
          return { ok: false, message: '字幕内容超过 5 MB 上限，无法导入。' };
        }
        const cues = parseSubtitleText(rawText);
        if (cues.length === 0) {
          return { ok: false, message: '字幕文件中没有可解析的时间戳内容，请确认格式为 .srt 或 .vtt。' };
        }
        const stored = {
          schema: 1 as const,
          materialId: item.id,
          videoId,
          language: readerLanguage() === 'en' ? 'en' : 'zh',
          source: 'manual-upload' as const,
          isAutoGenerated: false,
          fetchedAt: new Date().toISOString(),
          cues,
        };
        await trStore.save(item.id, item.version, stored);
        return { ok: true, transcript: stored };
      },

      askAssistant: async params => {
        return askReaderAssistant(
          {
            ...currentLlmConfig(),
            timeoutMs: 60_000,
            context: {
              title: params.item.title,
              source: params.item.source,
              url: params.item.url,
              bodyText: params.bodyText,
              annotations: params.annotations,
              language: readerLanguage() === 'en' ? 'en' : 'zh',
            },
            history: params.history,
            question: params.question,
          },
          obsidianChatPostTransport,
        );
      },

      copyContextToClipboard: async (item, bodyText, annotations) => {
        const bundle = buildReaderClipboardBundle({
          title: item.title,
          source: item.source,
          url: item.url,
          bodyText,
          annotations,
          language: readerLanguage() === 'en' ? 'en' : 'zh',
        });
        await navigator.clipboard.writeText(bundle);
      },

      get readingsDirectory() {
        return bridge.settings.readingsDirectory;
      },
      get wikiDirectory() {
        return bridge.settings.wikiDirectory;
      },
      getCachedReadingCard: item =>
        distill.cardDraftCache.get(`${item.id}:${item.version}`) ?? null,
      getInFlightReadingCard: item =>
        distill.cardInFlight.get(`${item.id}:${item.version}`) ?? null,
      loadDistillState: async item => {
        const key = `${item.id}:${item.version}`;
        const startCardSeq = distill.cardCacheSeq.get(key) ?? 0;
        const startWikiSeq = distill.wikiCacheSeq.get(key) ?? 0;
        const persisted = await distillStore.loadItem(key);
        const result = { ...persisted };
        const authoritative = persisted.stateReadable !== false;
        const cardSeqChanged = (distill.cardCacheSeq.get(key) ?? 0) !== startCardSeq;
        const cachedCard = distill.cardDraftCache.get(key) ?? null;
        if (cardSeqChanged) {
          result.cardDraft = cachedCard;
          const cachedHash = cachedCard?.frontmatter.card_hash ?? null;
          const savedMatches = Boolean(
            cachedHash && (result.savedCardDraftHash
              ? result.savedCardDraftHash === cachedHash
              : result.savedCardHash === cachedHash),
          );
          if (!savedMatches) {
            result.savedCardPath = null;
            result.savedCardHash = null;
            result.savedCardDraftHash = null;
          }
        } else if (!authoritative && cachedCard) {
          result.cardDraft = cachedCard;
          const cachedHash = cachedCard.frontmatter.card_hash;
          const savedMatches = result.savedCardDraftHash
            ? result.savedCardDraftHash === cachedHash
            : result.savedCardHash === cachedHash;
          if (!savedMatches) {
            result.savedCardPath = null;
            result.savedCardHash = null;
            result.savedCardDraftHash = null;
          }
        } else if (persisted.cardDraft) {
          setCardCache(distill, key, persisted.cardDraft);
        }
        const wikiSeqChanged = (distill.wikiCacheSeq.get(key) ?? 0) !== startWikiSeq;
        const cachedWiki = distill.wikiPlanCache.get(key) ?? null;
        if (wikiSeqChanged) {
          // Respect both newer plans AND clears (`cachedWiki === null` after a successful apply) that happened mid-read.
          result.wikiPlan = cachedWiki;
        } else if (!authoritative && cachedWiki) {
          result.wikiPlan = cachedWiki;
        } else if (persisted.wikiPlan) {
          setWikiCache(distill, key, persisted.wikiPlan);
        }
        return result;
      },
      generateReadingCard: params => {
        const key = `${params.item.id}:${params.item.version}`;
        const existing = distill.cardInFlight.get(key);
        if (existing) return existing;
        // Capture LLM config and language synchronously before any async boundary.
        const llmConfig = currentLlmConfig();
        const language = readerLanguage() === 'en' ? 'en' : 'zh';
        const task = (async (): Promise<ReadingCardDraft> => {
          const attemptId = await distillStore.claimAttempt(key, 'card', {
            timeoutMs: llmConfig.timeoutMs,
            retryUnknown: params.retryUnknown,
            language,
          });
          let draft: ReadingCardDraft;
          try {
            draft = await generateReadingCard(
              {
                materialId: params.item.id,
                bodyVersion: params.item.version,
                title: params.item.title,
                author: params.item.author,
                source: params.item.source,
                url: params.item.url,
                publishedAt: params.item.publishedAt,
                savedAt: params.item.savedAt || new Date().toISOString(),
                bodyText: params.bodyText,
                annotations: params.annotations,
                language,
              },
              llmConfig,
              obsidianChatPostTransport,
            );
          } catch (error) {
            const status = error instanceof ChatCompletionError && error.outcomeUnknown ? 'unknown' : 'failed';
            await distillStore.recordAttemptFailure(key, 'card', attemptId, status);
            throw error;
          }
          let committed: boolean;
          try {
            committed = await distillStore.saveCardDraft(key, attemptId, draft);
          } catch (persistErr) {
            // Paid model output succeeded; retain in session cache so save-only retry works once storage recovers.
            setCardCache(distill, key, draft);
            deleteWikiCache(distill, key);
            throw persistErr;
          }
          if (committed) {
            setCardCache(distill, key, draft);
            deleteWikiCache(distill, key);
            return draft;
          }
          const seqBeforeLoad = distill.cardCacheSeq.get(key) ?? 0;
          const latest = await distillStore.loadItem(key);
          if (latest.cardDraft) {
            if ((distill.cardCacheSeq.get(key) ?? 0) === seqBeforeLoad) {
              setCardCache(distill, key, latest.cardDraft);
            }
            return latest.cardDraft;
          }
          return draft;
        })().finally(() => {
          if (distill.cardInFlight.get(key) === task) distill.cardInFlight.delete(key);
        });
        distill.cardInFlight.set(key, task);
        return task;
      },
      saveReadingCard: async (item, draft, onConflict = 'abort', overwriteTarget) => {
        const key = `${item.id}:${item.version}`;
        const seqBeforeSave = distill.cardCacheSeq.get(key) ?? 0;
        const dir = bridge.settings.readingsDirectory;
        const store = getVaultNoteStore(dir);
        const language = readerLanguage() === 'en' ? 'en' : 'zh';
        const res = await saveReadingCardToVault(store, dir, draft, { onConflict, overwriteTarget, language });
        if (res.status === 'saved' || res.status === 'unchanged') {
          const recorded = await distillStore.recordCardSaved(
            key,
            draft,
            res.path,
            draft.frontmatter.card_hash,
            draft.frontmatter.card_hash,
          );
          if (recorded) {
            const currentCached = distill.cardDraftCache.get(key);
            // Never overwrite a newer draft generated/cached while this save was in flight.
            if (
              (distill.cardCacheSeq.get(key) ?? 0) === seqBeforeSave
              || !currentCached
              || currentCached.frontmatter.card_hash === draft.frontmatter.card_hash
            ) {
              setCardCache(distill, key, draft);
              const existingPlan = distill.wikiPlanCache.get(key);
              if (
                existingPlan
                && (existingPlan.plan.cardNotePath !== res.path
                  || (existingPlan.cardHash && existingPlan.cardHash !== draft.frontmatter.card_hash))
              ) {
                deleteWikiCache(distill, key);
              }
            }
          } else {
            // Either a newer draft is already committed or state storage was unreachable (unconfirmed fallback):
            // never overwrite a newer cached draft with this unconfirmed/stale draft.
            const seqBeforeLoad = distill.cardCacheSeq.get(key) ?? 0;
            const latest = await distillStore.loadItem(key).catch(() => null);
            if ((distill.cardCacheSeq.get(key) ?? 0) === seqBeforeLoad) {
              const currentCached = distill.cardDraftCache.get(key);
              if (latest?.cardDraft) {
                if (!currentCached || latest.cardDraft.frontmatter.card_hash !== draft.frontmatter.card_hash) {
                  setCardCache(distill, key, latest.cardDraft);
                }
              } else if (!currentCached) {
                setCardCache(distill, key, draft);
              }
            }
          }
        }
        return res;
      },
      getCachedWikiPlan: item =>
        distill.wikiPlanCache.get(`${item.id}:${item.version}`) ?? null,
      getInFlightWikiPlan: item =>
        distill.wikiPlanInFlight.get(`${item.id}:${item.version}`) ?? null,
      planWikiFusion: params => {
        const key = `${params.item.id}:${params.item.version}`;
        const existing = distill.wikiPlanInFlight.get(key);
        if (existing) return existing;
        // Capture wiki directory, store, LLM config, and language synchronously BEFORE any await
        // so settings edits during vault reads cannot switch model endpoints mid-operation.
        const wikiDir = vaultNotePath(bridge.settings.wikiDirectory);
        const store = getVaultNoteStore(wikiDir);
        const llmConfig = currentLlmConfig();
        const language = readerLanguage() === 'en' ? 'en' : 'zh';
        const cardNotePath = vaultNotePath(params.cardNotePath);
        const cardDir = cardNotePath.includes('/') ? cardNotePath.slice(0, cardNotePath.lastIndexOf('/')) : cardNotePath;
        const cardStore = getVaultNoteStore(cardDir);
        const task = (async (): Promise<CachedWikiFusionPlan> => {
          // Always read the actual on-disk reading card so manual user edits are sent to Wiki fusion
          // and bound to the exact on-disk body hash.
          const diskCard = await cardStore.read(cardNotePath);
          if (diskCard === null) {
            throw new Error(language === 'en'
              ? `Source reading card no longer exists in Vault (${cardNotePath}). Save the card before planning Wiki fusion.`
              : `来源精读卡已不存在于 Vault（${cardNotePath}），请先保存精读卡再规划主题 Wiki。`);
          }
          const { metadata: diskMeta, body: diskBodyRaw } = splitVaultNote(diskCard);
          const diskMaterialId = readNoteScalar(diskMeta, 'material_id');
          const diskBodyVersion = readNoteScalar(diskMeta, 'body_version');
          if (diskMaterialId !== params.item.id || diskBodyVersion !== params.item.version) {
            throw new Error(language === 'en'
              ? `The reading card at ${cardNotePath} belongs to a different item or version. Save this item's card before planning Wiki fusion.`
              : `磁盘上的精读卡（${cardNotePath}）已属于其他材料或版本，请先重新保存当前材料的精读卡再规划主题 Wiki。`);
          }
          const diskBody = trimMarkdownEdgeLines(diskBodyRaw);
          const cardHash = computeContentHash(diskBody);
          const effectiveCard: ReadingCardDraft = {
            ...params.card,
            bodyMarkdown: diskBody,
            frontmatter: { ...params.card.frontmatter, card_hash: cardHash },
          };
          const indexPath = `${wikiDir}/_index.md`;
          const expectedIndex = await store.read(indexPath);
          const indexEntries = expectedIndex ? parseWikiIndex(expectedIndex) : [];
          const selected = selectRelatedWikiTopics(indexEntries, {
            title: effectiveCard.frontmatter.title,
            tags: effectiveCard.frontmatter.tags,
            bodyMarkdown: effectiveCard.bodyMarkdown,
          }, 3);
          const relatedPages: Array<{ topic: string; path: string; content: string }> = [];
          const pageSnapshots = new Map<string, string | null>();
          for (const entry of selected) {
            const pagePath = `${wikiDir}/${sanitizeVaultNoteName(entry.topic)}.md`;
            const content = await store.read(pagePath).catch(() => null);
            if (content !== null && readNoteScalar(splitVaultNote(content).metadata, 'schema') !== 'guanlan-reading-card-v2') {
              relatedPages.push({ topic: entry.topic, path: pagePath, content });
              pageSnapshots.set(pagePath, content);
            }
          }
          const attemptId = await distillStore.claimAttempt(key, 'wiki', {
            timeoutMs: llmConfig.timeoutMs,
            retryUnknown: params.retryUnknown,
            language,
          });
          let plan;
          try {
            plan = await planWikiFusion(
              {
                card: effectiveCard,
                cardNotePath,
                indexEntries,
                relatedPages,
                language,
              },
              llmConfig,
              obsidianChatPostTransport,
            );
          } catch (error) {
            const status = error instanceof ChatCompletionError && error.outcomeUnknown ? 'unknown' : 'failed';
            await distillStore.recordAttemptFailure(key, 'wiki', attemptId, status);
            throw error;
          }
          const targetPagePath = `${wikiDir}/${sanitizeVaultNoteName(plan.topicName)}.md`;
          const expectedPage = pageSnapshots.has(targetPagePath)
            ? (pageSnapshots.get(targetPagePath) ?? null)
            : await store.read(targetPagePath).catch(() => null);
          const cached: CachedWikiFusionPlan = {
            attemptId,
            plan,
            expectedIndex,
            expectedPage,
            wikiDir,
            cardHash,
            cardDraftHash: params.card.frontmatter.card_hash,
            pageApplied: false,
          };
          let committed: boolean;
          try {
            committed = await distillStore.saveWikiPlan(key, attemptId, cached);
          } catch (persistErr) {
            // Paid Wiki plan succeeded; retain in session cache so save-only apply works once storage recovers.
            setWikiCache(distill, key, cached);
            throw persistErr;
          }
          if (committed) {
            setWikiCache(distill, key, cached);
            return cached;
          }
          const seqBeforeLoad = distill.wikiCacheSeq.get(key) ?? 0;
          const latest = await distillStore.loadItem(key);
          if (latest.wikiPlan) {
            if ((distill.wikiCacheSeq.get(key) ?? 0) === seqBeforeLoad) {
              setWikiCache(distill, key, latest.wikiPlan);
            }
            return latest.wikiPlan;
          }
          return cached;
        })().finally(() => {
          if (distill.wikiPlanInFlight.get(key) === task) distill.wikiPlanInFlight.delete(key);
        });
        distill.wikiPlanInFlight.set(key, task);
        return task;
      },
      applyWikiFusion: async (item, cached, options) => {
        const key = `${item.id}:${item.version}`;
        const english = readerLanguage() === 'en';
        const planMatch = {
          ...(cached.attemptId ? { attemptId: cached.attemptId } : {}),
          updatedAt: cached.plan.updatedAt,
          topicName: cached.plan.topicName,
        };
        const isSamePlan = (other: CachedWikiFusionPlan | undefined): boolean => {
          if (!other) return false;
          if (cached.attemptId && other.attemptId) return other.attemptId === cached.attemptId;
          return other.plan.updatedAt === cached.plan.updatedAt && other.plan.topicName === cached.plan.topicName;
        };
        const clearIfMatching = async () => {
          const current = distill.wikiPlanCache.get(key);
          if (!current || isSamePlan(current)) {
            deleteWikiCache(distill, key);
          }
          await distillStore.clearWikiPlan(key, planMatch);
        };
        const cardNotePath = vaultNotePath(cached.plan.cardNotePath);
        const cardDir = cardNotePath.includes('/') ? cardNotePath.slice(0, cardNotePath.lastIndexOf('/')) : cardNotePath;
        const cardContent = await getVaultNoteStore(cardDir).read(cardNotePath);
        if (cardContent === null) {
          await clearIfMatching();
          throw new Error(english
            ? `Source reading card no longer exists in Vault (${cardNotePath}). Save the card again before writing to Topic Wiki.`
            : `来源精读卡已不存在于 Vault（${cardNotePath}），请先重新保存精读卡后再写入主题 Wiki。`);
        }
        const { metadata: cardMeta, body } = splitVaultNote(cardContent);
        const diskMaterialId = readNoteScalar(cardMeta, 'material_id');
        const diskBodyVersion = readNoteScalar(cardMeta, 'body_version');
        if (diskMaterialId !== item.id || diskBodyVersion !== item.version) {
          await clearIfMatching();
          throw new Error(english
            ? `The reading card at ${cardNotePath} now belongs to a different item or version. Save this item's card and re-plan Wiki fusion before writing.`
            : `磁盘上的精读卡（${cardNotePath}）已属于其他材料或版本，请重新保存当前材料的精读卡并重新规划后再写入主题 Wiki。`);
        }
        if (cached.cardHash) {
          const actualBodyHash = computeContentHash(trimMarkdownEdgeLines(body));
          if (actualBodyHash !== cached.cardHash) {
            await clearIfMatching();
            throw new Error(english
              ? `Source reading card changed on disk (${cardNotePath}). Re-plan Wiki fusion from the updated card before writing.`
              : `来源精读卡在磁盘上已被修改（${cardNotePath}），请基于最新精读卡重新规划后再写入主题 Wiki。`);
          }
        }
        const store = getVaultNoteStore(cached.wikiDir);
        let expectedIndex = cached.expectedIndex;
        if (options?.rebaseIndex) {
          expectedIndex = await store.read(`${cached.wikiDir}/_index.md`);
        }
        const res = await applyWikiFusionToVault(store, cached.wikiDir, cached.plan, {
          indexContent: expectedIndex,
          pageContent: cached.expectedPage,
        });
        if (res.status === 'saved' || res.status === 'unchanged') {
          await clearIfMatching();
        } else {
          if (options?.rebaseIndex) {
            cached.expectedIndex = expectedIndex;
          }
          if (res.pageApplied) {
            cached.pageApplied = true;
          }
          const persisted = await distillStore.updateWikiPlan(key, cached);
          if (persisted) {
            const currentCached = distill.wikiPlanCache.get(key);
            if (!currentCached || isSamePlan(currentCached)) {
              setWikiCache(distill, key, cached);
            }
          } else if (isSamePlan(distill.wikiPlanCache.get(key))) {
            deleteWikiCache(distill, key);
          }
        }
        return res;
      },
      openVaultNote: bridge.openVaultNote
        ? notePath => bridge.openVaultNote!(notePath)
        : undefined,

      updateProgress: async (item, progress, position) => {
        await targetLibrary.updateProgress(item.id, item.version, progress, position);
        if (bridge.library === targetLibrary) {
          await callbacks.onProgressUpdated(item, progress, position);
        }
      },
      openOriginal: url => bridge.openOriginal(url),
      openNoteFile: (!bridge.settings.usePluginPool || Boolean(bridge.settings.archiveDirectory))
        ? filePath => bridge.openFile(filePath)
        : undefined,
      handoffClaudian: async item => {
        const full = await targetLibrary.getItem(item.id, item.version);
        if (!full) throw new Error('材料不存在');
        return bridge.handoffKnowledge(full, targetLibrary);
      },
      trashItem: async item => {
        await targetLibrary.trashItems([item.id]);
        if (bridge.library === targetLibrary) {
          await callbacks.onTrash(item);
        }
      },
      openSettings: section => bridge.configure(section as SettingsSection | undefined),
      onNavigate: callbacks.onNavigate,
      onClose: callbacks.onClose,
      onFullscreenChange: callbacks.onFullscreenChange,
      onBackgroundError: callbacks.onBackgroundError,
    };
  };

  return {
    nativeActions: bridge.nativeActions,
    needsOnboarding: () =>
      !bridge.settings.onboardingCompleted &&
      bridge.settings.directSources.length === 0 &&
      !bridge.settings.archiveDirectory &&
      bridge.settings.initializedDirectories.length === 0,
    onboardingHost,
    poolDisplayPath: () => bridge.libraryDisplayPath,
    libraryToken: () => bridge.library,
    captureLibrarySession: () => {
      const targetLibrary = bridge.library;
      const sessionNamespace = bridge.libraryKey ? bridge.libraryKey(targetLibrary) : targetLibrary.root;
      const phase3 = buildPhase3ActionsFor(targetLibrary);
      return {
        token: targetLibrary,
        sessionNamespace,
        listSummaries: () => targetLibrary.listSummaries(),
        listTrashSummaries: () => targetLibrary.listTrashSummaries(),
        readBody: (id: string, version: string) => targetLibrary.readBody(id, version),
        updateProgress: (id: string, version: string, progress: ReadingItem['progress'], position = '') =>
          targetLibrary.updateProgress(id, version, progress, position),
        updateManyProgress: (ids: string[], progress: ReadingItem['progress']) =>
          targetLibrary.updateManyProgress(ids, progress),
        trashItems: (ids: string[]) => targetLibrary.trashItems(ids),
        restoreItems: (ids: string[]) => targetLibrary.restoreItems(ids),
        upgradeFullText: (id, version) => upgradeInLibrary(targetLibrary, id, version),
        createImmersiveHost: callbacks => buildImmersiveHostFor(targetLibrary, callbacks),
        ...phase3,
      };
    },
    get guideConfigured() {
      return bridge.guideConfigured;
    },
    get companionEnabled() {
      return bridge.settings.companionEnabled && Boolean(bridge.settings.serviceToken);
    },
    get companionSummary() {
      return [bridge.subscriptionSummary, bridge.syncSummary].filter(Boolean).join(' · ');
    },
    get syncSummary() {
      return bridge.syncSummary;
    },
    get configurationIssue() {
      return bridge.configurationIssue;
    },

    listSummaries: () => bridge.library.listSummaries(),
    listTrashSummaries: () => bridge.library.listTrashSummaries(),
    readBody: (id, version) => bridge.library.readBody(id, version),
    updateProgress: (id, version, progress, position = '') =>
      bridge.library.updateProgress(id, version, progress, position),
    updateManyProgress: (ids, progress) => bridge.library.updateManyProgress(ids, progress),
    trashItems: ids => bridge.library.trashItems(ids),
    restoreItems: ids => bridge.library.restoreItems(ids),
    upgradeFullText: (id, version) => upgradeInLibrary(bridge.library, id, version),

    clipUrl: async url => {
      // Capture target library at action start so switching vaults/corpora mid-fetch never misroutes writes.
      const targetLibrary = bridge.library;
      const clipped = await clipUrl(url, obsidianHttpTransport);
      const saved = await targetLibrary.import(clipped.material);
      return {
        item: await toSummary(targetLibrary, saved),
        degraded: clipped.degraded,
        reason: clipped.reason,
      };
    },

    importLocalFile: async () => {
      const targetLibrary = bridge.library;
      const file = await bridge.pickFile('.md,.html,.htm,.txt');
      if (!file) return null;
      const ext = file.name.split('.').pop()?.toLowerCase() ?? '';
      const title = file.name.replace(/\.[^.]+$/, '').slice(0, 240) || 'Imported Note';
      const text = await file.text();
      if (ext === 'html' || ext === 'htm') {
        const clipped = clipHtmlToMaterial(text, `https://example.com/${encodeURIComponent(file.name)}`, { title, source: 'Local HTML' });
        const saved = await targetLibrary.import({
          ...clipped.material,
          url: undefined,
          identity: `local:html:${title}`,
        });
        return toSummary(targetLibrary, saved);
      }
      const material = materialSchema.parse({
        title,
        source: 'Local File',
        identity: `local:markdown:${title}`,
        topic: 'headlines',
        kind: 'markdown',
        capturedAt: new Date().toISOString(),
        body: text,
        coverage: text.trim() ? 'full' : 'metadata',
        gaps: [],
        guide: text.replace(/\s+/g, ' ').trim().slice(0, 200),
        guideKind: text.trim() ? 'excerpt' : 'none',
      });
      const saved = await targetLibrary.import(material);
      return toSummary(targetLibrary, saved);
    },

    openOriginal: url => bridge.openOriginal(url),
    openNoteFile: (!bridge.settings.usePluginPool || Boolean(bridge.settings.archiveDirectory))
      ? path => bridge.openFile(path)
      : undefined,

    renderMarkdown: async (markdown, container) => {
      // Strictly use the static zero-post-processor renderer so untrusted remote HTML/Markdown
      // can never execute DataviewJS, Templater, or other Obsidian codeblock plugins.
      renderSafeReaderMarkdown(markdown, container, url => bridge.openOriginal(url));
    },

    listDirectSources: (): WorkbenchV2Source[] =>
      bridge.settings.directSources.map(s => ({
        id: s.id,
        name: s.name,
        url: s.url,
        kind: s.kind,
        category: s.category,
        enabled: s.enabled,
        autoFetchFullText: s.autoFetchFullText,
        lastAttemptAt: s.lastAttemptAt,
        lastSuccessAt: s.lastSuccessAt,
        lastErrorCode: s.lastErrorCode,
        lastErrorMessage: s.lastErrorMessage,
        lastImportedCount: s.lastImportedCount,
      })),

    presetPacks: () => PRESET_SOURCE_PACKS.map(toPresetPackView),

    addDirectSource: async input => {
      const created = createDirectSource(input);
      let result: DirectSource = created;
      await updateSettingsSafe(current => {
        const list = current.directSources.map(toDirectSource);
        const dup = list.find(s => s.url.toLowerCase() === created.url.toLowerCase());
        if (dup) {
          result = dup;
          return null;
        }
        list.push(created);
        result = created;
        return { ...current, directSources: list.map(toSettingSource) };
      });
      return result;
    },

    toggleDirectSource: async (id, enabled) => {
      const library = bridge.library;
      await updateSettingsSafe(current => ({
        ...current,
        directSources: current.directSources.map(s => (s.id === id ? { ...s, enabled } : s)),
      }), () => invalidateSourceFullText(library, id));
      if (!enabled) {
        bridge.clearDirectSyncError?.();
      }
    },

    toggleSourceAutoFullText: (id, enabled) => {
      const library = bridge.library;
      return updateSettingsSafe(current => {
        const source = current.directSources.find(entry => entry.id === id);
        if (!source || Boolean(source.autoFetchFullText) === enabled) return null;
        return { ...current, directSources: current.directSources.map(entry => entry === source ? { ...entry, autoFetchFullText: enabled } : entry) };
      }, () => invalidateSourceFullText(library, id));
    },

    removeDirectSource: async id => {
      const library = bridge.library;
      await updateSettingsSafe(current => ({
        ...current,
        directSources: current.directSources.filter(s => s.id !== id),
      }), () => invalidateSourceFullText(library, id));
      bridge.clearDirectSyncError?.();
    },

    syncDirectSource: async id => {
      const targetLibrary = bridge.library;
      const target = bridge.settings.directSources.map(toDirectSource).find(s => s.id === id);
      if (!target) throw new Error('订阅源不存在');
      const syncTokens = bridge.beginSourceSync?.([target.id]);
      const outcome = await syncDirectSource({ ...target, enabled: true }, obsidianHttpTransport, targetLibrary, {
        canAutoFetchFullText: canAutoFetchFullText(targetLibrary),
      });
      await mergeSyncMetadataById(targetLibrary, [outcome.source], syncTokens);
      if (bridge.library === targetLibrary) {
        bridge.clearDirectSyncError?.();
      }
      return {
        imported: outcome.imported,
        status: outcome.status,
        errorCode: outcome.errorCode,
        errorMessage: outcome.errorMessage,
      };
    },

    syncAllDirectSources: async onProgress =>
      syncAllImpl((done, total, name) => onProgress?.(done, total, name)),

    importOpml: importOpmlImpl,

    exportOpml: async () => {
      const xml = exportOpml(
        bridge.settings.directSources.map(s => ({
          title: s.name,
          xmlUrl: s.url,
          category: s.category,
        })),
        'Tidepool Subscriptions',
      );
      const filename = `tidepool-feeds-${localDate()}.opml`;
      bridge.downloadTextFile(filename, xml, 'text/x-opml');
      return filename;
    },

    applyPresetPack: applyPresetPackImpl,

    readHistoryHighlights: () => bridge.readHistoryHighlights(bridge.library),
    readExploration: () => bridge.readExploration(bridge.library),
    exploreNow: () => bridge.exploreNow(),
    collectExploration: item => bridge.collectExploration(item),
    dismissExploration: id => bridge.dismissExploration(id),
    // Match project-report.ts day key until Phase 3 migrates discovery/projects to localDate globally.
    readProjectReport: () => bridge.readProjectReport(bridge.library, beijingDate()),
    generateProject: () => bridge.generateProject(),

    readDiscoveryV2: () => buildPhase3ActionsFor(bridge.library).readDiscoveryV2(),
    runDiscoveryV2: options => buildPhase3ActionsFor(bridge.library).runDiscoveryV2(options),
    retryDiscoveryV2Save: () => buildPhase3ActionsFor(bridge.library).retryDiscoveryV2Save(),
    voteDiscoveryV2: (url, vote) => buildPhase3ActionsFor(bridge.library).voteDiscoveryV2(url, vote),
    dismissDiscoveryV2: url => buildPhase3ActionsFor(bridge.library).dismissDiscoveryV2(url),
    collectDiscoveryV2Item: url => buildPhase3ActionsFor(bridge.library).collectDiscoveryV2Item(url),
    readGithubV2: () => buildPhase3ActionsFor(bridge.library).readGithubV2(),
    refreshGithubCandidates: forceRefresh => buildPhase3ActionsFor(bridge.library).refreshGithubCandidates(forceRefresh),
    teardownGithubRepo: (candidate, refresh) => buildPhase3ActionsFor(bridge.library).teardownGithubRepo(candidate, refresh),
    retryGithubTeardownSave: repoFullName => buildPhase3ActionsFor(bridge.library).retryGithubTeardownSave(repoFullName),
    dismissGithubRepo: repoFullName => buildPhase3ActionsFor(bridge.library).dismissGithubRepo(repoFullName),
    saveGithubTeardownToLibrary: (candidate, teardown) => buildPhase3ActionsFor(bridge.library).saveGithubTeardownToLibrary(candidate, teardown),
    handoffGithubTeardownToClaudian: (candidate, teardown) => buildPhase3ActionsFor(bridge.library).handoffGithubTeardownToClaudian(candidate, teardown),
    saveGithubTeardownCardToVault: (candidate, teardown, onConflict, overwriteTarget) =>
      buildPhase3ActionsFor(bridge.library).saveGithubTeardownCardToVault(candidate, teardown, onConflict, overwriteTarget),
    openVaultNote: bridge.openVaultNote
      ? notePath => bridge.openVaultNote!(notePath)
      : undefined,

    syncCompanion: () => bridge.syncCompanion(),
    get claudianAvailable() {
      return !bridge.claudianReason;
    },
    handoffClaudian: async summary => {
      const targetLibrary = bridge.library;
      const full = await targetLibrary.getItem(summary.id, summary.version);
      if (!full) throw new Error('材料不存在');
      return bridge.handoffKnowledge(full, targetLibrary);
    },

    openSettings: section => bridge.configure(section as SettingsSection | undefined),

    createImmersiveHost: (callbacks): ImmersiveReaderHost =>
      buildImmersiveHostFor(bridge.library, callbacks),
  };
}
