import { outputPaths } from '../core/wiki-delivery';
import { portableWikiPaths } from '../core/portable-wiki';
import { discoveryWarningText, readerLanguage, uiText } from '../ui/i18n';
import { canonicalIdentity, coverageLabels, type ReadingItem } from '../core/model';
import { estimateMinutes, type ReadingLibrary } from '../core/library';
import { makeDailyPlan, itemKey, beijingDate } from '../core/daily';
import { defaultCategories } from '../core/categories';
import { sourcePriority, updateSourceId } from '../core/updates';
import { discoveryTopics, topicName } from '../core/discovery-topics';
import { repositoryUrl, type ProjectReportRun } from '../core/project-report';
import { knowledgePending, type KnowledgeStatus } from '../core/knowledge';
import type { ExplorationRecommendation,ExplorationDay } from '../core/exploration';
import { discoveryCoverageLabel } from '../core/exploration-scoring';
import { currentCategory, type WorkbenchHost } from './workbench';
import { latestItems, knowledgeLane, publicationLabel, isVideoLink,isVideoMaterial, previewText, type KnowledgeLane } from './workbench-state';
import { updatesForDay, updatesByDay, archiveDays, publicationDay, publicationItems } from '../core/subscription-days';
import {dateCalendar,dateTitle,shiftDay,validDay,positionCalendar,type CalendarState} from './date-calendar';
import {capturePosition} from './view-position';
import type { HistoryArchive } from '../core/history';
import { WORKBENCH_NAME } from './workbench-brand';

type Page = 'updates' | 'explore' | 'history' | 'projects' | 'library' | 'knowledge' | 'sources';
type ReadingFilter = 'all' | 'unread' | 'reading' | 'later' | 'done' | 'trash';
type UpdateFilter = 'all' | 'today' | 'videos';
const libraryPageSize=25;
const pages: [Page, string, string][] = [
  ['updates', '来讯', '订阅更新按日期汇集，只看所选日期发布的内容。'],
  ['explore', '远眺', '探索推荐，看看关注范围之外还有哪些内容值得读。'],
  ['history', '拾遗', '每天精选历史未读材料，接着读完曾经收藏的内容。'],
  ['projects', '见微', '每天拆解一个近期受关注的项目，看它怎么做、生活里怎么用。'],
  ['library', '藏卷', '找到保存过的文章、视频、文字稿和文件，接着上次读。'],
  ['knowledge', '续思', '继续材料讨论，查看 Wiki 归纳与知识处理进度。'],
  ['sources', '信源', '管理订阅与分类，查看关注来源和实际采集结果。'],
];
const progressLabels = { unread: '未读', later: '稍后读', reading: '阅读中', done: '已读' };
function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text = ''): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag); node.className = cls; node.textContent = text; return node;
}
function button(text: string, action: () => void, cls = 'sw-button') {
  const node = el('button', cls, text);
  node.type = 'button';
  node.dataset.focusKey = `${cls}:${text}`;
  node.addEventListener('click', () => { if (node.closest('.sw-root')) action(); });
  return node;
}
function disclosure(label: string, cls = '') {
  const node = el('details', `sw-disclosure ${cls}`); node.append(el('summary', '', label)); return node;
}
function select(label: string, entries: [string, string][], value: string) {
  const node = el('select', 'sw-input'); node.setAttribute('aria-label', label);
  for (const [key, text] of entries) { const option = el('option', '', text); option.value = key; node.append(option); }
  node.value = value; return node;
}

function readingItemSnapshot({ body: _body, ...state }: ReadingItem) {
  // The material version already identifies the body. Mutable reading state still needs comparison.
  return state;
}

function relatedRecommendations({ candidate, entry, run }: ExplorationRecommendation) {
  if (!entry.event) return [];
  return run.entries.filter(other => other.id !== entry.id && other.event === entry.event).slice(0, 3).flatMap(other => {
    const related = run.search?.candidates.find(value => value.id === other.id);
    return related && related.url !== candidate.url ? [{ url: related.url, title: related.title }] : [];
  });
}

export class Workbench {
  private page: Page = 'updates';
  private updateFilter: UpdateFilter = 'all';
  private updateDate = beijingDate();
  private followingToday = true;
  private explorationDate=beijingDate();
  private followingExploreToday=true;
  private projectDate = beijingDate();
  private followingProjectToday = true;
  private projectRun?: ProjectReportRun;
  private projectReadIssue = '';
  private updateCalendar:CalendarState={open:false,month:''};
  private explorationCalendar:CalendarState={open:false,month:''};
  private archiveQuery = '';
  private expandedSources = new Set<string>();
  private readingFilter: ReadingFilter = 'all';
  private lane: KnowledgeLane | '' = '';
  private history = false;
  private source = '';
  private category = '';
  private query = '';
  private readingOffset = 0;
  private explorationSection = '';
  private selected: string | null = null;
  private message = '';
  private messageError = false;
  private readWarning='';
  private busy = false;
  private disposed = false;
  private generation = 0;
  private refreshTask?: Promise<void>;
  private refreshRequested = false;
  private pointerHeld = false;
  private deferredRefresh = false;
  private readonly holdPointer = (event:PointerEvent) => { this.pointerHeld = true;if(!(event.target as Element)?.closest('.sw-calendar')){this.updateCalendar.open=false;this.explorationCalendar.open=false;for(const panel of this.root.querySelectorAll<HTMLElement>('.sw-calendar-panel'))panel.hidden=true;for(const trigger of this.root.querySelectorAll<HTMLElement>('.sw-calendar-trigger'))trigger.setAttribute('aria-expanded','false');} };
  private readonly releasePointer = () => { window.setTimeout(() => { this.pointerHeld = false; if(this.deferredRefresh&&!this.disposed){this.deferredRefresh=false;void this.refresh();} },0); };
  private renderedSnapshot = '';
  private renderedLibrary?: ReadingLibrary;
  private items: ReadingItem[] = [];
  private trash: { item: ReadingItem; deletedAt: string }[] = [];
  private batchMode = false;
  private batchIds = new Set<string>();
  private confirmingTrash: string[] | null = null;
  private readonly cancelDelete = (event: KeyboardEvent) => { if (event.key === 'Escape' && this.confirmingTrash) { this.confirmingTrash = null; event.preventDefault(); this.render(); } };
  private latestVersions = new Map<string, string>();
  private knowledge = new Map<string, KnowledgeStatus>();
  private exploration: ExplorationRecommendation[] = [];
  private explorationDays:ExplorationDay[]=[];
  private conflicts: string[] = [];
  private dailyPlan = makeDailyPlan([]);
  private historyArchive: HistoryArchive = { date: beijingDate(), days: [], remainingCount: 0, rotatedCount: 0 };
  private historyDate = beijingDate();
  private followingHistoryToday = true;
  private historyWarning = '';
  private drafts = new WeakMap<ReadingLibrary, Map<string, Pick<ReadingItem,'progress'|'position'>>>();
  private expanded = new Set<string>();

  constructor(private root: HTMLElement, private host: WorkbenchHost) {
    root.classList.add('sw-root');
    this.showLoading();
    root.addEventListener('pointerdown',this.holdPointer,true);
    root.addEventListener('keydown', this.cancelDelete);
    const win = root.ownerDocument?.defaultView ?? window;
    win.addEventListener('pointerup',this.releasePointer,true);win.addEventListener('pointercancel',this.releasePointer,true);
  }

  hasUnsavedProgress(library: ReadingLibrary) { return !!this.drafts.get(library)?.size; }

  private showLoading() {
    const loading = el('div', 'sw-loading');
    loading.setAttribute('role', 'status');
    loading.append(el('h2', '', uiText("正在读取已保存材料…")), el('p', 'sw-muted', uiText("原件、阅读进度和推荐记录正在加载。")));
    delete this.root.dataset.libraryRoot;
    this.root.setAttribute('aria-busy', 'true');
    this.root.replaceChildren(loading);
  }

  refresh(): Promise<void> {
    if(this.disposed)return Promise.resolve();
    if (this.renderedLibrary && this.renderedLibrary !== this.host.library) {
      this.renderedLibrary = undefined;
      this.renderedSnapshot = '';
      this.pointerHeld = false;
      this.deferredRefresh = false;
      this.historyDate = this.updateDate = this.explorationDate = beijingDate();
      this.projectDate = beijingDate(); this.followingProjectToday = true; this.projectRun = undefined; this.projectReadIssue = '';
      this.followingHistoryToday = this.followingToday = this.followingExploreToday = true;
      this.updateCalendar = { open: false, month: '' };
      this.explorationCalendar = { open: false, month: '' };
      this.selected = null;
      this.confirmingTrash = null;
      this.batchMode = false;
      this.batchIds.clear();
      this.readingOffset = 0;
      this.query = this.archiveQuery = this.category = this.source = '';
      this.expanded.clear();
      this.expandedSources.clear();
      this.message = '';
      this.messageError = false;
      this.showLoading();
    }
    this.refreshRequested=true;++this.generation;
    if(this.refreshTask)return this.refreshTask;
    this.refreshTask=(async()=>{while(this.refreshRequested&&!this.disposed){this.refreshRequested=false;await this.refreshOnce();}})().finally(()=>{this.refreshTask=undefined;});
    return this.refreshTask;
  }
  private async refreshOnce(): Promise<void> {
    if (this.disposed) return;
    const generation = this.generation, library = this.host.library;
    const historyOptions = structuredClone(this.host.historyOptions ?? {});
    if (this.followingToday) this.updateDate = beijingDate();
    if(this.followingExploreToday)this.explorationDate=beijingDate();
    if (this.followingProjectToday) this.projectDate = beijingDate();
    try {
      const items = publicationItems(await library.list(),this.host.sources);
      const trash = await library.listTrash?.() ?? [];
      const [knowledge, conflicts, plan] = await Promise.all([
        this.host.knowledgeStatuses?.(items, library) ?? Promise.resolve(new Map<string, KnowledgeStatus>()),
        library.conflicts(),
        this.host.buildDailyPlan?.(this.updates(items), library) ?? Promise.resolve(makeDailyPlan(this.updates(items))),
      ]);
      let warning = '';
      let exploration:ExplorationRecommendation[]=[],explorationDays:ExplorationDay[]=[];
      try{
        if(this.host.readExplorationArchive){const archive=await this.host.readExplorationArchive(library);exploration=archive.recommendations;explorationDays=archive.days;}
        else{exploration=await this.host.readExploration?.(library)??[];explorationDays=[...new Map(exploration.map(item=>[item.run.date,{date:item.run.date,status:item.run.status??'completed',count:exploration.filter(value=>value.run.date===item.run.date).length,warnings:item.run.search?.warnings??[]}])).values()];}
      }catch(error){const cached=this.renderedLibrary===library;warning=uiText("探索记录未读取{0}：{1}", cached?uiText("，保留上次已读取内容"):'', this.error(error));if(cached){exploration=this.exploration;explorationDays=this.explorationDays;}}
      let historyArchive: HistoryArchive = { date: beijingDate(), days: [], remainingCount: 0, rotatedCount: 0 }, historyWarning = '';
      try {
        if (warning) throw new Error(uiText("探索记录暂不可读，历史精选暂缓生成，请恢复记录后重试"));
        historyArchive = await this.host.readHistoryHighlights?.(library, exploration.filter(item => item.run.date === beijingDate()).map(item => item.candidate.url), historyOptions) ?? historyArchive;
      } catch (error) { historyWarning = this.error(error); if (this.renderedLibrary === library) historyArchive = { ...this.historyArchive, date: beijingDate() }; }
      let projectRun: ProjectReportRun | undefined, projectReadIssue = '';
      if (this.page === 'projects') {
        try { projectRun = await this.host.readProjectReport?.(library, this.projectDate); }
        catch (error) { projectReadIssue = this.error(error); }
      }
      if (this.disposed || generation !== this.generation || library !== this.host.library) return;
      this.renderedLibrary = library;
      if (this.page === 'projects') { this.projectRun = projectRun; this.projectReadIssue = projectReadIssue; }
      this.historyArchive = historyArchive; this.historyWarning = historyWarning;
      if (this.followingHistoryToday) this.historyDate = historyArchive.date;
      this.items = items; this.trash = trash; this.latestVersions = new Map(items.map(item => [item.id, item.version])); this.knowledge = knowledge; this.conflicts = conflicts; this.dailyPlan = plan; this.exploration = exploration;this.explorationDays=explorationDays;this.readWarning=warning;
      const availableIds = new Set((this.readingFilter === 'trash' ? trash.map(entry => entry.item) : items).map(item => item.id));
      for (const id of this.batchIds) if (!availableIds.has(id)) this.batchIds.delete(id);
      const snapshot = this.snapshot();
      if (snapshot !== this.renderedSnapshot) { if(this.pointerHeld)this.deferredRefresh=true;else{this.render(snapshot);} }
    } catch (error) {
      if (this.disposed || generation !== this.generation || library !== this.host.library) return;
      this.renderedLibrary = library;
      this.trash = []; this.batchIds.clear(); this.confirmingTrash = null;
      this.historyArchive = { date: beijingDate(), days: [], remainingCount: 0, rotatedCount: 0 }; this.historyWarning = '';
      this.items = []; this.knowledge.clear(); this.exploration = [];this.explorationDays=[];this.readWarning=''; this.conflicts = []; this.dailyPlan = makeDailyPlan([]);
      this.selected = null; this.message = this.error(error); this.messageError = true; this.renderedSnapshot = ''; this.render();
    }
  }
  dispose() { this.disposed = true; ++this.generation;this.root.removeEventListener('pointerdown',this.holdPointer,true);this.root.removeEventListener('keydown',this.cancelDelete);window.removeEventListener('pointerup',this.releasePointer,true);window.removeEventListener('pointercancel',this.releasePointer,true);this.root.replaceChildren(); }
  private error(error: unknown) { return error instanceof Error ? uiText(error.message) : uiText("操作失败，请检查连接或本地文件"); }
  private snapshot() {
    const picks = this.dailyPlan.picks.map(({ item, ...pick }) => ({ ...pick, item: readingItemSnapshot(item) }));
    const exploration = this.exploration.map(recommendation => {
      const { candidate, entry, run } = recommendation;
      return { candidate, entry, runId: run.id, date: run.date, path: run.path, related: relatedRecommendations(recommendation) };
    });
    return JSON.stringify({ language:readerLanguage(), root: this.host.library.root, page: this.page, update: this.updateFilter, date:this.updateDate,exploreDate:this.explorationDate, scope:this.host.collectionScope,catchupDays:this.host.catchupDays,started:this.host.collectionStartedAt, reading: this.readingFilter, lane: this.lane, history: this.history,
      items: this.items.map(readingItemSnapshot), trash: this.trash.map(({ item, deletedAt }) => ({ item: readingItemSnapshot(item), deletedAt })),
      batch: [...this.batchIds], batchMode: this.batchMode, confirmingTrash: this.confirmingTrash, knowledge: [...this.knowledge], conflicts: this.conflicts, plan: { ...this.dailyPlan, picks }, exploration, explorationDays:this.explorationDays,readWarning:this.readWarning, historyArchive:this.historyArchive,historyDate:this.historyDate,historyWarning:this.historyWarning,
      sources: this.host.sources, categories: this.host.categories, newsPreferences:this.host.updatesPreferences,message: this.message, error: this.messageError, busy: this.busy,
      claudian: this.host.claudianReason, configuration: this.host.configurationIssue, sync: this.host.syncSummary, subscriptions: this.host.subscriptionSummary,
      explore: this.host.explorationSummary, autoExplore: this.host.autoExplorationEnabled, exploreLimit: this.host.explorationLimit, exploreTopics: this.host.explorationTopics, x: this.host.xSummary, guide: this.host.guideConfigured, review: this.host.reviewActionLabel, exploreAction: this.host.explorationActionLabel,
      project: this.page === 'projects' ? [this.projectDate, this.projectRun, this.projectReadIssue, this.host.projectConfigured, this.host.projectIssue, this.host.projectPendingSave] : undefined });
  }

  private operation(label: string, work: () => Promise<unknown>, success = '', cls = 'sw-button') {
    const library = this.renderedLibrary;
    const node = button(label, () => {
      if (library === this.host.library) void this.run(work, success, label);
    }, cls);
    node.dataset.swOperation = 'true'; node.disabled = this.busy; return node;
  }
  private async run(work: () => Promise<unknown>, success = '', label = uiText("处理材料")) {
    if (this.busy || this.disposed) return;
    const focused = this.root.contains(document.activeElement) ? (document.activeElement as HTMLElement).dataset.focusKey : undefined;
    const library = this.host.library;
    this.busy = true; this.messageError = false; this.message = uiText("正在{0}…", label.replace(/[↗…]/g, '').trim());
    this.updateStatus();
    for (const node of this.root.querySelectorAll<HTMLButtonElement | HTMLInputElement>('[data-sw-operation], .sw-batch-select input, .sw-material-management button')) node.disabled = true;
    try {
      // Invoke before any await: the adapter captures the current library and connection now.
      const result = await work();
      if (library === this.host.library) this.message = result === false ? uiText("已取消") : typeof result === 'string' ? result : success || uiText("操作完成");
    } catch (error) {
      if (library === this.host.library) { this.message = this.error(error); this.messageError = true; }
    }
    finally {
      this.busy = false; this.renderedSnapshot = ''; await this.refresh();
      if (focused && library === this.host.library && document.activeElement === document.body) [...this.root.querySelectorAll<HTMLElement>('[data-focus-key]')].find(node => node.dataset.focusKey === focused)?.focus({ preventScroll: true });
    }
  }
  private updateStatus() {
    const node = this.root.querySelector<HTMLElement>('.sw-status');
    if (node) { node.textContent = this.readWarning||this.message; node.classList.toggle('is-error',!!this.readWarning||this.messageError); }
    this.root.setAttribute('aria-busy', String(this.busy));
  }
  private go(page: Page) {
    if (this.renderedLibrary !== this.host.library) return;
    this.batchIds.clear(); this.confirmingTrash = null; this.batchMode = false;
    this.page = page; this.selected = null; this.query = ''; this.category = ''; this.source = ''; this.readingOffset=0; this.expanded.clear();
    if(page==='updates'){this.updateDate=beijingDate();this.followingToday=true;this.updateFilter='all';this.expandedSources.clear();this.updateCalendar={open:false,month:beijingDate().slice(0,7)};}
    if(page==='explore'){this.explorationDate=beijingDate();this.followingExploreToday=true;this.explorationSection='';this.explorationCalendar={open:false,month:beijingDate().slice(0,7)};}
    if(page==='history'){this.historyDate=this.historyArchive.date;this.followingHistoryToday=true;}
    if (page === 'projects') { this.projectDate = beijingDate(); this.followingProjectToday = true; this.projectReadIssue = ''; }
    this.renderedSnapshot = ''; this.render(); this.root.scrollTop = 0;
    if (page === 'projects') void this.refresh();
  }
  private render(snapshot?: string) {
    if (this.disposed || this.renderedLibrary !== this.host.library) return;
    this.renderedSnapshot = snapshot ?? this.snapshot();
    const restorePosition=capturePosition(this.root);
    const detailScroll = this.root.querySelector('.sw-detail')?.scrollTop ?? 0;
    for (const node of this.root.querySelectorAll<HTMLDetailsElement>('details[data-disclosure]')) {
      if (node.open) this.expanded.add(node.dataset.disclosure!); else this.expanded.delete(node.dataset.disclosure!);
    }
    this.root.classList.add('sw-root'); this.root.setAttribute('aria-busy', String(this.busy));
    this.root.dataset.libraryRoot=this.host.library.root;
    const frame = el('div', 'sw-frame'), nav = el('nav', 'sw-nav'); nav.setAttribute('aria-label', uiText("工作台导航"));
    frame.append(nav);
    nav.append(el('div', 'sw-brand', uiText(WORKBENCH_NAME)));
    const latest = latestItems(this.items), updates = this.updates();
    const counts: Record<Exclude<Page,'projects'>, number> = { updates: new Set(updates.map(item=>updateSourceId(item,this.host.sources))).size, explore: this.exploration.filter(item=>item.run.date===this.explorationDate).length, history: this.historyItems(this.historyArchive.date).length, library: latest.length, knowledge: this.knowledge.size, sources: this.host.sources.length };
    const subnav=el('nav','sw-subnav');
    const section=this.page==='sources'?'sources':['library','knowledge'].includes(this.page)?'library':'updates';
    subnav.setAttribute('aria-label', section === 'library' ? uiText('资料库栏目') : uiText('今日栏目'));
    for(const [id,label] of [['updates','今日'],['sources','信源'],['library','资料库']] as const){
      const primary=button(uiText(label),()=>this.go(id),'sw-nav-button'+(section===id?' is-active':''));
      primary.dataset.focusKey='nav:'+id;if(section===id)primary.setAttribute('aria-current','page');nav.append(primary);
    }
    for (const [page, label, description] of pages) {
      if(section==='sources'?page!=='sources':section==='library'?!['library','knowledge'].includes(page):!['updates','explore','history','projects'].includes(page))continue;
      const node = button('', () => this.go(page), `sw-nav-button ${this.page === page ? 'is-active' : ''}`);
      node.dataset.focusKey=(page===section?'section:':'nav:')+page;
      node.title=uiText(description);
      node.append(el('span', '', uiText(label)));
      if (page !== 'projects') node.append(el('span', 'sw-count', String(counts[page])));
      if (this.page === page) node.setAttribute('aria-current', 'page'); subnav.append(node);
    }
    const bottom = el('div', 'sw-nav-bottom'); nav.append(bottom);
    const settingsButton = button(uiText("设置"), () => this.host.configure(), 'sw-nav-button sw-settings');
    settingsButton.title=uiText("连接、偏好与版本更新");
    bottom.append(settingsButton, el('small', 'sw-storage', uiText("阅读目录 · {0}", (this.host.libraryDisplayPath??this.host.library.root))));
    const main = el('main', 'sw-main'); frame.append(main);
    const [_, title, description] = pages.find(([page]) => page === this.page)!;
    const heading = el('header', 'sw-header'), titleBlock = el('div');
    titleBlock.append(el('h1', '', uiText(title)), el('p', 'sw-subtitle', uiText(description)));
    const actions = el('div', 'sw-actions'); heading.append(titleBlock, actions); main.append(heading);if(section!=='sources')main.append(subnav);
    if (this.page === 'updates') {
      if (this.host.checkUpdates) actions.append(this.operation(uiText("检查并同步"), () => this.host.checkUpdates!()));
      if(!this.host.checkUpdates)actions.append(this.operation(uiText('同步已采集材料'),()=>this.host.sync()));
      if (this.host.addSource) actions.append(button(uiText("添加来源"), () => this.host.addSource!()));
      actions.append(button(uiText('来讯设置'),()=>this.host.configure('incoming')));

    }
    if (this.page === 'sources') {
      if (this.host.checkUpdates) actions.append(this.operation(uiText("检查并同步"), () => this.host.checkUpdates!()));
      if (this.host.addSource) actions.append(button(uiText("添加来源"), () => this.host.addSource!(), 'sw-button sw-primary'));
      if (this.host.configureSubscriptions) actions.append(button(uiText("管理订阅与分类"), () => this.host.configureSubscriptions!()));
    } else if (this.page !== 'projects') {
      const menu = disclosure(uiText("添加材料"), 'sw-add-menu');
      menu.append(this.operation(uiText("添加链接"), () => this.importResult('link')), this.operation(uiText("导入文件"), () => this.importResult('file')));
      actions.append(menu);
    }
    const status = el('div', `sw-status ${this.messageError||this.readWarning ? 'is-error' : ''}`, this.readWarning||this.message);
    status.setAttribute('role', 'status'); status.setAttribute('aria-live', 'polite'); main.append(status);
    if (this.host.configurationIssue) {
      const issue = el('div', 'sw-alert'); issue.append(el('p', '', this.host.configurationIssue), button(uiText("检查连接与设置"), () => this.host.configure())); main.append(issue);
    }
    if (this.page === 'updates') {
      const sync = el('div', 'sw-sync-note'); sync.append(el('span', '', this.host.syncSummary || uiText("本地已保存材料")), el('span', '', this.host.subscriptionSummary || uiText("采集连接尚未核对")));
      main.append(sync); this.renderDates(main);
      const failed = this.host.sources.filter(source => source.enabled && source.collectionStatus === 'error');
      if (failed.length) {
        const alert = el('section', 'sw-alert'); alert.setAttribute('aria-label', uiText("订阅采集未完成"));
        const network = failed.filter(source => source.collectionIssue === 'network').length;
        alert.append(el('p', '', uiText("最近检查有 {0} 个来源尚未完成：{1}。{2}此页只显示已收录内容，缺项不表示作者未更新。", failed.length, failed.map(source => source.display_name).join('、'), network ? uiText("其中 {0} 个遇到网络问题，后台会自动重试，无需重填密钥。", network) : '')), button(uiText("查看原因和重试时间"), () => this.go('sources')));
        main.append(alert);
      }
      if (this.updateDate === beijingDate()) {
        const history = el('section', 'sw-history-entry'); history.setAttribute('aria-label', uiText("今日历史精选"));
        history.append(el('div', '', this.historyWarning ? uiText("历史精选暂不可用：{0}", this.historyWarning) : uiText("拾遗 · 今天还有 {0} 项可补读", this.historyItems(this.historyArchive.date).length)), button(uiText("查看拾遗"), () => this.go('history'))); main.append(history);
      }
      const entries:[UpdateFilter,string,number][]=[['all',uiText("当天全部"),updates.length],['videos',uiText("视频更新"),updates.filter(isVideoMaterial).length]];
      if(this.updateDate===beijingDate())entries.push(['today',uiText("今日阅读"),this.dailyPlan.picks.length]);
      main.append(this.tabs(entries, this.updateFilter, value => { this.updateFilter = value; this.selected = null; this.render(); }, uiText("更新视图")));
      if (this.updateFilter === 'today') this.renderDaily(main);
    }
    if (this.page === 'library') {
      main.append(this.tabs<ReadingFilter>([['all', uiText("全部材料"), latest.length], ['unread', uiText("未读材料"), latest.filter(i => i.progress === 'unread').length], ['reading', uiText("阅读中"), latest.filter(i => i.progress === 'reading').length], ['later', uiText("稍后再读"), latest.filter(i => i.progress === 'later').length], ['done', uiText("已读材料"), latest.filter(i => i.progress === 'done').length], ['trash', uiText("回收站"), new Set(this.trash.map(entry => entry.item.id)).size]], this.readingFilter, value => { this.readingFilter = value; this.selected = null; this.batchIds.clear(); this.confirmingTrash = null; this.readingOffset = 0; this.render(); }, uiText("阅读进度筛选")));
    }
    if (this.page === 'knowledge') {
      const entries: [KnowledgeLane | '', string, number][] = [['', uiText("全部接续"), this.knowledge.size], ['pending', uiText("待处理"), this.statusCount('pending')], ['discussion', uiText("待讨论"), this.statusCount('discussion')], ['complete', uiText("已归纳"), this.statusCount('complete')], ['issue', uiText("需检查"), this.statusCount('issue')]];
      if (this.statusCount('cancelled')) entries.push(['cancelled', uiText("已取消"), this.statusCount('cancelled')]);
      main.append(this.tabs(entries, this.lane, value => { this.lane = value; this.selected = null; this.render(); }, uiText("知识进度筛选")));
    }
    if (this.page === 'sources') this.renderSources(main);
    else if (this.page === 'explore') this.renderExploration(main);
    else if (this.page === 'projects') this.renderProject(main);
    else { if (this.page === 'history') this.renderHistory(main); this.renderReading(main); }
    this.root.replaceChildren(frame);restorePosition();
    const detail = this.root.querySelector('.sw-detail'); if (detail) detail.scrollTop = detailScroll;
    for(const panel of this.root.querySelectorAll<HTMLElement>('.sw-calendar-panel:not([hidden])'))positionCalendar(panel,this.root);
  }
  // The outer operation already holds the UI lock; invoke the import adapter here.
  private async importResult(which: 'link' | 'file') {
    const library = this.host.library, before = new Set((await library.list()).map(itemKey));
    if (this.host.library !== library) return false;
    const result = await (which === 'link' ? this.host.importUrl() : this.host.importFile());
    if (result === false) return false;
    if (this.host.library === library) {
      const saved = (await library.list()).filter(item => !before.has(itemKey(item))).at(-1);
      this.page = 'library'; this.readingFilter = 'all'; this.history = false; this.source = ''; this.category = ''; this.query = '';
      this.selected = saved ? itemKey(saved) : null;
    }
    return typeof result === 'string' ? result : which === 'link' ? uiText("链接已导入") : uiText("文件已导入");
  }
  private tabs<T extends string>(entries: [T, string, number][], current: T, choose: (value: T) => void, label: string) {
    const tabs = el('div', 'sw-tabs'); tabs.setAttribute('aria-label', label);
    for (const [value, text, count] of entries) {
      const node = button(`${text} ${count}`, () => choose(value), `sw-tab ${current === value ? 'is-active' : ''}`);
      node.setAttribute('aria-pressed', String(current === value)); tabs.append(node);
    }
    return tabs;
  }
  private statusCount(lane: KnowledgeLane) { return [...this.knowledge.values()].filter(status => knowledgeLane(status) === lane).length; }
  private details(label: string, id: string) {
    const node = disclosure(label); node.dataset.disclosure = id; node.open = this.expanded.has(id); return node;
  }
  private renderDaily(main: HTMLElement) {
    const plan = this.dailyPlan, summary = el('section', 'sw-daily-summary');
    summary.append(el('strong', '', uiText("今天选读 {0} 项 · 约 {1} 分钟", plan.picks.length, plan.totalMinutes)), el('p', 'sw-muted', uiText("阅读预算 {0} 分钟 · {1}", plan.options.budgetMinutes, plan.mode === 'rules' ? uiText("按规则选择正文") : uiText("使用已保存的 AI 评价与短导读"))));
    const actions = el('div', 'sw-actions');
    const items=this.updates(),library=this.host.library;
    if (this.host.saveDaily) actions.append(this.operation(uiText("打开今日阅读笔记"), () => this.host.saveDailyFor?this.host.saveDailyFor(items,library):this.host.saveDaily!()));
    if (this.host.reviewDaily) {
      const retry = this.host.reviewActionLabel?.startsWith('重试保存');
      const node = this.operation(this.host.reviewActionLabel ?? uiText("生成 AI 精选"), () => this.host.reviewDailyFor?this.host.reviewDailyFor(items,library):this.host.reviewDaily!());
      if (!retry && !this.host.guideConfigured) { node.disabled = true; node.title = uiText("请先配置轻处理模型"); summary.append(el('p', 'sw-muted', uiText("规则清单已可用；生成 AI 导读需要配置轻处理模型。")), button(uiText("配置导读模型"), () => this.host.configure('daily'))); }
      actions.append(node);
    }
    summary.append(actions); main.append(summary);
  }

  private categories() { return (this.host.categories ?? defaultCategories()).map(c=>({...c,name:uiText(c.name)})); }
  private historyItems(date: string): ReadingItem[] {
    const receipt = this.historyArchive.days.find(day => day.date === date), latest = new Map(this.items.map(item => [item.id, item]));
    return (receipt?.picks ?? []).flatMap(pick => {
      const item = this.items.find(item => item.id === pick.id && item.version === pick.version);
      return item && item.progress !== 'done' && latest.get(item.id)?.progress !== 'done' ? [item] : [];
    });
  }
  private renderHistory(main: HTMLElement) {
    const section = el('section', 'sw-daily-summary sw-history-summary'); section.setAttribute('aria-label', uiText("历史精选清单"));
    const day = this.historyArchive.days.find(day => day.date === this.historyDate), count = this.historyItems(this.historyDate).length;
    section.append(el('strong', '', uiText("{0} · {1} 项精选，{2} 项仍待阅读", this.historyDate, day?.picks.length ?? 0, count)), el('p', 'sw-muted', uiText("全历史未读 {0} 项，其中 {1} 项已进入过轮换。原发布日期、阅读位置和批注继续保留。", this.historyArchive.remainingCount, this.historyArchive.rotatedCount)), el('p', 'sw-muted', uiText("当天清单固定；已读或删除后不再展示，其他材料留到后续日期。未读推荐间隔至少7天，稍后读至少14天；不新增模型调用。")));
    if (this.historyWarning) section.append(el('p', 'sw-alert', uiText("历史精选未保存或读取：{0}", this.historyWarning)));
    const dates = [...new Set([this.historyArchive.date, ...this.historyArchive.days.map(day => day.date)])].sort().reverse();
    const date = select(uiText("历史精选日期"), dates.map(day => [day, `${day}${day === this.historyArchive.date ? uiText(" · 今天") : ''}`]), this.historyDate);
    date.addEventListener('change', () => { this.historyDate = date.value; this.followingHistoryToday = date.value === this.historyArchive.date; this.selected = null; this.render(); });
    const actions = el('div', 'sw-actions'); actions.append(date, this.operation(uiText("刷新历史精选"), () => this.refresh(), uiText("历史精选已刷新")), button(uiText("拾遗设置"), () => this.host.configure('history'))); section.append(actions); main.append(section);
  }
  private chooseUpdateDay(day:string,key?:string){
    if(!validDay(day)||day>beijingDate())return;this.updateDate=day;this.followingToday=day===beijingDate();this.updateCalendar.open=false;this.selected=key??null;
    if(key){const item=this.items.find(item=>itemKey(item)===key);if(item)this.expandedSources.add(`${day}:${updateSourceId(item,this.host.sources)}`);}
    this.updateFilter='all';this.query='';this.category='';this.source='';this.renderedSnapshot='';void this.refresh().then(()=>{this.root.scrollTop=0;this.root.querySelector<HTMLButtonElement>('.sw-date-pages .sw-calendar-trigger')?.focus({preventScroll:true});});
  }
  private renderDates(main:HTMLElement){
    const today=beijingDate(),days=archiveDays(this.items,this.host.sources,this.host.collectionStartedAt),updates=this.updates();
    const byDay=updatesByDay(this.items,this.host.sources,today,this.host.updatesPreferences);
    const section=el('section','sw-date-pages');section.setAttribute('aria-label',uiText("按日期查看更新"));
    const bar=el('div','sw-date-bar'),title=el('div');
    const accounts=new Set(updates.map(item=>updateSourceId(item,this.host.sources)).filter(Boolean));
    const total=this.host.sources.length,min=days.at(-1)??today;
    title.append(el('small','sw-date-year',uiText("{0} 年 · 作者发布日期", this.updateDate.slice(0,4))),el('h2','',dateTitle(this.updateDate,today)),el('p','sw-muted',uiText("已收录 {0} 项内容 · 来自 {1} / {2} 个来源", updates.length, accounts.size, total)));
    const choose=(day:string,key?:string)=>this.chooseUpdateDay(day,key);
    bar.append(title,dateCalendar({date:this.updateDate,today,min,label:uiText("更新日期"),counts:new Map(days.map(day=>[day,byDay.get(day)?.length??0])),state:this.updateCalendar,choose}));section.append(bar);
    const recent=el('div','sw-date-links');
    const previous=button(uiText("前一天"),()=>choose(shiftDay(this.updateDate,-1))),next=button(uiText("后一天"),()=>choose(shiftDay(this.updateDate,1)));previous.disabled=this.updateDate<=min;next.disabled=this.updateDate>=today;
    recent.append(previous,next);if(this.updateDate!==today)recent.append(button(uiText("回到今天"),()=>choose(today),'sw-button sw-primary'));section.append(recent);
    const checked=this.host.sources.filter(source=>source.daily?.date===this.updateDate&&source.collectionStatus==='ok').length;
    const undated=this.host.sources.reduce((n,source)=>n+(source.daily?.date===this.updateDate?source.daily.undated:0),0);
    section.append(el('p','sw-date-coverage',this.host.collectionScope==='today'?uiText("按实际发布时间收录当天内容 · {0}/{1} 个来源的当天检查已完成{2}", checked, total, undated?uiText(" · {0}条发布时间待核对，未收录", undated):''):uiText("后台采集范围尚未核对；当前页面按发布时间显示当天材料")));
    const history=this.details(uiText("检索历史更新"),'archive-search'),search=el('input','sw-search'),results=el('div','sw-archive-results');search.type='search';search.value=this.archiveQuery;search.placeholder=uiText("跨日期搜索标题、来源或正文");search.setAttribute('aria-label',uiText("检索历史更新"));
    history.append(el('p','sw-muted',uiText("检索所有日期的已保存订阅内容；点击结果打开它所在的日期页。")),search,results);
    const draw=()=>{results.replaceChildren();const query=this.archiveQuery.trim().toLocaleLowerCase();if(!query)return;const matches=[...byDay].filter(([day])=>day<=today).flatMap(([,items])=>items).filter(item=>`${item.title} ${item.source} ${item.body}`.toLocaleLowerCase().includes(query)).sort((a,b)=>Date.parse(b.publishedAt!)-Date.parse(a.publishedAt!));
      results.append(el('p','sw-muted',uiText("找到 {0} 项", matches.length)));
      for(const item of matches)results.append(button(`${publicationDay(item)} · ${item.title}`,()=>{history.open=false;choose(publicationDay(item)!,itemKey(item));},'sw-archive-result'));
    };
    search.addEventListener('input',()=>{this.archiveQuery=search.value;draw();});draw();section.append(history);
    main.append(section);
  }
  private updates(items=this.items,date=this.updateDate) { return updatesForDay(items,this.host.sources,date,this.host.updatesPreferences); }
  private baseItems() {
    if (this.page === 'history') return this.historyItems(this.historyDate);
    if (this.page === 'knowledge') return this.items.filter(item => { const status = this.knowledge.get(itemKey(item)); return status && (!this.lane || knowledgeLane(status) === this.lane); }).slice().reverse();
    if (this.page === 'updates') {
      const updates = this.updates();
      if (this.updateFilter === 'today') {const keys=new Set(updates.map(itemKey));return this.dailyPlan.picks.map(pick => pick.item).filter(item=>keys.has(itemKey(item)));}
      return this.updateFilter === 'videos' ? updates.filter(isVideoMaterial).sort((a, b) => Date.parse(b.publishedAt ?? b.capturedAt) - Date.parse(a.publishedAt ?? a.capturedAt)) : updates;
    }
    if (this.readingFilter === 'trash') return latestItems(this.trash.map(entry => entry.item)).reverse();
    const items = this.history ? this.items : latestItems(this.items);
    return items.filter(item => this.readingFilter === 'all' || item.progress === this.readingFilter).slice().reverse();
  }
  private visibleItems() {
    const query = this.query.trim().normalize('NFKC').toLocaleLowerCase();
    return this.baseItems().filter(item => {
      const category = currentCategory(item, this.host.sources, this.categories());
      const topics = this.page === 'knowledge' ? this.knowledge.get(itemKey(item))?.topics?.join(' ') ?? '' : '';
      return (!this.category || this.category === category.id) && (!this.source || updateSourceId(item, this.host.sources) === this.source) &&
        `${item.title} ${item.source} ${category.name} ${topics}`.normalize('NFKC').toLocaleLowerCase().includes(query);
    });
  }
  private assertSavedFor(ids: string[], library: ReadingLibrary) {
    if (this.items.some(item => ids.includes(item.id) && this.drafts.get(library)?.has(itemKey(item)))) throw new Error(uiText("选中的材料有未保存的阅读进度，请先保存后再管理"));
  }
  private renderMaterialManagement(main: HTMLElement, library: ReadingLibrary) {
    const bar = el('section', 'sw-material-management'); bar.setAttribute('aria-label', uiText("材料管理"));
    const inTrash = this.readingFilter === 'trash';
    if (inTrash) bar.append(el('p', 'sw-muted', uiText("回收站可恢复全部版本和阅读进度。正文、批注及原件保留在原路径，暂不释放磁盘空间；已有 RAW / Wiki 和讨论不受影响。")));
    bar.append(button(this.batchMode ? uiText("退出批量管理") : uiText("批量管理"), () => { this.batchMode = !this.batchMode; this.batchIds.clear(); this.confirmingTrash = null; this.render(); }));
    if (this.batchMode) {
      const ids = [...this.batchIds], visibleIds = [...new Set(this.visibleItems().map(item => item.id))];
      bar.append(el('span', 'sw-muted', uiText("已选择 {0} 篇", ids.length)), button(uiText("全选筛选结果（{0} 篇）", visibleIds.length), () => { this.batchIds = new Set(visibleIds); this.confirmingTrash = null; this.render(); }), button(uiText("清空选择"), () => { this.batchIds.clear(); this.confirmingTrash = null; this.render(); }));
      if (inTrash) {
        const restore = this.operation(uiText("恢复选中材料"), async () => { const count = await library.restoreItems(ids); this.batchIds.clear(); return uiText("已恢复 {0} 篇材料", count); }); restore.disabled ||= !ids.length; bar.append(restore);
      } else {
        for (const [label, progress] of [[uiText("标记已读"), 'done'], [uiText("移到稍后读"), 'later'], [uiText("标记未读"), 'unread']] as const) {
          const action = this.operation(label, async () => { this.assertSavedFor(ids, library); const count = await library.updateManyProgress(ids, progress); this.batchIds.clear(); return uiText("已更新 {0} 篇材料", count); }); action.disabled ||= !ids.length; bar.append(action);
        }
        const remove = button(uiText("删除选中材料"), () => { this.confirmingTrash = ids; this.render(); }); remove.disabled = this.busy || !ids.length; bar.append(remove);
      }
    }
    if (this.confirmingTrash?.length) {
      const ids = [...this.confirmingTrash], confirmation = el('div', 'sw-delete-confirm'); confirmation.setAttribute('role', 'group'); confirmation.setAttribute('aria-label', uiText("确认删除材料"));
      confirmation.append(el('p', '', uiText("将 {0} 篇材料及其全部历史版本移入回收站？同步不会重新加入，正文批注和原件可随时恢复。", ids.length)), this.operation(uiText("确认移入回收站"), async () => {
        this.assertSavedFor(ids, library);
        const count = await library.trashItems(ids);
        if (library === this.host.library) { this.confirmingTrash = null; this.batchIds.clear(); this.selected = null; }
        return uiText("已将 {0} 篇材料移入回收站，可在回收站恢复", count);
      }), button(uiText("取消删除"), () => { this.confirmingTrash = null; this.render(); }));
      confirmation.addEventListener('keydown', event => { if (event.key === 'Escape') { this.confirmingTrash = null; this.render(); } });
      bar.append(confirmation);
    }
    main.append(bar);
  }
  private renderReading(main: HTMLElement) {
    const categories = this.categories();
    if (!categories.some(c => c.id === this.category)) this.category = '';
    if (!this.host.sources.some(s => s.registry_id === this.source)) this.source = '';
    const filters = el('div', 'sw-filters'), search = el('input', 'sw-search');
    search.type = 'search'; search.placeholder = this.page==='knowledge'?uiText('搜索知识主题、标题或来源'):uiText("搜索标题、来源或分类"); search.setAttribute('aria-label', uiText("搜索材料")); search.value = this.query;
    const category = select(uiText("按分类筛选"), [['', uiText("全部分类")], ...categories.map(c => [c.id, c.name] as [string, string])], this.category);
    const source = select(uiText("按来源筛选"), [['', uiText("全部来源")], ...this.host.sources.filter(s => s.registry_id).map(s => [s.registry_id!, s.display_name] as [string, string])], this.source);
    filters.append(search, category, source); main.append(filters);
    if (this.page === 'library') {
      const label = el('label', 'sw-history-toggle'), checkbox = el('input'); checkbox.type = 'checkbox'; checkbox.checked = this.history;
      checkbox.addEventListener('change', () => { this.history = checkbox.checked; this.selected = null; this.render(); });
      label.append(checkbox, document.createTextNode(uiText("显示历史版本"))); main.append(label);
      this.renderMaterialManagement(main, this.host.library);
    }
    const result = el('p', 'sw-result-count'), content = el('div', 'sw-content'), list = el('section', 'sw-list'), detail = el('aside', 'sw-detail');
    detail.setAttribute('aria-label', uiText("材料详情")); content.append(list, detail); main.append(result, content);
    const library = this.host.library;
    const draw = (preservePosition=true) => {
      const restorePosition=preservePosition?capturePosition(this.root):()=>{};
      const visible = this.visibleItems();
      if (!visible.some(item => itemKey(item) === this.selected)) this.selected = null;
      const preview=this.host.updatesPreferences?.preview??1;
      const grouped=this.page==='updates'&&this.host.updatesPreferences?.order!=='newest'&&this.updateFilter!=='today'&&!this.query&&!this.source;
      const groups=new Map<string,ReadingItem[]>();if(grouped)for(const item of visible){const id=updateSourceId(item,this.host.sources)!;groups.set(id,[...(groups.get(id)??[]),item]);}
      result.textContent = grouped?uiText("显示 {0} 个来源的 {1} 项内容，每个来源先展示最多 {2} 项", groups.size, visible.length,preview):uiText("显示 {0} 项{1}", visible.length, this.page === 'library' && this.history ? uiText(" · 含历史版本") : '');
      content.classList.toggle('has-selection', !!this.selected);
      const children=document.createDocumentFragment();detail.replaceChildren(); detail.hidden = !this.selected;
      if (!visible.length){const empty=el('div');this.emptyReading(empty);children.append(empty);}
      const cardFor=(item:ReadingItem)=>this.materialCard(item, library, () => {
        this.selected = itemKey(item); this.expanded.clear(); draw();
        if ((this.root.ownerDocument?.defaultView ?? window).getComputedStyle(list).display === 'none'){const navHeight=this.root.querySelector('.sw-nav')?.getBoundingClientRect().height??0;detail.style.setProperty('--sw-detail-scroll-margin',`${navHeight+16}px`);detail.scrollIntoView({ block: 'start' });detail.querySelector<HTMLButtonElement>('.sw-detail-top button')?.focus({preventScroll:true});}
      });
      if(grouped)for(const[id,entries]of groups){const group=el('section','sw-update-group'),name=this.host.sources.find(source=>source.registry_id===id)?.display_name??entries[0]!.source;
        group.dataset.sourceId=id;const heading=el('h3','sw-update-group-title');heading.append(el('span','sw-update-source-name',name),el('span','sw-update-source-count',uiText("{0} 项更新", entries.length)));group.append(heading);const expanded=this.expandedSources.has(`${this.updateDate}:${id}`);
        for(const item of expanded?entries:entries.slice(0,preview))group.append(cardFor(item));
        if(entries.length>preview){const toggle=button(expanded?uiText("收起其他更新"):uiText("展开本日全部 {0} 项", entries.length),()=>{const key=`${this.updateDate}:${id}`;if(expanded)this.expandedSources.delete(key);else this.expandedSources.add(key);draw();},'sw-text-button sw-expand-updates');toggle.dataset.focusKey=`source:${id}:expand`;toggle.setAttribute('aria-expanded',String(expanded));group.append(toggle);}
        children.append(group);
      }else {
        const limited=this.page==='library';this.readingOffset=Math.min(this.readingOffset,Math.max(0,Math.floor((visible.length-1)/libraryPageSize)*libraryPageSize));
        const shown=limited?visible.slice(this.readingOffset,this.readingOffset+libraryPageSize):visible;
        for(const item of shown)children.append(cardFor(item));
        if(limited&&visible.length>libraryPageSize){
          const pager=el('div','sw-list-pages'),previous=button(uiText("上一页材料"),()=>{this.readingOffset-=libraryPageSize;this.selected=null;draw();}),next=button(uiText("下一页材料"),()=>{this.readingOffset+=libraryPageSize;this.selected=null;draw();});
          previous.disabled=this.readingOffset===0;next.disabled=this.readingOffset+libraryPageSize>=visible.length;
          pager.append(previous,el('span','sw-muted',`${this.readingOffset+1}–${this.readingOffset+shown.length} / ${visible.length}`),next);children.append(pager);
        }
      }
      list.replaceChildren(children);
      const selected = visible.find(item => itemKey(item) === this.selected);
      if (selected) this.renderDetail(detail, selected, library, () => { this.selected = null; draw(); });
      restorePosition();
    };
    const changed = () => { this.readingOffset = 0; this.batchIds.clear(); this.confirmingTrash = null; if (this.page === 'library' && this.batchMode) this.render(); else draw(); };
    search.addEventListener('input', () => { this.query = search.value; changed(); });
    category.addEventListener('change', () => { this.category = category.value; changed(); });
    source.addEventListener('change', () => { this.source = source.value; changed(); });
    draw(false);
  }
  private emptyReading(container: HTMLElement) {
    const filtered = !!(this.query || this.category || this.source), empty = el('div', 'sw-empty');
    if (this.page === 'history' && !filtered) {
      const picked = this.historyArchive.days.find(day => day.date === this.historyDate)?.picks.length;
      empty.append(el('h2', '', this.historyWarning ? uiText("暂时无法准备历史精选") : picked ? uiText("这份清单暂时没有待阅读材料") : uiText("今天先轻松一点")), el('p', '', this.historyWarning || (picked ? uiText("本日材料已读完或移入回收站，下一天会继续轮换。") : uiText("没有符合条件的历史材料，或候选仍在推荐间隔内；后续会继续检查。")))); container.append(empty); return;
    }
    if(this.page==='updates'&&!filtered&&this.updateFilter!=='today'){
      empty.append(el('h2','',this.updateDate===beijingDate()?uiText("今天暂时没有新内容"):uiText("{0} 没有已保存更新", this.updateDate)),el('p','',this.updateFilter==='videos'?uiText("这个日期暂时没有视频更新。"):uiText("当天发布的订阅内容会显示在这里。采集失败或尚未完成检查时，请查看来源状态。")));
      empty.append(button(uiText("查看来源状态"),()=>this.go('sources')),button(uiText("查看已有材料"),()=>this.go('library')));container.append(empty);return;
    }
    const title = filtered ? uiText("没有找到匹配的材料") : this.page === 'knowledge' ? uiText("这里还没有接续任务") : this.page === 'library' && this.readingFilter !== 'all' ? uiText("这个阅读列表暂时是空的") : this.page === 'updates' && this.updateFilter === 'today' ? uiText("暂时没有合适的选读正文") : uiText("从一篇想读的内容开始");
    empty.append(el('h2', '', title), el('p', '', filtered ? uiText("可以缩短关键词，或清除分类与来源条件。") : this.page === 'knowledge' ? uiText("在材料详情中选择“交给 Claudian 处理”，之后回到这里继续讨论。") : uiText("添加文章链接，或导入 Markdown、HTML、PDF、SRT / VTT 文件。")));
    if (filtered) empty.append(button(uiText("清除筛选"), () => { this.query = ''; this.category = ''; this.source = ''; this.render(); }));
    else if (this.page === 'knowledge') empty.append(button(uiText("去藏卷选一篇材料"), () => this.go('library'), 'sw-button sw-primary'));
    else empty.append(this.operation(uiText("添加链接"), () => this.importResult('link'), '', 'sw-button sw-primary'), this.operation(uiText("导入文件"), () => this.importResult('file')));
    container.append(empty);
  }
  private materialCard(item: ReadingItem, library: ReadingLibrary, choose: () => void) {
    const key = itemKey(item), video = isVideoLink(item), card = el('article', `sw-card ${this.selected === key ? 'is-selected' : ''}`);
    card.dataset.itemKey = key;
    if (this.page === 'library' && this.batchMode) {
      const label = el('label', 'sw-batch-select'), input = el('input'); input.type = 'checkbox'; input.checked = this.batchIds.has(item.id); input.disabled = this.busy;
      input.setAttribute('aria-label', uiText("选择材料：{0}", item.title));
      input.addEventListener('change', () => { if (input.checked) this.batchIds.add(item.id); else this.batchIds.delete(item.id); this.confirmingTrash = null; this.render(); });
      label.append(input, document.createTextNode(uiText("选择"))); card.append(label);
    }
    const meta = el('div', 'sw-card-meta');const group=currentCategory(item,this.host.sources,this.categories()).name;
    meta.append(el('span','sw-topic',`${updateSourceId(item,this.host.sources)?uiText("来源分组"):uiText("分类")} · ${group}`), el('span', '', uiText(publicationLabel(item))));
    if (this.page === 'updates' && this.updateFilter === 'all') { const priority = sourcePriority(updateSourceId(item,this.host.sources),this.host.sources); if (priority) meta.append(el('span', '', uiText("优先级 {0}", priority))); }
    const title = button(item.title, choose, 'sw-card-title'); title.setAttribute('aria-label', item.title); title.setAttribute('aria-expanded', String(this.selected === key));
    card.append(meta, title);
    const pick = this.page === 'updates' && this.updateFilter === 'today' ? this.dailyPlan.picks.find(p => itemKey(p.item) === key) : undefined;
    if (pick) card.append(el('p', 'sw-pick-reason', uiText("选读理由 · {0}", pick.reason)));
    if (this.page === 'history') {
      const reference = this.historyArchive.days.find(day => day.date === this.historyDate)?.picks.find(pick => pick.id === item.id);
      if (reference) card.append(el('p', 'sw-pick-reason', uiText("精选理由 · {0}", uiText(reference.reason))));
    }
    const guide = pick?.review?.guide ?? item.guide;
    const excerpt = previewText(guide || item.body);
    card.append(el('p', 'sw-excerpt', excerpt || (video ? uiText("可以打开原视频观看，或留到稍后再看。") : uiText("正文尚未取得，可以打开原链接。"))));
    if (pick?.review) card.append(el('p', 'sw-guide-scope', uiText("AI 导读 · {0} · 前 {1}/{2} 字符", pick.model, pick.review.sampledChars, pick.review.totalChars)));
    else if (item.guideKind === 'ai' && guide) card.append(el('small', 'sw-guide-scope', uiText("AI 短导读")));
    const status = this.knowledge.get(key);
    if (status) card.append(el('p', `sw-knowledge-label ${knowledgeLane(status) === 'issue' ? 'is-error' : ''}`, uiText(status.label)));
    if (this.page === 'knowledge' && status?.topics?.length) card.append(el('small','sw-muted',status.topics.join(' · ')));
    const footer = el('div', 'sw-card-footer'); footer.append(el('span', '', item.url ? item.source : uiText(item.source)), el('span', 'sw-chip', video ? uiText("视频 · 未取得文字稿") : isVideoMaterial(item)?uiText("视频 · 已有文字稿"):uiText(coverageLabels[item.coverage])), el('span', '', uiText(progressLabels[item.progress])));
    if (!video && item.coverage !== 'metadata') footer.append(el('span', '', uiText("正文约 {0} 分钟", estimateMinutes(item.body))));
    if (this.latestVersions.get(item.id) !== item.version) footer.append(el('span', 'sw-chip', uiText("历史版本")));
    card.append(footer);
    const actions = el('div', 'sw-card-actions');
    if (this.page === 'history') actions.append(this.operation(uiText("标记已读"), async () => { this.assertSavedFor([item.id], library); await library.updateManyProgress([item.id], 'done'); }, uiText("已标记已读"), 'sw-text-button'));
    if (this.page === 'knowledge' && status?.receipt?.conversationId && !status.issue && this.host.handoffKnowledge) {
      const node = this.operation(uiText("继续讨论"), () => this.host.handoffKnowledge!(item, library), '', 'sw-text-button'); node.disabled ||= !!this.host.claudianReason; actions.append(node);
      if (this.host.claudianReason) node.title = this.host.claudianReason;
    } else if (video && item.url) actions.append(button(uiText("观看视频 ↗"), () => this.host.openOriginal(item.url!), 'sw-text-button'));
    else actions.append(this.operation(item.coverage === 'metadata' ? uiText("打开链接笔记") : uiText("阅读正文"), () => this.host.openFile(item.path), '', 'sw-text-button'));
    if(!video&&isVideoMaterial(item)&&item.url)actions.append(button(uiText("观看原视频 ↗"),()=>this.host.openOriginal(item.url!),'sw-text-button'));
    if (!(this.page === 'library' && this.readingFilter === 'trash') && (item.progress === 'unread' || item.progress === 'later')) actions.append(this.operation(item.progress === 'later' ? uiText("移回未读") : uiText("稍后读"), async () => {
      const draft = this.drafts.get(library)?.get(key);
      if (draft) throw new Error(uiText("这份材料有未保存的进度，请先在详情中保存"));
      await library.updateProgress(item.id, item.version, item.progress === 'later' ? 'unread' : 'later', item.position);
    }, uiText("阅读进度已保存"), 'sw-text-button'));
    if (this.page === 'library') actions.append(this.readingFilter === 'trash'
      ? this.operation(uiText("恢复材料"), async () => uiText("已恢复 {0} 篇材料", await library.restoreItems([item.id])), '', 'sw-text-button')
      : button(uiText("删除材料"), () => { this.confirmingTrash = [item.id]; this.render(); }, 'sw-text-button'));
    actions.append(button(this.page === 'knowledge' ? uiText("查看进度与讨论") : uiText("查看详情"), choose, 'sw-text-button')); card.append(actions);
    return card;
  }

  private renderDetail(detail: HTMLElement, item: ReadingItem, library: ReadingLibrary, close: () => void) {
    const key = itemKey(item), draftKey = `${library.root}:${key}`, video = isVideoLink(item), status = this.knowledge.get(key);
    detail.dataset.itemKey=key;
    const top = el('div', 'sw-detail-top'); top.append(el('span', 'sw-section-label', uiText("材料详情")), button(uiText("返回列表"), close, 'sw-text-button')); detail.append(top);
    detail.append(el('h2', '', item.title), el('p', 'sw-detail-source', `${item.url ? item.source : uiText(item.source)} · ${video ? uiText("视频链接") : uiText(coverageLabels[item.coverage])}`));
    if (this.page === 'library' && this.readingFilter === 'trash') {
      detail.append(el('p', 'sw-muted', uiText("已移入回收站，全部版本、正文批注和原件保留；恢复后可继续阅读。")), this.operation(uiText("恢复这篇材料"), async () => uiText("已恢复 {0} 篇材料", await library.restoreItems([item.id]))));
      return;
    }
    if (item.position) detail.append(el('p', 'sw-last-position', uiText("上次读到 · {0}", item.position)));
    if (item.url) {
      const url = item.url;
      detail.append(button(isVideoMaterial(item) ? uiText("打开原视频 ↗") : uiText("打开原文 ↗"), () => this.host.openOriginal(url), 'sw-button sw-primary sw-full'));
    } else detail.append(this.operation(uiText("打开正文笔记 ↗"), () => this.host.openFile(item.path), '', 'sw-button sw-primary sw-full'));
    const reading = el('section', 'sw-detail-section'); reading.append(el('h3', '', uiText("阅读进度")));
    let drafts = this.drafts.get(library);
    if (!drafts) { drafts = new Map(); this.drafts.set(library,drafts); }
    const draft = drafts.get(key);
    const progress = select(uiText("阅读状态"), Object.entries(progressLabels).map(([value, label]) => [value, uiText(label)]), draft?.progress ?? item.progress);
    const position = el('input', 'sw-input'); position.placeholder = uiText("读到哪个标题、段落或页码"); position.setAttribute('aria-label', uiText("阅读位置")); position.maxLength = 1000; position.value = draft?.position ?? item.position;
    const savedLabel = el('small', 'sw-draft-label', draft ? uiText("有未保存的修改") : '');
    const remember = () => { if(progress.value===item.progress&&position.value===item.position){drafts.delete(key);savedLabel.textContent=uiText("阅读进度已保存");}else{drafts.set(key, { progress: progress.value as ReadingItem['progress'], position: position.value }); savedLabel.textContent = uiText("有未保存的修改");} };
    progress.addEventListener('change', remember); position.addEventListener('input', remember);
    reading.append(progress, position, savedLabel, this.operation(uiText("保存进度"), async () => {
      const savedDraft = { progress: progress.value as ReadingItem['progress'], position: position.value };
      await library.updateProgress(item.id, item.version, savedDraft.progress, savedDraft.position);
      const current = drafts.get(key);
      if (current?.progress === savedDraft.progress && current?.position === savedDraft.position) drafts.delete(key);
    }, uiText("阅读进度已保存"), 'sw-button sw-full')); detail.append(reading);
    const knowledge = el('section', 'sw-detail-section'); knowledge.append(el('h3', '', uiText("交给 Claudian 深读")), el('p', 'sw-knowledge-label', status?.label ? uiText(status.label) : uiText("可选入知识流程，先准备讨论底稿")));
    if (status?.issue) knowledge.append(el('p', 'sw-alert', status.issue));
    if (this.host.handoffKnowledge && !video && item.coverage !== 'metadata') {
      const node = this.operation(status?.receipt?.conversationId ? uiText("继续 Claudian 讨论") : uiText("交给 Claudian 处理"), () => this.host.handoffKnowledge!(item, library), '', 'sw-button sw-full');
      node.disabled ||= !!this.host.claudianReason; knowledge.append(node);
      const complete=status?.label.startsWith('Wiki 已归纳')||status?.label==='fanOS 已晋升';
      if(!complete){const direct=this.operation(uiText("直接写入 Wiki（不讨论）"),()=>this.host.handoffKnowledge!(item,library,'direct-wiki'),'','sw-button sw-full');direct.disabled ||= !!this.host.claudianReason||!!status?.issue||!!status?.receipt?.wikiSubmittedAt;knowledge.append(direct);}
    }
    if (video && item.url && this.host.handoffVideo) {
      const node = this.operation(uiText("取得文字稿并交给 Claudian"), () => this.host.handoffVideo!(item, library), '', 'sw-button sw-full'); node.disabled ||= !!this.host.claudianReason; knowledge.append(node);
      const direct=this.operation(uiText("取得文字稿并直接写入 Wiki"),()=>this.host.handoffVideo!(item,library,'direct-wiki'),'','sw-button sw-full');direct.disabled ||= !!this.host.claudianReason;knowledge.append(direct);
      knowledge.append(el('p', 'sw-muted', uiText("需要公开字幕；平台受限时，可以用“添加材料”导入自己的 SRT / VTT 文件。")));
    }
    if (this.host.claudianReason) knowledge.append(el('p', 'sw-gap', this.host.claudianReason));
    if (status?.receipt && knowledgePending(status.receipt) && this.host.cancelKnowledge) knowledge.append(this.operation(uiText("取消待处理"), () => this.host.cancelKnowledge!(item, library), '', 'sw-button sw-full'));
    if (item.kind === 'pdf' && this.host.attachPdfText) knowledge.append(this.operation(uiText("补充 PDF 的 Markdown 转换稿"), () => this.host.attachPdfText!(item, library), '', 'sw-button sw-full'));
    knowledge.append(el('p', 'sw-muted', uiText("可先讨论后归纳，或直接根据原文客观整理并写入 Wiki。直接写入无需讨论，也不会加入你的个人观点。"))); detail.append(knowledge);
    const pair=status?.receipt?.wikiLocation?portableWikiPaths(status.receipt):status?.receipt?.delivery?outputPaths(status.receipt):undefined;
    const outputs = (status?.outputs ?? []).filter(path => path===pair?.agent || path===pair?.reader || /^08_LLM Wiki\/wiki\//.test(path) || path.startsWith('01_帆OS/'));
    if (outputs.length && this.host.openKnowledgeFile) {
      const section = el('section', 'sw-detail-section'); section.append(el('h3', '', uiText("已保存的知识")));
      if(pair)for(const [file,label] of [[pair.reader,'读者稿'],[pair.agent,'Agent 来源档案']] as const){if(outputs.includes(file))section.append(this.operation(uiText(label),()=>this.host.openKnowledgeFile!(file,status?.receipt??undefined),'','sw-button sw-full'));}
      for (const path of outputs.filter(p=>p!==pair?.reader&&p!==pair?.agent)) section.append(this.operation(`${path.startsWith('01_帆OS/') ? uiText("查看晋升结果") : uiText("阅读 Wiki")} · ${path.split('/').at(-1)!.replace(/\.md$/i, '')}`, () => this.host.openKnowledgeFile!(path), '', 'sw-button sw-full'));
      detail.append(section);
    }
    const provenance = this.details(uiText("原文、原件与覆盖说明"), `source:${draftKey}`);
    if (item.url) provenance.append(this.operation(video ? uiText("打开链接笔记 ↗") : uiText("打开正文笔记 ↗"), () => this.host.openFile(item.path), '', 'sw-button sw-full'));
    if (item.originalPath) provenance.append(this.operation(uiText("打开来源原件"), () => this.host.openFile(item.originalPath!), '', 'sw-button sw-full'));
    if (video && item.url && this.host.collectTranscript) provenance.append(this.operation(uiText("取得视频文字稿"), () => this.host.collectTranscript!(item.url!, item.topic, library), '', 'sw-button sw-full'));
    const review = this.dailyPlan.picks.find(p => itemKey(p.item) === key)?.review;
    if (review) provenance.append(el('p', '', uiText("导读依据 · {0}", review.quote)));
    for (const gap of item.gaps) provenance.append(el('p', 'sw-gap', uiText(gap)));
    provenance.append(el('small', 'sw-muted', uiText("本地收录于 {0}", new Date(item.capturedAt).toLocaleString(readerLanguage(), { timeZone: 'Asia/Shanghai' })))); detail.append(provenance);
    for (const conflict of this.conflicts.filter(c => c.includes(item.path))) detail.append(el('p', 'sw-alert', conflict));
    const recovery = this.details(uiText("接续记录与恢复"), `recovery:${draftKey}`);
    if (status?.receipt) recovery.append(this.operation(uiText("打开接续笔记"), () => this.host.openFile(status.receipt!.taskPath), '', 'sw-button sw-full'));
    if ((status?.runId||status?.receipt?.wikiLocation&&status.receipt.submittedAt) && !status.issue && this.host.recoverKnowledge) {
      recovery.append(el('p', 'sw-muted', uiText("原会话丢失或无法继续时，从已核对的回执恢复。")));
      const node = this.operation(uiText("原会话无法继续：从回执恢复"), () => this.host.recoverKnowledge!(item, library), '', 'sw-button sw-full'); node.disabled ||= !!this.host.claudianReason; recovery.append(node);
    }
    if (this.host.openKnowledgeFile) for (const path of (status?.outputs ?? []).filter(p => /^08_LLM Wiki\/sources\//.test(p) || /^08_LLM Wiki\/logs\/(receipts\/|讨论)/.test(p))) {
      recovery.append(this.operation(path.startsWith('08_LLM Wiki/sources/') ? uiText("查看来源与覆盖") : uiText("打开讨论记录"), () => this.host.openKnowledgeFile!(path), '', 'sw-button sw-full'));
    }
    if (!video && item.coverage !== 'metadata') recovery.append(this.operation(uiText("准备 RAW 交接材料"), async () => {
      const path = await library.prepareRaw(item); if (this.host.library === library) await this.host.openFile(path); return uiText("交接材料已准备于 {0}，尚未登记 RAW", library.root);
    }, '', 'sw-button sw-full'));
    if (recovery.children.length > 1) detail.append(recovery);
  }

  private renderSources(main: HTMLElement) {
    const summary = el('section', 'sw-daily-summary'); summary.append(el('strong', '', this.host.subscriptionSummary || uiText("尚未连接采集状态")), el('p', 'sw-muted', uiText("订阅开关点击即保存。关闭后停止抓取，已收录材料和阅读进度保留；以后可以重新开启。检查间隔和分类可在“管理订阅与分类”中调整。")));
    if (this.host.collectionStatusUrl) summary.append(button(uiText("查看公众号采集状态 ↗"), () => this.host.openOriginal(this.host.collectionStatusUrl!)));
    main.append(summary);
    main.append(el('p','sw-muted',uiText("这里是来源分组，用于管理账号；同一来源的每篇文章可以讨论不同主题。")));
    if(this.host.collectionScope==='today')main.append(el('p','sw-muted',this.host.catchupDays ? uiText("收录北京时间当天更新，并补收前 {0} 天仍在订阅里的遗漏文章；补收内容按原发布日期归档。", this.host.catchupDays) : uiText("固定订阅只收录北京时间当天发布的内容；旧内容按日期保存在历史页，也可跨日期检索。")));
    for (const category of this.categories()) {
      const sources = this.host.sources.filter(source => (source.categoryId ?? 'headlines') === category.id);
      if (!sources.length) continue;
      const section = el('section', 'sw-source-group'); section.append(el('h2', '', `${category.name} · ${sources.length}`));
      for (const source of sources) {
        const row = el('div', 'sw-source-row'), text = el('div'), controls = el('div', 'sw-source-actions');
        row.dataset.sourceId = source.registry_id;
        text.append(el('strong', '', source.display_name), el('p', 'sw-muted', `${({ wechat: uiText("微信公众号"), youtube: 'YouTube', bilibili: uiText("B站"), rss: 'RSS / Atom' } as Record<string, string>)[source.platform ?? ''] ?? uiText("来源")} · ${source.subscriptionStatus ?? uiText("采集状态尚未连接")}`));
        const receipt=source.collectionReceipt;
        if(receipt){const stamp=(at:string|null)=>at?new Date(at).toLocaleString(readerLanguage()):'—';
          text.append(el('p','sw-check-receipt',uiText('本轮 {0} · 新收 {1} · 待处理 {2} · 最近检查 {3} · 最近成功 {4} · 下次检查 {5}',uiText(({ok:'成功',error:'失败',waiting:'等待检查',running:'正在采集',paused:'已暂停','not-configured':'未配置更新链接'})[receipt.status]),receipt.imported,receipt.pending,stamp(receipt.lastAttempt),stamp(receipt.lastSuccess),stamp(receipt.nextDue))));}
        if (source.lastFailure || source.recentChecks?.length) {
          const history = disclosure(uiText("最近检查记录"), 'sw-collection-history');
          if (source.lastFailure) history.append(el('p', 'sw-muted', uiText("最近失败 · {0} · {1}", new Date(source.lastFailure.checkedAt).toLocaleString(readerLanguage(), { timeZone: 'Asia/Shanghai' }), source.lastFailure.message)));
          for (const check of [...(source.recentChecks ?? [])].reverse()) history.append(el('p', 'sw-muted', `${new Date(check.checkedAt).toLocaleString(readerLanguage(), { timeZone: 'Asia/Shanghai' })} · ${check.status === 'ok' ? uiText("检查成功") : check.status === 'waiting' ? uiText("分批继续采集") : uiText("检查失败")}${check.message ? ` · ${check.message}` : ''}`));
          text.append(history);
        }
        if (this.host.setSubscriptionEnabled && source.registry_id && source.enabled !== undefined) {
          const enabled = source.enabled, id = source.registry_id;
          const toggle = this.operation(enabled ? uiText("订阅中") : uiText("已关闭"), () => this.host.setSubscriptionEnabled!(id, !enabled), '', `sw-button sw-subscription-toggle ${enabled ? 'is-enabled' : ''}`);
          toggle.dataset.focusKey = `subscription:${id}`;
          toggle.setAttribute('role', 'switch'); toggle.setAttribute('aria-checked', String(enabled)); toggle.setAttribute('aria-label', uiText("{0}订阅开关", source.display_name));
          toggle.title = enabled ? uiText("点击关闭订阅，停止抓取") : uiText("点击重新开启订阅"); controls.append(toggle);
        }
        controls.append(button(uiText("看已收录更新"), () => { this.go('updates');const id=source.registry_id??'',day=archiveDays(this.items,this.host.sources,this.host.collectionStartedAt).find(day=>this.updates(this.items,day).some(item=>updateSourceId(item,this.host.sources)===id))??beijingDate();this.updateDate=day;this.followingToday=day===beijingDate();this.source=id;this.updateFilter='all';this.renderedSnapshot='';void this.refresh();})); row.append(text, controls); section.append(row);
      }
      main.append(section);
    }
    if (!this.host.sources.length) main.append(el('p', 'sw-empty', uiText("还没有关注来源。添加公众号或其他 RSS/Atom、YouTube 频道主页或 B站 UP 主页即可开始。")));
  }

  private renderProject(main: HTMLElement) {
    const today = beijingDate();
    const isToday = this.projectDate === today;
    const dateBar = el('div', 'sw-project-date');
    const label = el('label', '', uiText('报告日期'));
    const input = el('input', 'sw-input');
    input.type = 'date'; input.max = today; input.value = this.projectDate;
    input.dataset.focusKey = 'project:date';
    input.addEventListener('change', () => {
      if (!validDay(input.value) || input.value > today) { input.value = this.projectDate; return; }
      this.projectDate = input.value;
      this.followingProjectToday = this.projectDate === today;
      this.projectReadIssue = '';
      this.render();
      void this.refresh();
    });
    label.append(input); dateBar.append(label);
    if (!isToday) dateBar.append(button(uiText('回到今天'), () => this.go('projects')));
    dateBar.append(button(uiText('见微设置'), () => this.host.configure('projects')));
    main.append(dateBar);
    const run = this.projectRun?.date === this.projectDate ? this.projectRun : undefined;
    const report = run?.report;
    if (report) {
      const evidence = report.evidence, article = el('article', 'sw-exploration-card sw-project-report');
      const number = new Intl.NumberFormat(readerLanguage());
      const dates = new Intl.DateTimeFormat(readerLanguage(), { dateStyle: 'medium', timeZone: 'Asia/Shanghai' });
      const actions = el('div', 'sw-card-actions');
      actions.append(button(uiText('打开项目 ↗'), () => this.host.openOriginal(repositoryUrl(evidence.repository)), 'sw-button sw-primary'));
      if (evidence.x) actions.append(button(uiText('查看 X 上的讨论 ↗'), () => this.host.openOriginal(evidence.x!.post)));
      article.append(el('h2', '', evidence.repository), el('p', 'sw-project-intro', report.explanation), actions);
      const sections: [string, string][] = [
        ['它怎么做', report.howItWorks], ['生活中怎么用', report.dailyUse], ['做项目可以学什么', report.projectLesson], ['试用前要知道', report.caveat],
      ];
      for (const [heading, body] of sections) {
        const section = el('section', 'sw-project-section');
        section.append(el('h3', '', uiText(heading)), el('p', '', body));
        article.append(section);
      }
      const evidenceDetails = this.details(uiText('原文依据与近期关注'), 'project-evidence:' + this.projectDate);
      evidenceDetails.append(el('p', 'sw-muted', uiText('GitHub 累计 {0} 星标 · {1} 观测 · {2} 创建', number.format(evidence.stars), dates.format(new Date(evidence.observedAt)), dates.format(new Date(evidence.createdAt)))));
      if (evidence.x) evidenceDetails.append(el('p', 'sw-muted', uiText('X 单帖 · {0} 赞 · {1} 转发 · {2} 观测', number.format(evidence.x.likes), number.format(evidence.x.reposts), dates.format(new Date(evidence.x.observedAt)))));
      evidenceDetails.append(el('blockquote', '', report.quote));
      article.append(evidenceDetails);
      main.append(article);
      return;
    }
    const status = el('section', 'sw-daily-summary');
    const issue = this.projectReadIssue || run?.error || (isToday ? this.host.projectIssue : '');
    status.append(el('strong', '', run?.status === 'started' ? uiText('项目报告请求结果尚未确认。') : uiText('这一天没有已保存的项目报告。')));
    if (issue) status.append(el('p', 'sw-gap', issue));
    if (isToday && this.host.generateProject && !this.projectReadIssue && run?.status !== 'failed') {
      if (this.host.projectConfigured || this.host.projectPendingSave || run) {
        const text = this.host.projectPendingSave ? uiText('重试保存报告') : run ? uiText('检查已保存结果') : uiText('生成今日拆解');
        status.append(this.operation(text, () => this.host.generateProject!(), '', 'sw-button sw-primary'));
      } else {
        status.append(el('p', 'sw-muted', uiText('生成项目报告需连接材料服务和模型。')),
          button(uiText('检查连接与设置'), () => this.host.configure('connection')));
      }
    }
    main.append(status);
  }

  private renderExploration(main: HTMLElement) {
    const today=beijingDate(),dated=this.exploration.filter(item=>item.run.date===this.explorationDate),day=this.explorationDays.find(day=>day.date===this.explorationDate);
    const dates=[...new Set([today,...this.explorationDays.map(day=>day.date),...this.exploration.map(item=>item.run.date)])].filter(validDay).filter(date=>date<=today).sort().reverse(),min=dates.at(-1)??today;
    const choose=(date:string)=>{if(!validDay(date)||date<min||date>today)return;this.explorationDate=date;this.followingExploreToday=date===today;this.explorationCalendar.open=false;this.explorationSection='';this.renderedSnapshot='';this.render();this.root.scrollTop=0;this.root.querySelector<HTMLButtonElement>('.sw-date-pages .sw-calendar-trigger')?.focus({preventScroll:true});};
    const datesPanel=el('section','sw-date-pages');datesPanel.setAttribute('aria-label',uiText("按日期查看推荐"));const bar=el('div','sw-date-bar'),title=el('div');title.append(el('small','sw-date-year',uiText("{0} 年 · 推荐生成日期", this.explorationDate.slice(0,4))),el('h2','',dateTitle(this.explorationDate,today)),el('p','sw-muted',uiText("{0} 项已保存推荐 · 原内容发布日期在卡片内单独标明", dated.length)));
    bar.append(title,dateCalendar({date:this.explorationDate,today,min,label:uiText("推荐日期"),state:this.explorationCalendar,counts:new Map(dates.map(date=>[date,this.exploration.filter(item=>item.run.date===date).length])),choose}));datesPanel.append(bar);
    const dateActions=el('div','sw-date-links'),previous=button(uiText("前一天"),()=>choose(shiftDay(this.explorationDate,-1))),next=button(uiText("后一天"),()=>choose(shiftDay(this.explorationDate,1)));previous.disabled=this.explorationDate<=min;next.disabled=this.explorationDate>=today;dateActions.append(previous,next);if(this.explorationDate!==today)dateActions.append(button(uiText("回到今天"),()=>choose(today),'sw-button sw-primary'));datesPanel.append(dateActions);main.append(datesPanel);
    const summary = el('section', 'sw-daily-summary');
    const needsPublic = !!(day && !day.legacyX && (!day.target || (day.savedCount??0)<day.target) && day.status!=='started');
    const stateLabel = this.readWarning ? uiText("暂时无法核对推荐记录") : day?.target && day.summary ? day.summary
      : day?.legacyX ? uiText('旧版 X 精选 · {0} 条', dated.length)
      : day?.status==='failed'?uiText("这一天的探索未完成"):day?.status==='started'?uiText("这一天已有探索请求，结果尚未确认"):day?.status==='completed'?uiText("这一天的探索已完成 · {0} 项推荐", dated.length):uiText("这一天尚未生成推荐");
    summary.append(el('strong', '', stateLabel));
    if (this.explorationDate === today && !day?.target) summary.append(el('p', 'sw-muted', uiText('今天的远眺目标为 {0} 条，取材于公开网站。', this.host.explorationLimit ?? 12)));
    if (day?.summary && day.summary !== stateLabel) summary.append(el('p', 'sw-muted', day.summary));
    if (this.host.autoExplorationEnabled === false) {
      summary.append(el('p', 'sw-gap', uiText("每日自动推荐尚未开启；同步订阅不会自动生成探索推荐。")));
      if (this.host.enableDailyRecommendations) summary.append(this.operation(uiText('开启每日推荐'), () => this.host.enableDailyRecommendations!()));
    } else if (this.host.autoExplorationEnabled) summary.append(el('p', 'sw-muted', uiText("每日自动推荐已开启 · Obsidian 运行时检查，恢复后补查当天")));
    if(day?.unranked?.length){const saved=this.details(uiText('本批已抓取的候选，模型尚未评分'), 'discovery-unranked');for(const item of day.unranked)saved.append(button(item.title,()=>this.host.openOriginal(item.url)));summary.append(saved);}
    if (day?.error) summary.append(el('p', 'sw-gap', uiText(day.error)));
    if (day?.warnings.length) {
      const warnings = this.details(uiText("本次检索的 {0} 条说明", day.warnings.length), `explore-warnings:${this.explorationDate}`);
      for (const warning of day.warnings) warnings.append(el('p', 'sw-muted', discoveryWarningText(warning)));
      summary.append(warnings);
    }
    if(this.explorationDate===today&&this.host.explorationSummary&&this.host.explorationSummary!==day?.summary)summary.append(el('p','sw-muted',this.host.explorationSummary));
    if (day?.path || day?.legacyXPath || day?.legacyRunPath || day?.supplementPaths?.length) {
      const notes = this.details(uiText('推荐笔记'), 'discovery-notes:' + this.explorationDate);
      if (day.path) notes.append(this.operation(uiText('打开这一天的推荐笔记'), () => this.host.openFile(day.path!)));
      if (day.legacyRunPath) notes.append(this.operation(uiText('打开升级前的推荐笔记'), () => this.host.openFile(day.legacyRunPath!)));
      if (day.legacyXPath) notes.append(this.operation(uiText('打开旧版 X 精选笔记'), () => this.host.openFile(day.legacyXPath!)));
      for (const [index, path] of (day.supplementPaths ?? []).entries()) notes.append(this.operation(uiText('打开补充推荐笔记 {0}', index + 1), () => this.host.openFile(path)));
      summary.append(notes);
    }
    const retry=this.host.explorationPendingSave;
    if (this.explorationDate === today && day?.status === 'failed' && day.error === '探索预览评价缺少实际内容入口' && this.host.recoverExploration) summary.append(this.operation(uiText("重新校验首次结果（不调用模型）"), () => this.host.recoverExploration!()));
    if (this.host.exploreNow && this.explorationDate === today && (!day || day.legacyX || day.status === 'started' || retry || needsPublic)) {
      const text = retry ? this.host.explorationActionLabel ?? uiText('重试保存探索结果') : needsPublic ? uiText('补齐今日推荐') : day?.status === 'started' && !day.legacyX ? uiText('检查已保存结果') : uiText('发现新内容');
      summary.append(this.operation(text, () => this.host.exploreNow!(), '', 'sw-button sw-primary'));
    }
    summary.append(button(uiText("调整兴趣与发现设置"), () => this.host.configure('exploration')));
    if (this.host.xSummary) summary.append(el('p', 'sw-x-budget', this.host.xSummary)); main.append(summary);
    const configured = this.host.explorationTopics ?? discoveryTopics.map(topic => topic.id), shown = discoveryTopics.filter(topic => configured.includes(topic.id) || dated.some(item => item.entry.section === topic.id));
    if (this.explorationSection && this.explorationSection !== 'legacy' && !shown.some(t => t.id === this.explorationSection)) this.explorationSection = '';
    const entries: [string, string, number][] = [['', uiText("全部"), dated.length], ...shown.map(t => [t.id, uiText(t.name), dated.filter(i => i.entry.section === t.id).length] as [string, string, number])];
    if (dated.some(i => !i.entry.section)) entries.push(['legacy', uiText("历史未归类"), dated.filter(i => !i.entry.section).length]);
    main.append(this.tabs(entries, this.explorationSection, value => { this.explorationSection = value; this.render(); }, uiText("发现板块筛选")));
    const list = el('section', 'sw-exploration-list'); main.append(list);
    const visible = dated.filter(i => !this.explorationSection || (this.explorationSection === 'legacy' ? !i.entry.section : i.entry.section === this.explorationSection));
    if (!visible.length) { const empty = el('div', 'sw-empty'); empty.append(el('h2', '',this.readWarning?uiText("暂时无法读取推荐记录"):this.explorationSection?uiText("这个板块没有已保存推荐"):day?.status==='failed'?uiText("这一天的探索失败"):day?.status==='started'?uiText("探索结果尚未确认"):day?.status==='completed'?uiText("这一天没有入选推荐"):uiText("这一天尚未生成推荐")),el('p','',this.readWarning?uiText("请核对阅读目录或恢复记录，已保存文件不会被自动删除。"):this.explorationSection?uiText("可以切回全部板块查看。"):uiText("通过日历查看其他日期，或回到今天发现新内容。")));if(this.explorationSection)empty.append(button(uiText("查看全部板块"),()=>{this.explorationSection='';this.render();}));list.append(empty); }
    for (const item of visible) list.append(this.explorationCard(item));
  }
  private explorationCard(item: ExplorationRecommendation) {
    const { candidate, entry, run } = item, card = el('article', 'sw-exploration-card');
    const library = this.host.library, url = canonicalIdentity(candidate.url);
    const saved = this.items.slice().reverse().find(value => canonicalIdentity(value.url ?? value.identity) === url);
    if (candidate.origin === 'subscription') card.append(el('p', 'sw-chip', uiText("来自近期未读订阅")));
    const sourceText = entry.fromSource ? ' · ' + uiText('来源摘录') : '';
    card.append(el('div', 'sw-card-meta', `${uiText(topicName(entry.section))} · ${candidate.source} · ${run.date}${sourceText}`), el('h2', '', candidate.title), el('p', 'sw-exploration-reason', entry.reason));
    const dates={published:uiText("原内容发布日期"),submitted:uiText("社区提交日期"),updated:uiText("仓库更新日期"),unknown:uiText("原内容发布日期未知")};card.append(el('p','sw-exploration-date',`${dates[candidate.dateKind]}${candidate.date?` · ${candidate.date}`:''}`));
    if (candidate.media) { const seconds = candidate.media.durationSeconds; card.append(el('p', 'sw-muted', uiText("X 视频 · {0} · 尚未取得文字稿", seconds === undefined ? uiText("时长未知") : uiText("{0} 分 {1} 秒", Math.floor(seconds / 60), seconds % 60)))); }
    const controls = el('div', 'sw-card-actions');
    controls.append(button(candidate.media ? uiText("打开X视频 ↗") : uiText("打开原链接 ↗"), () => this.host.openOriginal(candidate.url), 'sw-button sw-primary'));
    if (this.host.collectExploration) controls.append(this.operation(candidate.origin === 'subscription' ? uiText("阅读已保存正文") : candidate.url.match(/^https?:\/\/(www\.)?(x\.com|twitter\.com)\//) ? uiText("收录帖文") : uiText("收录正文"), () => this.host.collectExploration!(item)));
    if (saved) {
      controls.append(el('span', 'sw-chip', uiText(progressLabels[saved.progress])));
      if (saved.progress !== 'done') controls.append(this.operation(uiText("标记已读"), async () => {
        this.assertSavedFor([saved.id], library);
        const count = await library.updateManyProgress([saved.id], 'done');
        if (!count) throw new Error(uiText("这篇材料已移出阅读列表，请刷新后核对"));
      }, uiText("已标记已读")));
    }
    const more = this.details(uiText("推荐依据与更多操作"), `explore:${candidate.id}`);
    const dateLabels = { published: uiText("提供方所标发布日期"), submitted: uiText("社区提交时间"), updated: uiText("仓库更新时间"), unknown: uiText("日期未知") };
    if (!entry.fromSource) more.append(el('p', 'sw-muted', `${entry.assessment||run.promptVersion==='exploration-9'?uiText("推荐价值"):uiText("历史 AI 评分")} ${entry.score} · ${dateLabels[candidate.dateKind]}${candidate.date ? ` ${candidate.date}` : ''}`));
    if(entry.assessment)more.append(el('p','sw-muted',discoveryCoverageLabel(entry.assessment)));
    more.append(el('blockquote', '', candidate.evidence[entry.quoteIndex] ?? ''), el('p', 'sw-gap', uiText("证据缺口 · {0}", entry.uncertainty || uiText("仅检索摘选，尚未阅读全文"))));
    if(candidate.linkedEvidence)more.append(el('p','sw-muted',uiText("已补读外链摘选：{0}；未取得全文或视频文字稿", candidate.linkedEvidence.url)));
    if (entry.timeliness) more.append(el('p', 'sw-muted', uiText("近期关注理由 · {0}", entry.timeliness)));
    if (candidate.engagement) { const c = candidate.engagement; more.append(el('p', 'sw-muted', uiText("X 观测 · {0} 赞 · {1} 转发 · {2} 回复{3} · {4}", c.likes, c.reposts, c.replies, c.views === undefined ? '' : uiText(" · {0} 浏览", c.views), new Date(c.observedAt).toLocaleString(readerLanguage(), { timeZone: 'Asia/Shanghai' })))); }
    if (entry.role === 'original') more.append(el('p', 'sw-muted', /AI.{0,8}(克隆|翻译)|克隆声线/i.test(entry.uncertainty + ' ' + candidate.excerpt) ? uiText("加工版本线索，原始录制需核对") : uiText("原始作品线索，身份与完整性以原页为准")));
    if (this.host.handoffExploration) { const node = this.operation(uiText("交给 Claudian 处理"), () => this.host.handoffExploration!(item)); node.disabled ||= !!this.host.claudianReason; more.append(node);const direct=this.operation(uiText("直接写入 Wiki（不讨论）"),()=>this.host.handoffExploration!(item,'direct-wiki'));direct.disabled ||= !!this.host.claudianReason;more.append(direct); if (this.host.claudianReason) more.append(el('p', 'sw-gap', this.host.claudianReason)); }
    const links = new Map<string, string>();
    if (candidate.evidenceUrl && candidate.evidenceUrl !== candidate.url) links.set(candidate.evidenceUrl, uiText("打开节目介绍与讨论 ↗"));
    for (const link of candidate.contentLinks ?? []) if (link.url !== candidate.url) links.set(link.url, `${link.label} ↗`);
    for (const related of relatedRecommendations(item)) links.set(related.url, related.title);
    for (const [url, label] of links) more.append(button(label, () => this.host.openOriginal(url)));
    if (run.path) more.append(this.operation(uiText("推荐笔记"), () => this.host.openFile(run.path!)));
    if (this.host.dismissExploration) more.append(this.operation(uiText("不再推荐"), () => this.host.dismissExploration!(candidate.id), uiText("已移出推荐")));
    card.append(controls, more); return card;
  }
}
