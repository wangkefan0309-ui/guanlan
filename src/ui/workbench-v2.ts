import type { ReadingItem } from '../core/model';
import { DirectFetchError, formatDirectErrorMessage } from '../core/direct-fetch';
import type { DiscoveryV2Run, DiscoveryV2State } from '../core/discovery-v2';
import type { ExplorationRecommendation } from '../core/exploration';
import type { GithubCandidate, GithubCandidateBoard, GithubTeardown, GithubTeardownFailure, GithubTeardownState } from '../core/github-teardown';
import type { ProjectReportRun } from '../core/project-report';
import type { HistoryArchive } from '../core/history';
import { localDate } from '../core/local-date';
import type { ReadingCardOverwriteTarget, ReadingCardSaveResult } from '../core/reading-card';
import type { FullTextResult, WorkbenchCommand, WorkbenchNativeActions, WorkbenchV2Controller } from '../core/phase35-contract';
import { renderSafeReaderMarkdown } from '../core/safe-markdown';
import { readerLanguage, uiText } from './i18n';
import { ImmersiveReader, type ImmersiveReaderHost, type ImmersiveReaderItem, type ImmersiveSessionState } from './immersive-reader';
import { OnboardingView, type OnboardingHost, type OnboardingPresetPack } from './onboarding';

export interface DiscoveryV2Snapshot {
  state: DiscoveryV2State;
  pendingRun: DiscoveryV2Run | null;
  topN: number;
  interests: string;
}

export interface GithubV2Snapshot {
  board: GithubCandidateBoard | null;
  teardowns: GithubTeardown[];
  failures: GithubTeardownFailure[];
  attempts?: GithubTeardownState['attempts'];
  pendingTeardowns: GithubTeardown[];
  hasGithubToken: boolean;
  githubTokenStatus?: 'none' | 'unverified' | 'verified' | 'rejected';
  githubRateLimit?: { limit: number; remaining: number };
}

export type V2Tab = 'today' | 'discover' | 'library' | 'sources';
export type TodayFilter = 'all' | 'unread' | 'video' | 'highlights';
export type DiscoverSubTab = 'explore' | 'github';
export type LibraryFilter = 'all' | 'later' | 'reading' | 'done' | 'trash';
export type LibraryKindFilter = 'all' | 'article' | 'video';
export type LibraryTimeFilter = 'all' | '7d' | '30d' | '90d';
export type LibrarySort = 'saved_desc' | 'saved_asc' | 'published_desc' | 'source_asc' | 'title_asc' | 'length_desc';

export type WorkbenchV2Summary = Omit<ReadingItem, 'body'> & {
  bodyLength: number;
  bodyPath?: string;
  excerpt: string;
};

export interface WorkbenchV2Source {
  id: string;
  name: string;
  url: string;
  kind: 'rss' | 'youtube' | 'podcast' | 'reddit' | 'wechat-rss';
  category: string;
  enabled: boolean;
  autoFetchFullText?: boolean;
  lastAttemptAt?: string;
  lastSuccessAt?: string;
  lastErrorCode?: string;
  lastErrorMessage?: string;
  lastImportedCount?: number;
}

export interface CapturedLibrarySession {
  token: unknown;
  sessionNamespace: string;
  listSummaries(): Promise<WorkbenchV2Summary[]>;
  listTrashSummaries(): Promise<{ item: WorkbenchV2Summary; deletedAt: string }[]>;
  readBody(id: string, version: string): Promise<string>;
  updateProgress(id: string, version: string, progress: ReadingItem['progress'], position?: string): Promise<void>;
  updateManyProgress(ids: string[], progress: ReadingItem['progress']): Promise<number>;
  trashItems(ids: string[]): Promise<number>;
  restoreItems(ids: string[]): Promise<number>;
  upgradeFullText?(id: string, version: string): Promise<FullTextResult>;
  createImmersiveHost?: WorkbenchV2Host['createImmersiveHost'];
  readDiscoveryV2?(): Promise<DiscoveryV2Snapshot>;
  runDiscoveryV2?(options?: { date?: string; retryFailed?: boolean; retryUnknown?: boolean }): Promise<DiscoveryV2Run>;
  retryDiscoveryV2Save?(): Promise<DiscoveryV2Run | null>;
  voteDiscoveryV2?(url: string, vote: 'up' | 'down'): Promise<string>;
  dismissDiscoveryV2?(url: string): Promise<void>;
  collectDiscoveryV2Item?(url: string): Promise<{ item: WorkbenchV2Summary; degraded: boolean; reason?: string }>;
  readGithubV2?(): Promise<GithubV2Snapshot>;
  refreshGithubCandidates?(forceRefresh?: boolean): Promise<GithubCandidateBoard>;
  teardownGithubRepo?(candidate: GithubCandidate, refresh?: boolean, retryUnknown?: boolean): Promise<GithubTeardown>;
  retryGithubTeardownSave?(repoFullName: string): Promise<GithubTeardown | null>;
  dismissGithubRepo?(repoFullName: string): Promise<void>;
  saveGithubTeardownToLibrary?(candidate: GithubCandidate, teardown: GithubTeardown): Promise<WorkbenchV2Summary>;
  handoffGithubTeardownToClaudian?(candidate: GithubCandidate, teardown: GithubTeardown): Promise<string>;
  saveGithubTeardownCardToVault?(
    candidate: GithubCandidate,
    teardown: GithubTeardown,
    onConflict?: 'abort' | 'rename' | 'overwrite',
    overwriteTarget?: ReadingCardOverwriteTarget,
  ): Promise<ReadingCardSaveResult>;
}

export interface WorkbenchV2Host {
  needsOnboarding(): boolean;
  onboardingHost(): OnboardingHost;
  poolDisplayPath(): string;
  libraryToken?(): unknown;
  captureLibrarySession?(): CapturedLibrarySession;
  guideConfigured: boolean;
  companionEnabled: boolean;
  companionSummary?: string;
  syncSummary?: string;
  configurationIssue?: string;

  listSummaries(): Promise<WorkbenchV2Summary[]>;
  listTrashSummaries(): Promise<{ item: WorkbenchV2Summary; deletedAt: string }[]>;
  readBody(id: string, version: string): Promise<string>;
  updateProgress(id: string, version: string, progress: ReadingItem['progress'], position?: string): Promise<void>;
  updateManyProgress(ids: string[], progress: ReadingItem['progress']): Promise<number>;
  trashItems(ids: string[]): Promise<number>;
  restoreItems(ids: string[]): Promise<number>;

  clipUrl(url: string): Promise<{ item: WorkbenchV2Summary; degraded: boolean; reason?: string }>;
  importLocalFile(): Promise<WorkbenchV2Summary | null>;
  openOriginal(url: string): void;
  openNoteFile?(path: string): Promise<void>;
  renderMarkdown(markdown: string, container: HTMLElement, sourcePath: string): Promise<void>;

  listDirectSources(): WorkbenchV2Source[];
  presetPacks(): OnboardingPresetPack[];
  addDirectSource(input: { url: string; name?: string; category?: string }): Promise<WorkbenchV2Source>;
  toggleDirectSource(id: string, enabled: boolean): Promise<void>;
  toggleSourceAutoFullText?(id: string, enabled: boolean): Promise<void>;
  upgradeFullText?(id: string, version: string): Promise<FullTextResult>;
  nativeActions?: WorkbenchNativeActions;
  removeDirectSource(id: string): Promise<void>;
  syncDirectSource(id: string): Promise<{ imported: number; status: 'ok' | 'not_modified' | 'error'; errorCode?: string; errorMessage?: string }>;
  syncAllDirectSources(onProgress?: (done: number, total: number, name: string) => void): Promise<{ totalImported: number; errors: number; totalSources: number }>;
  importOpml(): Promise<number>;
  exportOpml(): Promise<string>;
  applyPresetPack(packId: string): Promise<number>;

  readHistoryHighlights?(): Promise<HistoryArchive>;
  readExploration?(): Promise<ExplorationRecommendation[]>;
  exploreNow?(): Promise<string>;
  collectExploration?(item: ExplorationRecommendation): Promise<string>;
  dismissExploration?(id: string): Promise<void>;
  readProjectReport?(): Promise<ProjectReportRun | undefined>;
  generateProject?(): Promise<string>;

  readDiscoveryV2?(): Promise<DiscoveryV2Snapshot>;
  runDiscoveryV2?(options?: { date?: string; retryFailed?: boolean; retryUnknown?: boolean }): Promise<DiscoveryV2Run>;
  retryDiscoveryV2Save?(): Promise<DiscoveryV2Run | null>;
  voteDiscoveryV2?(url: string, vote: 'up' | 'down'): Promise<string>;
  dismissDiscoveryV2?(url: string): Promise<void>;
  collectDiscoveryV2Item?(url: string): Promise<{ item: WorkbenchV2Summary; degraded: boolean; reason?: string }>;

  readGithubV2?(): Promise<GithubV2Snapshot>;
  refreshGithubCandidates?(forceRefresh?: boolean): Promise<GithubCandidateBoard>;
  teardownGithubRepo?(candidate: GithubCandidate, refresh?: boolean, retryUnknown?: boolean): Promise<GithubTeardown>;
  retryGithubTeardownSave?(repoFullName: string): Promise<GithubTeardown | null>;
  dismissGithubRepo?(repoFullName: string): Promise<void>;
  saveGithubTeardownToLibrary?(candidate: GithubCandidate, teardown: GithubTeardown): Promise<WorkbenchV2Summary>;
  handoffGithubTeardownToClaudian?(candidate: GithubCandidate, teardown: GithubTeardown): Promise<string>;
  saveGithubTeardownCardToVault?(
    candidate: GithubCandidate,
    teardown: GithubTeardown,
    onConflict?: 'abort' | 'rename' | 'overwrite',
    overwriteTarget?: ReadingCardOverwriteTarget,
  ): Promise<ReadingCardSaveResult>;
  openVaultNote?(path: string): Promise<void>;

  syncCompanion?(): Promise<string>;
  handoffClaudian?(item: WorkbenchV2Summary): Promise<string>;
  claudianAvailable?: boolean;
  openSettings(section?: string): void;
  createImmersiveHost?(callbacks: {
    onNavigate: (delta: -1 | 1) => void;
    onClose: () => void;
    onFullscreenChange: (fullscreen: boolean) => void;
    onTrash: (item: ImmersiveReaderItem) => Promise<void>;
    onProgressUpdated: (item: ImmersiveReaderItem, progress: ReadingItem['progress'], position: string) => Promise<void>;
    onBackgroundError?: (message: string) => void;
  }): ImmersiveReaderHost;
}

const KIND_LABELS: Record<WorkbenchV2Source['kind'], { zh: string; en: string }> = {
  rss: { zh: 'RSS', en: 'RSS' },
  youtube: { zh: 'YouTube', en: 'YouTube' },
  podcast: { zh: '播客', en: 'Podcast' },
  reddit: { zh: 'Reddit', en: 'Reddit' },
  'wechat-rss': { zh: '公众号 RSS', en: 'WeChat RSS' },
};

const PAGE_SIZE = 30;

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text = ''): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text) node.textContent = text;
  return node;
}

function setSelectValue(select: HTMLSelectElement, value: string) {
  const opts = Array.from(select.children) as HTMLOptionElement[];
  for (const opt of opts) {
    if (opt.selected || opt.hasAttribute('selected')) {
      opt.selected = false;
      opt.removeAttribute('selected');
    }
  }
  const target = opts.find(opt => (opt.getAttribute('value') ?? opt.value ?? '') === value);
  if (target) {
    target.selected = true;
  }
}

function readSelectValue(select: HTMLSelectElement): string {
  const opts = Array.from(select.children) as HTMLOptionElement[];
  const picked = opts.find(o => o.selected) ?? opts.find(o => o.hasAttribute('selected'));
  if (picked) return picked.getAttribute('value') ?? picked.value ?? '';
  return select.value ?? '';
}

function addOption(select: HTMLSelectElement, value: string, label: string) {
  const opt = el('option', '', label);
  opt.value = value;
  opt.setAttribute('value', value);
  select.append(opt);
}

function isVideoItem(item: WorkbenchV2Summary): boolean {
  const url = item.url || '';
  return /youtube\.com|youtu\.be|bilibili\.com\/video/i.test(url) || item.identity.startsWith('youtube:') || item.identity.startsWith('bilibili:');
}

function estimateReadMinutes(bodyLength: number): number {
  return Math.max(1, Math.round(bodyLength / 450));
}

function formatShortTime(iso?: string): string {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso.slice(0, 10);
  const now = new Date();
  const diffMs = now.getTime() - date.getTime();
  if (diffMs >= 0 && diffMs < 3_600_000) {
    const mins = Math.max(1, Math.floor(diffMs / 60_000));
    return readerLanguage() === 'en' ? `${mins}m ago` : `${mins} 分钟前`;
  }
  if (diffMs >= 0 && diffMs < 86_400_000) {
    const hrs = Math.floor(diffMs / 3_600_000);
    return readerLanguage() === 'en' ? `${hrs}h ago` : `${hrs} 小时前`;
  }
  const yyyy = date.getFullYear();
  const mm = String(date.getMonth() + 1).padStart(2, '0');
  const dd = String(date.getDate()).padStart(2, '0');
  return yyyy === now.getFullYear() ? `${mm}-${dd}` : `${yyyy}-${mm}-${dd}`;
}

function itemKey(item: Pick<WorkbenchV2Summary, 'id' | 'version'>): string {
  return `${item.id}:${item.version}`;
}

export class WorkbenchV2 implements WorkbenchV2Controller {
  private tab: V2Tab = 'today';
  private todayFilter: TodayFilter = 'all';
  private todaySourceFilter = '';
  private todayLimit = PAGE_SIZE;
  private discoverSub: DiscoverSubTab = 'explore';
  private libraryFilter: LibraryFilter = 'all';
  private librarySourceFilter = '';
  private libraryKindFilter: LibraryKindFilter = 'all';
  private libraryTimeFilter: LibraryTimeFilter = 'all';
  private librarySort: LibrarySort = 'saved_desc';
  private libraryQuery = '';
  private libraryLimit = PAGE_SIZE;

  private items: WorkbenchV2Summary[] = [];
  private itemsSession: CapturedLibrarySession | null = null;
  private trash: { item: WorkbenchV2Summary; deletedAt: string }[] = [];
  private historyArchive?: HistoryArchive;
  private exploration: ExplorationRecommendation[] = [];
  private projectRun?: ProjectReportRun;
  private discoveryV2?: DiscoveryV2Snapshot;
  private githubV2?: GithubV2Snapshot;
  private discoverSession: CapturedLibrarySession | null = null;
  private selectedGithubRepo: string | null = null;
  private ghTeardownBusyRepo: string | null = null;
  private ghCardConflict: { repo: string; path: string; expectedContent: string | null } | null = null;
  private ghSavedCardPath: { repo: string; path: string } | null = null;

  private selectedKey: string | null = null;
  private selectedLibrarySession: CapturedLibrarySession | null = null;
  private selectedBodyCache = new Map<string, string>();
  private loadingBodyKey: string | null = null;
  private activeImmersive?: ImmersiveReader;
  private activeImmersiveSessionKey: string | null = null;
  private activeImmersiveToken: unknown = null;
  private lastLibraryToken: unknown = null;
  private readerSessions = new Map<string, ImmersiveSessionState>();
  private readerFullscreen = false;
  private visibleListItems: WorkbenchV2Summary[] = [];
  private batchMode = false;
  private batchIds = new Set<string>();

  // Persistent DOM shell slots so background refreshes never detach/reload the mounted ImmersiveReader or YouTube iframe
  private shellEl: HTMLElement | null = null;
  private sidebarSlot: HTMLElement | null = null;
  private bannerSlot: HTMLElement | null = null;
  private tabHeaderSlot: HTMLElement | null = null;
  private batchBarSlot: HTMLElement | null = null;
  private emptySlot: HTMLElement | null = null;
  private splitEl: HTMLElement | null = null;
  private listColEl: HTMLElement | null = null;
  private readerPaneEl: HTMLElement | null = null;
  private otherTabSlot: HTMLElement | null = null;

  private clipInputValue = '';
  private newFeedUrl = '';
  private showPresetPicker = false;

  private busy = false;
  private statusText = '';
  private statusError = false;
  private dismissedSyncSummary: string | null = null;
  private dismissedConfigIssue: string | null = null;
  private disposed = false;
  private refreshSeq = 0;

  private readonly onWorkbenchKeyDown = (event: KeyboardEvent) => {
    if (this.disposed || event.defaultPrevented || event.repeat || event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.key !== '?') return;
    const doc = this.root.ownerDocument;
    if (!doc || !this.root.isConnected || doc.querySelector('.modal-container')) return;
    const rawTarget = event.target as (HTMLElement | null);
    const target = rawTarget && typeof rawTarget.tagName === 'string' ? rawTarget : null;
    if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable)) {
      return;
    }
    if (target && target !== doc.body && !this.root.contains(target)) return;
    if (!this.host.nativeActions?.openHelpModal) return;
    event.preventDefault();
    this.host.nativeActions.openHelpModal();
  };

  constructor(private readonly root: HTMLElement, private readonly host: WorkbenchV2Host) {
    this.root.classList.add('gl-root');
    this.root.ownerDocument?.defaultView?.addEventListener('keydown', this.onWorkbenchKeyDown);
    void this.refresh();
  }

  private t(zh: string, en: string): string {
    return readerLanguage() === 'en' ? en : zh;
  }

  private currentLibraryToken(): unknown {
    return this.host.libraryToken ? this.host.libraryToken() : this.host.poolDisplayPath();
  }

  private captureSession(): CapturedLibrarySession {
    if (this.host.captureLibrarySession) return this.host.captureLibrarySession();
    const token = this.currentLibraryToken();
    return {
      token,
      sessionNamespace: this.host.poolDisplayPath(),
      listSummaries: () => this.host.listSummaries(),
      listTrashSummaries: () => this.host.listTrashSummaries(),
      readBody: (id, version) => this.host.readBody(id, version),
      updateProgress: (id, version, progress, position) => this.host.updateProgress(id, version, progress, position),
      updateManyProgress: (ids, progress) => this.host.updateManyProgress(ids, progress),
      trashItems: ids => this.host.trashItems(ids),
      restoreItems: ids => this.host.restoreItems(ids),
      createImmersiveHost: this.host.createImmersiveHost,
      readDiscoveryV2: this.host.readDiscoveryV2,
      runDiscoveryV2: this.host.runDiscoveryV2,
      retryDiscoveryV2Save: this.host.retryDiscoveryV2Save,
      voteDiscoveryV2: this.host.voteDiscoveryV2,
      dismissDiscoveryV2: this.host.dismissDiscoveryV2,
      collectDiscoveryV2Item: this.host.collectDiscoveryV2Item,
      readGithubV2: this.host.readGithubV2,
      refreshGithubCandidates: this.host.refreshGithubCandidates,
      teardownGithubRepo: this.host.teardownGithubRepo,
      retryGithubTeardownSave: this.host.retryGithubTeardownSave,
      dismissGithubRepo: this.host.dismissGithubRepo,
      saveGithubTeardownToLibrary: this.host.saveGithubTeardownToLibrary,
      handoffGithubTeardownToClaudian: this.host.handoffGithubTeardownToClaudian,
      saveGithubTeardownCardToVault: this.host.saveGithubTeardownCardToVault,
    };
  }

  private teardownActiveImmersive(saveSession = true) {
    if (saveSession && this.activeImmersive && this.activeImmersiveSessionKey) {
      this.readerSessions.set(this.activeImmersiveSessionKey, this.activeImmersive.exportSessionState());
      if (this.readerSessions.size > 20) {
        const oldest = this.readerSessions.keys().next().value;
        if (oldest) this.readerSessions.delete(oldest);
      }
    }
    this.activeImmersive?.destroy();
    this.activeImmersive = undefined;
    this.activeImmersiveSessionKey = null;
    this.activeImmersiveToken = null;
    this.readerPaneEl?.replaceChildren();
  }

  private makeIconBtn(cls: string, iconName: string, label: string, tooltip?: string, iconOnly = false): HTMLButtonElement {
    const btn = el('button', `${cls}${iconOnly ? ' gl-icon-btn' : ' gl-with-icon'}`);
    btn.type = 'button';
    if (tooltip) btn.title = tooltip;
    btn.setAttribute('aria-label', tooltip || label);
    if (this.host.nativeActions?.setIcon) {
      const icon = el('span', 'gl-icon');
      icon.setAttribute('aria-hidden', 'true');
      this.host.nativeActions.setIcon(icon, iconName);
      btn.append(icon);
      if (!iconOnly) btn.append(el('span', 'gl-btn-label', label));
    } else {
      btn.textContent = label;
    }
    return btn;
  }

  private ensureShell() {
    if (this.shellEl && this.shellEl.parentElement === this.root) return;
    this.root.replaceChildren();
    const shell = el('div', 'gl-shell');
    const sidebarSlot = el('header', 'gl-topbar');
    const main = el('main', 'gl-main');
    const bannerSlot = el('div', 'gl-slot-banners');
    const tabHeaderSlot = el('div', 'gl-slot-tab-header');
    const batchBarSlot = el('div', 'gl-slot-batch-bar');
    const emptySlot = el('div', 'gl-slot-empty');
    const splitEl = el('div', 'gl-split');
    const listColEl = el('div', 'gl-item-list');
    const readerPaneEl = el('section', 'gl-reader-pane is-hidden');
    splitEl.append(listColEl, readerPaneEl);
    const otherTabSlot = el('div', 'gl-slot-other-tab is-hidden');
    main.append(bannerSlot, tabHeaderSlot, batchBarSlot, emptySlot, splitEl, otherTabSlot);
    shell.append(sidebarSlot, main);
    this.root.append(shell);

    this.shellEl = shell;
    this.sidebarSlot = sidebarSlot;
    this.bannerSlot = bannerSlot;
    this.tabHeaderSlot = tabHeaderSlot;
    this.batchBarSlot = batchBarSlot;
    this.emptySlot = emptySlot;
    this.splitEl = splitEl;
    this.listColEl = listColEl;
    this.readerPaneEl = readerPaneEl;
    this.otherTabSlot = otherTabSlot;
  }

  destroy() {
    this.disposed = true;
    this.root.ownerDocument?.defaultView?.removeEventListener('keydown', this.onWorkbenchKeyDown);
    this.teardownActiveImmersive(false);
    this.selectedLibrarySession = null;
    this.readerSessions.clear();
    this.selectedBodyCache.clear();
  }

  setStatus(text: string, isError = false) {
    this.statusText = text;
    this.statusError = isError;
    this.render();
  }

  async runCommand(command: WorkbenchCommand): Promise<void> {
    if (this.disposed) return;
    if (command === 'sync') {
      await this.runAction(async () => {
        const sources = this.host.listDirectSources().filter(s => s.enabled);
        if (sources.length === 0) {
          this.tab = 'sources';
          return this.t('还没有启用的订阅源，去「订阅」添加或选一个推荐包。', 'No active feeds yet. Add a feed or starter pack in Sources.');
        }
        const res = await this.host.syncAllDirectSources((done, total, name) => {
          this.statusText = this.t(`正在同步 (${done}/${total})：${name}`, `Syncing (${done}/${total}): ${name}`);
          this.render();
        });
        return this.t(
          `同步完成：检查 ${res.totalSources} 个源，新增 ${res.totalImported} 篇${res.errors ? `，${res.errors} 个失败` : ''}。`,
          `Synced ${res.totalSources} feeds: +${res.totalImported} new${res.errors ? `, ${res.errors} failed` : ''}.`,
        );
      });
      return;
    }
    if (command === 'clip') {
      if (this.host.nativeActions?.openQuickClipModal) {
        this.host.nativeActions.openQuickClipModal();
        return;
      }
      this.tab = 'today';
      this.readerFullscreen = false;
      this.render();
      const input = this.root.querySelector<HTMLInputElement>('input[data-gl-focus="quick-clip"]');
      input?.focus();
      return;
    }
    if (command === 'discover') {
      this.tab = 'discover';
      this.readerFullscreen = false;
      await this.refresh();
      return;
    }
    if (command === 'fullscreen') {
      if (this.activeImmersive) {
        this.activeImmersive.toggleFullscreen();
      } else if (this.getSelectedItem()) {
        this.readerFullscreen = !this.readerFullscreen;
        this.render();
      } else if (this.visibleListItems.length > 0) {
        this.readerFullscreen = true;
        this.selectItem(this.visibleListItems[0]!);
      }
    }
  }

  async refresh(): Promise<void> {
    if (this.disposed) return;
    if (this.host.needsOnboarding()) {
      this.root.replaceChildren();
      new OnboardingView(this.root, {
        ...this.host.onboardingHost(),
        finishOnboarding: async () => {
          await this.host.onboardingHost().finishOnboarding();
          await this.refresh();
        },
      });
      return;
    }

    const seq = ++this.refreshSeq;
    const sessionAtStart = this.captureSession();
    const tokenAtStart = sessionAtStart.token;
    const tabAtStart = this.tab;
    const todayFilterAtStart = this.todayFilter;
    try {
      const [summaries, trashList] = await Promise.all([
        sessionAtStart.listSummaries(),
        sessionAtStart.listTrashSummaries(),
      ]);
      if (this.disposed || seq !== this.refreshSeq) return;

      let nextHistoryArchive: HistoryArchive | undefined;
      let loadedHistory = false;
      let nextDiscoveryV2: DiscoveryV2Snapshot | undefined;
      let loadedDiscoveryV2 = false;
      let nextGithubV2: GithubV2Snapshot | undefined;
      let loadedGithubV2 = false;
      let nextExploration: ExplorationRecommendation[] | undefined;
      let nextProjectRun: ProjectReportRun | undefined;
      let loadedProjectRun = false;

      if (tabAtStart === 'today' && todayFilterAtStart === 'highlights' && this.host.readHistoryHighlights) {
        nextHistoryArchive = await this.host.readHistoryHighlights().catch(() => undefined);
        loadedHistory = true;
      }
      if (tabAtStart === 'discover') {
        const readDiscV2 = sessionAtStart.readDiscoveryV2 ?? this.host.readDiscoveryV2;
        const readGhV2 = sessionAtStart.readGithubV2 ?? this.host.readGithubV2;
        const [discRes, ghRes, expRes] = await Promise.all([
          readDiscV2 ? readDiscV2().catch(() => undefined) : Promise.resolve(undefined),
          readGhV2 ? readGhV2().catch(() => undefined) : Promise.resolve(undefined),
          this.host.readExploration ? this.host.readExploration().catch(() => []) : Promise.resolve(undefined),
        ]);
        if (readDiscV2) {
          nextDiscoveryV2 = discRes;
          loadedDiscoveryV2 = true;
        }
        if (readGhV2) {
          nextGithubV2 = ghRes;
          loadedGithubV2 = true;
        }
        if (expRes !== undefined) nextExploration = expRes;
      }

      // Check sequence BEFORE mutating ANY instance field so a stale refresh can never overwrite
      // snapshots or desync displayed cards from the active library session.
      if (this.disposed || seq !== this.refreshSeq) return;

      // If the active library changed, clear cached bodies, batch selections, and tear down any stale reader.
      if (this.lastLibraryToken !== null && this.lastLibraryToken !== tokenAtStart) {
        this.teardownActiveImmersive(true);
        this.selectedBodyCache.clear();
        this.selectedLibrarySession = null;
        this.loadingBodyKey = null;
        this.selectedKey = null;
        this.batchIds.clear();
        this.batchMode = false;
        this.discoveryV2 = undefined;
        this.githubV2 = undefined;
        this.discoverSession = null;
        this.selectedGithubRepo = null;
        this.ghTeardownBusyRepo = null;
        this.ghCardConflict = null;
        this.ghSavedCardPath = null;
      }
      this.lastLibraryToken = tokenAtStart;
      this.itemsSession = sessionAtStart;

      // Keep only the latest active version per material ID (older versions stay preserved on disk)
      // and sort newest first by publishedAt/savedAt.
      const latestById = new Map<string, WorkbenchV2Summary>();
      for (const item of summaries) latestById.set(item.id, item);
      this.items = [...latestById.values()].sort((a, b) => {
        const ta = Date.parse(a.publishedAt || a.savedAt || a.capturedAt) || 0;
        const tb = Date.parse(b.publishedAt || b.savedAt || b.capturedAt) || 0;
        return tb - ta;
      });
      this.trash = trashList;

      if (loadedHistory) this.historyArchive = nextHistoryArchive;
      if (loadedDiscoveryV2) this.discoveryV2 = nextDiscoveryV2;
      if (loadedGithubV2) this.githubV2 = nextGithubV2;
      if (loadedDiscoveryV2 || loadedGithubV2) this.discoverSession = sessionAtStart;
      if (nextExploration !== undefined) this.exploration = nextExploration;
      if (loadedProjectRun) this.projectRun = nextProjectRun;

      this.render();
    } catch (err) {
      if (this.disposed || seq !== this.refreshSeq) return;
      this.statusText = err instanceof Error ? err.message : String(err);
      this.statusError = true;
      this.render();
    }
  }

  private async runAction(work: () => Promise<string | void>) {
    if (this.busy) return;
    this.busy = true;
    this.statusText = '';
    this.statusError = false;
    this.render();
    try {
      const msg = await work();
      if (msg) {
        this.statusText = msg;
        this.statusError = false;
      }
      await this.refresh();
    } catch (err) {
      const lang = readerLanguage() === 'en' ? 'en' : 'zh';
      this.statusText = err instanceof DirectFetchError
        ? formatDirectErrorMessage(err.code, err.userMessage, lang)
        : err instanceof Error
          ? uiText(err.message)
          : String(err);
      this.statusError = true;
      // Refresh snapshots even after an error so pending-save / retry-unknown recovery controls surface immediately.
      await this.refresh().catch(() => {});
      if (!this.disposed) this.render();
    } finally {
      this.busy = false;
      if (!this.disposed) this.render();
    }
  }

  private selectItem(item: WorkbenchV2Summary | null, explicitSession?: CapturedLibrarySession) {
    if (!item) {
      this.selectedKey = null;
      this.selectedLibrarySession = null;
      this.loadingBodyKey = null;
      this.render();
      return;
    }
    const key = itemKey(item);
    // P0-1: Always bind clicks on the rendered list to the session that loaded `this.items`,
    // never re-capturing a newly switched library before its list has loaded.
    const session = explicitSession ?? this.itemsSession ?? this.captureSession();
    const cacheKey = `${session.sessionNamespace}:${key}`;
    this.selectedKey = key;
    this.selectedLibrarySession = session;
    if (!this.selectedBodyCache.has(cacheKey)) {
      this.loadingBodyKey = key;
      this.render();
      void session.readBody(item.id, item.version).then(body => {
        if (this.disposed || this.selectedLibrarySession !== session) return;
        this.selectedBodyCache.set(cacheKey, body);
        // Keep simple LRU cap at 20 bodies in memory
        if (this.selectedBodyCache.size > 20) {
          const oldest = this.selectedBodyCache.keys().next().value;
          if (oldest) this.selectedBodyCache.delete(oldest);
        }
        if (this.loadingBodyKey === key) this.loadingBodyKey = null;
        if (this.selectedKey === key) this.render();
      }).catch(err => {
        if (this.disposed || this.selectedLibrarySession !== session) return;
        if (this.loadingBodyKey === key) this.loadingBodyKey = null;
        this.statusText = err instanceof Error ? err.message : String(err);
        this.statusError = true;
        this.render();
      });
    } else {
      this.render();
    }
  }

  private getSelectedItem(): WorkbenchV2Summary | undefined {
    if (!this.selectedKey) return undefined;
    return this.items.find(i => itemKey(i) === this.selectedKey);
  }

  render() {
    if (this.disposed) return;
    if (this.host.needsOnboarding()) {
      this.teardownActiveImmersive(false);
      this.shellEl = null;
      this.root.replaceChildren();
      new OnboardingView(this.root, {
        ...this.host.onboardingHost(),
        finishOnboarding: async () => {
          await this.host.onboardingHost().finishOnboarding();
          await this.refresh();
        },
      });
      return;
    }

    const doc = this.root.ownerDocument ?? document;
    const activeElement = doc.activeElement;
    const activeHtml = activeElement && activeElement.nodeType === 1 ? activeElement as HTMLElement : null;
    const focusInsideReader = Boolean(activeHtml && this.readerPaneEl?.contains(activeHtml));
    const focusedId = !focusInsideReader && activeHtml ? activeHtml.dataset.glFocus : undefined;

    this.ensureShell();
    this.shellEl!.classList.toggle('is-reader-fullscreen', this.readerFullscreen && Boolean(this.getSelectedItem()));

    // Update Topbar & Dismissible Banners in-place (never detaching the live reader pane!)
    this.renderTopbarInto(this.sidebarSlot!);
    this.bannerSlot!.replaceChildren();
    if (!this.host.configurationIssue) this.dismissedConfigIssue = null;
    else if (this.dismissedConfigIssue !== this.host.configurationIssue) {
      const issueText = this.host.configurationIssue;
      this.bannerSlot!.append(this.createDismissibleBanner(issueText, true, () => {
        this.dismissedConfigIssue = issueText;
        this.render();
      }));
    }
    if (!this.host.syncSummary) {
      this.dismissedSyncSummary = null;
    } else if (/失败|failed|error/i.test(this.host.syncSummary) && this.dismissedSyncSummary !== this.host.syncSummary) {
      const syncText = this.host.syncSummary;
      this.bannerSlot!.append(this.createDismissibleBanner(syncText, true, () => {
        this.dismissedSyncSummary = syncText;
        this.render();
      }));
    }
    if (this.statusText) {
      this.bannerSlot!.append(this.createDismissibleBanner(this.statusText, this.statusError, () => {
        this.statusText = '';
        this.render();
      }));
    }

    this.tabHeaderSlot!.replaceChildren();
    this.batchBarSlot!.replaceChildren();
    this.emptySlot!.replaceChildren();
    this.otherTabSlot!.replaceChildren();

    if (this.tab === 'today') {
      this.otherTabSlot!.classList.add('is-hidden');
      this.renderTodayView(this.tabHeaderSlot!);
    } else if (this.tab === 'library') {
      this.otherTabSlot!.classList.add('is-hidden');
      this.renderLibraryView(this.tabHeaderSlot!);
    } else {
      // Leaving master-detail tabs tears down any mounted reader cleanly
      this.readerFullscreen = false;
      this.shellEl!.classList.remove('is-reader-fullscreen');
      this.teardownActiveImmersive(true);
      this.splitEl!.classList.add('is-hidden');
      this.otherTabSlot!.classList.remove('is-hidden');
      if (this.tab === 'discover') this.renderDiscoverView(this.otherTabSlot!);
      else this.renderSourcesView(this.otherTabSlot!);
    }

    if (focusedId) {
      const target = this.root.querySelector<HTMLElement>(`[data-gl-focus="${focusedId}"]`);
      if (target) target.focus();
    }
  }

  private createDismissibleBanner(text: string, isError: boolean, onClose: () => void): HTMLElement {
    const banner = el('div', `gl-banner${isError ? ' is-error' : ''}`);
    banner.append(el('span', 'gl-banner-text', text));
    const closeBtn = this.makeIconBtn(
      'gl-text-button gl-banner-close',
      'x',
      '×',
      this.t('关闭提示', 'Dismiss'),
      Boolean(this.host.nativeActions?.setIcon),
    );
    closeBtn.addEventListener('click', onClose);
    banner.append(closeBtn);
    return banner;
  }

  private renderTopbarInto(bar: HTMLElement) {
    bar.replaceChildren();

    const unreadCount = this.items.filter(i => i.progress === 'unread').length;
    const savedCount = this.items.filter(i => i.progress === 'later' || i.progress === 'reading').length;
    const sourceCount = this.host.listDirectSources().filter(s => s.enabled).length;
    const latestDiscRun = this.discoveryV2?.pendingRun
      ?? this.discoveryV2?.state.runs.slice().sort((a, b) => b.date.localeCompare(a.date))[0]
      ?? null;
    const dismissedDisc = new Set(this.discoveryV2?.state.dismissedUrls ?? []);
    const discoverCount = latestDiscRun
      ? latestDiscRun.items.filter(item => !dismissedDisc.has(item.url)).length
      : this.exploration.length;

    const tabs: Array<{ id: V2Tab; label: string; count?: number }> = [
      { id: 'today', label: this.t('今日', 'Today'), count: unreadCount || undefined },
      { id: 'discover', label: this.t('发现', 'Discover'), count: discoverCount || undefined },
      { id: 'library', label: this.t('资料库', 'Library'), count: savedCount || undefined },
      { id: 'sources', label: this.t('订阅', 'Sources'), count: sourceCount || undefined },
    ];

    const navList = el('nav', 'gl-nav-list');
    navList.setAttribute('aria-label', this.t('主导航', 'Primary navigation'));
    for (const item of tabs) {
      const btn = el('button', `gl-nav-item${this.tab === item.id ? ' is-active' : ''}`);
      btn.type = 'button';
      btn.setAttribute('aria-current', this.tab === item.id ? 'page' : 'false');
      btn.append(el('span', 'gl-nav-label', item.label));
      if (item.count !== undefined) {
        btn.append(el('span', 'gl-nav-count', String(item.count)));
      }
      btn.addEventListener('click', () => {
        if (this.tab === item.id) return;
        this.tab = item.id;
        this.batchMode = false;
        this.batchIds.clear();
        void this.refresh();
      });
      navList.append(btn);
    }
    bar.append(navList);

    // Unified right-side workbench actions aligned on the same row as primary navigation tabs
    const actions = el('div', 'gl-topbar-actions');
    const iconOnly = Boolean(this.host.nativeActions?.setIcon);

    const clipTopBtn = this.makeIconBtn(
      'gl-text-button gl-topbar-action',
      'link-2',
      this.t('剪藏', 'Clip'),
      this.t('快速剪藏链接', 'Clip a link'),
      iconOnly,
    );
    clipTopBtn.dataset.glAction = 'clip';
    clipTopBtn.disabled = this.busy;
    clipTopBtn.addEventListener('click', () => void this.runCommand('clip'));
    actions.append(clipTopBtn);

    const syncTopBtn = this.makeIconBtn(
      'gl-text-button gl-topbar-action',
      'refresh-cw',
      this.t('刷新', 'Refresh'),
      this.t('刷新全部订阅', 'Refresh all feeds'),
      iconOnly,
    );
    syncTopBtn.dataset.glAction = 'sync';
    syncTopBtn.disabled = this.busy;
    syncTopBtn.addEventListener('click', () => void this.runCommand('sync'));
    actions.append(syncTopBtn);

    if (this.host.nativeActions?.openHelpModal) {
      const helpBtn = this.makeIconBtn(
        'gl-text-button gl-topbar-action',
        'circle-help',
        this.t('指南', 'Guide'),
        this.t('使用指南 (?)', 'Guide (?)'),
        iconOnly,
      );
      helpBtn.dataset.glAction = 'help';
      helpBtn.addEventListener('click', () => this.host.nativeActions?.openHelpModal?.());
      actions.append(helpBtn);
    }

    const settingsBtn = this.makeIconBtn(
      'gl-text-button gl-topbar-action gl-settings-btn',
      'settings',
      this.t('设置', 'Settings'),
      this.t('偏好设置', 'Settings'),
      iconOnly,
    );
    settingsBtn.dataset.glAction = 'settings';
    settingsBtn.addEventListener('click', () => this.host.openSettings());
    actions.append(settingsBtn);

    bar.append(actions);
  }

  // ==================== 1. TODAY VIEW ====================
  private renderTodayView(container: HTMLElement) {
    const topRow = el('div', 'gl-today-toolbar');

    // Quick Clip bar (unified sleek input-group aligned strictly with toolbar actions)
    const clipBar = el('form', 'gl-clip-bar gl-today-clip');
    const clipInput = el('input', 'gl-input gl-clip-input');
    clipInput.type = 'url';
    clipInput.dataset.glFocus = 'quick-clip';
    clipInput.placeholder = this.t('粘贴文章、公众号或网页链接，回车剪藏…', 'Paste any article or webpage URL and press Enter to clip…');
    clipInput.value = this.clipInputValue;
    clipInput.addEventListener('input', () => { this.clipInputValue = clipInput.value; });

    const clipBtn = this.makeIconBtn('gl-clip-submit', 'link-2', this.t('剪藏', 'Clip'));
    clipBtn.type = 'submit';
    clipBtn.disabled = this.busy;
    clipBar.append(clipInput, clipBtn);
    clipBar.addEventListener('submit', event => {
      event.preventDefault();
      const target = this.clipInputValue.trim();
      if (!target) return;
      void this.runAction(async () => {
        const result = await this.host.clipUrl(target);
        this.clipInputValue = '';
        this.selectItem(result.item);
        return result.degraded
          ? this.t(`已保存链接（正文提取受限：${result.reason || '请查看原文'}）`, `Saved link (${result.reason || 'open original'})`)
          : this.t(`已剪藏：${result.item.title}`, `Clipped: ${result.item.title}`);
      });
    });

    const actions = el('div', 'gl-header-actions');
    const syncBtn = this.makeIconBtn(
      'gl-button',
      'refresh-cw',
      this.busy ? this.t('同步中…', 'Syncing…') : this.t('刷新订阅', 'Refresh Feeds'),
    );
    syncBtn.disabled = this.busy;
    syncBtn.addEventListener('click', () => void this.runCommand('sync'));

    const importFileBtn = this.makeIconBtn('gl-button', 'file-plus', this.t('导入文件', 'Import File'));
    importFileBtn.disabled = this.busy;
    importFileBtn.addEventListener('click', () => void this.runAction(async () => {
      const imported = await this.host.importLocalFile();
      if (imported) {
        this.selectItem(imported);
        return this.t(`已导入：${imported.title}`, `Imported: ${imported.title}`);
      }
    }));

    actions.append(syncBtn, importFileBtn);
    topRow.append(clipBar, actions);
    container.append(topRow);

    // Segmented filter rail + optional source selector
    const filters = el('div', 'gl-filter-bar');
    const segGroup = el('div', 'gl-segmented');
    const filterDefs: Array<[TodayFilter, string]> = [
      ['all', this.t('全部', 'All')],
      ['unread', this.t('未读', 'Unread')],
      ['video', this.t('视频', 'Videos')],
      ['highlights', this.t('重拾旧读', 'Revisit')],
    ];
    for (const [id, label] of filterDefs) {
      const chip = el('button', `gl-chip-btn${this.todayFilter === id ? ' is-active' : ''}`, label);
      chip.type = 'button';
      chip.addEventListener('click', () => {
        this.todayFilter = id;
        this.todayLimit = PAGE_SIZE;
        if (id === 'highlights') void this.refresh();
        else this.render();
      });
      segGroup.append(chip);
    }
    filters.append(segGroup);

    const distinctSources = [...new Set(this.items.map(i => i.source).filter(Boolean))].sort((a, b) => a.localeCompare(b));
    if (distinctSources.length > 1) {
      const sourceSelect = el('select', 'gl-select gl-source-filter');
      sourceSelect.dataset.glFocus = 'today-source';
      sourceSelect.setAttribute('aria-label', this.t('按来源筛选', 'Filter by source'));
      addOption(sourceSelect, '', this.t('全部来源', 'All sources'));
      for (const srcName of distinctSources) {
        addOption(sourceSelect, srcName, srcName);
      }
      setSelectValue(sourceSelect, distinctSources.includes(this.todaySourceFilter) ? this.todaySourceFilter : '');
      sourceSelect.addEventListener('change', () => {
        this.todaySourceFilter = readSelectValue(sourceSelect);
        this.todayLimit = PAGE_SIZE;
        this.render();
      });
      filters.append(sourceSelect);
    }
    container.append(filters);

    // Filtered items
    let visible = this.items;
    if (this.todaySourceFilter) {
      visible = visible.filter(i => i.source === this.todaySourceFilter);
    }
    if (this.todayFilter === 'unread') {
      visible = visible.filter(i => i.progress === 'unread');
    } else if (this.todayFilter === 'video') {
      visible = visible.filter(isVideoItem);
    } else if (this.todayFilter === 'highlights') {
      const todayPicks = this.historyArchive?.days.at(-1)?.picks ?? [];
      if (todayPicks.length > 0) {
        const pickKeys = new Set(todayPicks.map(p => `${p.id}:${p.version}`));
        visible = visible.filter(i => pickKeys.has(itemKey(i)));
      } else {
        const cutoff = Date.now() - 24 * 60 * 60 * 1000;
        visible = visible.filter(i => {
          if (i.progress !== 'unread' && i.progress !== 'later') return false;
          const ts = Date.parse(i.savedAt || i.capturedAt || '') || 0;
          return ts > 0 && ts < cutoff;
        }).slice(-8).reverse();
      }
    }

    this.renderMasterDetail(container, visible.slice(0, this.todayLimit), {
      emptyTitle: this.todayFilter === 'unread'
        ? this.t('今天已经全部读完啦', 'All caught up')
        : this.todayFilter === 'highlights'
          ? this.t('暂无可重拾的旧读内容', 'Nothing to revisit yet')
          : this.t('还没有订阅更新', 'No updates yet'),
      emptyBody: this.todayFilter === 'highlights'
        ? this.t('阅读积累超过一天后，这里会帮你捞起之前错过的长文。', 'Once your reading pool has items older than a day, missed long reads appear here.')
        : this.t(
            '点击上方「刷新订阅」拉取最新文章，或粘贴链接直接剪藏。',
            'Click Refresh Feeds above, or paste any article link to clip.'
          ),
      totalCount: visible.length,
      onLoadMore: () => {
        this.todayLimit += PAGE_SIZE;
        this.render();
      },
    });
  }

  // ==================== 2. DISCOVER VIEW ====================
  private renderDiscoverView(container: HTMLElement) {
    const session = this.discoverSession ?? this.itemsSession ?? this.captureSession();
    const header = el('div', 'gl-view-header');
    const titleGroup = el('div', '');
    titleGroup.append(
      el('h1', '', this.t('发现', 'Discover')),
      el('p', 'gl-muted', this.t(
        '跨界好文精选与热门开源项目拆解。',
        'Cross-domain reading picks and open-source repository teardowns.'
      )),
    );
    header.append(titleGroup);
    container.append(header);

    const subTabs = el('div', 'gl-filter-bar');
    const subSeg = el('div', 'gl-segmented');
    for (const [id, label] of [
      ['explore', this.t('跨界精选', 'Cross-Domain Picks')],
      ['github', this.t('GitHub 拆解', 'GitHub Teardowns')],
    ] as [DiscoverSubTab, string][]) {
      const btn = el('button', `gl-chip-btn${this.discoverSub === id ? ' is-active' : ''}`, label);
      btn.type = 'button';
      btn.addEventListener('click', () => {
        this.discoverSub = id;
        this.render();
      });
      subSeg.append(btn);
    }
    subTabs.append(subSeg);
    container.append(subTabs);

    if (this.discoverSub === 'explore') {
      this.renderDiscoverExploreV2(container, session);
    } else {
      this.renderDiscoverGithubV2(container, session);
    }
  }

  private renderDiscoverExploreV2(container: HTMLElement, session: CapturedLibrarySession) {
    const disc = this.discoveryV2;
    const runV2 = session.runDiscoveryV2 ?? this.host.runDiscoveryV2;
    const retrySaveV2 = session.retryDiscoveryV2Save ?? this.host.retryDiscoveryV2Save;
    const voteV2 = session.voteDiscoveryV2 ?? this.host.voteDiscoveryV2;
    const dismissV2 = session.dismissDiscoveryV2 ?? this.host.dismissDiscoveryV2;
    const collectV2 = session.collectDiscoveryV2Item ?? this.host.collectDiscoveryV2Item;

    const latestRun = disc?.pendingRun ?? disc?.state.runs.slice().sort((a, b) => b.date.localeCompare(a.date))[0] ?? null;
    const hasPendingSave = Boolean(disc?.pendingRun);
    const todayDate = localDate();
    const todayAttempt = disc?.state.attempts.find(a => a.date === todayDate) ?? null;
    const isExpiredStarted = todayAttempt?.status === 'started' && todayAttempt.expiresAt <= new Date().toISOString();

    if (!this.host.guideConfigured && !latestRun && this.exploration.length === 0) {
      const card = el('div', 'gl-empty-card');
      card.append(
        el('h2', '', this.t('配置 AI API Key 开启跨界精选', 'Configure an AI API Key for Cross-Domain Picks')),
        el('p', 'gl-muted', this.t(
          '配置 AI Key 后，每天从公开优质源里为你挑选几篇跨界好文，越用越合口味。右侧「GitHub 拆解」的每日榜单无需 Key 即可浏览。',
          'Add an AI key in Settings to get daily curated cross-domain picks that adapt to your votes. GitHub candidate browsing works free without a key.'
        )),
      );
      const cfgBtn = el('button', 'gl-button gl-primary', this.t('前往配置 AI 模型', 'Configure AI Model'));
      cfgBtn.type = 'button';
      cfgBtn.addEventListener('click', () => this.host.openSettings('daily'));
      card.append(cfgBtn);
      container.append(card);
      return;
    }

    const bar = el('div', 'gl-row-actions');
    if (hasPendingSave && retrySaveV2) {
      const saveBtn = el('button', 'gl-button gl-primary', this.t('重新保存结果', 'Retry Save'));
      saveBtn.type = 'button';
      saveBtn.title = this.t('不会重复消耗模型额度', 'Saves existing result without re-calling the model');
      saveBtn.disabled = this.busy;
      saveBtn.addEventListener('click', () => void this.runAction(async () => {
        const saved = await retrySaveV2();
        return saved
          ? this.t(`已补存 ${saved.items.length} 条跨界精选。`, `Saved ${saved.items.length} discovery pick(s).`)
          : this.t('没有待补存的跨界精选。', 'No pending discovery run to save.');
      }));
      bar.append(saveBtn);
    } else if (runV2 && this.host.guideConfigured) {
      const btn = this.makeIconBtn(
        'gl-button gl-primary',
        'compass',
        this.busy
          ? this.t('正在精选今日推荐…', 'Curating picks…')
          : this.t(`生成今日精选（上限 ${disc?.topN ?? 5} 篇）`, `Run Discovery (Top ${disc?.topN ?? 5})`),
      );
      btn.disabled = this.busy;
      btn.addEventListener('click', () => void this.runAction(async () => {
        const res = await runV2({ retryFailed: todayAttempt?.status === 'failed' });
        return res.shortfallReason
          ? this.t(`本次精选 ${res.items.length} 篇（${res.shortfallReason}）`, `Selected ${res.items.length} pick(s): ${res.shortfallReason}`)
          : this.t(`已生成今日精选 ${res.items.length} 篇。`, `Ready: ${res.items.length} picks.`);
      }));
      bar.append(btn);

      if (todayAttempt?.status === 'unknown' || isExpiredStarted) {
        const capturedDate = todayAttempt.date;
        const forceBtn = el('button', 'gl-button', this.t('重新尝试生成', 'Retry Discovery'));
        forceBtn.type = 'button';
        forceBtn.disabled = this.busy;
        forceBtn.addEventListener('click', () => void this.runAction(async () => {
          if (capturedDate !== localDate()) {
            throw new Error(this.t(
              `日期已切换（原尝试属于 ${capturedDate}），请直接生成今日精选。`,
              `Date rolled over since ${capturedDate}; run today's discovery instead.`,
            ));
          }
          const res = await runV2({ date: capturedDate, retryFailed: true, retryUnknown: true });
          return this.t(`已重新生成 ${res.items.length} 条跨界精选。`, `Retried: ${res.items.length} pick(s).`);
        }));
        bar.append(forceBtn);
      }
    }

    const prefBtn = el('button', 'gl-text-button', this.t('调整条数与兴趣', 'Configure Interests'));
    prefBtn.type = 'button';
    prefBtn.addEventListener('click', () => this.host.openSettings('exploration'));
    bar.append(prefBtn);
    container.append(bar);

    // Reading Taste Memory Box
    const tasteMemory = disc?.state.tasteMemory.trim();
    if (tasteMemory) {
      const tasteBox = el('div', 'gl-taste-memory');
      tasteBox.append(
        el('div', 'gl-card-meta', this.t('当前阅读偏好 · 点「喜欢 / 少推」会自动调整后续推荐', 'Reading preferences · Likes & dislikes guide future picks')),
        el('pre', 'gl-taste-lines', tasteMemory),
      );
      container.append(tasteBox);
    }

    if (latestRun) {
      const stats = el('div', 'gl-card-meta gl-discover-stats', this.t(
        `${latestRun.date} · 精选 ${latestRun.items.length} 篇`,
        `${latestRun.date} · ${latestRun.items.length} picks`,
      ));
      stats.title = this.t(
        `候选 ${latestRun.candidateCount} → 初筛 ${latestRun.shortlistedCount} → 正文 ${latestRun.fetchedBodyCount} → 精选 ${latestRun.items.length}/${latestRun.topN}`,
        `${latestRun.candidateCount} candidates → ${latestRun.shortlistedCount} shortlisted → ${latestRun.fetchedBodyCount} bodies → ${latestRun.items.length}/${latestRun.topN} picks`,
      );
      container.append(stats);

      if (latestRun.shortfallReason) {
        container.append(el('div', 'gl-banner', this.t(`本轮仅精选了部分内容：${latestRun.shortfallReason}`, `Partial selection: ${latestRun.shortfallReason}`)));
      }

      const dismissed = new Set(disc?.state.dismissedUrls ?? []);
      const votesByUrl = new Map((disc?.state.feedback ?? []).map(f => [f.url, f.vote]));
      const visibleItems = latestRun.items.filter(item => !dismissed.has(item.url));

      if (visibleItems.length === 0) {
        const empty = el('div', 'gl-empty-card');
        empty.append(
          el('h2', '', this.t('本轮暂无推荐内容', 'No picks to show')),
          el('p', 'gl-muted', latestRun.shortfallReason || this.t('可调整关注方向，或明日再来探索。', 'Adjust interests in Settings or try again tomorrow.')),
        );
        container.append(empty);
      } else {
        const list = el('div', 'gl-discover-grid');
        for (const item of visibleItems) {
          const card = el('article', 'gl-discover-card');
          const curVote = votesByUrl.get(item.url);
          card.append(
            el('div', 'gl-card-meta', [
              item.source,
              item.topic,
              this.t(`约 ${item.readingMinutes} 分钟`, `~${item.readingMinutes} min`),
            ].join(' · ')),
            el('h3', '', item.title),
            el('p', 'gl-discover-takeaway', item.coreTakeaway),
            el('p', 'gl-muted', item.whyForYou),
          );
          const acts = el('div', 'gl-row-actions');
          if (voteV2) {
            const upBtn = this.makeIconBtn(`gl-chip-btn gl-vote-btn${curVote === 'up' ? ' is-active' : ''}`, 'thumbs-up', this.t('喜欢', 'More'));
            upBtn.disabled = this.busy;
            upBtn.addEventListener('click', () => void this.runAction(async () => {
              await voteV2(item.url, 'up');
              return this.t('已记录偏好，后续推荐会自动微调。', 'Preference saved.');
            }));
            const downBtn = this.makeIconBtn(`gl-chip-btn gl-vote-btn${curVote === 'down' ? ' is-active' : ''}`, 'thumbs-down', this.t('少推', 'Less'));
            downBtn.disabled = this.busy;
            downBtn.addEventListener('click', () => void this.runAction(async () => {
              await voteV2(item.url, 'down');
              return this.t('已记录偏好，后续将减少同类推荐。', 'Preference saved.');
            }));
            acts.append(upBtn, downBtn);
          }
          if (collectV2) {
            const clipBtn = el('button', 'gl-button gl-primary', this.t('剪藏到资料库', 'Clip to Library'));
            clipBtn.type = 'button';
            clipBtn.disabled = this.busy;
            clipBtn.addEventListener('click', () => void this.runAction(async () => {
              const res = await collectV2(item.url);
              this.tab = 'library';
              this.selectItem(res.item, session);
              return res.degraded
                ? this.t(`已收录「${res.item.title}」（正文受限，可查看原文）。`, `Clipped "${res.item.title}" (excerpt/link only).`)
                : this.t(`已剪藏「${res.item.title}」。`, `Clipped "${res.item.title}".`);
            }));
            acts.append(clipBtn);
          }
          const openBtn = this.makeIconBtn('gl-button', 'external-link', this.t('原文', 'Open'));
          openBtn.addEventListener('click', () => this.host.openOriginal(item.url));
          acts.append(openBtn);
          if (dismissV2) {
            const skipBtn = el('button', 'gl-text-button', this.t('忽略', 'Dismiss'));
            skipBtn.type = 'button';
            skipBtn.addEventListener('click', () => void this.runAction(async () => {
              await dismissV2(item.url);
              return this.t('已忽略该条推荐。', 'Dismissed recommendation.');
            }));
            acts.append(skipBtn);
          }
          card.append(acts);
          list.append(card);
        }
        container.append(list);
      }
      return;
    }

    // Legacy fallback when user has old companion exploration items and no v2 run yet
    if (this.exploration.length > 0) {
      const list = el('div', 'gl-discover-grid');
      for (const rec of this.exploration.slice(0, 20)) {
        const card = el('article', 'gl-discover-card');
        card.append(
          el('div', 'gl-card-meta', `${rec.candidate.source} · ${rec.run.date}`),
          el('h3', '', rec.candidate.title),
          el('p', 'gl-muted', rec.entry.reason || rec.candidate.excerpt || ''),
        );
        const acts = el('div', 'gl-row-actions');
        const openBtn = el('button', 'gl-button', this.t('打开原文', 'Open Link'));
        openBtn.type = 'button';
        openBtn.addEventListener('click', () => this.host.openOriginal(rec.candidate.url));
        acts.append(openBtn);
        if (this.host.collectExploration) {
          const saveBtn = el('button', 'gl-button gl-primary', this.t('收藏到资料库', 'Save to Library'));
          saveBtn.type = 'button';
          saveBtn.disabled = this.busy;
          saveBtn.addEventListener('click', () => void this.runAction(() => this.host.collectExploration!(rec)));
          acts.append(saveBtn);
        }
        card.append(acts);
        list.append(card);
      }
      container.append(list);
      return;
    }

    const empty = el('div', 'gl-empty-card');
    empty.append(
      el('h2', '', this.t('开始你的第一次跨界精选', 'Run Your First Cross-Domain Discovery')),
      el('p', 'gl-muted', this.t(
        '点击上方按钮，从 Hacker News 与中英优质公开源里为你挑选今日跨界好文。',
        'Click above to curate today’s cross-domain reading picks from public tech and science sources.'
      )),
    );
    container.append(empty);
  }

  private renderDiscoverGithubV2(container: HTMLElement, session: CapturedLibrarySession) {
    const gh = this.githubV2;
    const refreshBoard = session.refreshGithubCandidates ?? this.host.refreshGithubCandidates;
    const runTeardown = session.teardownGithubRepo ?? this.host.teardownGithubRepo;
    const retrySave = session.retryGithubTeardownSave ?? this.host.retryGithubTeardownSave;
    const dismissRepo = session.dismissGithubRepo ?? this.host.dismissGithubRepo;
    const saveToLib = session.saveGithubTeardownToLibrary ?? this.host.saveGithubTeardownToLibrary;
    const handoffClaudian = session.handoffGithubTeardownToClaudian ?? this.host.handoffGithubTeardownToClaudian;
    const saveCard = session.saveGithubTeardownCardToVault ?? this.host.saveGithubTeardownCardToVault;

    const bar = el('div', 'gl-row-actions');
    if (refreshBoard) {
      const refreshBtn = el(
        'button',
        'gl-button gl-primary',
        this.busy ? this.t('拉取候选中…', 'Refreshing…') : gh?.board ? this.t('刷新今日候选榜', 'Refresh Board') : this.t('获取今日 GitHub 候选榜（免费）', 'Fetch Today’s GitHub Board (Free)'),
      );
      refreshBtn.type = 'button';
      refreshBtn.disabled = this.busy;
      refreshBtn.addEventListener('click', () => void this.runAction(async () => {
        const board = await refreshBoard(Boolean(gh?.board));
        const allFailed = board.sourceDiagnostics.length > 0 && board.sourceDiagnostics.every(d => d.status === 'error');
        if (allFailed && board.candidates.length > 0) {
          return this.t(
            `上游来源暂时不可用，已保留上次缓存的 ${board.candidates.length} 个 GitHub 候选项目。`,
            `Upstream sources unavailable; retained ${board.candidates.length} cached GitHub candidate(s).`,
          );
        }
        return this.t(`已加载 ${board.candidates.length} 个 GitHub 开源候选项目。`, `Loaded ${board.candidates.length} GitHub candidate project(s).`);
      }));
      bar.append(refreshBtn);
    }
    const tokenStatus = gh?.githubTokenStatus ?? (gh?.hasGithubToken ? 'unverified' : 'none');
    const rateLimit = gh?.githubRateLimit;
    const tokenLabel = tokenStatus === 'verified'
      ? rateLimit
        ? this.t(`GitHub Token 已验证（剩余 ${rateLimit.remaining}/${rateLimit.limit}）`, `GitHub Token verified (${rateLimit.remaining}/${rateLimit.limit})`)
        : this.t('GitHub Token 已验证', 'GitHub Token verified')
      : tokenStatus === 'rejected'
        ? this.t('GitHub Token 未通过验证（点击检查）', 'GitHub Token rejected (check settings)')
        : tokenStatus === 'unverified'
          ? this.t('GitHub Token 已填入（待请求验证）', 'GitHub Token set (unverified)')
          : this.t('配置 GitHub Token（解除限流）', 'Configure GitHub Token (higher limit)');
    const tokenBtn = el('button', 'gl-text-button', tokenLabel);
    tokenBtn.type = 'button';
    tokenBtn.addEventListener('click', () => this.host.openSettings('projects'));
    bar.append(tokenBtn);
    container.append(bar);

    // Honest per-source diagnostics (e.g. GitHub Search 403 rate limit while Show HN succeeded)
    if (gh?.board?.sourceDiagnostics.length) {
      const errs = gh.board.sourceDiagnostics.filter(d => d.status === 'error' || Boolean(d.message));
      if (errs.length > 0) {
        const diag = el('div', 'gl-banner gl-diagnostic-bar');
        const sourceLabel = (src: string) => {
          if (readerLanguage() === 'en') return src;
          if (src === 'show-hn') return 'Show HN';
          if (src === 'github-search') return 'GitHub 搜索';
          if (src === 'github-trending') return 'GitHub 趋势';
          return src;
        };
        const localizeDiag = (msg?: string) => {
          if (!msg) return this.t('暂时不可用', 'unavailable');
          if (readerLanguage() === 'en') return msg;
          const zhMap: Record<string, string> = {
            'GitHub refused or rate-limited anonymous search. An optional free GitHub personal access token can raise the allowance.':
              'GitHub 匿名搜索被拒绝或触发限流，可选填入免费 GitHub Personal Access Token 提升额度。',
            'The source refused access or limited requests. Try again later.':
              '该来源拒绝访问或触发限流，请稍后重试。',
            'GitHub rejected the credential. Check its permissions and validity.':
              'GitHub 拒绝了当前凭据，请检查 Token 权限与有效性。',
            'The source was unavailable or returned no readable response.':
              '该来源暂时不可用或未返回可读取响应。',
          };
          return zhMap[msg] ?? msg;
        };
        diag.append(el('span', '', errs.map(d => `${sourceLabel(d.source)}：${localizeDiag(d.message)}`).join(' · ')));
        container.append(diag);
      }
    }

    const candidates = gh?.board?.candidates ?? [];
    const teardownsByKey = new Map<string, GithubTeardown>();
    for (const td of gh?.teardowns ?? []) teardownsByKey.set(td.repoFullName.toLowerCase(), td);
    const pendingByKey = new Map<string, GithubTeardown>();
    for (const td of gh?.pendingTeardowns ?? []) pendingByKey.set(td.repoFullName.toLowerCase(), td);
    const failuresByKey = new Map<string, GithubTeardownFailure>();
    for (const fl of gh?.failures ?? []) failuresByKey.set(fl.repoFullName.toLowerCase(), fl);
    const nowIso = new Date().toISOString();
    const expiredAttemptsByKey = new Map<string, GithubTeardownState['attempts'][number]>();
    for (const att of gh?.attempts ?? []) {
      const k = att.repoFullName.toLowerCase();
      if (!pendingByKey.has(k) && att.expiresAt <= nowIso) {
        expiredAttemptsByKey.set(k, att);
      }
    }

    // Independent expired-attempt unknown-outcome recovery controls (prevents stranding a repo after restart)
    if (expiredAttemptsByKey.size > 0 && runTeardown) {
      for (const [key, att] of expiredAttemptsByKey.entries()) {
        const cand = candidates.find(c => c.repoFullName.toLowerCase() === key) ?? {
          repoFullName: att.repoFullName,
          url: `https://github.com/${att.repoFullName}`,
          description: '',
          sources: ['github-search'] as GithubCandidate['sources'],
        };
        const isBusyRepo = this.ghTeardownBusyRepo === key;
        const unknownBar = el('div', 'gl-banner is-error gl-gh-unknown-recovery');
        unknownBar.append(el('span', '', this.t(
          `上次拆解响应中断：${att.repoFullName}，请确认是否重新生成：`,
          `Previous teardown was interrupted for ${att.repoFullName}. Confirm to retry:`,
        )));
        const forceBtn = el('button', 'gl-text-button', this.t('重新尝试生成', 'Retry Teardown'));
        forceBtn.type = 'button';
        forceBtn.disabled = this.busy || isBusyRepo;
        forceBtn.addEventListener('click', () => {
          if (!this.host.guideConfigured) {
            this.host.openSettings('daily');
            return;
          }
          this.ghTeardownBusyRepo = key;
          void this.runAction(async () => {
            try {
              const td = await runTeardown(cand, true, true);
              this.selectedGithubRepo = key;
              return this.t(`已重发并完成 ${att.repoFullName}（${td.commitSha.slice(0, 7)}）源码拆解。`, `Retried teardown for ${att.repoFullName} (${td.commitSha.slice(0, 7)}).`);
            } finally {
              if (this.ghTeardownBusyRepo === key) this.ghTeardownBusyRepo = null;
            }
          });
        });
        unknownBar.append(forceBtn);
        container.append(unknownBar);
      }
    }

    // Independent pending-save recovery controls (always visible even if the repo left today's board or the board is empty)
    if (pendingByKey.size > 0) {
      for (const [key, td] of pendingByKey.entries()) {
        const pendingBar = el('div', 'gl-banner is-error gl-gh-pending-recovery');
        pendingBar.append(el('span', '', this.t(
          `${td.repoFullName} 拆解已生成但尚未保存，点击即可补存（不消耗额度）：`,
          `Teardown ready for ${td.repoFullName} but not saved yet. Retry save without re-calling the model:`,
        )));
        if (retrySave) {
          const retryBtn = el('button', 'gl-text-button', this.t('重新保存拆解', 'Retry Save'));
          retryBtn.type = 'button';
          retryBtn.disabled = this.busy;
          retryBtn.addEventListener('click', () => void this.runAction(async () => {
            await retrySave(td.repoFullName);
            this.selectedGithubRepo = key;
            return this.t(`已保存 ${td.repoFullName} 的源码拆解。`, `Saved teardown for ${td.repoFullName}.`);
          }));
          pendingBar.append(retryBtn);
        }
        const inspectBtn = el('button', 'gl-text-button', this.t('查看待保存拆解', 'View Pending'));
        inspectBtn.type = 'button';
        inspectBtn.addEventListener('click', () => {
          this.selectedGithubRepo = key;
          this.render();
        });
        pendingBar.append(inspectBtn);
        container.append(pendingBar);
      }
    }

    let grid: HTMLElement | null = null;
    if (candidates.length === 0) {
      const empty = el('div', 'gl-empty-card');
      empty.append(
        el('h2', '', this.t('每日热门开源项目榜单', 'Daily Open-Source Highlights')),
        el('p', 'gl-muted', this.t(
          '每日汇总 Show HN 与 GitHub 热门开源项目。免费浏览榜单，对感兴趣的项目再一键拆解源码结构。',
          'Aggregates Show HN and trending GitHub repositories. Browse free, then run a source-level teardown on any project.'
        )),
      );
      container.append(empty);
    } else {
      grid = el('div', 'gl-discover-grid gl-gh-board');
      for (const cand of candidates) {
        const key = cand.repoFullName.toLowerCase();
        const existingTd = pendingByKey.get(key) ?? teardownsByKey.get(key) ?? null;
        const isPendingSave = pendingByKey.has(key);
        const failure = failuresByKey.get(key) ?? null;
        const isBusyRepo = this.ghTeardownBusyRepo === key;
        const isSelected = this.selectedGithubRepo === key;

        const card = el('article', `gl-discover-card${isSelected ? ' is-selected' : ''}`);
        const metaRow = el('div', 'gl-card-meta');
        metaRow.append(el('span', '', cand.language || 'Open Source'));
        if (typeof cand.stars === 'number') {
          const starWrap = el('span', 'gl-inline-metric');
          if (this.host.nativeActions?.setIcon) {
            const starIcon = el('span', 'gl-icon');
            starIcon.setAttribute('aria-hidden', 'true');
            this.host.nativeActions.setIcon(starIcon, 'star');
            starWrap.append(starIcon);
          }
          starWrap.append(el('span', '', cand.stars.toLocaleString()));
          metaRow.append(starWrap);
        }
        if (typeof cand.hnPoints === 'number') metaRow.append(el('span', '', `HN ${cand.hnPoints}`));
        if (cand.pushedAt) metaRow.append(el('span', '', this.t(`更新 ${cand.pushedAt.slice(0, 10)}`, `Updated ${cand.pushedAt.slice(0, 10)}`)));
        card.append(
          metaRow,
          el('h3', '', cand.repoFullName),
          el('p', 'gl-muted', cand.description || this.t('暂无项目简介', 'No repository description')),
        );

        if (failure) {
          const isUnknown = failure.status === 'unknown';
          const failEl = el('div', 'gl-card-meta gl-text-error', isUnknown
            ? this.t(
                '上次拆解超时，为避免重复扣费已暂停重试；如需继续请手动重试。',
                'Last teardown timed out; confirm below before retrying.',
              )
            : existingTd
              ? this.t(
                  '上次刷新未完成，仍保留上一版拆解，可随时重试。',
                  'Last refresh failed; previous teardown retained.',
                )
              : this.t(
                  '上次拆解未完成，可随时重试。',
                  'Last teardown failed; retry anytime.',
                ));
          failEl.title = `${failure.stage} · ${failure.code}`;
          card.append(failEl);
        }

        const acts = el('div', 'gl-row-actions');
        if (isPendingSave && retrySave) {
          const retrySaveBtn = el('button', 'gl-button gl-primary', this.t('重新保存拆解', 'Retry Save'));
          retrySaveBtn.type = 'button';
          retrySaveBtn.disabled = this.busy;
          retrySaveBtn.addEventListener('click', () => void this.runAction(async () => {
            await retrySave(cand.repoFullName);
            this.selectedGithubRepo = key;
            return this.t(`已保存 ${cand.repoFullName} 的源码拆解。`, `Saved teardown for ${cand.repoFullName}.`);
          }));
          acts.append(retrySaveBtn);
        } else if (existingTd) {
          const viewBtn = el('button', `gl-button${isSelected ? ' gl-primary' : ''}`, isSelected ? this.t('正在查看拆解', 'Viewing Teardown') : this.t('查看拆解', 'View Teardown'));
          viewBtn.type = 'button';
          viewBtn.addEventListener('click', () => {
            this.selectedGithubRepo = isSelected ? null : key;
            this.render();
          });
          acts.append(viewBtn);
        }

        if (runTeardown) {
          const tearBtn = el(
            'button',
            `gl-button${existingTd ? '' : ' gl-primary'}`,
            isBusyRepo
              ? this.t('拆解中…', 'Analyzing…')
              : existingTd
                ? this.t('重新拆解', 'Re-analyze')
                : failure
                  ? this.t('重试拆解', 'Retry Teardown')
                  : this.t('源码拆解', 'Deep Teardown'),
          );
          tearBtn.type = 'button';
          tearBtn.disabled = this.busy || isBusyRepo;
          tearBtn.addEventListener('click', () => {
            if (!this.host.guideConfigured) {
              this.host.openSettings('daily');
              return;
            }
            this.ghTeardownBusyRepo = key;
            void this.runAction(async () => {
              try {
                const td = await runTeardown(cand, Boolean(existingTd));
                this.selectedGithubRepo = key;
                return this.t(`已完成 ${cand.repoFullName} 拆解。`, `Teardown ready for ${cand.repoFullName}.`);
              } finally {
                if (this.ghTeardownBusyRepo === key) this.ghTeardownBusyRepo = null;
              }
            });
          });
          acts.append(tearBtn);
          if (failure?.status === 'unknown') {
            const forceBtn = el('button', 'gl-button', this.t('重新尝试生成', 'Retry Teardown'));
            forceBtn.type = 'button';
            forceBtn.disabled = this.busy || isBusyRepo;
            forceBtn.addEventListener('click', () => {
              if (!this.host.guideConfigured) {
                this.host.openSettings('daily');
                return;
              }
              this.ghTeardownBusyRepo = key;
              void this.runAction(async () => {
                try {
                  const td = await runTeardown(cand, Boolean(existingTd), true);
                  this.selectedGithubRepo = key;
                  return this.t(`已完成 ${cand.repoFullName} 拆解。`, `Teardown ready for ${cand.repoFullName}.`);
                } finally {
                  if (this.ghTeardownBusyRepo === key) this.ghTeardownBusyRepo = null;
                }
              });
            });
            acts.append(forceBtn);
          }
        }

        const openBtn = this.makeIconBtn('gl-button', 'external-link', 'GitHub');
        openBtn.addEventListener('click', () => this.host.openOriginal(cand.url));
        acts.append(openBtn);

        if (dismissRepo) {
          const dismissBtn = el('button', 'gl-text-button', this.t('忽略', 'Dismiss'));
          dismissBtn.type = 'button';
          dismissBtn.addEventListener('click', () => void this.runAction(async () => {
            await dismissRepo(cand.repoFullName);
            if (this.selectedGithubRepo === key) this.selectedGithubRepo = null;
            return this.t(`已忽略仓库：${cand.repoFullName}`, `Dismissed ${cand.repoFullName}.`);
          }));
          acts.append(dismissBtn);
        }

        card.append(acts);
        grid.append(card);
      }
      container.append(grid);
    }

    // Selected Repository Source-Grounded Teardown Detail Panel (works even if repo left today's board)
    const activeKey = this.selectedGithubRepo;
    const activeTd = activeKey ? (pendingByKey.get(activeKey) ?? teardownsByKey.get(activeKey) ?? null) : null;
    const activeCand: GithubCandidate | null = activeKey && activeTd
      ? candidates.find(c => c.repoFullName.toLowerCase() === activeKey) ?? {
          repoFullName: activeTd.repoFullName,
          url: `https://github.com/${activeTd.repoFullName}`,
          description: '',
          sources: ['github-search'],
        }
      : null;
    if (activeKey && activeCand && activeTd) {
      const panel = el('section', 'gl-gh-teardown');
      const head = el('div', 'gl-view-header');
      const titleBox = el('div', '');
      titleBox.append(
        el('h2', '', `${activeTd.repoFullName}`),
        el('div', 'gl-card-meta', this.t(
          `基于提交 ${activeTd.commitSha.slice(0, 7)} · ${formatShortTime(activeTd.generatedAt)}`,
          `Commit ${activeTd.commitSha.slice(0, 7)} · ${formatShortTime(activeTd.generatedAt)}`,
        )),
      );
      const tdActs = el('div', 'gl-row-actions');
      if (saveCard) {
        const vaultBtn = el('button', 'gl-button gl-primary', this.t('存为精读卡', 'Save Reading Card'));
        vaultBtn.type = 'button';
        vaultBtn.disabled = this.busy;
        vaultBtn.addEventListener('click', () => void this.runAction(async () => {
          const res = await saveCard(activeCand, activeTd, 'abort');
          if (res.status === 'conflict') {
            this.ghCardConflict = { repo: activeKey, path: res.path, expectedContent: res.existingContent };
            throw new Error(this.t(`已有同名笔记（${res.path}），请选择下方「另存新副本」或「覆盖」。`, `Note conflict at ${res.path}. Choose Save Copy or Overwrite below.`));
          }
          this.ghCardConflict = null;
          this.ghSavedCardPath = { repo: activeKey, path: res.path };
          return this.t(`已保存精读卡：${res.path}`, `Saved reading card: ${res.path}`);
        }));
        tdActs.append(vaultBtn);
      }

      if (saveToLib) {
        const libBtn = el('button', 'gl-button', this.t('收藏到资料库', 'Save to Library'));
        libBtn.type = 'button';
        libBtn.disabled = this.busy;
        libBtn.addEventListener('click', () => void this.runAction(async () => {
          const item = await saveToLib(activeCand, activeTd);
          return this.t(`已收藏「${item.title}」。`, `Saved "${item.title}" to Library.`);
        }));
        tdActs.append(libBtn);
      }

      if (this.host.claudianAvailable && handoffClaudian) {
        const claudianBtn = el('button', 'gl-button', this.t('交给 Claudian', 'Send to Claudian'));
        claudianBtn.type = 'button';
        claudianBtn.disabled = this.busy;
        claudianBtn.addEventListener('click', () => void this.runAction(async () => handoffClaudian(activeCand, activeTd)));
        tdActs.append(claudianBtn);
      }

      if (this.ghSavedCardPath?.repo === activeKey && this.host.openVaultNote) {
        const openNoteBtn = this.makeIconBtn('gl-button', 'external-link', this.t('打开精读卡', 'Open Card'));
        openNoteBtn.addEventListener('click', () => void this.host.openVaultNote!(this.ghSavedCardPath!.path).catch(() => {}));
        tdActs.append(openNoteBtn);
      }

      const commitBtn = el('button', 'gl-text-button', this.t(`提交 ${activeTd.commitSha.slice(0, 7)}`, `Commit ${activeTd.commitSha.slice(0, 7)}`));
      commitBtn.type = 'button';
      commitBtn.addEventListener('click', () => this.host.openOriginal(`https://github.com/${activeTd.repoFullName}/tree/${activeTd.commitSha}`));
      const copyBtn = el('button', 'gl-text-button', this.t('复制 Markdown', 'Copy Markdown'));
      copyBtn.type = 'button';
      copyBtn.addEventListener('click', () => void this.runAction(async () => {
        await navigator.clipboard.writeText(`# ${activeTd.repoFullName} (${activeTd.commitSha.slice(0, 7)})\n\n${activeTd.markdown}`);
        return this.t('已复制拆解 Markdown。', 'Copied teardown Markdown.');
      }));
      const closePanelBtn = el('button', 'gl-text-button', this.t('收起', 'Close'));
      closePanelBtn.type = 'button';
      closePanelBtn.addEventListener('click', () => {
        this.selectedGithubRepo = null;
        this.render();
      });
      tdActs.append(commitBtn, copyBtn, closePanelBtn);

      head.append(titleBox, tdActs);
      panel.append(head);

      const activeConflict = this.ghCardConflict?.repo === activeKey ? this.ghCardConflict : null;
      if (activeConflict && saveCard) {
        const conflictRow = el('div', 'gl-banner is-error');
        conflictRow.append(el('span', '', this.t(`已有同名笔记（${activeConflict.path}），请选择处理方式：`, `Target note already exists (${activeConflict.path}):`)));
        const copySave = el('button', 'gl-text-button', this.t('另存新副本', 'Save Copy'));
        copySave.type = 'button';
        copySave.addEventListener('click', () => void this.runAction(async () => {
          const res = await saveCard(activeCand, activeTd, 'rename');
          if (res.status === 'conflict') {
            this.ghCardConflict = { repo: activeKey, path: res.path, expectedContent: res.existingContent };
            throw new Error(this.t(`保存副本时发生冲突（${res.path}），请重试。`, `Conflict saving copy at ${res.path}. Please retry.`));
          }
          this.ghCardConflict = null;
          this.ghSavedCardPath = { repo: activeKey, path: res.path };
          return this.t(`已另存精读卡：${res.path}`, `Saved copy: ${res.path}`);
        }));
        const overwriteSave = el('button', 'gl-text-button', this.t('覆盖原文件', 'Overwrite'));
        overwriteSave.type = 'button';
        overwriteSave.addEventListener('click', () => void this.runAction(async () => {
          const target = this.ghCardConflict?.repo === activeKey
            ? { path: this.ghCardConflict.path, expectedContent: this.ghCardConflict.expectedContent }
            : undefined;
          const res = await saveCard(activeCand, activeTd, 'overwrite', target);
          if (res.status === 'conflict') {
            this.ghCardConflict = { repo: activeKey, path: res.path, expectedContent: res.existingContent };
            throw new Error(this.t(
              `目标笔记在覆盖前已被外部修改（${res.path}），已保留最新内容；请重新确认另存新副本或覆盖。`,
              `Target note changed externally before overwrite (${res.path}). Latest file preserved; choose Save Copy or Overwrite again.`,
            ));
          }
          this.ghCardConflict = null;
          this.ghSavedCardPath = { repo: activeKey, path: res.path };
          return res.status === 'unchanged'
            ? this.t(`精读卡内容未变化：${res.path}`, `Card already up to date: ${res.path}`)
            : this.t(`已覆盖精读卡：${res.path}`, `Overwrote card: ${res.path}`);
        }));
        conflictRow.append(copySave, overwriteSave);
        panel.append(conflictRow);
      }

      if (activeTd.unavailableEvidence && activeTd.unavailableEvidence.length > 0) {
        const missingList = activeTd.unavailableEvidence.join(', ');
        panel.append(el('div', 'gl-banner gl-diagnostic-bar', this.t(
          `部分仓库信息拉取受限（缺少 ${missingList}），当前拆解基于其余已读取文件。`,
          `Partial repository info unavailable (${missingList}); analysis uses remaining files.`,
        )));
      }

      const bodyWrap = el('div', 'gl-reader-body markdown-rendered gl-gh-teardown-body');
      renderSafeReaderMarkdown(activeTd.markdown, bodyWrap, url => this.host.openOriginal(url), readerLanguage() === 'en' ? 'en' : 'zh');
      panel.append(bodyWrap);
      // Place active teardown panel above the candidate grid so completed teardowns appear immediately in view
      if (grid) container.insertBefore(panel, grid);
      else container.append(panel);
    }

    // Off-board saved teardowns & failed retries remain accessible across board rollover or reopen.
    const boardKeys = new Set(candidates.map(c => c.repoFullName.toLowerCase()));
    const offBoardSaved = (gh?.teardowns ?? []).filter(td => !boardKeys.has(td.repoFullName.toLowerCase()));
    const offBoardFailed = (gh?.failures ?? []).filter(
      fl => !boardKeys.has(fl.repoFullName.toLowerCase()) && !teardownsByKey.has(fl.repoFullName.toLowerCase()) && !pendingByKey.has(fl.repoFullName.toLowerCase()),
    );
    if (offBoardSaved.length > 0 || offBoardFailed.length > 0) {
      const archiveSec = el('section', 'gl-gh-offboard');
      archiveSec.append(el('h3', '', this.t('已保存的拆解与待重试记录', 'Saved Teardowns & Failed Retries')));
      const offGrid = el('div', 'gl-discover-grid gl-gh-offboard-grid');
      for (const td of offBoardSaved) {
        const key = td.repoFullName.toLowerCase();
        const isSelected = this.selectedGithubRepo === key;
        const isBusyRepo = this.ghTeardownBusyRepo === key;
        const latestFailure = failuresByKey.get(key) ?? null;
        const fallbackCand: GithubCandidate = {
          repoFullName: td.repoFullName,
          url: `https://github.com/${td.repoFullName}`,
          description: td.painPoint.slice(0, 240),
          sources: ['github-search'],
        };
        const card = el('article', `gl-discover-card${isSelected ? ' is-selected' : ''}`);
        card.append(
          el('div', 'gl-card-meta', this.t(
            `已保存 · 提交 ${td.commitSha.slice(0, 7)} · ${formatShortTime(td.generatedAt)}`,
            `Saved · Commit ${td.commitSha.slice(0, 7)} · ${formatShortTime(td.generatedAt)}`,
          )),
          el('h3', '', td.repoFullName),
          el('p', 'gl-muted', td.painPoint.slice(0, 220)),
        );
        if (latestFailure) {
          card.append(el('div', 'gl-card-meta gl-text-error', latestFailure.status === 'unknown'
            ? this.t(
                `最近一次重新拆解结果未知（可能已计费 · ${latestFailure.stage} · ${latestFailure.code}），以下仍保留旧版拆解；请确认后再手动重发`,
                `Latest refresh outcome unknown (may have billed · ${latestFailure.stage} · ${latestFailure.code}); previous report retained. Confirm before retrying.`,
              )
            : this.t(
                `最近一次重新拆解失败（${latestFailure.stage} · ${latestFailure.code}），以下仍保留旧版拆解，可点击重新拆解重试`,
                `Latest refresh failed (${latestFailure.stage} · ${latestFailure.code}); previous report retained. Click Re-analyze to retry.`,
              )));
        }
        const acts = el('div', 'gl-row-actions');
        const viewBtn = el('button', `gl-button${isSelected ? ' gl-primary' : ''}`, isSelected ? this.t('正在查看拆解', 'Viewing Teardown') : this.t('查看源码拆解', 'View Teardown'));
        viewBtn.type = 'button';
        viewBtn.addEventListener('click', () => {
          this.selectedGithubRepo = isSelected ? null : key;
          this.render();
        });
        acts.append(viewBtn);
        if (runTeardown) {
          if (latestFailure?.status !== 'unknown') {
            const rerunBtn = el('button', 'gl-button', isBusyRepo ? this.t('源码拆解中…', 'Analyzing…') : this.t('重新拆解', 'Re-analyze'));
            rerunBtn.type = 'button';
            rerunBtn.disabled = this.busy || isBusyRepo;
            rerunBtn.addEventListener('click', () => {
              if (!this.host.guideConfigured) {
                this.host.openSettings('daily');
                return;
              }
              this.ghTeardownBusyRepo = key;
              void this.runAction(async () => {
                try {
                  const updated = await runTeardown(fallbackCand, true);
                  this.selectedGithubRepo = key;
                  return this.t(`已完成 ${td.repoFullName}（${updated.commitSha.slice(0, 7)}）源码级拆解。`, `Teardown ready for ${td.repoFullName} (${updated.commitSha.slice(0, 7)}).`);
                } finally {
                  if (this.ghTeardownBusyRepo === key) this.ghTeardownBusyRepo = null;
                }
              });
            });
            acts.append(rerunBtn);
          } else {
            const forceOffBtn = el('button', 'gl-button', isBusyRepo ? this.t('源码拆解中…', 'Analyzing…') : this.t('确认后手动重发', 'Force Retry Unknown'));
            forceOffBtn.type = 'button';
            forceOffBtn.disabled = this.busy || isBusyRepo;
            forceOffBtn.addEventListener('click', () => {
              if (!this.host.guideConfigured) {
                this.host.openSettings('daily');
                return;
              }
              this.ghTeardownBusyRepo = key;
              void this.runAction(async () => {
                try {
                  const updated = await runTeardown(fallbackCand, true, true);
                  this.selectedGithubRepo = key;
                  return this.t(`已完成 ${td.repoFullName}（${updated.commitSha.slice(0, 7)}）源码级拆解。`, `Teardown ready for ${td.repoFullName} (${updated.commitSha.slice(0, 7)}).`);
                } finally {
                  if (this.ghTeardownBusyRepo === key) this.ghTeardownBusyRepo = null;
                }
              });
            });
            acts.append(forceOffBtn);
          }
        }
        card.append(acts);
        offGrid.append(card);
      }
      for (const fl of offBoardFailed) {
        const key = fl.repoFullName.toLowerCase();
        const isBusyRepo = this.ghTeardownBusyRepo === key;
        const isUnknownOutcome = fl.status === 'unknown';
        const fallbackCand: GithubCandidate = {
          repoFullName: fl.repoFullName,
          url: `https://github.com/${fl.repoFullName}`,
          description: '',
          sources: ['github-search'],
        };
        const card = el('article', 'gl-discover-card');
        card.append(
          el('div', 'gl-card-meta gl-text-error', isUnknownOutcome
            ? this.t(
                `上次拆解结果未知（可能已计费 · ${fl.stage} · ${fl.code}）`,
                `Last teardown outcome unknown (may have billed · ${fl.stage} · ${fl.code})`,
              )
            : this.t(
                `上次拆解未完成（${fl.stage} · ${fl.code}）`,
                `Last teardown failed (${fl.stage} · ${fl.code})`,
              )),
          el('h3', '', fl.repoFullName),
        );
        const acts = el('div', 'gl-row-actions');
        if (runTeardown) {
          if (!isUnknownOutcome) {
            const retryBtn = el('button', 'gl-button gl-primary', isBusyRepo ? this.t('源码拆解中…', 'Analyzing…') : this.t('重试源码拆解', 'Retry Teardown'));
            retryBtn.type = 'button';
            retryBtn.disabled = this.busy || isBusyRepo;
            retryBtn.addEventListener('click', () => {
              if (!this.host.guideConfigured) {
                this.host.openSettings('daily');
                return;
              }
              this.ghTeardownBusyRepo = key;
              void this.runAction(async () => {
                try {
                  const td = await runTeardown(fallbackCand, false);
                  this.selectedGithubRepo = key;
                  return this.t(`已完成 ${fl.repoFullName}（${td.commitSha.slice(0, 7)}）源码级拆解。`, `Teardown ready for ${fl.repoFullName} (${td.commitSha.slice(0, 7)}).`);
                } finally {
                  if (this.ghTeardownBusyRepo === key) this.ghTeardownBusyRepo = null;
                }
              });
            });
            acts.append(retryBtn);
          } else {
            const forceFailBtn = el('button', 'gl-button gl-primary', isBusyRepo ? this.t('源码拆解中…', 'Analyzing…') : this.t('确认后手动重发', 'Force Retry Unknown'));
            forceFailBtn.type = 'button';
            forceFailBtn.disabled = this.busy || isBusyRepo;
            forceFailBtn.addEventListener('click', () => {
              if (!this.host.guideConfigured) {
                this.host.openSettings('daily');
                return;
              }
              this.ghTeardownBusyRepo = key;
              void this.runAction(async () => {
                try {
                  const td = await runTeardown(fallbackCand, false, true);
                  this.selectedGithubRepo = key;
                  return this.t(`已完成 ${fl.repoFullName}（${td.commitSha.slice(0, 7)}）源码级拆解。`, `Teardown ready for ${fl.repoFullName} (${td.commitSha.slice(0, 7)}).`);
                } finally {
                  if (this.ghTeardownBusyRepo === key) this.ghTeardownBusyRepo = null;
                }
              });
            });
            acts.append(forceFailBtn);
          }
        }
        card.append(acts);
        offGrid.append(card);
      }
      archiveSec.append(offGrid);
      container.append(archiveSec);
    }
  }

  // ==================== 3. LIBRARY VIEW ====================
  private renderLibraryView(container: HTMLElement) {
    // Search + Multi-Select on one compact top row (keep list host separate so typing/IME never rebuilds input!)
    const searchRow = el('div', 'gl-library-controls');
    const searchTop = el('div', 'gl-library-search-row');
    const searchInput = el('input', 'gl-input gl-search-input');
    searchInput.type = 'search';
    searchInput.dataset.glFocus = 'library-search';
    searchInput.placeholder = this.t(`在 ${this.items.length} 篇已收录内容中按标题、来源或摘要搜索…`, `Search ${this.items.length} saved items by title, source, or excerpt…`);
    searchInput.value = this.libraryQuery;

    const batchBtn = this.makeIconBtn(
      `gl-button${this.batchMode ? ' is-active' : ''}`,
      'check-square',
      this.batchMode ? this.t('退出多选', 'Done') : this.t('批量整理', 'Select'),
    );
    batchBtn.addEventListener('click', () => {
      this.batchMode = !this.batchMode;
      this.batchIds.clear();
      this.render();
    });
    searchTop.append(searchInput, batchBtn);
    searchRow.append(searchTop);

    const filterBar = el('div', 'gl-filter-bar gl-library-filter-row');
    const libSeg = el('div', 'gl-segmented');
    const filters: Array<[LibraryFilter, string]> = [
      ['all', this.t('全部', 'All')],
      ['later', this.t('稍后读', 'Read Later')],
      ['reading', this.t('阅读中', 'Reading')],
      ['done', this.t('已读', 'Done')],
      ['trash', this.t(`回收站 (${this.trash.length})`, `Trash (${this.trash.length})`)],
    ];
    for (const [id, label] of filters) {
      const btn = el('button', `gl-chip-btn${this.libraryFilter === id ? ' is-active' : ''}`, label);
      btn.type = 'button';
      btn.addEventListener('click', () => {
        this.libraryFilter = id;
        this.libraryLimit = PAGE_SIZE;
        this.batchIds.clear();
        this.render();
      });
      libSeg.append(btn);
    }
    filterBar.append(libSeg);

    // Multi-dimensional facet filters & sorting (Source / Media Type / Time Range / Sort Order)
    const facets = el('div', 'gl-library-facets');
    const poolForSources = this.libraryFilter === 'trash' ? this.trash.map(t => t.item) : this.items;
    const distinctSources = [...new Set(poolForSources.map(i => i.source).filter(Boolean))].sort((a, b) => a.localeCompare(b));
    if (this.librarySourceFilter && !distinctSources.includes(this.librarySourceFilter)) {
      this.librarySourceFilter = '';
    }

    const sourceSelect = el('select', 'gl-select gl-facet-select');
    sourceSelect.dataset.glLibraryFacet = 'source';
    sourceSelect.dataset.glFocus = 'library-source';
    sourceSelect.setAttribute('aria-label', this.t('按来源筛选', 'Filter by source'));
    addOption(sourceSelect, '', this.t('全部来源', 'All sources'));
    for (const srcName of distinctSources) {
      addOption(sourceSelect, srcName, srcName);
    }
    setSelectValue(sourceSelect, this.librarySourceFilter);

    const kindSelect = el('select', 'gl-select gl-facet-select');
    kindSelect.dataset.glLibraryFacet = 'kind';
    kindSelect.dataset.glFocus = 'library-kind';
    kindSelect.setAttribute('aria-label', this.t('按类型筛选', 'Filter by type'));
    for (const [val, label] of [
      ['all', this.t('全部类型', 'All types')],
      ['article', this.t('文章', 'Articles')],
      ['video', this.t('视频', 'Videos')],
    ] as [LibraryKindFilter, string][]) {
      addOption(kindSelect, val, label);
    }
    setSelectValue(kindSelect, this.libraryKindFilter);

    const timeSelect = el('select', 'gl-select gl-facet-select');
    timeSelect.dataset.glLibraryFacet = 'time';
    timeSelect.dataset.glFocus = 'library-time';
    timeSelect.setAttribute('aria-label', this.t('按时间筛选', 'Filter by time'));
    for (const [val, label] of [
      ['all', this.t('全部时间', 'Any time')],
      ['7d', this.t('近 7 天', 'Last 7 days')],
      ['30d', this.t('近 30 天', 'Last 30 days')],
      ['90d', this.t('近 90 天', 'Last 90 days')],
    ] as [LibraryTimeFilter, string][]) {
      addOption(timeSelect, val, label);
    }
    setSelectValue(timeSelect, this.libraryTimeFilter);

    const sortSelect = el('select', 'gl-select gl-facet-select');
    sortSelect.dataset.glLibraryFacet = 'sort';
    sortSelect.dataset.glFocus = 'library-sort';
    sortSelect.setAttribute('aria-label', this.t('排序方式', 'Sort by'));
    for (const [val, label] of [
      ['saved_desc', this.t('最新保存', 'Newest saved')],
      ['saved_asc', this.t('最早保存', 'Oldest saved')],
      ['published_desc', this.t('发布时间（新→旧）', 'Published (newest)')],
      ['source_asc', this.t('按来源分组', 'Source (A–Z)')],
      ['title_asc', this.t('按标题 A–Z', 'Title (A–Z)')],
      ['length_desc', this.t('篇幅最长优先', 'Longest first')],
    ] as [LibrarySort, string][]) {
      addOption(sortSelect, val, label);
    }
    setSelectValue(sortSelect, this.librarySort);

    const resetBtn = this.makeIconBtn('gl-text-button gl-facet-reset', 'rotate-ccw', this.t('重置', 'Reset'));
    resetBtn.addEventListener('click', () => {
      this.librarySourceFilter = '';
      this.libraryKindFilter = 'all';
      this.libraryTimeFilter = 'all';
      this.librarySort = 'saved_desc';
      this.libraryQuery = '';
      this.libraryLimit = PAGE_SIZE;
      this.batchIds.clear();
      this.render();
    });
    const syncResetVisibility = () => {
      const active = Boolean(
        this.librarySourceFilter
        || this.libraryKindFilter !== 'all'
        || this.libraryTimeFilter !== 'all'
        || this.librarySort !== 'saved_desc'
        || this.libraryQuery.trim(),
      );
      resetBtn.classList.toggle('is-hidden', !active);
    };
    syncResetVisibility();
    facets.append(sourceSelect, kindSelect, timeSelect, sortSelect, resetBtn);

    filterBar.append(facets);
    searchRow.append(filterBar);
    container.append(searchRow);

    const validTs = (...candidates: Array<string | undefined>): number => {
      for (const raw of candidates) {
        if (!raw) continue;
        const parsed = Date.parse(raw);
        if (Number.isFinite(parsed)) return parsed;
      }
      return 0;
    };

    const applyFacetsAndSort = (sourceItems: WorkbenchV2Summary[]): WorkbenchV2Summary[] => {
      const q = this.libraryQuery.trim().toLowerCase();
      const nowMs = Date.now();
      const windowMs = this.libraryTimeFilter === '7d'
        ? 7 * 86_400_000
        : this.libraryTimeFilter === '30d'
          ? 30 * 86_400_000
          : this.libraryTimeFilter === '90d'
            ? 90 * 86_400_000
            : 0;

      const filtered = sourceItems.filter(item => {
        if (this.librarySourceFilter && item.source !== this.librarySourceFilter) return false;
        if (this.libraryKindFilter === 'video' && !isVideoItem(item)) return false;
        if (this.libraryKindFilter === 'article' && isVideoItem(item)) return false;
        if (windowMs > 0) {
          const ts = validTs(item.publishedAt, item.savedAt, item.capturedAt);
          const ageMs = nowMs - ts;
          if (!ts || ageMs < -86_400_000 || ageMs > windowMs) return false;
        }
        if (!q) return true;
        return (
          item.title.toLowerCase().includes(q)
          || item.source.toLowerCase().includes(q)
          || item.excerpt.toLowerCase().includes(q)
        );
      });

      const savedTs = (item: WorkbenchV2Summary) => validTs(item.savedAt, item.capturedAt, item.publishedAt);
      const pubTs = (item: WorkbenchV2Summary) => validTs(item.publishedAt, item.savedAt, item.capturedAt);

      return filtered.slice().sort((a, b) => {
        if (this.librarySort === 'saved_asc') return savedTs(a) - savedTs(b);
        if (this.librarySort === 'published_desc') return pubTs(b) - pubTs(a);
        if (this.librarySort === 'source_asc') return a.source.localeCompare(b.source) || savedTs(b) - savedTs(a);
        if (this.librarySort === 'title_asc') return a.title.localeCompare(b.title);
        if (this.librarySort === 'length_desc') return (b.bodyLength - a.bodyLength) || (savedTs(b) - savedTs(a));
        return savedTs(b) - savedTs(a);
      });
    };

    const renderLibraryResults = () => {
      syncResetVisibility();
      const anyFilter = Boolean(
        this.libraryQuery.trim()
        || this.librarySourceFilter
        || this.libraryKindFilter !== 'all'
        || this.libraryTimeFilter !== 'all',
      );
      const baseItems = this.libraryFilter === 'trash'
        ? this.trash.map(t => t.item)
        : this.libraryFilter === 'all'
          ? this.items
          : this.items.filter(item => item.progress === this.libraryFilter);
      const filtered = applyFacetsAndSort(baseItems);

      // Prune hidden items from batch selection so filtered-out items can never be trashed or mutated accidentally
      if (this.batchIds.size > 0) {
        const visibleIds = new Set(filtered.map(i => i.id));
        for (const id of [...this.batchIds]) {
          if (!visibleIds.has(id)) this.batchIds.delete(id);
        }
      }

      this.batchBarSlot!.replaceChildren();
      const batchSession = this.itemsSession ?? this.captureSession();
      if (this.batchMode && this.batchIds.size > 0) {
        const bar = el('div', 'gl-batch-bar');
        bar.append(el('span', '', this.t(`已选 ${this.batchIds.size} 篇`, `${this.batchIds.size} selected`)));
        if (this.libraryFilter === 'trash') {
          const restoreBtn = el('button', 'gl-button gl-primary', this.t('恢复选中', 'Restore'));
          restoreBtn.type = 'button';
          restoreBtn.addEventListener('click', () => {
            const ids = [...this.batchIds];
            void batchSession.restoreItems(ids).then(n => {
              if (this.disposed || this.currentLibraryToken() !== batchSession.token) return;
              this.batchIds.clear();
              this.statusText = this.t(`已恢复 ${n} 篇材料。`, `Restored ${n} item(s).`);
              this.statusError = false;
              void this.refresh();
            }).catch(err => {
              if (this.disposed || this.currentLibraryToken() !== batchSession.token) return;
              this.statusText = err instanceof Error ? err.message : String(err);
              this.statusError = true;
              this.render();
            });
          });
          bar.append(restoreBtn);
        } else {
          const doneBtn = el('button', 'gl-button', this.t('标记已读', 'Mark Done'));
          doneBtn.type = 'button';
          doneBtn.addEventListener('click', () => {
            const ids = [...this.batchIds];
            void batchSession.updateManyProgress(ids, 'done').then(n => {
              if (this.disposed || this.currentLibraryToken() !== batchSession.token) return;
              this.batchIds.clear();
              this.statusText = this.t(`已标记 ${n} 篇为已读。`, `Marked ${n} item(s) done.`);
              this.statusError = false;
              void this.refresh();
            }).catch(err => {
              if (this.disposed || this.currentLibraryToken() !== batchSession.token) return;
              this.statusText = err instanceof Error ? err.message : String(err);
              this.statusError = true;
              this.render();
            });
          });
          const trashBtn = el('button', 'gl-button', this.t('移入回收站', 'Move to Trash'));
          trashBtn.type = 'button';
          trashBtn.addEventListener('click', () => {
            const ids = [...this.batchIds];
            void batchSession.trashItems(ids).then(n => {
              if (this.disposed || this.currentLibraryToken() !== batchSession.token) return;
              this.batchIds.clear();
              this.statusText = this.t(`已移入回收站：${n} 篇。`, `Moved ${n} item(s) to trash.`);
              this.statusError = false;
              void this.refresh();
            }).catch(err => {
              if (this.disposed || this.currentLibraryToken() !== batchSession.token) return;
              this.statusText = err instanceof Error ? err.message : String(err);
              this.statusError = true;
              this.render();
            });
          });
          bar.append(doneBtn, trashBtn);
        }
        this.batchBarSlot!.append(bar);
      }

      if (this.libraryFilter === 'trash') {
        this.renderMasterDetail(container, filtered.slice(0, this.libraryLimit), {
          emptyTitle: anyFilter ? this.t('回收站内没有匹配结果', 'No matching items in trash') : this.t('回收站是空的', 'Trash is empty'),
          emptyBody: this.t('移入回收站的内容可随时无损恢复。', 'Items moved to trash can be restored anytime.'),
          isTrash: true,
          totalCount: filtered.length,
        });
        return;
      }

      this.renderMasterDetail(container, filtered.slice(0, this.libraryLimit), {
        emptyTitle: anyFilter ? this.t('没有符合当前筛选条件的内容', 'No matching items') : this.t('资料库暂无内容', 'No items in library'),
        emptyBody: anyFilter
          ? this.t('试试放宽来源、类型或时间范围，或点击右侧「重置」。', 'Try clearing the source, type, or time filters above.')
          : this.t('去「今日」刷新订阅、粘贴链接剪藏，或导入本地文档。', 'Refresh feeds, clip a URL, or import a file from Today.'),
        totalCount: filtered.length,
        onLoadMore: () => {
          this.libraryLimit += PAGE_SIZE;
          this.render();
        },
      });
    };

    sourceSelect.addEventListener('change', () => {
      this.librarySourceFilter = readSelectValue(sourceSelect);
      this.libraryLimit = PAGE_SIZE;
      this.batchIds.clear();
      this.render();
    });
    kindSelect.addEventListener('change', () => {
      this.libraryKindFilter = readSelectValue(kindSelect) as LibraryKindFilter;
      this.libraryLimit = PAGE_SIZE;
      this.batchIds.clear();
      this.render();
    });
    timeSelect.addEventListener('change', () => {
      this.libraryTimeFilter = readSelectValue(timeSelect) as LibraryTimeFilter;
      this.libraryLimit = PAGE_SIZE;
      this.batchIds.clear();
      this.render();
    });
    sortSelect.addEventListener('change', () => {
      this.librarySort = readSelectValue(sortSelect) as LibrarySort;
      this.libraryLimit = PAGE_SIZE;
      this.render();
    });

    searchInput.addEventListener('input', () => {
      this.libraryQuery = searchInput.value;
      this.libraryLimit = PAGE_SIZE;
      renderLibraryResults();
    });
    renderLibraryResults();
  }

  // ==================== 4. SOURCES VIEW ====================
  private renderSourcesView(container: HTMLElement) {
    const sources = this.host.listDirectSources();
    const header = el('div', 'gl-view-header');
    const titleGroup = el('div', '');
    titleGroup.append(
      el('h1', '', this.t('订阅', 'Sources')),
      el('p', 'gl-muted', this.t(
        '管理 RSS / Atom、YouTube 频道、播客与外部公众号 RSS 订阅。',
        'Manage RSS/Atom feeds, YouTube channels, podcasts, and bridged feeds.'
      )),
    );
    const actions = el('div', 'gl-header-actions');
    const syncAllBtn = this.makeIconBtn(
      'gl-button gl-primary',
      'refresh-cw',
      this.busy ? this.t('同步中…', 'Syncing…') : this.t('全部同步', 'Sync All'),
    );
    syncAllBtn.disabled = this.busy || sources.filter(s => s.enabled).length === 0;
    syncAllBtn.addEventListener('click', () => void this.runAction(async () => {
      const res = await this.host.syncAllDirectSources((done, total, name) => {
        this.statusText = this.t(`正在同步 (${done}/${total})：${name}`, `Syncing (${done}/${total}): ${name}`);
        this.render();
      });
      return this.t(
        `同步完成：检查 ${res.totalSources} 个源，新增 ${res.totalImported} 篇${res.errors ? `，${res.errors} 个失败` : ''}。`,
        `Synced ${res.totalSources} sources: +${res.totalImported} new${res.errors ? `, ${res.errors} failed` : ''}.`
      );
    }));

    const importOpmlBtn = el('button', 'gl-button', this.t('导入 OPML', 'Import OPML'));
    importOpmlBtn.type = 'button';
    importOpmlBtn.disabled = this.busy;
    importOpmlBtn.addEventListener('click', () => void this.runAction(async () => {
      const n = await this.host.importOpml();
      return n > 0 ? this.t(`已导入 ${n} 个新订阅源。`, `Imported ${n} new feed(s).`) : this.t('没有发现可新增的订阅源。', 'No new feeds found in OPML.');
    }));

    const exportOpmlBtn = el('button', 'gl-button', this.t('导出 OPML', 'Export OPML'));
    exportOpmlBtn.type = 'button';
    exportOpmlBtn.disabled = this.busy || sources.length === 0;
    exportOpmlBtn.addEventListener('click', () => void this.runAction(async () => {
      const dest = await this.host.exportOpml();
      return this.t(`已导出 OPML：${dest}`, `Exported OPML: ${dest}`);
    }));

    const packBtn = el('button', 'gl-button', this.showPresetPicker ? this.t('收起预设包', 'Hide Packs') : this.t('预设兴趣包', 'Starter Packs'));
    packBtn.type = 'button';
    packBtn.addEventListener('click', () => {
      this.showPresetPicker = !this.showPresetPicker;
      this.render();
    });

    actions.append(syncAllBtn, importOpmlBtn, exportOpmlBtn, packBtn);
    header.append(titleGroup, actions);
    container.append(header);

    if (this.host.syncSummary && this.dismissedSyncSummary !== this.host.syncSummary) {
      const isErr = /失败|failed|error/i.test(this.host.syncSummary);
      const syncText = this.host.syncSummary;
      if (!isErr) {
        container.append(this.createDismissibleBanner(syncText, false, () => {
          this.dismissedSyncSummary = syncText;
          this.render();
        }));
      }
    }

    // Add direct feed form
    const addForm = el('form', 'gl-clip-bar');
    const urlInput = el('input', 'gl-input gl-clip-input');
    urlInput.type = 'text';
    urlInput.dataset.glFocus = 'add-source-url';
    urlInput.placeholder = this.t('粘贴 RSS/Atom、YouTube 频道、播客或公众号 RSS 链接…', 'Paste RSS/Atom URL, YouTube channel, or podcast feed…');
    urlInput.value = this.newFeedUrl;
    urlInput.addEventListener('input', () => { this.newFeedUrl = urlInput.value; });
    const addBtn = this.makeIconBtn('gl-clip-submit', 'plus', this.t('添加订阅', 'Add Feed'));
    addBtn.type = 'submit';
    addBtn.disabled = this.busy;
    addForm.append(urlInput, addBtn);
    addForm.addEventListener('submit', event => {
      event.preventDefault();
      const raw = this.newFeedUrl.trim();
      if (!raw) return;
      void this.runAction(async () => {
        const created = await this.host.addDirectSource({ url: raw });
        this.newFeedUrl = '';
        const outcome = await this.host.syncDirectSource(created.id);
        return outcome.status === 'error'
          ? this.t(
              `已添加「${created.name}」，首次拉取遇到错误：${formatDirectErrorMessage(outcome.errorCode, outcome.errorMessage, 'zh')}`,
              `Added "${created.name}", initial fetch error: ${formatDirectErrorMessage(outcome.errorCode, outcome.errorMessage, 'en')}`,
            )
          : this.t(`已添加「${created.name}」并同步 ${outcome.imported} 篇内容。`, `Added "${created.name}" (+${outcome.imported} items).`);
      });
    });
    container.append(addForm);

    // Optional starter pack picker
    if (this.showPresetPicker) {
      const lang = readerLanguage() === 'en' ? 'en' : 'zh';
      const packBox = el('div', 'gl-pack-grid gl-pack-inline');
      for (const pack of this.host.presetPacks()) {
        const card = el('div', 'gl-pack-card');
        card.append(
          el('strong', '', pack.name[lang]),
          el('p', 'gl-pack-desc', pack.description[lang]),
        );
        const btn = el('button', 'gl-button', this.t(`一键添加 (${pack.sources.length} 源)`, `Add Pack (${pack.sources.length})`));
        btn.type = 'button';
        btn.disabled = this.busy;
        btn.addEventListener('click', () => void this.runAction(async () => {
          const added = await this.host.applyPresetPack(pack.id);
          return added > 0
            ? this.t(`已添加「${pack.name[lang]}」中的 ${added} 个新源。`, `Added ${added} feed(s) from ${pack.name[lang]}.`)
            : this.t('该兴趣包里的源都已订阅过了。', 'All feeds in this pack are already subscribed.');
        }));
        card.append(btn);
        packBox.append(card);
      }
      container.append(packBox);
    }

    // Direct sources list
    if (sources.length === 0) {
      const empty = el('div', 'gl-empty-card');
      empty.append(
        el('h2', '', this.t('还没有任何订阅源', 'No feeds subscribed yet')),
        el('p', 'gl-muted', this.t('在上方粘贴 RSS / YouTube / 播客链接，或点「预设兴趣包」快速开始。', 'Paste any feed URL above, import an OPML file, or add a starter pack.')),
      );
      container.append(empty);
    } else {
      const list = el('div', 'gl-source-list');
      const lang = readerLanguage() === 'en' ? 'en' : 'zh';
      for (const src of sources) {
        const row = el('div', `gl-source-row${src.enabled ? '' : ' is-disabled'}`);
        const info = el('div', 'gl-source-info');

        const titleLine = el('div', 'gl-source-title-line');
        const healthDot = el('span', `gl-health-dot ${!src.enabled ? 'is-idle' : src.lastErrorCode ? 'is-err' : src.lastSuccessAt ? 'is-ok' : 'is-idle'}`);
        titleLine.append(
          healthDot,
          el('strong', '', src.name),
          el('span', 'gl-chip', KIND_LABELS[src.kind][lang]),
          el('span', 'gl-muted gl-source-cat', src.category),
        );

        const urlLine = el('div', 'gl-source-url', src.url);
        const metaParts: string[] = [];
        if (src.lastSuccessAt) metaParts.push(this.t(`上次同步：${formatShortTime(src.lastSuccessAt)}`, `Last OK: ${formatShortTime(src.lastSuccessAt)}`));
        if (typeof src.lastImportedCount === 'number') metaParts.push(this.t(`新增 ${src.lastImportedCount} 篇`, `+${src.lastImportedCount} new`));
        const statusLine = el('div', `gl-source-status${src.enabled && src.lastErrorCode ? ' is-error' : ''}`,
          !src.enabled
            ? (metaParts.length > 0
                ? this.t(`已暂停 · ${metaParts.join(' · ')}`, `Paused · ${metaParts.join(' · ')}`)
                : this.t('已暂停', 'Paused'))
            : src.lastErrorCode
              ? this.t(
                  `同步失败：${formatDirectErrorMessage(src.lastErrorCode, src.lastErrorMessage, 'zh')}`,
                  `Sync failed: ${formatDirectErrorMessage(src.lastErrorCode, src.lastErrorMessage, 'en')}`,
                )
              : (metaParts.join(' · ') || this.t('尚未同步', 'Not synced yet'))
        );
        if (src.enabled && src.lastErrorCode) {
          statusLine.title = src.lastErrorCode;
        }

        info.append(titleLine, urlLine, statusLine);

        const ctrls = el('div', 'gl-source-controls');
        if (src.kind === 'rss' && this.host.toggleSourceAutoFullText) {
          const autoFtBtn = el(
            'button',
            `gl-chip-btn${src.autoFetchFullText ? ' is-active' : ''}`,
            src.autoFetchFullText ? this.t('自动抓全文：开', 'Auto Full Text: On') : this.t('自动抓全文', 'Auto Full Text'),
          );
          autoFtBtn.type = 'button';
          autoFtBtn.disabled = this.busy;
          autoFtBtn.title = this.t('同步摘要源时自动尝试抓取原文全文（默认关闭）', 'Automatically fetch full article text for excerpt-only RSS items (off by default)');
          autoFtBtn.addEventListener('click', () => void this.runAction(async () => {
            const nextVal = !src.autoFetchFullText;
            await this.host.toggleSourceAutoFullText!(src.id, nextVal);
            return nextVal
              ? this.t(`已为「${src.name}」开启同步时自动抓全文。`, `Enabled auto full-text fetch for "${src.name}".`)
              : this.t(`已关闭「${src.name}」的自动抓全文。`, `Disabled auto full-text fetch for "${src.name}".`);
          }));
          ctrls.append(autoFtBtn);
        }

        const syncOneBtn = el('button', 'gl-button', this.t('同步', 'Sync'));
        syncOneBtn.type = 'button';
        syncOneBtn.disabled = this.busy;
        syncOneBtn.addEventListener('click', () => void this.runAction(async () => {
          const outcome = await this.host.syncDirectSource(src.id);
          if (outcome.status === 'error') {
            throw new Error(formatDirectErrorMessage(outcome.errorCode, outcome.errorMessage, readerLanguage() === 'en' ? 'en' : 'zh'));
          }
          if (outcome.status === 'not_modified') return this.t(`「${src.name}」已是最新。`, `"${src.name}" is up to date.`);
          return this.t(`「${src.name}」新增 ${outcome.imported} 篇。`, `"${src.name}": +${outcome.imported} new.`);
        }));

        const toggleBtn = el('button', 'gl-button', src.enabled ? this.t('暂停', 'Pause') : this.t('启用', 'Enable'));
        toggleBtn.type = 'button';
        toggleBtn.disabled = this.busy;
        toggleBtn.addEventListener('click', () => void this.runAction(async () => {
          const nextEnabled = !src.enabled;
          await this.host.toggleDirectSource(src.id, nextEnabled);
          return nextEnabled
            ? this.t(`已启用订阅：${src.name}`, `Enabled: ${src.name}`)
            : this.t(`已暂停订阅：${src.name}`, `Paused: ${src.name}`);
        }));

        const delBtn = el('button', 'gl-text-button', this.t('移除', 'Remove'));
        delBtn.type = 'button';
        delBtn.disabled = this.busy;
        delBtn.addEventListener('click', () => void this.runAction(async () => {
          await this.host.removeDirectSource(src.id);
          return this.t(`已移除订阅：${src.name}`, `Removed: ${src.name}`);
        }));

        ctrls.append(syncOneBtn, toggleBtn, delBtn);
        row.append(info, ctrls);
        list.append(row);
      }
      container.append(list);
    }

    // Quiet collapsible optional companion service drawer (default off, zero errors)
    const legacy = el('details', 'gl-legacy-drawer');
    legacy.append(el('summary', '', this.t('高级：连接自建采集服务（可选）', 'Advanced: Optional Self-Hosted Companion Server')));
    const legacyBody = el('div', 'gl-legacy-body');
    legacyBody.append(el('p', 'gl-muted', this.host.companionEnabled
      ? (this.host.companionSummary || this.t('已启用外部伴侣服务。', 'Companion server is enabled.'))
      : this.t('默认无需额外后台。若你有自建采集服务，可在设置中开启连接。', 'No local server is needed. Enable an optional companion server in Settings only if you self-host one.')
    ));
    const legacyActs = el('div', 'gl-row-actions');
    if (this.host.companionEnabled && this.host.syncCompanion) {
      const btn = el('button', 'gl-button', this.t('同步伴侣服务', 'Sync Companion'));
      btn.type = 'button';
      btn.disabled = this.busy;
      btn.addEventListener('click', () => void this.runAction(() => this.host.syncCompanion!()));
      legacyActs.append(btn);
    }
    const cfgBtn = el('button', 'gl-button', this.t('伴侣服务设置', 'Companion Settings'));
    cfgBtn.type = 'button';
    cfgBtn.addEventListener('click', () => this.host.openSettings('connection'));
    legacyActs.append(cfgBtn);
    legacyBody.append(legacyActs);
    legacy.append(legacyBody);
    container.append(legacy);
  }

  // ==================== SHARED MASTER-DETAIL READER ====================
  private renderMasterDetail(
    _container: HTMLElement,
    listItems: WorkbenchV2Summary[],
    opts: { emptyTitle: string; emptyBody: string; isTrash?: boolean; totalCount?: number; onLoadMore?: () => void },
  ) {
    this.emptySlot!.replaceChildren();
    const selected = opts.isTrash ? undefined : this.getSelectedItem();
    this.visibleListItems = listItems;
    if (!selected) {
      this.readerFullscreen = false;
      this.shellEl?.classList.remove('is-reader-fullscreen');
    }

    // P0-2: Only hide split & tear down reader when BOTH the filtered list is empty AND nothing is open.
    // If a video/article is open while the current filter (e.g. "Unread") becomes empty, keep the live reader mounted!
    if (listItems.length === 0 && !selected) {
      this.teardownActiveImmersive(true);
      this.splitEl!.classList.add('is-hidden');
      const empty = el('div', 'gl-empty-card');
      empty.append(el('h2', '', opts.emptyTitle), el('p', 'gl-muted', opts.emptyBody));
      this.emptySlot!.append(empty);
      return;
    }

    const layout = this.splitEl!;
    layout.className = `gl-split${selected ? ' has-reader' : ''}${selected && this.readerFullscreen ? ' is-reader-fullscreen' : ''}`;

    // Feed/List column updated in-place without detaching the live reader pane
    const listCol = this.listColEl!;
    listCol.replaceChildren();
    const listSession = this.itemsSession ?? this.captureSession();
    if (listItems.length === 0) {
      const empty = el('div', 'gl-empty-card');
      empty.append(el('h2', '', opts.emptyTitle), el('p', 'gl-muted', opts.emptyBody));
      listCol.append(empty);
    }
    for (const item of listItems) {
      const key = itemKey(item);
      const isSelected = this.selectedKey === key;
      const card = el('article', `gl-item-card${isSelected ? ' is-selected' : ''}${item.progress === 'done' ? ' is-done' : ''}${!opts.isTrash ? ' is-clickable' : ''}`);

      if (!opts.isTrash) {
        card.addEventListener('click', event => {
          const target = event.target as HTMLElement | null;
          if (target?.closest?.('button, input, a, label')) return;
          this.selectItem(item, listSession);
        });
      }

      if (this.batchMode) {
        const check = el('input', 'gl-batch-check');
        check.type = 'checkbox';
        check.checked = this.batchIds.has(item.id);
        check.addEventListener('change', () => {
          if (check.checked) this.batchIds.add(item.id);
          else this.batchIds.delete(item.id);
          this.render();
        });
        card.append(check);
      }

      const content = el('div', 'gl-item-card-body');
      const meta = el('div', 'gl-card-meta');
      const sourceSpan = el('span', `gl-source-badge${item.progress === 'unread' ? ' is-unread' : ''}`, item.source);
      meta.append(
        sourceSpan,
        el('span', '', formatShortTime(item.publishedAt || item.savedAt)),
      );
      if (item.bodyLength > 0) {
        meta.append(el('span', '', this.t(`约 ${estimateReadMinutes(item.bodyLength)} 分钟`, `${estimateReadMinutes(item.bodyLength)} min`)));
      }
      if (isVideoItem(item)) {
        meta.append(el('span', 'gl-chip', this.t('视频', 'Video')));
      } else if (item.coverage === 'partial') {
        meta.append(el('span', 'gl-chip', this.t('摘要', 'Excerpt')));
      }

      const titleBtn = el('button', 'gl-item-title', item.title);
      titleBtn.type = 'button';
      titleBtn.addEventListener('click', () => {
        if (!opts.isTrash) this.selectItem(item, listSession);
      });

      content.append(meta, titleBtn);
      if (item.excerpt) {
        content.append(el('p', 'gl-item-excerpt', item.excerpt));
      }

      if (opts.isTrash) {
        const restoreBtn = el('button', 'gl-button', this.t('恢复', 'Restore'));
        restoreBtn.type = 'button';
        restoreBtn.addEventListener('click', () => {
          void listSession.restoreItems([item.id]).then(() => {
            if (this.disposed || this.currentLibraryToken() !== listSession.token) return;
            this.statusText = this.t(`已恢复：${item.title}`, `Restored: ${item.title}`);
            this.statusError = false;
            void this.refresh();
          }).catch(err => {
            if (this.disposed || this.currentLibraryToken() !== listSession.token) return;
            this.statusText = err instanceof Error ? err.message : String(err);
            this.statusError = true;
            this.render();
          });
        });
        content.append(restoreBtn);
      }

      card.append(content);
      listCol.append(card);
    }

    if (opts.totalCount && opts.totalCount > listItems.length) {
      const moreBtn = el('button', 'gl-button gl-load-more', this.t(`加载更多（剩余 ${opts.totalCount - listItems.length} 篇）`, `Load More (${opts.totalCount - listItems.length} remaining)`));
      moreBtn.type = 'button';
      moreBtn.addEventListener('click', () => {
        if (opts.onLoadMore) {
          opts.onLoadMore();
        } else {
          this.libraryLimit += PAGE_SIZE;
          this.render();
        }
      });
      listCol.append(moreBtn);
    }

    // Right Reading Pane — preserve mounted ImmersiveReader in-place across refreshes for the same (library, item)
    const pane = this.readerPaneEl!;
    if (!selected) {
      this.teardownActiveImmersive(true);
      pane.classList.add('is-hidden');
      return;
    }

    pane.classList.remove('is-hidden');
    const session = this.selectedLibrarySession ?? listSession;
    const token = session.token;
    const key = itemKey(selected);
    const sessionKey = `${session.sessionNamespace}:${key}`;
    const createImmersive = session.createImmersiveHost ?? this.host.createImmersiveHost;

    if (createImmersive && this.loadingBodyKey !== key) {
      if (this.activeImmersive && this.activeImmersiveSessionKey === sessionKey && this.activeImmersiveToken === token) {
        // Reuse live ImmersiveReader instance & DOM untouched (YouTube iframe, drafts & in-flight chat stay alive!)
        this.activeImmersive.updateItem(selected);
        return;
      }

      this.teardownActiveImmersive(true);
      const bodyText = this.selectedBodyCache.get(sessionKey) ?? '';
      const baseImmersiveHost = createImmersive({
        onNavigate: delta => {
          const idx = this.visibleListItems.findIndex(i => itemKey(i) === this.selectedKey);
          if (idx < 0) return;
          const next = this.visibleListItems[idx + delta];
          if (next) this.selectItem(next, listSession);
        },
        onClose: () => {
          this.readerFullscreen = false;
          this.shellEl?.classList.remove('is-reader-fullscreen');
          this.selectItem(null);
        },
        onFullscreenChange: fs => {
          this.readerFullscreen = fs;
          layout.classList.toggle('is-reader-fullscreen', fs);
          this.shellEl?.classList.toggle('is-reader-fullscreen', fs);
        },
        onTrash: async item => {
          // Write already committed to the reader's captured targetLibrary by v2-host;
          // this callback only runs when that library is still active.
          this.selectedKey = null;
          this.selectedLibrarySession = null;
          this.readerFullscreen = false;
          this.shellEl?.classList.remove('is-reader-fullscreen');
          this.statusText = this.t(`已移入回收站：${item.title}`, `Moved to trash: ${item.title}`);
          this.statusError = false;
          await this.refresh();
        },
        onProgressUpdated: async (item, progress, position) => {
          // Write already committed to the reader's captured targetLibrary by v2-host;
          // this callback only runs when that library is still active.
          this.items = this.items.map(i => (i.id === item.id && i.version === item.version ? { ...i, progress, position } : i));
        },
        onBackgroundError: msg => {
          if (this.disposed || this.currentLibraryToken() !== session.token) return;
          this.setStatus(msg, true);
        },
      });
      const upgradeFt = session.upgradeFullText ?? this.host.upgradeFullText;
      const immersiveHost: ImmersiveReaderHost = Object.assign(Object.create(baseImmersiveHost), {
        nativeActions: baseImmersiveHost.nativeActions ?? this.host.nativeActions,
        upgradeFullText: baseImmersiveHost.upgradeFullText
          ?? (upgradeFt ? ((it: ImmersiveReaderItem) => upgradeFt(it.id, it.version)) : undefined),
        onFullTextUpdated: async (updated: ImmersiveReaderItem) => {
          if (this.disposed || this.currentLibraryToken() !== session.token) return;
          const updatedSummary: WorkbenchV2Summary = { ...selected, ...updated };
          this.selectedBodyCache.delete(`${session.sessionNamespace}:${itemKey(updatedSummary)}`);
          await this.refresh();
          const refreshed = this.items.find(i => i.id === updatedSummary.id && i.version === updatedSummary.version) ?? updatedSummary;
          this.selectItem(refreshed, session);
        },
      });
      const savedSession = this.readerSessions.get(sessionKey);
      this.activeImmersiveSessionKey = sessionKey;
      this.activeImmersiveToken = token;
      this.activeImmersive = new ImmersiveReader(pane, selected, bodyText, immersiveHost, savedSession);
      if (this.readerFullscreen) this.activeImmersive.toggleFullscreen(true);
    } else {
      this.teardownActiveImmersive(true);
      this.renderReaderPaneInto(pane, selected, session);
    }
  }

  private renderReaderPaneInto(pane: HTMLElement, item: WorkbenchV2Summary, session: CapturedLibrarySession) {
    pane.replaceChildren();
    const key = itemKey(item);

    // Top bar
    const topBar = el('div', 'gl-reader-topbar');
    const closeBtn = el('button', 'gl-text-button', this.t('← 收起', '← Close'));
    closeBtn.type = 'button';
    closeBtn.addEventListener('click', () => this.selectItem(null));

    const actions = el('div', 'gl-reader-actions');
    const statuses: Array<[ReadingItem['progress'], string]> = [
      ['later', this.t('稍后读', 'Later')],
      ['done', this.t('已读', 'Done')],
    ];
    for (const [status, label] of statuses) {
      const active = item.progress === status;
      const btn = el('button', `gl-chip-btn${active ? ' is-active' : ''}`, label);
      btn.type = 'button';
      btn.addEventListener('click', () => {
        const next: ReadingItem['progress'] = active ? 'unread' : status;
        void session.updateProgress(item.id, item.version, next, item.position).then(() => {
          if (this.disposed || this.currentLibraryToken() !== session.token) return;
          void this.refresh();
        }).catch(err => {
          if (this.disposed || this.currentLibraryToken() !== session.token) return;
          this.statusText = err instanceof Error ? err.message : String(err);
          this.statusError = true;
          this.render();
        });
      });
      actions.append(btn);
    }

    if (item.url) {
      const origBtn = el('button', 'gl-button', this.t('原文 ↗', 'Original ↗'));
      origBtn.type = 'button';
      origBtn.addEventListener('click', () => this.host.openOriginal(item.url!));
      actions.append(origBtn);
    }
    if (this.host.openNoteFile) {
      const noteBtn = el('button', 'gl-button', this.t('打开笔记', 'Open Note'));
      noteBtn.type = 'button';
      noteBtn.addEventListener('click', () => void this.runAction(() => this.host.openNoteFile!(item.path)));
      actions.append(noteBtn);
    }
    if (this.host.claudianAvailable && this.host.handoffClaudian) {
      const claudianBtn = el('button', 'gl-button', this.t('问 Claudian', 'Ask Claudian'));
      claudianBtn.type = 'button';
      claudianBtn.disabled = this.busy;
      claudianBtn.addEventListener('click', () => void this.runAction(() => this.host.handoffClaudian!(item)));
      actions.append(claudianBtn);
    }
    const trashBtn = el('button', 'gl-text-button', this.t('删除', 'Trash'));
    trashBtn.type = 'button';
    trashBtn.addEventListener('click', () => {
      void session.trashItems([item.id]).then(() => {
        if (this.disposed || this.currentLibraryToken() !== session.token) return;
        this.selectedKey = null;
        this.selectedLibrarySession = null;
        this.statusText = this.t(`已移入回收站：${item.title}`, `Moved to trash: ${item.title}`);
        this.statusError = false;
        void this.refresh();
      }).catch(err => {
        if (this.disposed || this.currentLibraryToken() !== session.token) return;
        this.statusText = err instanceof Error ? err.message : String(err);
        this.statusError = true;
        this.render();
      });
    });
    actions.append(trashBtn);

    topBar.append(closeBtn, actions);
    pane.append(topBar);

    // Article header
    const head = el('header', 'gl-reader-header');
    head.append(
      el('h2', 'gl-reader-title', item.title),
      el('div', 'gl-card-meta', [
        item.source,
        formatShortTime(item.publishedAt || item.savedAt),
        item.bodyLength > 0 ? this.t(`约 ${estimateReadMinutes(item.bodyLength)} 分钟`, `${estimateReadMinutes(item.bodyLength)} min read`) : '',
      ].filter(Boolean).join(' · ')),
    );
    if (item.position) {
      head.append(el('div', 'gl-banner', this.t(`上次阅读位置：${item.position}`, `Saved position: ${item.position}`)));
    }
    pane.append(head);

    if (item.gaps.length > 0 && item.coverage === 'metadata') {
      const note = el('div', 'gl-banner', item.gaps[0]!);
      pane.append(note);
    }

    // Markdown body container
    const bodyEl = el('div', 'gl-reader-body markdown-rendered');
    if (this.loadingBodyKey === key) {
      bodyEl.append(el('p', 'gl-muted', this.t('正在加载正文…', 'Loading article body…')));
    } else {
      const bodyText = this.selectedBodyCache.get(`${session.sessionNamespace}:${key}`) ?? '';
      if (!bodyText.trim()) {
        bodyEl.append(el('p', 'gl-muted', this.t('此条目暂无离线正文，请点击右上角「原文 ↗」查看。', 'No offline body available. Open the original link above.')));
      } else {
        void this.host.renderMarkdown(bodyText, bodyEl, item.path);
      }
    }
    pane.append(bodyEl);
  }
}
