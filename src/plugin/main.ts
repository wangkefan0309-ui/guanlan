import { configureLanguage, discoveryWarningText, readerLanguage, uiText } from '../ui/i18n';
import path from 'node:path';
import { parseXProfile, profileQuery } from '../core/x-profile';
import { asList, asText, field } from '../core/structured';
import { ItemView, Modal, Notice, Plugin, PluginSettingTab, Setting, SuggestModal, TFile, TFolder, requestUrl, normalizePath, addIcon, getLanguage } from 'obsidian';
import type { App, WorkspaceLeaf } from 'obsidian';
import { DiskArchive, contains, suggestedArchive } from './disk-archive';
import { WikiFolder, wikiTarget } from './wiki-folder';
import { copyVaultCorpus } from './corpus-copy';
import { ReadingLibrary } from '../core/library';
import { canonicalIdentity, checkReadingPath, feedSchema, materialSchema, readingRoot, topicLabels, topics, webUrl } from '../core/model';
import type { FileStore, ReadingItem, Topic } from '../core/model';
import type { ChatMessage } from '../core/daily-model';
import { apiBase, dailyOptions, parseSettings, restoreSettings, settingsDefaults, settingsError, withTimeout, type Settings } from '../core/settings';
import { beijingDate, buildReviewBatch, DailyReviewSession, itemKey, makeDailyPlan, reviewContext, type ReviewResponse } from '../core/daily';
import { AutoSync } from '../core/auto-sync';
import { Workbench, currentCategory, type WorkbenchHost, type SettingsSection } from '../ui/workbench';
import { registeredSources } from '../core/source-registry';
import { collectionStatusUrl, subscriptionUpdateSchema, subscriptionsViewSchema, type SubscriptionConfig, type SubscriptionsView } from '../core/subscriptions';
import { collectionIssueKind, redactCollectionError, subscriptionStatusText } from '../core/subscription-health';
import { checkAndSyncSubscriptions } from '../core/subscription-refresh';
import { youtubeAccessUpdateSchema, youtubeAccessViewSchema, type YoutubeAccessView } from '../core/youtube-access';
import { defaultCategories, categoriesSchema, type SourceCategory } from '../core/categories';
import { makeSourceConfig, resolvedSourceSchema, useConfiguredBilibiliFeed, type ResolvedSource } from '../core/source-management';
import { ExplorationLibrary, explorationRunSummary, searchResultSchema, type DiscoveryExclusions, type ExplorationRecommendation, type ExplorationSearchResult } from '../core/exploration';
import { ProjectReportLibrary, projectLeads } from '../core/project-report';
import { deepseekSearchRequest, parseDeepseekSearch } from '../core/deepseek-search';
import { discoveryGoals, discoveryTopics, maxDiscoveryTarget, minDiscoveryTarget } from '../core/discovery-topics';
import { mergeDailySearch } from '../core/exploration-merge';
import { socialDataStatusSchema } from '../core/socialdata-contract';
import { freeXStatusSchema } from '../core/free-x-contract';
import { KnowledgePipeline, knowledgePending, wikiPath, promotionPath, type KnowledgeMode, type KnowledgeReceipt } from '../core/knowledge';
import { portableWikiPaths } from '../core/portable-wiki';
import { maxHistoryItems } from '../core/reading-preferences';
import { sourcePriority } from '../core/updates';
import { parseSubtitles, transcriptMaterial, videoIdentity } from '../core/transcript';
import { ClaudianBridge } from './claudian';
import {storageRoot,preflightStorage} from '../core/storage';
import { updatesForDay } from '../core/subscription-days';
import { WORKBENCH_ICON_ID, WORKBENCH_ICON_SVG } from './workbench-icon';
import { WORKBENCH_NAME } from '../ui/workbench-brand';

const VIEW = 'source-workbench';
const publicReadingUpgrade = '当前材料服务没有公开站点接口，请检查连接地址或升级到 0.24.0 及以上。';
const publicReadingUnavailable = '公开网站更新暂时无法读取。';
class MaterialServiceError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}
type LibraryBinding = { key:string; files:FileStore; archive?:DiskArchive };
class VaultStore implements FileStore {
  constructor(private app: App, private root: string, private writeGuard:()=>void=()=>{},private afterWrite:()=>Promise<void>=async()=>{}) {}
  private check(path: string) { storageRoot(this.root,this.app.vault.configDir);checkReadingPath(this.root,path);if(normalizePath(path)!==path)throw new Error(uiText("存储路径未规范化，请检查目录")); }
  async read(path: string) { this.check(path); const file = this.app.vault.getAbstractFileByPath(path); if (!file) {if(await this.app.vault.adapter.exists(path))throw new Error(uiText("已有路径的大小写或缓存不一致，请等待文件列表加载后重试"));return null;} if (!(file instanceof TFile)) throw new Error(uiText("目标路径不是文件")); return this.app.vault.read(file); }
  async readBinary(path: string) { this.check(path); const file = this.app.vault.getAbstractFileByPath(path); if (!file) {if(await this.app.vault.adapter.exists(path))throw new Error(uiText("已有路径的大小写或缓存不一致，请等待文件列表加载后重试"));return null;} if (!(file instanceof TFile)) throw new Error(uiText("目标路径不是文件")); return new Uint8Array(await this.app.vault.readBinary(file)); }
  private async folders(path: string) {
    this.writeGuard();
    const parts = path.split('/'); parts.pop(); let current = '';
    // Reject a later parent collision before creating any earlier directory.
    for(let i=1;i<=parts.length;i++){const existing=this.app.vault.getAbstractFileByPath(parts.slice(0,i).join('/'));if(existing&&!(existing instanceof TFolder))throw new Error(uiText("目录被同名文件占用"));}
    for (const part of parts) { current = current ? `${current}/${part}` : part; const existing = this.app.vault.getAbstractFileByPath(current); if (!existing) { try { await this.app.vault.createFolder(current); } catch(error) { if (!(this.app.vault.getAbstractFileByPath(current) instanceof TFolder)) throw error; } } else if (!(existing instanceof TFolder)) throw new Error(uiText("目录被同名文件占用")); }
  }
  async write(path: string, contents: string, expected?: string | null) {
    this.check(path); await this.folders(path); const file = this.app.vault.getAbstractFileByPath(path);
    if (file instanceof TFile) {
      if (expected === null) throw new Error(uiText("文件已被修改，已保留原内容：{0}", path));
      await this.app.vault.process(file,current=> {this.writeGuard();if(file.path!==path)throw new Error(uiText("写入目标已移动，保留原内容"));this.check(file.path);if (expected !== undefined && current !== expected) throw new Error(uiText("文件已被修改，已保留原内容：{0}", path)); return contents; });
    } else if (!file) {
      if (typeof expected === 'string') throw new Error(uiText("文件已被移动或删除，请重试"));
      await this.app.vault.create(path,contents);
    } else throw new Error(uiText("写入目标不是文件"));
    await this.afterWrite();
  }
  async writeBinary(path: string, contents: Uint8Array) { this.check(path); await this.folders(path); if (this.app.vault.getAbstractFileByPath(path)) throw new Error(uiText("原件已被修改，已保留：{0}", path)); await this.app.vault.createBinary(path,Uint8Array.from(contents).buffer);await this.afterWrite(); }
  async remove(path:string){this.check(path);if(!path.startsWith(`${this.root}/_工作台/待提交/`)) throw new Error(uiText("只允许清理工作台导入恢复记录"));const file=this.app.vault.getAbstractFileByPath(path);if(file instanceof TFile) await this.app.vault.delete(file);}
}
export default class SourceWorkbench extends Plugin implements WorkbenchHost {
  settings: Settings = { ...settingsDefaults };
  library!: ReadingLibrary;
  sources: WorkbenchHost['sources'] = registeredSources.map(source => ({ ...source, publicationDates:source.platform==='wechat'?{}:undefined, subscriptionStatus: undefined as string | undefined }));
  categories = defaultCategories();
  subscriptionSummary = '';
  collectionScope?:SubscriptionsView['collectionScope'];
  catchupDays?: number;
  collectionStartedAt?:string;
  collectionStatusUrl?: string;
  private saving: Promise<unknown> = Promise.resolve();
  private libraries = new Map<string,ReadingLibrary>();
  private bindings = new WeakMap<ReadingLibrary,LibraryBinding>();
  private knowledgeLibraries = new WeakMap<ReadingLibrary,KnowledgePipeline>();
  private claudianBridge?: ClaudianBridge;
  private knowledgeTimer?:number;
  private drainingKnowledge=false;
  private blockedKnowledge=new Set<string>();
  configurationIssue='';
  private pausedStorageRoots=new Map<string,string>();
  private archives = new Map<string,DiskArchive>();
  private physicalVault() {
    const adapter = this.app.vault.adapter as { getBasePath?: () => string };
    if (!adapter.getBasePath) throw new Error('A local desktop vault is required for an external archive.');
    return adapter.getBasePath();
  }
  get libraryDisplayPath(){return this.settings.archiveDirectory?this.settings.archiveDirectory.split(/[\\/]/).filter(Boolean).at(-1)+' / '+this.settings.directory:this.settings.directory;}
  archiveSuggestion() { return suggestedArchive(this.physicalVault()); }
  private archiveFor(settings:Settings): DiskArchive {
    const identity = new DiskArchive(this.physicalVault(),settings.archiveDirectory,settings.directory);
    const alias = settings.relocatedArchives[identity.identity];
    const known = this.archives.get(identity.identity);
    if (known?.root === (alias ?? identity.root)) return known;
    return new DiskArchive(this.physicalVault(),settings.archiveDirectory,settings.directory,()=>this.assertWritable(alias??identity.root,true),alias);
  }
  get readingDirectories(){return [...this.libraries.keys()].filter(root=>!this.archives.has(root));}
  private async recordStorage(root:string){if(this.settings.initializedDirectories.includes(root))return;const result=this.saving.then(async()=>{const snapshot={...this.settings,initializedDirectories:[...new Set([...this.settings.initializedDirectories,root])]};await this.saveData(snapshot);this.settings=snapshot;});this.saving=result.catch(()=>{});await result;}
  private binding(library=this.library) { return this.bindings.get(library)!; }
  private migrating?: ReadingLibrary;
  private assertWritable(root=this.library?.root, external=!!this.bindings.get(this.library)?.archive){
    if(!external&&this.migrating?.root===root)throw new Error(uiText('正在复制阅读库，完成后可继续写入。'));
    if(!external&&root&&this.pausedStorageRoots.has(root))throw new Error(this.pausedStorageRoots.get(root));
    if(this.configurationIssue)throw new Error(this.configurationIssue);
  }
  private pauseStorage(path:string){for(const root of this.readingDirectories)if(path===root||root.startsWith(path+'/')){const issue=uiText("阅读目录已移动或删除，写入已暂停；请恢复原目录，或选择新的独立目录后保存");this.pausedStorageRoots.set(root,issue);if(root===this.library.root&&!this.binding().archive){this.configurationIssue=issue;this.settings={...this.settings,autoSync:false,autoExplore:false,autoDailyAi:false};this.configureAutoSync();new Notice(issue);}}}
  private knowledgeFor(library:ReadingLibrary) { let pipeline=this.knowledgeLibraries.get(library);if(!pipeline){const {archive,files}=this.binding(library);const root=library.root;
      pipeline=new KnowledgePipeline(files,root,undefined,{
        archivePath:archive ? path=>archive.location(path) : undefined,
        taskFiles:new VaultStore(this.app,root,()=>this.assertWritable(root,false)),
        taskNamespace:archive&&archive.root!==archive.identity?archive.identity.split('/')[0]:undefined,
        language:readerLanguage,
        wikiFiles:location=>this.openWikiFolder(location),
      });this.knowledgeLibraries.set(library,pipeline);}return pipeline; }
  private corpusRoots(settings:Settings) {
    const vault=this.physicalVault();
    return [...new Set([settings.archiveDirectory||path.join(vault,settings.directory),
      ...settings.initializedDirectories.map(root=>path.join(vault,root)), ...settings.knownArchiveDirectories,
      ...[...this.archives.values()].map(archive=>archive.directory)])];
  }
  private async openWikiFolder(location:string, settings=this.settings) {
    if(![settings.wikiLocation,...settings.knownWikiLocations].includes(location))throw new Error(uiText('此知识库路径尚未在设置中授权。'));
    const target=await wikiTarget(this.physicalVault(),this.app.vault.configDir,location,this.corpusRoots(settings));
    if(target.location!==location)throw new Error(uiText('知识库路径已变更，请在设置中重新确认。'));
    const folder=new WikiFolder(target,this.physicalVault(),()=>this.assertWritable());
    await folder.connect(false);
    return folder;
  }
  private get claudian(){
    return this.claudianBridge??=new ClaudianBridge(this.app,{
      load:async():Promise<unknown>=>{
        const path=`${this.app.vault.configDir}/plugins/${this.manifest.id}/claudian-compatibility.json`;
        return await this.app.vault.adapter.exists(path)?JSON.parse(await this.app.vault.adapter.read(path)):null;
      },
      save:async receipt=>{await this.app.vault.adapter.write(`${this.app.vault.configDir}/plugins/${this.manifest.id}/claudian-compatibility.json`,JSON.stringify(receipt,null,2));},
    });
  }
  get claudianReason() { return this.claudian.available(); }
  get claudianStatus() { return this.claudian.status; }
  async verifyClaudian(){const message=await this.claudian.verify();this.refresh();return message;}
  async handoffKnowledge(item:ReadingItem,library:ReadingLibrary,mode?:KnowledgeMode,queuedOnly=false,wikiSettings=structuredClone(this.settings)) {
    this.blockedKnowledge.delete(`${this.binding(library).key}:${itemKey(item)}`);
    const bridge=this.claudian;
    const saved=(await library.list()).find(value=>value.id===item.id&&value.version===item.version);if(!saved)throw new Error(uiText("材料已不存在"));
    const pipeline=this.knowledgeFor(library),receipt=await pipeline.receipt(saved);
    const location=receipt ? receipt.wikiLocation : wikiSettings.wikiLocation;
    const target=location ? (await this.openWikiFolder(location,wikiSettings)).target : undefined;
    if(mode==='direct-wiki'||receipt?.wikiRequestedAt&&!receipt.wikiSubmittedAt){
      const status=(await this.knowledgeStatuses([saved],library)).get(itemKey(saved));
      if(status?.label.startsWith('Wiki 已归纳')||status?.label==='fanOS 已晋升'){if(receipt&&knowledgePending(receipt))await pipeline.cancelQueued(saved);this.refresh();return uiText("此材料的 Wiki 已归纳，可在已保存的知识中打开");}
      if(status?.issue)throw new Error(status.issue);
    }
    const message=await bridge.open(pipeline,saved,queuedOnly,mode,target);this.refresh();return message;
  }
  async cancelKnowledge(item:ReadingItem,library:ReadingLibrary) { await this.knowledgeFor(library).cancelQueued(item);this.refresh();return uiText("待处理已取消；阅读材料、原件和接续笔记仍保留"); }
  async recoverKnowledge(item:ReadingItem,library:ReadingLibrary){
    const saved=(await library.list()).find(value=>value.id===item.id&&value.version===item.version);if(!saved)throw new Error(uiText("材料已不存在"));
    const status=(await this.knowledgeStatuses([saved],library)).values().next().value;
    const portable = status?.receipt?.wikiLocation && status.receipt.submittedAt;
    if((!status?.runId && !portable)||status?.issue)throw new Error(uiText("当前接续回执尚未核对，请先检查材料"));
    const message=await this.claudian.recover(this.knowledgeFor(library),saved);this.refresh();return message;
  }
  private async drainKnowledge() {
    if(this.drainingKnowledge||this.migrating||this.claudianReason||this.configurationIssue)return;this.drainingKnowledge=true;
    const library=this.library,pipeline=this.knowledgeFor(library);let key='';
    try{for(const item of await library.list()){key=`${this.binding(library).key}:${itemKey(item)}`;if(this.blockedKnowledge.has(key))continue;const receipt=await pipeline.receipt(item);if(receipt&&knowledgePending(receipt)){await this.handoffKnowledge(item,library,undefined,true);break;}}}
    catch(error){if(key)this.blockedKnowledge.add(key);new Notice(uiText("知识接续排队未提交：{0}；请在工作台检查材料", error instanceof Error?error.message:uiText("读取失败")));}
    finally{this.drainingKnowledge=false;}
  }
  async knowledgeStatuses(items:ReadingItem[],library:ReadingLibrary) {
    const wiki={read:async(path:string)=>{if(!wikiPath(path))throw new Error(uiText("知识路径越界"));const file=this.app.vault.getAbstractFileByPath(path);if(!file)return null;if(!(file instanceof TFile))throw new Error(uiText("知识产物不是文件"));return this.app.vault.read(file);},
      readBinary:async(path:string)=>{if(!wikiPath(path)&&!promotionPath(path))throw new Error(uiText("知识路径越界"));const file=this.app.vault.getAbstractFileByPath(path);if(!file)return null;if(!(file instanceof TFile))throw new Error(uiText("知识产物不是文件"));return new Uint8Array(await this.app.vault.readBinary(file));}};
    const result=new Map<string,import('../core/knowledge').KnowledgeStatus>();const pipeline=this.knowledgeFor(library);
    for(const item of items){try{const status=await pipeline.status(item,wiki);if(status.receipt)result.set(itemKey(item),status);}catch(error){result.set(itemKey(item),{label:uiText("接续记录需检查"),receipt:null,outputs:[],issue:error instanceof Error?error.message:uiText("无法读取")});}}
    return result;
  }
  async openKnowledgeFile(file:string, receipt?:KnowledgeReceipt) {
    if(receipt?.wikiLocation){
      const {reader,agent}=portableWikiPaths(receipt);
      if(file!==reader&&file!==agent)throw new Error(uiText('知识路径越界'));
      const folder=await this.openWikiFolder(receipt.wikiLocation);
      const bytes=await folder.readBinary(file);
      if(!bytes)throw new Error(uiText('知识文件不存在'));
      if(!path.isAbsolute(receipt.wikiLocation)&&file===reader){
        const note=this.app.vault.getAbstractFileByPath(receipt.wikiLocation+'/'+file);
        if(note instanceof TFile){await this.app.workspace.getLeaf('tab').openFile(note);return;}
      }
      this.previewWiki(file,new TextDecoder().decode(bytes));
      return;
    }
    if(!wikiPath(file)&&!promotionPath(file))throw new Error(uiText("知识路径越界"));
    const note=this.app.vault.getAbstractFileByPath(file);
    if(!(note instanceof TFile))throw new Error(uiText("知识文件不存在"));
    if(file.endsWith('-agent.json')){this.previewWiki(file,await this.app.vault.read(note));return;}
    await this.app.workspace.getLeaf('tab').openFile(note);
  }
  private previewWiki(file:string,text:string) {
    const modal=new Modal(this.app), isAgent=file.endsWith('-agent.json');
    modal.titleEl.setText(isAgent?uiText('Agent 来源档案'):uiText('读者稿'));
    modal.contentEl.createEl('pre',{cls:'sw-archive-preview',text:isAgent?JSON.stringify(JSON.parse(text),null,2):text});
    modal.open();
  }
  async collectTranscript(url:string,topic:Topic='ai-learning',library=this.library) {
    const settings=structuredClone(this.settings);const video=videoIdentity(url);
    const response=await this.service('/v1/transcript',{url:video.url,topic},settings) as {material:unknown};const saved=await library.import(response.material);
    this.refresh();return uiText("文字稿已保存到 {0}，请在全部材料中选择「{1}」交给 Claudian", library.root, saved.title);
  }
  async handoffVideo(item:ReadingItem,library:ReadingLibrary,mode?:KnowledgeMode) {
    const settings=structuredClone(this.settings);if(this.claudianReason)throw new Error(this.claudianReason);if(!item.url)throw new Error(uiText("视频原链接缺失"));
    const video=videoIdentity(item.url),response=await this.service('/v1/transcript',{url:video.url,topic:item.topic},settings) as {material:unknown};
    const saved=await library.import(response.material);return this.handoffKnowledge(saved,library,mode,false,settings);
  }
  async attachPdfText(item:ReadingItem,library:ReadingLibrary) {
    const file=await pickFile('.md');if(!file)return uiText("已取消");if(!/\.md$/i.test(file.name))throw new Error(uiText("请选择 MinerU 等工具生成的 Markdown 转换稿"));
    if(file.size>5_000_000)throw new Error(uiText("转换稿过大，请分段处理"));const saved=await library.attachPdfMarkdown(item.id,item.version,await file.text());this.refresh();
    return uiText("PDF 原件已保留，转换稿作为独立新版本保存；请在全部材料选择「{0}」交给 Claudian", saved.title);
  }
  private synchronizing: { key: string; promise: Promise<string> } | null = null;
  private refreshingSubscriptions: { key: string; promise: Promise<string> } | null = null;
  private unloaded = false;
  private autoSyncScheduler?: AutoSync;
  private autoSyncTimer?: number;
  syncSummary = '';
  private reviewSessions = new WeakMap<ReadingLibrary, DailyReviewSession>();
  private explorations = new Map<string, ExplorationLibrary>();
  private notifiedExplorationDays = new Set<string>();
  private explorationTimer?: number;
  private explorationStatus?: { key: string; date: string; message: string };
  get explorationSummary() {
    const status = this.explorationStatus;
    return status && status.date === beijingDate() && status.key === this.syncKey(this.library, this.settings) ? status.message : '';
  }
  private showExplorationStatus(reading: ReadingLibrary, settings: Settings, date: string, message: string) {
    const key = this.syncKey(reading, settings);
    if (date !== beijingDate() || key !== this.syncKey(this.library, this.settings)) return false;
    this.explorationStatus = { key, date, message };
    this.refresh();
    return true;
  }
  xSummary = 'X热门搜索尚未配置';
  get explorationLimit() { return this.settings.explorationMaxItems; }
  get explorationTopics() { return this.settings.discoveryTopics; }
  private explorationFor(reading = this.library, legacyX = false) {
    const binding=this.binding(reading), key=JSON.stringify([binding.key,legacyX]);
    let journal=this.explorations.get(key);
    if(!journal){journal=new ExplorationLibrary(binding.files,legacyX?reading.root+'/X Picks':reading.root);this.explorations.set(key,journal);}
    return journal;
  }
  get explorationActionLabel() { return this.explorationFor().pendingSave ? uiText("重试保存探索结果") : uiText("发现新内容"); }
  get explorationPendingSave() { return this.explorationFor().pendingSave; }
  get autoExplorationEnabled() { return this.settings.autoExplore; }
  async enableDailyRecommendations() {
    await this.applySettings({...this.settings,autoExplore:true});
    return uiText('已开启每日推荐，Obsidian 运行时检查当天。');
  }
  async readExploration(library: ReadingLibrary) { return (await this.readExplorationArchive(library)).recommendations; }
  async readExplorationArchive(library:ReadingLibrary){
    const archive = await this.explorationFor(library).archive(readerLanguage());
    const legacy = await this.explorationFor(library, true).archive(readerLanguage());
    const legacyDates = new Set<string>();
    for (const oldDay of legacy.days) {
      const day = archive.days.find(item => item.date === oldDay.date);
      if (day) { day.legacyXPath = oldDay.path; continue; }
      legacyDates.add(oldDay.date);
      archive.days.push({ ...oldDay, legacyX: true });
    }
    archive.recommendations.push(...legacy.recommendations.filter(item => legacyDates.has(item.run.date)));
    const removed = new Set((await library.materialUrls(false)).map(canonicalIdentity));
    archive.recommendations = archive.recommendations.filter(item => !removed.has(canonicalIdentity(item.candidate.url)));
    const counts = new Map<string, number>();
    for (const { run } of archive.recommendations) counts.set(run.date, (counts.get(run.date) ?? 0) + 1);
    archive.days = archive.days.map(day => ({ ...day, count: counts.get(day.date) ?? 0 }));
    return archive;
  }
  async recoverExploration() {
    this.assertWritable();
    const reading = this.library, settings = this.settings, primary = this.explorationFor(reading);
    const exploration = (await primary.runs()).some(run => run.date === beijingDate()) ? primary : this.explorationFor(reading, true);
    const items = [...(await reading.list()).filter(item => item.progress === 'done'), ...(await reading.listTrash()).map(entry => entry.item)];
    const run = await exploration.recoverFirstEvaluation([...items.flatMap(item => item.url ? [item.url] : []), ...await reading.historyUrls()]);
    const message = explorationRunSummary(run,readerLanguage());
    this.showExplorationStatus(reading, settings, run.date, message);
    return message;
  }
  async exploreNow(automatic = false): Promise<string> {
    this.assertWritable();
    const settings = structuredClone(this.settings); const reading = this.library; const exploration = this.explorationFor(reading);
    const language = readerLanguage(), date = beijingDate(), historyOptions = structuredClone(this.historyOptions);
    const sourcesAtStart = this.sources;
    if (automatic && !settings.autoExplore) return '';
    const original = (await exploration.restoreSaved()).find(run => run.date === date);
    const hasModel = !!(settings.guideUrl && settings.guideModel && settings.guideKey);
    const nativeSearch = hasModel && settings.searchProvider === 'deepseek-web' && apiBase(settings.guideUrl) === 'https://api.deepseek.com';
    if (!exploration.pendingSave && !original && !settings.serviceToken && !nativeSearch) {
      const message = uiText("请先连接材料服务，远眺需要从公开网站取材。");
      if (automatic) { this.showExplorationStatus(reading, settings, date, message); return message; } throw new Error(message);
    }
    const priorDay = original ? (await exploration.archive(language)).days.find(day => day.date === original.date) : undefined;
    const needsPublic = !!(settings.serviceToken && (!priorDay?.target || (priorDay.savedCount??0)<priorDay.target));
    if (automatic && original?.status === 'completed' && !needsPublic && !exploration.pendingSave) return '';
    if (!original) this.showExplorationStatus(reading, settings, date, uiText("正在检索和筛选新内容…"));
    // Reserve today's stable history references before a new exploration can select them.
    if (!original) await reading.historyHighlights(historyOptions);
    const key = this.syncKey(reading, settings);
    const sourceUrls = () => {
      const sources = key === this.syncKey(this.library, this.settings) ? this.sources : sourcesAtStart;
      return sources.flatMap(source => Object.keys(source.publicationDates ?? {}).filter(url => webUrl.safeParse(url).success));
    };
    const knownUrls: DiscoveryExclusions = {
      read: async () => [...await reading.materialUrls(), ...await reading.historyUrls(), ...sourceUrls()],
      publish: async save => {
        const sync = this.synchronizing;
        if (sync?.key === key) await sync.promise.catch(() => {});
        const history = await reading.historyUrls();
        return reading.withMaterialUrls(urls => save([...urls, ...history, ...sourceUrls()]));
      },
    };
    let firstPublic: Promise<ExplorationSearchResult> | undefined;
    const firstPage = () => firstPublic ??= this.publicReading(settings, 1, automatic);
    const run = await exploration.run({ provider: settings.searchProvider, queries: settings.searchQueries.split('\n'), goals: discoveryGoals(settings.discoveryTopics,`${settings.explorationGoals}\n学习起点：${settings.learningGoals}`), model: hasModel ? settings.guideModel : '', endpoint: hasModel ? settings.guideUrl : '', maxItems:settings.explorationMaxItems, sections:settings.discoveryTopics, dailyLanguage:language },
      () => this.discoverSearch(settings, nativeSearch, firstPage),
      hasModel ? messages => this.answerReview(messages, settings, 5500, language) : undefined, knownUrls);
    let refillWarnings: string[] = [];
    if (needsPublic) {
      const publicSources = async () => {
        const first = await firstPage();
        if (first.warnings.includes(publicReadingUpgrade)) return first;
        const pages = [first, ...await Promise.all([this.publicReading(settings, 2), this.publicReading(settings, 3)])];
        refillWarnings = [...new Set(pages.flatMap(page => page.warnings))];
        return pages;
      };
      await exploration.supplementDaily(publicSources, knownUrls, language, automatic,
        { maxItems: settings.explorationMaxItems, sections: settings.discoveryTopics, date: run.date, sourceKey: key });
    }
    if (!original) void this.refreshXStatus(settings);
    const day = (await exploration.archive(language)).days.find(item => item.date === run.date);
    const summary = day?.summary ?? explorationRunSummary(run, language);
    const shortfall = !day?.target || (day.savedCount ?? 0) < day.target;
    const refillIssue = this.publicReadingMissing(settings) ? publicReadingUpgrade : shortfall ? refillWarnings[0] : undefined;
    const message = refillIssue ? `${summary} ${discoveryWarningText(refillIssue)}` : summary;
    const visible = this.showExplorationStatus(reading, settings, run.date, message);
    const notificationKey = `${this.binding(reading).key}:${run.date}`;
    if (automatic && visible && day?.target && day.savedCount === day.target && !this.notifiedExplorationDays.has(notificationKey)) {
      this.notifiedExplorationDays.add(notificationKey); new Notice(uiText("今日已准备 {0} 条推荐，可在{1}的“远眺”查看", day.savedCount, uiText(WORKBENCH_NAME)));
    }
    return message;
  }
  async searchDeepseek(settings: Settings) {
    if(apiBase(settings.guideUrl)!=='https://api.deepseek.com')throw new Error(uiText("原生联网仅向官方DeepSeek地址发送已有Key"));
    const queries=settings.searchQueries.split('\n');
    const response=await withTimeout(requestUrl({url:'https://api.deepseek.com/anthropic/v1/messages',method:'POST',headers:{'x-api-key':settings.guideKey,'anthropic-version':'2023-06-01','Content-Type':'application/json'},body:JSON.stringify(deepseekSearchRequest(queries,discoveryGoals(settings.discoveryTopics,settings.explorationGoals),settings.guideModel,new Date(),settings.discoveryTopics)),throw:false}),90_000,uiText("联网检索响应超时，结果未知且可能计费；本批不自动重发"));
    if(response.status!==200)throw new Error(uiText("DeepSeek联网检索返回HTTP {0}；本批不自动重发", response.status));
    if(response.text.length>2_000_000)throw new Error(uiText("联网检索回执超过2MB，本批不重发"));
    return this.enrichSearch(await parseDeepseekSearch(response.text,queries,24),settings);
  }
  private publicReadingRetry?: { url: string; token: string; date: string; retryAt: number };
  private publicReadingMissing(settings: Settings) {
    const retry = this.publicReadingRetry;
    return retry?.url === settings.serviceUrl && retry.token === settings.serviceToken && retry.date === beijingDate() && Date.now() < retry.retryAt;
  }
  private async publicReading(settings: Settings, page = 1, automatic = false): Promise<ExplorationSearchResult> {
    const empty = (warning: string) => ({ candidates: [], snapshots: [], warnings: [warning], credits: 0 });
    if (automatic && this.publicReadingMissing(settings)) return empty(publicReadingUpgrade);
    const requestDate = beijingDate();
    try {
      const result = await withTimeout(this.service('/v1/exploration/public-reading' + (page === 1 ? '' : '?page=' + page), undefined, settings)
        .then(value => searchResultSchema.parse(value)), 15_000, publicReadingUnavailable);
      if (this.publicReadingMissing(settings)) this.publicReadingRetry = undefined;
      return result;
    } catch (error) {
      if (!(error instanceof MaterialServiceError) || error.status !== 404 || page !== 1) return empty(publicReadingUnavailable);
      this.publicReadingRetry = { url: settings.serviceUrl, token: settings.serviceToken, date: requestDate, retryAt: Date.now() + 60 * 60_000 };
      return empty(publicReadingUpgrade);
    }
  }
  private pendingXSearch = new Map<string,Promise<ReturnType<typeof searchResultSchema.parse>>>();
  private findX(settings:Settings) {
    const groups=settings.recommendationMode==='x'?parseXProfile(settings.xProfile):undefined;
    const query={topics:groups?[...new Set(groups.map(g=>g.section))]:settings.discoveryTopics,...(groups?{groups}:{})};
    const result=(message:string)=>searchResultSchema.parse({candidates:[],snapshots:[],warnings:message?[message]:[],credits:0});
    if(!settings.xEnabled)return Promise.resolve(result(''));
    if(!settings.serviceToken)return Promise.resolve(result(uiText('X热门帖未接通：请先连接本机材料服务')));
    if(settings.xProvider==='socialdata'&&!settings.socialDataKey)return Promise.resolve(result(uiText('SocialData未配置Key，其他发现渠道继续运行')));
    const key=JSON.stringify([settings.serviceUrl,settings.serviceToken,settings.xProvider,settings.socialDataKey,beijingDate(),query]);
    const pending=this.pendingXSearch.get(key);
    if(pending)return pending;
    const free=settings.xProvider==='free', endpoint=free?'/v1/exploration/x/free/search':'/v1/exploration/x/search';
    const work:Promise<ReturnType<typeof searchResultSchema.parse>>=this.service(endpoint,free?query:{key:settings.socialDataKey,...query},settings)
      .then(value=>searchResultSchema.parse(value)).finally(()=>{this.pendingXSearch.delete(key);});
    this.pendingXSearch.set(key,work);
    return work;
  }
  async discoverSearch(settings: Settings, nativeSearch: boolean, readPublic = () => this.publicReading(settings)) {
    const empty = (warning: string) => searchResultSchema.parse({ candidates: [], snapshots: [], warnings: warning ? [warning] : [], credits: 0 });
    const parseSearchResult = (value: unknown) => searchResultSchema.parse(value);
    const groups=settings.recommendationMode==='x'?parseXProfile(settings.xProfile):undefined;
    const web = nativeSearch ? this.searchDeepseek(settings)
      : settings.serviceToken && settings.searchProvider !== 'deepseek-web' && (settings.searchProvider !== 'tavily' || settings.searchKey)
        ? this.service('/v1/exploration/search',{provider:settings.searchProvider,queries:settings.searchQueries.split('\n'),key:settings.searchProvider==='tavily'?settings.searchKey:''},settings).then(parseSearchResult)
        : Promise.resolve(empty(''));
    const x = this.findX(settings);
    const [webResult, xResult, publications] = await Promise.allSettled([
      withTimeout(web,35_000,uiText('网页渠道本轮超时')),withTimeout(x,settings.xProvider === 'free' ? 205_000 : 100_000,uiText('X 渠道本轮超时')),
      settings.serviceToken ? readPublic() : Promise.resolve(empty('连接新版材料服务后可读取更多公开网站。')),
    ]);
    const first=webResult.status==='fulfilled'?webResult.value:empty(uiText("网页检索暂时没有返回结果。"));
    const second=xResult.status==='fulfilled'?xResult.value:empty(uiText("X搜索或回执保存未完成；本日不重发，请查看X连接状态"));
    const enrichedX=second.candidates.some(item=>item.contentLinks?.some(link=>link.kind==='article'))?await this.enrichSearch(second,settings):second;
    const authoredX = groups && !settings.xFill ? { ...enrichedX, candidates: groups.flatMap(group => enrichedX.candidates.filter(candidate => candidate.query.startsWith(profileQuery(group))).slice(0, group.limit)) } : enrichedX;
    return mergeDailySearch(first, authoredX, publications.status === 'fulfilled' ? publications.value : empty(publicReadingUnavailable));
  }
  async refreshXStatus(settings=structuredClone(this.settings)) {
    let summary = !settings.xEnabled ? uiText("X热门搜索已关闭") : !settings.serviceToken ? uiText("X热门搜索未接通 · 材料服务未连接") : settings.xProvider === 'socialdata' && !settings.socialDataKey ? uiText("SocialData未接通 · Key未配置") : '';
    if (!summary) {
      try {
        if (settings.xProvider === 'free') {
          const status = freeXStatusSchema.parse(await this.service('/v1/exploration/x/free/status',undefined,settings));
          summary = uiText("免费X · {0} · 今日{1}次 / {2}帖 · {3}", status.configured ? status.verified ? uiText("已有实采回执") : uiText("已登录，待实采") : uiText("未连接"), status.requestsToday, status.returnedPosts, status.reason);
        } else { const status=socialDataStatusSchema.parse(await this.service('/v1/exploration/x/status',undefined,settings));summary=uiText("X {0} · 已用${1} / ${2}{3} · {4}", status.month, status.spentUsd.toFixed(4), status.limitUsd.toFixed(2), status.reservedUsd?uiText(" · 未知预留${0}", status.reservedUsd.toFixed(2)):'', status.reason); }
      }
      catch { summary=uiText("X连接状态未读取 · 请检查材料服务版本与连接"); }
    }
    if(settings.serviceUrl===this.settings.serviceUrl&&settings.serviceToken===this.settings.serviceToken&&settings.socialDataKey===this.settings.socialDataKey&&settings.xProvider===this.settings.xProvider&&settings.xEnabled===this.settings.xEnabled){this.xSummary=summary;this.refresh();}
    return summary;
  }
  async enrichSearch(search: ReturnType<typeof searchResultSchema.parse>,settings:Settings) {
    if(!settings.serviceToken)return {...search,warnings:[...search.warnings,uiText("材料服务未连接，尚未核对原网页与节目链接")].slice(0,8)};
    try{const evidence=searchResultSchema.parse(await this.service('/v1/exploration/evidence',{candidates:search.candidates},settings));return searchResultSchema.parse({...search,candidates:evidence.candidates,snapshots:[...search.snapshots,...evidence.snapshots].slice(0,14),warnings:[...evidence.warnings,...search.warnings.filter(message=>!message.startsWith('部分候选只有标题')),...(evidence.candidates.some(item=>item.coverage==='metadata')?[uiText("部分候选只有标题，证据不足时不推荐")]:[])].slice(0,8)});}
    catch{return {...search,warnings:[...search.warnings,uiText("原页核对服务未完成，保留首次联网结果，不重发模型检索")].slice(0,8)};}
  }
  private automaticDiscovery = new Set<string>();
  private lastAutomaticDiscovery = new WeakMap<ReadingLibrary, { settings: Settings; date: string; finishedAt: number }>();
  private autoExplore() {
    if (this.unloaded || !this.library || this.migrating || (!this.settings.autoExplore&&!this.settings.projectAuto) || this.configurationIssue) return;
    const reading = this.library, key=this.binding(reading).key;
    if (this.automaticDiscovery.has(key)) return;
    const date = beijingDate(), settings = this.settings;
    const previous = this.lastAutomaticDiscovery.get(reading);
    if (previous?.date === date && previous.settings === settings && Date.now() - previous.finishedAt < 60_000) return;
    this.automaticDiscovery.add(key);
    const discovery=this.settings.autoExplore?this.exploreNow(true):Promise.resolve('');
    void discovery.catch(error => {
      this.showExplorationStatus(reading, settings, date, uiText("探索结果未保存 · {0}", friendlyError(error)));
    }).then(async () => {
      if (this.unloaded || reading !== this.library || !this.settings.projectAuto || !this.projectConfigured) return;
      const projectDate = beijingDate(), projectKey = this.syncKey(reading, this.settings);
      try { await this.generateProject(true); }
      catch (error) {
        this.projectIssues.set(reading, { date: projectDate, key: projectKey, message: friendlyError(error) });
        if (reading === this.library) this.refresh();
      }
    }).finally(() => {
      this.lastAutomaticDiscovery.set(reading, { settings, date, finishedAt: Date.now() });
      this.automaticDiscovery.delete(key);
      const current = this.settings;
      if (reading === this.library && (date !== beijingDate() || this.syncKey(reading, settings) !== this.syncKey(reading, current)
        || settings.autoExplore !== current.autoExplore || settings.projectAuto !== current.projectAuto)) this.autoExplore();
    });
  }

  private projects = new WeakMap<ReadingLibrary, ProjectReportLibrary>();
  private projectIssues = new WeakMap<ReadingLibrary, { date: string; key: string; message: string }>();
  private projectFor(reading = this.library) {
    let reports = this.projects.get(reading);
    if (!reports) { reports = new ProjectReportLibrary(this.binding(reading).files, reading.root); this.projects.set(reading, reports); }
    return reports;
  }
  get projectConfigured() { return !!this.settings.serviceToken && this.guideConfigured; }
  get projectIssue() {
    const issue = this.projectIssues.get(this.library);
    return issue && issue.date === beijingDate() && issue.key === this.syncKey(this.library, this.settings) ? issue.message : undefined;
  }
  get projectPendingSave() { return this.projectFor().pendingSave; }
  readProjectReport(library: ReadingLibrary, date: string) { return this.projectFor(library).read(date); }
  async generateProject(automatic = false) {
    const reading = this.library, reports = this.projectFor(reading), settings = structuredClone(this.settings), language = readerLanguage();
    this.assertWritable(reading.root);
    if (!reports.pendingSave && !this.projectConfigured && !(await reports.read(beijingDate()))) throw new Error(uiText('生成项目报告需连接材料服务和模型。'));
    const interests = settings.projectInterests || (settings.explorationGoals + '\n' + settings.learningGoals).slice(0,2500);
    const result = await reports.generate({ model: settings.guideModel, language, interests, automatic, sourceKey: this.syncKey(reading, settings) }, async exclude => {
      const result=await this.findX(settings).catch(()=>undefined);
      const x=projectLeads(result?.candidates??[]);
      try {
        return await withTimeout(this.service('/v1/projects/discover', { exclude, x, interest: settings.projectInterests }, settings),
          25_000, uiText('项目来源暂时无法读取。'));
      } catch (error) {
        if (error instanceof MaterialServiceError && error.status === 404) throw new Error(uiText('当前材料服务没有见微接口，请检查连接地址或升级到 0.24.0 及以上。'));
        throw error;
      }
    }, messages => this.answerReview(messages, settings, 3200, language));
    if (!result) return '';
    this.projectIssues.delete(reading);
    if (reading === this.library) this.refresh();
    return result.status === 'completed' ? uiText('项目报告已保存。') : result.error || uiText('项目报告请求结果尚未确认。');
  }
  private async collectRecommendation(item:ExplorationRecommendation,library:ReadingLibrary,settings:Settings):Promise<ReadingItem> {
    if (item.candidate.origin === 'subscription') {
      const saved = (await library.list()).reverse().find(saved => saved.url && canonicalIdentity(saved.url) === canonicalIdentity(item.candidate.url));
      if (!saved) throw new Error(uiText("这篇订阅材料已移出阅读列表，请在回收站核对或恢复"));
      return saved;
    }
    const host=new URL(item.candidate.url).hostname;
    const section = item.entry.section ?? '';
    const topic = ['ai','technology','applied-tech'].includes(section) ? item.entry.kind === 'news' ? 'ai-news' : 'ai-learning'
      : ['business','investing','finance'].includes(section) ? 'finance'
      : ['domestic','international','industry'].includes(section) ? 'headlines'
      : ['growth','cognition','youth'].includes(section) ? 'cognition' : item.entry.kind === 'opinion' ? 'opinion' : 'leisure';
    const isVideo=['youtube.com','youtu.be','bilibili.com'].some(domain=>host===domain||host.endsWith(`.${domain}`));
    const isX=['x.com','www.x.com','twitter.com','www.twitter.com'].includes(host);
    const response=await this.service(isVideo?'/v1/transcript':isX?'/v1/exploration/x/free/post':'/v1/import',isVideo||isX?{url:item.candidate.url,topic}:{format:'url',url:item.candidate.url,topic},settings) as {material:unknown};
    return library.import(response.material);
  }
  async collectExploration(item: ExplorationRecommendation) {
    const library=this.library,settings=structuredClone(this.settings);const saved=await this.collectRecommendation(item,library,settings);this.refresh();
    if (item.candidate.origin === 'subscription') { await this.openFile(saved.path); return uiText("已打开保存过的「{0}」", saved.title); }
    return uiText("已收录「{0}」到 {1}，覆盖范围见材料详情", saved.title, library.root);
  }
  async handoffExploration(item:ExplorationRecommendation,mode?:KnowledgeMode) {
    const library=this.library,settings=structuredClone(this.settings);if(this.claudianReason)throw new Error(this.claudianReason);
    const saved=await this.collectRecommendation(item,library,settings);return this.handoffKnowledge(saved,library,mode,false,settings);
  }
  async dismissExploration(id: string) {
    const reading=this.library, primary=this.explorationFor(reading), legacy=this.explorationFor(reading,true);
    if ((await legacy.recommendations()).some(item => item.candidate.id === id)) await legacy.dismiss(id);
    await primary.dismiss(id);
    this.refresh();
  }
  get guideConfigured() { return !!(this.settings.guideUrl && this.settings.guideModel && this.settings.guideKey); }
  get reviewActionLabel() { const session = this.reviewSessions.get(this.library); return session?.pendingSave ? uiText("重试保存 AI 导读") : session?.pendingRejected ? uiText("重试保存模型回执") : uiText("生成 AI 精选"); }
  async onload() {
    const savedSettings = await this.loadData(); const restored = restoreSettings(savedSettings); this.settings = restored.settings;configureLanguage(this.settings.interfaceLanguage,getLanguage());
    if(savedSettings==null&&readerLanguage()==='en'){this.settings.learningGoals='Understand the central claim, concrete examples and practical implications.';this.settings.searchQueries='AI technology and research\nLearning, cognition and society';this.settings.explorationGoals='Find original articles, thoughtful posts, videos and podcasts in my selected interests.';}
    if(savedSettings==null){
      this.sources=[];this.settings.archiveDirectory=this.archiveSuggestion();this.settings.directory='Library';this.settings.wikiLocation='Guanlan Wiki';
      if(readerLanguage()==='zh')this.settings.learningGoals='读懂文章的主张、例子与可以用到当前学习和项目的方法。';
    }
    await this.claudian.loadVerification();
    let startupCachePending=false;
    if(restored.repaired)this.configurationIssue=uiText("旧配置无效，自动任务和文件写入已暂停；请检查目录与连接后保存");
    try{if(this.settings.archiveDirectory){const archive=this.archiveFor(this.settings);await archive.connect(savedSettings==null);this.archives.set(archive.identity,archive);if(savedSettings==null){this.settings.initializedArchives=[archive.identity];this.settings.knownArchiveDirectories=[archive.directory];const target=await this.validateWikiLocations(this.settings);await this.recordWikiLocation(this.settings,target);await this.saveData(this.settings);}}
      else await this.validateStorage(this.settings.directory);if(!this.settings.archiveDirectory&&!this.settings.directoryApproved&&this.settings.serviceToken&&!this.app.vault.getAbstractFileByPath(this.settings.directory))throw new Error(uiText("旧配置的阅读目录不存在；请确认位置后保存，不会自动在旧位置创建目录"));}catch(error){this.configurationIssue=error instanceof Error?error.message:uiText("存储位置需检查");try{startupCachePending=!this.settings.archiveDirectory&&!restored.repaired&&!this.app.vault.getAbstractFileByPath(this.settings.directory)&&(await this.app.vault.adapter.stat(this.settings.directory))?.type==='folder';}catch{}}
    if(this.configurationIssue){this.settings={...this.settings,autoSync:false,autoExplore:false,autoDailyAi:false};if(!startupCachePending&&!this.configurationIssue.includes('大小写或缓存不一致'))new Notice(this.configurationIssue);}
    addIcon(WORKBENCH_ICON_ID, WORKBENCH_ICON_SVG);
    this.createLibrary(); this.registerView(VIEW, leaf => new WorkbenchView(leaf, this));
    this.registerEvent(this.app.vault.on('rename',(_file,oldPath)=>this.pauseStorage(oldPath)));
    this.registerEvent(this.app.vault.on('delete',file=>this.pauseStorage(file.path)));
    void this.refreshXStatus();
    this.addRibbonIcon(WORKBENCH_ICON_ID, uiText(WORKBENCH_NAME), () => void this.activate());
    this.addCommand({ id: 'open', name: uiText("打开{0}", uiText(WORKBENCH_NAME)), callback: () => void this.activate() });
    this.addCommand({ id: 'import-url', name: uiText("导入阅读链接"), callback: () => void this.importUrl().catch(error => new Notice(friendlyError(error))) });
    this.addCommand({ id: 'sync', name: uiText("同步阅读材料"), callback: () => void this.sync().then(message => { this.refresh(); new Notice(message); }).catch(error => new Notice(friendlyError(error))) });
    this.addCommand({ id: 'daily-note', name: uiText("生成今日阅读笔记"), callback: () => void this.saveDaily().catch(error => new Notice(friendlyError(error))) });
    this.addCommand({ id: 'daily-ai', name: uiText("生成 AI 精选与导读"), callback: () => void this.reviewDaily().then(message => { this.refresh(); new Notice(message); }).catch(error => new Notice(friendlyError(error))) });
    this.addCommand({ id: 'explore', name: uiText("探索优质新内容"), callback: () => void this.exploreNow().then(message => new Notice(message)).catch(error => new Notice(friendlyError(error))) });
    this.addSettingTab(new WorkbenchSettings(this.app, this));
    this.autoSyncScheduler = new AutoSync(() => {
      const settings = { ...this.settings }; const library = this.library;
      if (!settings.autoSync || !settings.serviceToken || this.migrating) return null;
      return { key: this.syncKey(library, settings), run: () => this.syncFor(library, settings, true) };
    }, outcome => {
      if (outcome.key !== this.syncKey(this.library, this.settings)) return;
      this.syncSummary = outcome.status === 'running' ? uiText("正在同步后台已采集材料…") : outcome.status === 'completed' ? uiText("已采集材料已同步 · {0}", new Date().toLocaleTimeString(readerLanguage(), { timeZone: 'Asia/Shanghai' })) : uiText("材料同步失败，保留已保存内容 · {0}", uiText(outcome.message ?? ''));
      this.refresh();
    });
    this.configureAutoSync();
    const startupSettings=this.settings;
    const startupIssue=this.configurationIssue;
    this.app.workspace.onLayoutReady(() => { void (async()=>{
      // The initial Vault lookup can precede Obsidian's folder cache. Recheck the
      // same full contract once ready; damaged configuration and missing folders
      // remain paused. Never replace settings already saved by the user.
      if(!restored.repaired&&(startupCachePending||startupIssue.includes('大小写或缓存不一致'))&&this.settings===startupSettings&&this.configurationIssue===startupIssue){
        try{await this.validateStorage(this.settings.directory);if(this.settings===startupSettings&&this.configurationIssue===startupIssue){this.settings={...restored.settings};this.configurationIssue='';this.configureAutoSync();this.refresh();}}
        catch{if(this.settings===startupSettings&&this.configurationIssue===startupIssue)new Notice(startupIssue);}
      }
      void this.autoSyncScheduler?.request(); this.autoExplore();
    })(); });
    this.explorationTimer = window.setInterval(() => this.autoExplore(), 60 * 60_000);
    this.registerDomEvent(window, 'focus', () => this.autoExplore());
    this.registerDomEvent(document, 'visibilitychange', () => { if (!document.hidden) this.autoExplore(); });
    this.knowledgeTimer=window.setInterval(()=>void this.drainKnowledge(),15_000);
    if (restored.migrated&&!this.configurationIssue) void this.saveSettings().catch(() => new Notice(uiText("旧伴读配置清理未保存，请在连接与设置中保存配置；每日导读配置已保留")));
    void this.refreshSubscriptions();
  }
  onunload() {this.unloaded=true; this.autoSyncScheduler?.stop(); if (this.autoSyncTimer !== undefined) window.clearInterval(this.autoSyncTimer); if (this.explorationTimer !== undefined) window.clearInterval(this.explorationTimer);if(this.knowledgeTimer!==undefined)window.clearInterval(this.knowledgeTimer); }
  private syncKey(library: ReadingLibrary, settings: Settings) { return JSON.stringify([this.binding(library).key, settings.serviceUrl, settings.serviceToken]); }
  private configureAutoSync() {
    if (this.autoSyncTimer !== undefined) window.clearInterval(this.autoSyncTimer);
    this.autoSyncTimer = undefined;
    if (this.settings.autoSync) this.autoSyncTimer = window.setInterval(() => { void this.autoSyncScheduler?.request(); }, this.settings.syncIntervalMinutes * 60_000);
  }
  createLibrary() { let archive:DiskArchive|undefined;
    try{archive=this.settings.archiveDirectory?this.archiveFor(this.settings):undefined;}
    catch(error){this.configurationIssue=friendlyError(error);const fail=async()=>{throw new Error(this.configurationIssue);};const files={read:fail,write:fail,readBinary:fail,writeBinary:fail};
      this.library=new ReadingLibrary(files,'Guanlan-Recovery');this.bindings.set(this.library,{key:this.library.root,files});return;}

    if(archive)this.archives.set(archive.identity,archive);
    const root=archive?.root??readingRoot(this.settings.directory), key=archive?.identity??root;
    let library=this.libraries.get(key);
    if(!library){
      const files=archive??new VaultStore(this.app,root,()=>this.assertWritable(root,false),()=>this.recordStorage(root));
      library=new ReadingLibrary(files,root);this.libraries.set(key,library);this.bindings.set(library,{key,files,archive});
    }
    this.library=library;
  }
  async validateStorage(value:string){
    const requested=readingRoot(value);if((this.pausedStorageRoots.has(requested)||this.settings.initializedDirectories.includes(requested))&&!(this.app.vault.getAbstractFileByPath(requested) instanceof TFolder))throw new Error(uiText("原阅读目录尚未恢复；不能用空目录替代已移动或删除的资料"));
    const raw=value.trim().replace(/\\/g,'/').replace(/\/+$/,'');const original=this.app.vault.getAbstractFileByPath(raw);if(raw!==requested&&original&&original.path!==requested)throw new Error(uiText("已有目录名称与规范路径不同，请先在 Obsidian 中规范目录名称，不会另建同名目录"));
    const root=await preflightStorage(value,this.app.vault.configDir,this.readingDirectories,async path=>{const entry=this.app.vault.getAbstractFileByPath(path);if(entry instanceof TFolder)return 'folder';if(entry)return 'file';if(await this.app.vault.adapter.exists(path))throw new Error(uiText("已有路径的大小写或缓存不一致，请用文件夹选择器选择：{0}", path));return null;});
    const parts=root.split('/');for(let i=1;i<parts.length;i++)if(this.app.vault.getAbstractFileByPath(`${parts.slice(0,i).join('/')}/_工作台/state.json`))throw new Error(uiText("所选目录位于已有阅读库内，请选择该阅读库本身或独立目录"));
    await new ReadingLibrary(new VaultStore(this.app,root),root).checkpoint();return root;
  }
  async saveSettings() {
    const snapshot = structuredClone(this.settings); const result = this.saving.then(() => this.saveData(snapshot)); this.saving = result.catch(() => {}); await result;
  }
  corpusLocation(value:string, inner:string) {
    const location=value.trim(), home=this.physicalVault();
    if(!path.isAbsolute(location))return {directory:readingRoot(location),archiveDirectory:''};
    const resolved=path.resolve(location);
    if(contains(home,resolved))return {directory:readingRoot(path.relative(home,resolved)),archiveDirectory:''};
    if(this.settings.archiveDirectory&&path.relative(this.settings.archiveDirectory,resolved)==='')return {directory:this.settings.directory,archiveDirectory:resolved};
    const known=this.settings.initializedArchives;
    for(const id of known){
      const name=id.slice(id.indexOf('/')+1), components=name.split('/');
      let parent=resolved;
      for(const _component of components)parent=path.dirname(parent);
      if(path.relative(path.join(parent,...components),resolved)!=='')continue;
      if(parent===path.parse(parent).root||contains(parent,home)||contains(home,parent))continue;
      if(new DiskArchive(home,parent,name).identity===id)return {directory:name,archiveDirectory:parent};
    }
    const id=new DiskArchive(home,resolved,inner).identity;
    const libraries=known.filter(value=>value.startsWith(id.slice(0,id.indexOf('/')+1)));
    if(libraries.length===1)return {directory:libraries[0]!.slice(libraries[0]!.indexOf('/')+1),archiveDirectory:resolved};
    if(libraries.length>1)throw new Error(uiText('这个库外目录有多个语料库，请填写其中一个阅读子目录的绝对路径。'));
    return {directory:readingRoot(inner),archiveDirectory:resolved};
  }
  get canCopyCorpus(){return !!this.library&&!this.binding().archive&&!this.configurationIssue;}
  private corpusBusy(library:ReadingLibrary) {
    const discovery=this.explorationFor(library), legacy=this.explorationFor(library,true), project=this.projectFor(library), review=this.reviewSessions.get(library);
    const unsavedProgress=this.app.workspace.getLeavesOfType(VIEW).some(leaf=>leaf.view instanceof WorkbenchView&&leaf.view.workbench?.hasUnsavedProgress(library));
    return library.busy||this.synchronizing||this.refreshingSubscriptions||this.drainingKnowledge||discovery.busy||discovery.pendingSave||legacy.busy||legacy.pendingSave||
      project.busy||project.pendingSave||review?.busy||review?.pendingSave||review?.pendingRejected||unsavedProgress||this.claudian.hasRunningWork();
  }
  async migrateVaultCorpus(destination:string) {
    const library=this.library, binding=this.binding(library), before=this.settings;
    this.assertWritable();
    if(binding.archive||this.migrating)throw new Error(uiText('复制入口用于当前 Vault 内的阅读库。'));
    if(this.corpusBusy(library))throw new Error(uiText('请先保存阅读进度，等阅读库和 Claudian 当前操作完成后再复制。'));
    const chosen=this.corpusLocation(destination,library.root);
    if(!chosen.archiveDirectory)throw new Error(uiText('请输入 Vault 外的绝对路径。'));
    chosen.directory=library.root;
    const snapshot={...structuredClone(this.settings),...chosen};
    const vault=this.physicalVault(), archive=new DiskArchive(vault,chosen.archiveDirectory,chosen.directory,undefined,library.root);
    await this.validateWikiLocations(snapshot);
    if(this.migrating||this.library!==library||this.settings!==before||this.corpusBusy(library))throw new Error(uiText('请先保存阅读进度，等阅读库和 Claudian 当前操作完成后再复制。'));
    this.migrating=library;
    try{
      const copied=await copyVaultCorpus(vault,library.root,archive,!before.initializedArchives.includes(archive.identity));
      snapshot.relocatedArchives={...snapshot.relocatedArchives,[archive.identity]:library.root};
      await this.applySettings(snapshot,library);
      return copied;
    }finally{this.migrating=undefined;this.refresh();this.autoExplore();void this.autoSyncScheduler?.request();}
  }
  private async validateWikiLocations(snapshot:Settings) {
    snapshot.knownWikiLocations=[...new Set([...this.settings.knownWikiLocations,...snapshot.knownWikiLocations])];
    snapshot.knownArchiveDirectories=[...new Set([...this.settings.knownArchiveDirectories,...snapshot.knownArchiveDirectories,...(this.settings.archiveDirectory?[this.settings.archiveDirectory]:[]),...(snapshot.archiveDirectory?[snapshot.archiveDirectory]:[])])];
    const roots=this.corpusRoots(snapshot), vault=this.physicalVault();
    const target=snapshot.wikiLocation?await wikiTarget(vault,this.app.vault.configDir,snapshot.wikiLocation,roots):undefined;
    if(target)snapshot.wikiLocation=target.location;
    for(const location of snapshot.knownWikiLocations) {
      const target=path.resolve(vault,location);
      if(roots.some(root=>contains(root,target)||contains(target,root)))throw new Error(uiText('知识库与阅读语料库需要各自独立的目录'));
    }
    return target;
  }
  private async recordWikiLocation(settings:Settings,target:Awaited<ReturnType<SourceWorkbench['validateWikiLocations']>>) {
    if(!target)return;
    const known=settings.knownWikiLocations.includes(target.location);
    await new WikiFolder(target,this.physicalVault()).connect(!known);
    if(!known)settings.knownWikiLocations.push(target.location);
  }
  async applySettings(input: Settings, migration?:ReadingLibrary) {
    const snapshot = parseSettings(input);
    const result = this.saving.then(async()=> {
      if(this.migrating&&this.migrating!==migration)throw new Error(uiText('正在复制阅读库，完成后可继续写入。'));
      const wiki=await this.validateWikiLocations(snapshot);
      if(snapshot.archiveDirectory){
        const archive=this.archiveFor(snapshot);
        const known=this.settings.initializedArchives.includes(archive.identity)||this.archives.has(archive.identity)&&this.settings.archiveDirectory!==snapshot.archiveDirectory;
        await archive.connect(!known&&(snapshot.archiveDirectory!==this.settings.archiveDirectory || snapshot.directory!==this.settings.directory));
        snapshot.initializedArchives=[...new Set([...this.settings.initializedArchives,archive.identity])];
        await new ReadingLibrary(archive,archive.root).checkpoint();
        this.archives.set(archive.identity,archive);
      }else snapshot.directory=await this.validateStorage(snapshot.directory);
      await this.recordWikiLocation(snapshot,wiki);
      snapshot.initializedDirectories=[...new Set([...this.settings.initializedDirectories,...snapshot.initializedDirectories,...(this.app.vault.getAbstractFileByPath(snapshot.directory) instanceof TFolder?[snapshot.directory]:[])])];snapshot.directoryApproved=true;await this.saveData(snapshot); this.settings=snapshot;configureLanguage(snapshot.interfaceLanguage,getLanguage());this.configurationIssue='';this.pausedStorageRoots.delete(snapshot.directory); this.createLibrary(); this.syncSummary=''; this.configureAutoSync(); this.refresh(); void this.refreshSubscriptions(); void this.refreshXStatus(); void this.autoSyncScheduler?.request(); this.autoExplore(); });
    this.saving=result.catch(()=>{}); await result;
  }
  async activate() {
    let leaf = this.app.workspace.getLeavesOfType(VIEW)[0]; if (!leaf) { leaf = this.app.workspace.getLeaf('tab'); await leaf.setViewState({ type: VIEW, active: true }); } await this.app.workspace.revealLeaf(leaf);
    void this.autoSyncScheduler?.request();
    this.autoExplore();
  }
  refresh() { for (const leaf of this.app.workspace.getLeavesOfType(VIEW)) if (leaf.view instanceof WorkbenchView) void leaf.view.workbench?.refresh(); }
  configure(section?:SettingsSection) { new ConnectionModal(this.app,this,section).open(); }
  configureSubscriptions() { new SubscriptionsModal(this.app, this, { ...this.settings }).open(); }
  addSource() { new SubscriptionsModal(this.app, this, { ...this.settings }, true).open(); }
  async refreshSubscriptions(settings = { ...this.settings }) {
    try {
      const state = subscriptionsViewSchema.parse(await this.service('/v1/subscriptions', undefined, settings));
      if (settings.serviceUrl !== this.settings.serviceUrl || settings.serviceToken !== this.settings.serviceToken) return;
      this.showSubscriptions(state); this.refresh();
    } catch {
      if (settings.serviceUrl !== this.settings.serviceUrl || settings.serviceToken !== this.settings.serviceToken) return;
      for (const source of this.sources) { source.collectionReceipt=undefined;source.subscriptionStatus = undefined; source.enabled = undefined; source.collectionStatus = undefined; source.collectionIssue = undefined; }
      this.subscriptionSummary = uiText("采集后台暂时无法连接，保留本地材料；请稍后重试"); this.collectionStatusUrl = undefined; this.refresh();
    }
  }
  showSubscriptions(state: SubscriptionsView) {
    this.categories = state.categories;
    this.collectionScope=state.collectionScope;this.collectionStartedAt=state.collectionStartedAt;this.catchupDays=state.catchupDays;
    this.collectionStatusUrl = collectionStatusUrl(state.sources.map(source => source.config));
    this.sources = state.sources.map(receipt => ({ registry_id: receipt.config.id, display_name: receipt.name, original_name: receipt.config.accountName ?? registeredSources.find(source => source.registry_id === receipt.config.id)?.display_name ?? receipt.name, platform: receipt.config.platform, categoryId: receipt.config.categoryId ?? receipt.config.topic ?? undefined,topic:receipt.config.topic??undefined,priority:receipt.config.priority,
      verification_status: 'subscription', enabled:receipt.config.enabled,collectionStatus:receipt.status,daily:receipt.daily,
      recentChecks: receipt.recentChecks, lastFailure: receipt.lastFailure,
      collectionIssue: receipt.status === 'error' ? collectionIssueKind(receipt.error) : undefined,
      publicationDates:state.collectionScope==='today'&&receipt.config.platform==='wechat'?receipt.publicationDates??{}:undefined,
      collectionReceipt:{status:receipt.status,lastAttempt:receipt.lastAttempt,lastSuccess:receipt.lastSuccess,nextDue:receipt.nextDue,imported:receipt.imported,pending:receipt.pending,filtered:receipt.filtered,kind:receipt.status==='error'?collectionIssueKind(receipt.error):undefined},
      subscriptionStatus: readerLanguage()==='en'?(receipt.status==='error'?'Collection incomplete · '+collectionIssueKind(receipt.error):({ok:'Last check succeeded',waiting:'Waiting for check',running:'Collecting',paused:'Paused','not-configured':'Feed URL missing'})[receipt.status]):subscriptionStatusText(receipt) + (receipt.status === 'ok' && receipt.collectionMethod === 'browser' ? uiText(" · 本机浏览器补抓") : '') + (receipt.status === 'ok' && receipt.collectionMethod === 'public-page' ? uiText(" · 主页备用检查") : '') + (receipt.daily?.undated ? uiText(" · {0}条发布时间待核对", receipt.daily.undated) : '') }));
    const enabled = state.sources.filter(source => source.config.enabled).length;
    const failed = state.sources.filter(source => source.config.enabled && source.status === 'error');
    this.subscriptionSummary = uiText("已启用 {0} 个来源 · {1} · {2}", enabled, state.running ? uiText("正在采集") : failed.length ? uiText("{0} 个来源待恢复", failed.length) : uiText("当前无采集错误"), this.settings.autoSync ? uiText("自动同步已开启") : uiText("手动同步"));
  }
  async setSubscriptionEnabled(id: string, enabled: boolean): Promise<string> {
    const connection = { ...this.settings };
    const state = subscriptionsViewSchema.parse(await this.service('/v1/subscriptions', undefined, connection));
    const source = state.sources.find(source => source.config.id === id);
    if (!source) throw new Error(uiText("来源配置已变化，请刷新后重试"));
    const input = subscriptionUpdateSchema.parse({ revision: state.revision, sources: state.sources.map(source => ({ ...source.config, enabled: source.config.id === id ? enabled : source.config.enabled })) });
    const next = subscriptionsViewSchema.parse(await this.service('/v1/subscriptions', input, connection));
    if (connection.serviceUrl === this.settings.serviceUrl && connection.serviceToken === this.settings.serviceToken) { this.showSubscriptions(next); this.refresh(); }
    return enabled ? uiText("已开启「{0}」订阅，将继续检查新内容", source.name) : uiText("已关闭「{0}」订阅，不再抓取；已收录材料保留", source.name);
  }
  async openFile(path: string) { checkReadingPath(this.library.root,path); const archive=this.binding().archive;
    if(archive){
      const task=this.app.vault.getAbstractFileByPath(path);
      if(task instanceof TFile && /\/知识接续\/(?:Guanlan-[a-f0-9]{20}\/)?[a-f0-9]{20}-[a-f0-9]{20}\.md$/.test(path)){await this.app.workspace.getLeaf('tab').openFile(task);return;}
      const bytes=await archive.readBinary(path);if(!bytes)throw new Error('Archive file is missing.');
      const preview=new Modal(this.app);preview.titleEl.setText(path.split('/').pop()!);
      if(path.toLowerCase().endsWith('.pdf')){
        const url=URL.createObjectURL(new Blob([Uint8Array.from(bytes).buffer],{type:'application/pdf'}));
        const embed=preview.contentEl.createEl('iframe',{cls:'sw-archive-pdf'});embed.setAttribute('sandbox','');embed.src=url;preview.onClose=()=>URL.revokeObjectURL(url);
      }else{
        const content=new TextDecoder().decode(bytes);
        if(path.includes('/阅读材料/')){
          const article=preview.contentEl.createDiv({cls:'sw-archive-reading'});
          for(const block of content.split(/\n\s*\n/)){const match=block.match(/^(#{1,4}) (.+)$/);if(match)article.createEl(match[1]!.length===1?'h2':'h3',{text:match[2]});else article.createEl('p',{text:block});}
          const input=preview.contentEl.createEl('textarea',{cls:'sw-archive-editor'});input.value=content;input.hidden=true;
          const edit=new Setting(preview.contentEl);edit.addButton(button=>button.setButtonText(uiText('编辑批注')).onClick(()=>{article.hidden=true;input.hidden=false;input.focus();edit.settingEl.hidden=true;saveRow.settingEl.hidden=false;}));
          const saveRow=new Setting(preview.contentEl);saveRow.settingEl.hidden=true;
          saveRow.addButton(button=>button.setButtonText(uiText("保存批注")).onClick(async()=>{try{await archive.write(path,input.value,content);preview.close();}catch(e){new Notice(friendlyError(e));}}));
        }else preview.contentEl.createEl('pre',{cls:'sw-archive-preview',text:content});
      }
      preview.open();return;}
    const file = this.app.vault.getAbstractFileByPath(path); if (!(file instanceof TFile)) throw new Error(uiText("文件未保存到本地")); await this.app.workspace.getLeaf('tab').openFile(file); }
  openOriginal(url: string) { window.open(webUrl.parse(url), '_blank', 'noopener,noreferrer'); }
  async service(path: string, body?: unknown, settings = { ...this.settings }): Promise<unknown> {
    if (!settings.serviceToken) throw new Error(uiText("请先在设置中填写材料服务令牌"));
    const response = await withTimeout(requestUrl({ url: `${apiBase(settings.serviceUrl)}${path}`, method: body === undefined ? 'GET' : 'POST', headers: { Authorization: `Bearer ${settings.serviceToken}`, 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body), throw: false }),path === '/v1/exploration/x/free/search' ? 205_000 : path === '/v1/exploration/x/search' ? 110_000 : path === '/v1/exploration/search' ? 90_000 : 45_000,path.startsWith('/v1/exploration/') ? uiText("材料服务响应超时；探索调用结果未知，当日不自动重发") : uiText("材料服务响应超时"));
    let json: unknown; try { json=JSON.parse(response.text); } catch { throw new MaterialServiceError(response.status, uiText("服务返回 HTTP {0}，响应不是有效 JSON", response.status)); }
    if(path==='/v1/transcript'&&response.status===404)throw new Error(uiText("当前材料服务没有文字稿接口；请升级到 v0.13.0，或直接导入 SRT/VTT/Markdown 文件"));
    if (response.status !== 200) throw new MaterialServiceError(response.status, asText(field(json, 'error')) || uiText("服务返回 HTTP {0}", response.status)); return json;
  }
  sync(): Promise<string> {
    return this.syncFor(this.library, { ...this.settings }, false);
  }
  checkUpdates(): Promise<string> {
    if (this.unloaded) return Promise.reject(Error(uiText("插件已退出，请重新启用后再检查")));
    const library = this.library, settings = { ...this.settings }, key = this.syncKey(library, settings);
    if (this.refreshingSubscriptions) return this.refreshingSubscriptions.key === key ? this.refreshingSubscriptions.promise
      : Promise.reject(Error(uiText("另一阅读目录或连接仍在检查，请完成后再试")));
    const report = (view: SubscriptionsView) => {
      if (this.unloaded || key !== this.syncKey(this.library, this.settings)) return;
      this.showSubscriptions(view);
      this.syncSummary = view.running ? uiText("正在检查来源，已保存材料可继续阅读…") : uiText("采集检查已结束，正在同步已保存材料…"); this.refresh();
    };
    const task = { key, promise: Promise.resolve('') };
    this.refreshingSubscriptions = task;
    task.promise = checkAndSyncSubscriptions({
      check: async () => subscriptionsViewSchema.parse(await this.service('/v1/subscriptions/poll', { recoverNetwork: true }, settings)),
      read: async () => subscriptionsViewSchema.parse(await this.service('/v1/subscriptions', undefined, settings)),
      sync: () => this.syncFor(library, settings, true), report,
      wait: async milliseconds => { await new Promise<void>(done => window.setTimeout(done, milliseconds)); if (this.unloaded) throw Error(uiText("插件已退出，后台采集继续，重新打开后可同步")); },
    }).then(message => {
      if (!this.unloaded && key === this.syncKey(this.library, this.settings)) { this.syncSummary = message; this.refresh(); }
      return message;
    }).catch(error => {
      if (!this.unloaded && key === this.syncKey(this.library, this.settings)) { this.syncSummary = uiText("检查或同步尚未完成，已保存材料保留 · {0}", friendlyError(error)); this.refresh(); }
      throw error;
    }).finally(() => { if (this.refreshingSubscriptions === task) this.refreshingSubscriptions = null; });
    return task.promise;
  }
  private syncFor(library: ReadingLibrary, settings: Settings, background: boolean): Promise<string> {
    let sourceSnapshot=this.sources.map(source=>({...source,publicationDates:source.publicationDates&&{...source.publicationDates}}));
    const key=this.syncKey(library, settings);
    if(this.synchronizing) return this.synchronizing.key===key ? this.synchronizing.promise : this.synchronizing.promise.catch(()=>{}).then(()=>this.syncFor(library, settings, background));
    const work=async()=> {
      const subscriptions=subscriptionsViewSchema.parse(await this.service('/v1/subscriptions',undefined,settings));
      sourceSnapshot=sourceSnapshot.map(source=>{const receipt=subscriptions.sources.find(receipt=>receipt.config.id===source.registry_id);return receipt?{...source,publicationDates:subscriptions.collectionScope==='today'&&receipt.config.platform==='wechat'?receipt.publicationDates??{}:undefined}:source;});
      if(settings.serviceUrl===this.settings.serviceUrl&&settings.serviceToken===this.settings.serviceToken)this.showSubscriptions(subscriptions);
      for (let page=0;page<100;page++) {
        const checkpoint=await library.checkpoint();
        const feed=feedSchema.parse(await this.service(`/v1/feed?after=${checkpoint.cursor}&instance=${encodeURIComponent(checkpoint.instance)}`,undefined,settings));
        await library.sync(feed);
        if(!feed.hasMore) {
          const conflicts=await library.conflicts(); let dailyMessage = '';
          if (!background && settings.autoDailyAi) {
            try { await this.reviewDaily(library, settings,updatesForDay(await library.list(),sourceSnapshot,beijingDate(),settings.updatesPreferences).map(itemKey)); }
            catch (error) { dailyMessage = uiText("；AI 导读未更新：{0}", friendlyError(error)); }
          }
          try { await library.saveDaily(dailyOptions(settings), await reviewContext(settings.learningGoals, settings.guideModel, settings.guideUrl),updatesForDay(await library.list(),sourceSnapshot,beijingDate(),settings.updatesPreferences).map(itemKey),this.groupMap(await library.list(),sourceSnapshot)); }
          catch (error) { dailyMessage += uiText("；今日清单未更新：{0}", friendlyError(error)); }
          const failed = subscriptions.sources.filter(source => source.config.enabled && source.status === 'error').length;
          return uiText("已采集材料已同步{0}{1}{2}{3}", this.library!==library ? uiText("，材料保存在 {0}", library.root) : '', subscriptions.running ? uiText("；后台仍在采集") : failed ? uiText("；{0} 个来源采集未完成，详情见信源", failed) : '', conflicts.length ? uiText("；{0} 个已批注文件保留原内容，请查看材料覆盖说明", conflicts.length) : '', dailyMessage);
        }
      }
      throw new Error(uiText("本轮同步批次已达上限，可再次同步继续"));
    };
    const task={ key, promise:Promise.resolve('') }; this.synchronizing=task;
    task.promise=work().finally(()=>{if(this.synchronizing===task)this.synchronizing=null;}); return task.promise;
  }
  async buildDailyPlan(items: ReadingItem[], library = this.library) {
    const settings = { ...this.settings }; const context = await reviewContext(settings.learningGoals, settings.guideModel, settings.guideUrl);
    return makeDailyPlan(this.groupedItems(items), dailyOptions(settings), await library.reviews(), context);
  }
  get historyOptions() { return { maxItems: this.settings.historyMaxItems, sources: this.sources,preferences:this.settings.historyPreferences }; }
  get updatesPreferences(){return this.settings.updatesPreferences;}
  async readHistoryHighlights(library: ReadingLibrary, excludedUrls: string[], options = this.historyOptions) {
    this.assertWritable();
    return library.historyHighlights({ ...options, excludedUrls });
  }
  private groupedItems(items:ReadingItem[],sources=this.sources){return items.map(item=>{const group=currentCategory(item,sources,this.categories);const category=this.categories.find(value=>value.id===group.id);return category?{...item,topic:category.topic,categoryId:category.id,categoryName:category.name}:item;});}
  private groupMap(items:ReadingItem[],sources=this.sources){return new Map(this.groupedItems(items,sources).map(item=>[itemKey(item),{topic:item.topic,categoryId:item.categoryId,categoryName:item.categoryName}]));}
  async saveDaily() {
    const library = this.library; const settings = { ...this.settings };
    const items=updatesForDay(await library.list(),this.sources,beijingDate(),settings.updatesPreferences),keys=items.map(itemKey),groups=this.groupMap(items);
    const path = await library.saveDaily(dailyOptions(settings), await reviewContext(settings.learningGoals, settings.guideModel, settings.guideUrl),keys,groups);
    if (this.library === library) await this.openFile(path); return path;
  }
  async saveDailyFor(items:ReadingItem[],library:ReadingLibrary){const settings={...this.settings},groups=this.groupMap(items);const path=await library.saveDaily(dailyOptions(settings),await reviewContext(settings.learningGoals,settings.guideModel,settings.guideUrl),items.map(itemKey),groups);if(this.library===library)await this.openFile(path);return path;}
  async reviewDailyFor(items:ReadingItem[],library:ReadingLibrary){return this.reviewDaily(library,{...this.settings},items.map(itemKey));}
  async reviewDaily(library = this.library, settings = { ...this.settings },itemKeys?:readonly string[]) {
    const sources=this.sources.map(source=>({...source}));
    let session = this.reviewSessions.get(library);
    if (!session) { session = new DailyReviewSession(library); this.reviewSessions.set(library, session); }
    if (!session.pendingSave && !session.pendingRejected && (!settings.guideUrl || !settings.guideModel || !settings.guideKey)) throw new Error(uiText("请在连接与设置中配置轻处理模型（DeepSeek Flash）的基础地址、模型名和 API Key；规则精选已经可用"));
    // A pending save bypasses changed configuration and even an empty current candidate list.
    const pending = session.pendingSave ?? session.pendingRejected?.receipt;
    const eligible=await library.list();const keys=new Set(itemKeys??updatesForDay(eligible,sources,beijingDate(),settings.updatesPreferences).map(itemKey));
    const batch = pending ? { receipt: pending, messages: [], candidates: [] } : await buildReviewBatch(this.groupedItems(eligible.filter(item=>keys.has(itemKey(item))),sources), dailyOptions(settings), settings.guideModel, settings.guideUrl);
    await session.run(batch, settings.dailyAiLimit, messages => this.answerReview(messages, settings));
    let warning = '';
    try { await library.saveDaily(dailyOptions(settings), await reviewContext(settings.learningGoals, settings.guideModel, settings.guideUrl),[...keys],this.groupMap(eligible,sources)); }
    catch (error) { warning = uiText("；今日清单保留：{0}", friendlyError(error)); }
    return uiText("AI 导读已保存{0}{1}", this.library !== library ? uiText("于 {0}", library.root) : '', warning);
  }
  async answerReview(messages: ChatMessage[], settings: Settings, maximumTokens=8000, language=readerLanguage()): Promise<ReviewResponse> {
    const response = await withTimeout(requestUrl({ url: `${apiBase(settings.guideUrl)}/chat/completions`, method: 'POST', headers: { Authorization: `Bearer ${settings.guideKey}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ model: settings.guideModel, messages:language==='en'?messages.map((m,i)=>i===0&&m.role==='system'?{...m,content:m.content+'\nWrite reader-facing reasons, guides and uncertainty in English. Preserve source quotations and JSON keys.'}:m):messages, stream: false, max_tokens: maximumTokens, temperature: 0.2, response_format: { type: 'json_object' }, ...(new URL(settings.guideUrl).origin === 'https://api.deepseek.com' ? { thinking: { type: 'disabled' } } : {}) }), throw: false }), 60_000, uiText("轻处理模型响应超时，调用结果未知且可能已计费；本批不会重复发送，请核对提供方记录"));
    if (response.status !== 200) throw new Error(uiText("轻处理模型返回 HTTP {0}；本批不会自动重发，请检查配置和提供方记录", response.status));
    let result: unknown; try { result = JSON.parse(response.text); } catch { throw new Error(uiText("轻处理模型响应不是有效 JSON；本批不会自动重发")); }
    const choice = asList(field(result, 'choices'))[0];
    const finishReason = field(choice, 'finish_reason');
    if (finishReason && finishReason !== 'stop') throw new Error(uiText("轻处理模型生成被截断或中断；本批不会自动重发，请核对提供方记录"));
    const content = field(choice, 'message', 'content');
    if (typeof content !== 'string' || !content.trim()) throw new Error(uiText("轻处理模型没有返回有效导读"));
    const input = field(result, 'usage', 'prompt_tokens');
    const output = field(result, 'usage', 'completion_tokens');
    const usage = typeof input === 'number' && Number.isInteger(input) && input >= 0 && typeof output === 'number' && Number.isInteger(output) && output >= 0 ? { inputTokens: input, outputTokens: output } : undefined;
    return { content, usage };
  }
  async importUrl() {
    const library=this.library; const settings=structuredClone(this.settings);
    const input = await new LinkModal(this.app,this.claudianReason).ask(); if (!input) return false;
    const host=new URL(input.url).hostname;const isX=['x.com','www.x.com','twitter.com','www.twitter.com'].includes(host);const isVideo=['youtube.com','www.youtube.com','m.youtube.com','youtu.be','bilibili.com','www.bilibili.com'].includes(host);
    const response = await this.service(isVideo?'/v1/transcript':isX?'/v1/exploration/x/free/post':'/v1/import',isVideo||isX?{url:input.url,topic:input.topic}:{ format: 'url', url: input.url, topic: input.topic },settings) as { material: unknown };
    const saved=await library.import(response.material);this.refresh();if(input.handoff)return this.handoffKnowledge(saved,library,input.mode,false,settings);return this.library===library ? true : uiText("链接已导入 {0}", library.root);
  }
  async importFile() {
    const library=this.library;const settings=structuredClone(this.settings);let saved:ReadingItem;
    const selected = await pickFile(); if (!selected) return false;
    const extension = selected.name.split('.').at(-1)?.toLowerCase(); const title = selected.name.replace(/\.[^.]+$/, '').slice(0, 240);
    if (!['md','html','htm','pdf','srt','vtt'].includes(extension ?? '')) throw new Error(uiText("支持 Markdown、HTML、PDF、SRT 与 VTT 文件"));
    if (selected.size > 25_000_000) throw new Error(uiText("文件超过 25 MB，请拆分后导入"));
    const format=extension==='md'?'markdown':extension==='pdf'?'pdf':'html';
    const options=await new FileOptionsModal(this.app,title,format,this.claudianReason).ask(); if(!options) return false;
    if (extension === 'srt' || extension === 'vtt') {
      const content=await selected.text();saved=await library.import(transcriptMaterial({title:`${title} · 文字稿`,source:'手动字幕文件',identity:options.identity,topic:options.topic,cues:parseSubtitles(content,true),original:{extension,base64:Buffer.from(content).toString('base64')}}));
    } else if (extension === 'md') {
      const body = await selected.text(); saved=await library.import(materialSchema.parse({ title, source: '手动导入', identity: options.identity, topic: options.topic, kind: 'markdown', capturedAt: new Date().toISOString(), body, coverage: 'full', guideKind: 'excerpt', guide: body.replace(/\s+/g, ' ').slice(0,180), gaps: ['用户投放的 Markdown 原件，未核验其中事实。'], original: { extension: 'md', base64: Buffer.from(body).toString('base64') } }));
    } else if (['html','htm','pdf'].includes(extension ?? '')) {
      const response = await this.service('/v1/import', { format, title, identity:options.identity,topic:options.topic, content: extension === 'pdf' ? Buffer.from(await selected.arrayBuffer()).toString('base64') : await selected.text() },settings) as { material: unknown };
      saved=await library.import(response.material);
    } else throw new Error(uiText("支持 Markdown、HTML 与 PDF 文件"));
    this.refresh();if(options.handoff)return this.handoffKnowledge(saved,library,options.mode,false,settings);return this.library===library ? true : uiText("文件已导入 {0}", library.root);
  }

}
class WorkbenchView extends ItemView {
  workbench?: Workbench;
  private refreshTimer?:number;
  constructor(leaf: WorkspaceLeaf, private plugin: SourceWorkbench) { super(leaf); }
  getViewType() { return VIEW; } getDisplayText() { return uiText(WORKBENCH_NAME); } getIcon() { return WORKBENCH_ICON_ID; }
  async onOpen() { this.contentEl.empty(); this.workbench = new Workbench(this.contentEl, this.plugin); await this.workbench.refresh();this.refreshTimer=window.setInterval(()=>{void this.workbench?.refresh();void this.plugin.refreshSubscriptions();},20_000); }
  async onClose() { if(this.refreshTimer!==undefined)window.clearInterval(this.refreshTimer);this.workbench?.dispose(); }
}
class LinkModal extends Modal {
  constructor(app:App,private claudianReason=''){super(app);}
  private resolve?: (value: { url: string; topic: Topic;handoff?:boolean;mode?:KnowledgeMode } | null) => void;
  ask() { return new Promise<{ url: string; topic: Topic;handoff?:boolean;mode?:KnowledgeMode } | null>(resolve => { this.resolve = resolve; this.open(); }); }
  onOpen() {
    this.contentEl.createEl('h2', { text: uiText("添加阅读链接") }); let value = ''; let topic: Topic = 'ai-learning';
    new Setting(this.contentEl).setName(uiText("原文链接")).addText(input => input.setPlaceholder('https://mp.weixin.qq.com/s/…').onChange(next => { value = next; }));
    new Setting(this.contentEl).setName(uiText("学习板块")).addDropdown(input => { for (const key of topics) input.addOption(key, uiText(topicLabels[key])); input.onChange(next => { topic = next as Topic; }); });
    new Setting(this.contentEl).addButton(button => button.setButtonText(uiText("导入")).setCta().onClick(() => { try { const url = webUrl.parse(value.trim()); this.resolve?.({ url, topic }); this.resolve = undefined; this.close(); } catch { new Notice(uiText("请输入有效的 HTTP/HTTPS 原文链接")); } }));
    new Setting(this.contentEl).setDesc(this.claudianReason||uiText("直接交给 Claudian 当前模型，默认等待讨论。")).addButton(button=>button.setButtonText(uiText("导入并交给 Claudian")).setDisabled(!!this.claudianReason).onClick(()=>{try{const url=webUrl.parse(value.trim());this.resolve?.({url,topic,handoff:true});this.resolve=undefined;this.close();}catch{new Notice(uiText("请输入有效的原文链接"));}}));
    new Setting(this.contentEl).setDesc(this.claudianReason||uiText("根据原文客观归纳，直接写入 08_LLM Wiki，无需讨论。")).addButton(button=>button.setButtonText(uiText("导入并直接写入 Wiki")).setDisabled(!!this.claudianReason).onClick(()=>{try{const url=webUrl.parse(value.trim());this.resolve?.({url,topic,handoff:true,mode:'direct-wiki'});this.resolve=undefined;this.close();}catch{new Notice(uiText("请输入有效的原文链接"));}}));
  }
  onClose() { this.resolve?.(null); this.contentEl.empty(); }
}
class FileOptionsModal extends Modal {
  private resolve?: (value: {identity:string;topic:Topic;handoff?:boolean;mode?:KnowledgeMode} | null) => void;
  constructor(app:App,private title:string,private format:string,private claudianReason=''){super(app);}
  ask(){return new Promise<{identity:string;topic:Topic;handoff?:boolean;mode?:KnowledgeMode}|null>(resolve=>{this.resolve=resolve;this.open();});}
  onOpen(){
    this.contentEl.createEl('h2',{text:uiText("导入 {0}", this.title)});let identity=`local:${this.format}:${this.title}`;let topic:Topic='ai-learning';
    new Setting(this.contentEl).setName(uiText("学习板块")).addDropdown(input=>{for(const key of topics) input.addOption(key,uiText(topicLabels[key]));input.onChange(value=>{topic=value as Topic;});});
    new Setting(this.contentEl).setName(uiText("来源标识")).setDesc(uiText("更新同一份文件时保留此标识；同名的不同材料请填写不同标识。")).addText(input=>{input.setValue(identity);input.inputEl.setAttribute('aria-label',uiText("来源标识"));input.onChange(value=>{identity=value.trim();});});
    new Setting(this.contentEl).addButton(button=>button.setButtonText(uiText("确认导入")).setCta().onClick(()=>{if(!identity||identity.length>4096){new Notice(uiText("请填写有效来源标识"));return;}this.resolve?.({identity,topic});this.resolve=undefined;this.close();}));
    new Setting(this.contentEl).setDesc(this.claudianReason||uiText("直接交给 Claudian 当前模型，默认等待讨论。")).addButton(button=>button.setButtonText(uiText("导入并交给 Claudian")).setDisabled(!!this.claudianReason).onClick(()=>{if(!identity||identity.length>4096){new Notice(uiText("请填写有效来源标识"));return;}this.resolve?.({identity,topic,handoff:true});this.resolve=undefined;this.close();}));
    new Setting(this.contentEl).setDesc(this.claudianReason||uiText("根据原文客观归纳，直接写入 08_LLM Wiki，无需讨论。")).addButton(button=>button.setButtonText(uiText("导入并直接写入 Wiki")).setDisabled(!!this.claudianReason).onClick(()=>{if(!identity||identity.length>4096){new Notice(uiText("请填写有效来源标识"));return;}this.resolve?.({identity,topic,handoff:true,mode:'direct-wiki'});this.resolve=undefined;this.close();}));
  }
  onClose(){this.resolve?.(null);this.contentEl.empty();}
}
function pickFile(accept='.md,.html,.htm,.pdf,.srt,.vtt'): Promise<File | null> {
  return new Promise(resolve => {
    const input = activeDocument.body.createEl('input', {
      attr: { type: 'file', accept, hidden: true },
    });
    const finish = (file: File | null) => {
      input.remove();
      resolve(file);
    };
    input.addEventListener('change', () => finish(input.files?.[0] ?? null), { once: true });
    input.addEventListener('cancel', () => finish(null), { once: true });
    input.click();
  });
}
class ConnectionModal extends Modal {
  constructor(app:App,private plugin:SourceWorkbench,private section?:SettingsSection){super(app);}
  onOpen(){this.modalEl.addClass('sw-settings-modal');new WorkbenchSettings(this.app,this.plugin).renderInto(this.contentEl,this.section);}
  onClose(){this.contentEl.empty();}
}
class SubscriptionsModal extends Modal {
  private closed = false;
  private timer?: ReturnType<typeof setTimeout>;
  constructor(app: App, private plugin: SourceWorkbench, private connection: Settings, private openAdd = false) { super(app); }
  async onOpen() {
    this.modalEl.addClass('sw-subscriptions-modal');
    this.contentEl.createEl('h2', { text: uiText("来源订阅") });
    this.contentEl.createEl('p', { text: uiText("粘贴公众号或其他 RSS/Atom、YouTube 频道主页或 B站 UP 主页即可添加。订阅开关在“信源”页点击即保存；本窗口修改后请保存。") });
    const container = this.contentEl.createDiv();
    try {
      const view = subscriptionsViewSchema.parse(await this.plugin.service('/v1/subscriptions', undefined, this.connection));
      if (!this.closed) this.render(container, view);
    } catch (error) {
      if (!this.closed) container.createEl('p', { text: error instanceof Error ? error.message : uiText("请先连接材料服务") });
    }
  }
  private render(container: HTMLElement, initial: SubscriptionsView) {
    clearTimeout(this.timer); container.empty();
    const draft = initial.sources.map(source => structuredClone(source.config)); const categories = structuredClone(initial.categories);
    let revision = initial.revision; let saving = false; let catchupDays = initial.catchupDays ?? 0;
    let collectionScope=initial.collectionScope??'today';
    const receipts = new Map<string, HTMLElement>(); const groups = new Map<string, HTMLElement>();
    const message = container.createEl('p', { attr: { role: 'status' } });
    const update = (view: SubscriptionsView) => {
      if (this.closed) return;
      for (const source of view.sources) {
        const status = ({ 'not-configured': uiText("未配置更新链接"), paused: uiText("已暂停"), waiting: uiText("等待检查"), running: uiText("正在检查"), ok: uiText("检查成功"), error: uiText("检查失败") })[source.status];
        const checked = source.lastAttempt ? new Date(source.lastAttempt).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai' }) : uiText("尚未实采");
        const node = receipts.get(source.config.id);
        if (node) {
          node.textContent = uiText("{0} · {1} · 本轮新增 {2} 项{3}{4}{5}{6}{7}{8}", source.status === 'error' ? subscriptionStatusText(source) : status, checked, source.imported, source.catchupImported ? uiText("（其中补收旧文 {0} 项）", source.catchupImported) : '', source.collectionMethod === 'browser' ? uiText(" · 本机浏览器补抓") : '', source.config.platform === 'youtube' && source.collectionMethod === 'direct-api' ? uiText(" · YouTube官方接口") : '', source.pending ? uiText(" · 待继续 {0} 项", source.pending) : '', source.error ? `\n${redactCollectionError(source.error)}` : '', source.lastFailure ? uiText("\n最近失败 {0}：{1}", new Date(source.lastFailure.checkedAt).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai' }), source.lastFailure.message) : '');
          if(source.filtered)node.append(' · '+uiText('按关键词略过 {0} 项',source.filtered));
        }
      }
      if (this.connection.serviceUrl === this.plugin.settings.serviceUrl && this.connection.serviceToken === this.plugin.settings.serviceToken) {
        this.plugin.showSubscriptions(view); this.plugin.refresh();
      }
    };
    const save = async (sources = draft, nextCategories = categories) => {
      if (this.closed || saving) throw new Error(uiText("订阅窗口已关闭或正在保存，请稍后重试"));
      saving = true;
      const controls = [...container.querySelectorAll<HTMLInputElement | HTMLButtonElement | HTMLSelectElement | HTMLTextAreaElement>('input,button,select,textarea')].map(node => ({ node, disabled: node.disabled }));
      controls.forEach(({node}) => { node.disabled = true; });
      try {
        const input = subscriptionUpdateSchema.parse({ revision, sources, categories: nextCategories,
          ...(collectionScope!==(initial.collectionScope??'today')?{collectionScope}:{}),
          ...(catchupDays !== (initial.catchupDays ?? 0) ? { catchupDays } : {}) });
        const next = subscriptionsViewSchema.parse(await this.plugin.service('/v1/subscriptions', input, this.connection));
        revision = next.revision; update(next);
        if (!this.closed) { this.render(container, next); new Notice(uiText("订阅与分类已保存")); }
      } finally { saving = false; controls.forEach(({node,disabled}) => { node.disabled = disabled; }); }
    };
    const add = () => new AddSourceModal(this.app, this.plugin, this.connection, categories, draft, async (config, nextCategories) => {
      if (draft.length >= 100) throw new Error(uiText("目前最多配置 100 个来源"));
      await save([...draft, config], nextCategories);
    }).open();
    new Setting(container).addButton(button => button.setButtonText(uiText("添加来源")).setCta().onClick(add))
      .addButton(button => button.setButtonText(uiText("管理分类")).onClick(() => {
        new CategoriesModal(this.app, categories, draft, next => save(draft, next)).open();
      }));
    const catchup=new Setting(container).setName(uiText("断线与延迟补收"))
      .setDesc(uiText("补收前几天仍在订阅里的遗漏文章，公众号会核验原页面。文章归入原发布日期，不早于开始使用日期；暂停的来源不抓取。修改后请保存。"))
      .addDropdown(input => {
        input.selectEl.setAttribute('aria-label', uiText("断线与延迟补收"));
        for (const days of [0, 1, 3, 7]) input.addOption(String(days), days ? uiText("补收前 {0} 天", days) : uiText("仅收当天"));
        if (![0, 1, 3, 7].includes(catchupDays)) input.addOption(String(catchupDays), uiText("补收前 {0} 天", catchupDays));
        input.setValue(String(catchupDays)).onChange(value => { catchupDays = Number(value); });
      });
    catchup.settingEl.hidden=collectionScope!=='today';
    new Setting(container).setName(uiText('订阅取材范围')).addDropdown(input=>input.addOption('today',uiText('按发布日及补收天数')).addOption('feed-window',uiText('订阅源当前提供的全部内容')).setValue(collectionScope).onChange(value=>{
      collectionScope=value as NonNullable<SubscriptionsView['collectionScope']>;catchup.settingEl.hidden=collectionScope!=='today';
    }));
    if (initial.sources.some(source => source.config.platform === 'youtube')) this.renderYoutubeAccess(container.createDiv({ cls: 'sw-youtube-access' }));
    if(initial.sources.length)new Setting(container).setName(uiText("选择来源")).addDropdown(input => {
      input.selectEl.setAttribute('aria-label', uiText("选择来源"));
      for (const source of initial.sources) input.addOption(source.config.id, source.name);
      input.setValue(initial.sources[0]!.config.id).onChange(value => {
        for (const [id, group] of groups) group.hidden = id !== value;
      });
    });
    for (const source of initial.sources) {
      const config = draft.find(item => item.id === source.config.id)!;
      if (!config.topic) { config.categoryId = 'leisure'; config.topic = 'leisure'; }
      const group = container.createDiv(); groups.set(config.id, group);
      group.hidden = config.id !== initial.sources[0]!.config.id;
      group.createEl('h3', { text: source.name });
      new Setting(group).setName(uiText("显示名称")).addText(input => input.setValue(config.name ?? source.name).onChange(value => { config.name = value.trim(); }));
      new Setting(group).setName(uiText("更新链接")).setDesc(['wechat', 'rss'].includes(config.platform) ? uiText("RSS/Atom 更新链接；可能包含私人订阅凭证，默认隐藏。") : uiText("YouTube 使用频道 RSS；B站使用已配置的 RSSHub 更新链接。")).addText(input => {
        input.setValue(config.feedUrl); input.inputEl.type = ['wechat', 'rss'].includes(config.platform) ? 'password' : 'text';
        input.inputEl.setAttribute('aria-label', uiText("{0}更新链接", source.name)); input.onChange(value => { config.feedUrl = value.trim(); });
      });
      new Setting(group).setName(uiText("分类")).setDesc(uiText("移动后，工作台按新分类显示已有材料；正文和阅读进度保留。")).addDropdown(input => {
        for (const category of categories) input.addOption(category.id, category.name);
        input.setValue(config.categoryId ?? config.topic ?? 'leisure'); input.selectEl.setAttribute('aria-label', uiText("{0}分类", source.name));
        input.onChange(value => { const category = categories.find(category => category.id === value)!; config.categoryId = value; config.topic = category.topic; });
      });
      new Setting(group).setName(uiText("订阅此来源")).setDesc(uiText("关闭并保存后停止抓取，已收录材料和阅读进度保留；以后可以重新开启。")).addToggle(input => { input.toggleEl.setAttribute('aria-label', uiText("{0}订阅开关", source.name)); input.setValue(config.enabled).onChange(value => { config.enabled = value; }); });
      new Setting(group).setName(uiText("检查间隔")).setDesc(uiText('以分钟填写，可用范围 15–1440。')).addText(input => {
        input.inputEl.type='number';input.inputEl.min='15';input.inputEl.max='1440';
        input.setValue(String(config.intervalMinutes)).onChange(value => { config.intervalMinutes = value.trim()?Number(value):NaN; });
      });
      new Setting(group).setName(uiText('每次最多检查几篇')).setDesc(uiText('1–100 篇，留空使用 30。余下候选留到后续检查。')).addText(input=>{
        input.inputEl.type='number';input.inputEl.min='1';input.inputEl.max='100';
        input.setValue(config.checkLimit?.toString()??'').onChange(value=>{config.checkLimit=value.trim()?Number(value):undefined;});
      });
      new Setting(group).setName(uiText('来源优先级')).setDesc(uiText('1 最高，4 最低，用于来讯和拾遗排序。')).addDropdown(input=>{
        input.addOption('',uiText('使用默认'));
        for(const n of [1,2,3,4])input.addOption(String(n),String(n));
        input.setValue(config.priority?.toString()??'').onChange(value=>{config.priority=value?Number(value):undefined;});
      });
      for(const [key,label] of [['include','匹配关键词'],['exclude','排除关键词']] as const)new Setting(group).setName(uiText(label))
        .setDesc(uiText('用逗号或换行分隔，在标题和已有正文中匹配。')).addTextArea(input=>{
          input.inputEl.maxLength=600;input.setValue(config.articleFilter?.[key]??'').onChange(value=>{
            const next={include:'',exclude:'',...config.articleFilter,[key]:value};
            config.articleFilter=next.include.trim()||next.exclude.trim()?next:undefined;
          });
      });
      receipts.set(config.id, group.createEl('p', { cls: 'sw-subscription-receipt', attr: { 'data-subscription-id': config.id } }));
    }
    const refreshReceipts = async () => {
      try {
        const next = subscriptionsViewSchema.parse(await this.plugin.service('/v1/subscriptions', undefined, this.connection));
        if (this.closed) return; update(next);
        if (next.running) this.timer = setTimeout(() => void refreshReceipts(), 2000);
        else message.textContent = uiText("检查结束，可点击“同步材料”取得已保存的更新。失败原因见各来源回执。");
      } catch (error) { if (!this.closed) message.textContent = error instanceof Error ? error.message : uiText("读取回执失败"); }
    };
    new Setting(container).addButton(button => button.setButtonText(uiText("保存订阅配置")).onClick(async () => {
      button.setDisabled(true);
      try { await save(); } catch (error) { if (!this.closed) message.textContent = friendlyError(error); }
      finally { if (!this.closed) button.setDisabled(false); }
    })).addButton(button => button.setButtonText(uiText("立即检查更新")).onClick(async () => {
      button.setDisabled(true); clearTimeout(this.timer);
      try {
        update(subscriptionsViewSchema.parse(await this.plugin.service('/v1/subscriptions/poll', {}, this.connection)));
        if (!this.closed) { message.textContent = uiText("正在检查已保存的订阅；未保存的输入不会生效。"); this.timer = setTimeout(() => void refreshReceipts(), 1000); }
      } catch (error) { if (!this.closed) message.textContent = friendlyError(error); }
      finally { if (!this.closed) button.setDisabled(false); }
    }));
    update(initial);
    if (initial.running) this.timer = setTimeout(() => void refreshReceipts(), 1000);
    if (this.openAdd) { this.openAdd = false; add(); }
  }
  private renderYoutubeAccess(box: HTMLElement) {
    let state: YoutubeAccessView | undefined, draft = '', busy = false;
    const current = () => !this.closed && box.isConnected;
    box.createEl('h3', { text: uiText("YouTube 稳定连接") });
    box.createEl('p', { text: uiText("可选配置一次官方 API 密钥，直接获取公开频道更新，减少网页登录验证的影响。未配置时继续使用 RSS 和公开主页。") });
    const help = box.createEl('a', { text: uiText("打开 Google 配置页面"), href: 'https://console.cloud.google.com/apis/library/youtube.googleapis.com' }); help.target = '_blank'; help.rel = 'noopener noreferrer';
    const message = box.createEl('p', { attr: { role: 'status', 'aria-label': uiText("YouTube官方接口状态") }, text: uiText("正在读取连接状态…") });
    const field = new Setting(box).setName(uiText("YouTube API 密钥")).setDesc(uiText("仅保存在所连接后台的本地配置，不会回显。填写后请验证并保存。"));
    let inputEl: HTMLInputElement;
    field.addText(input => { inputEl = input.inputEl; inputEl.type = 'password'; inputEl.autocomplete = 'off'; inputEl.setAttribute('aria-label', uiText("YouTube API密钥")); input.onChange(value => { draft = value; controls(); }); });
    const actions = new Setting(box); actions.settingEl.addClass('sw-youtube-access-actions'); let saveButton: HTMLButtonElement, clearButton: HTMLButtonElement;
    const controls = () => { inputEl.disabled = busy; saveButton.disabled = busy || !state || !draft.trim(); clearButton.disabled = busy || !state?.configured; };
    const show = (next: YoutubeAccessView) => {
      state = next;
      message.textContent = next.configured ? uiText("{0} · 本配额日请求 {1}/{2}{3}", next.paused ? uiText("官方接口今日暂停，其他路线继续尝试") : uiText("官方接口已配置，下轮检查优先使用"), next.requestsToday, next.dailyLimit, next.lastError ? ` · ${next.lastError}` : '') : uiText("尚未配置官方接口，当前使用 RSS 和公开主页；临时受限会自动重试。"); controls();
    };
    const submit = async (clear: boolean) => {
      if (busy || !state || !current()) return; busy = true; controls();
      try {
        const input = youtubeAccessUpdateSchema.parse(clear ? { revision: state.revision, clear: true } : { revision: state.revision, key: draft });
        const next = youtubeAccessViewSchema.parse(await this.plugin.service('/v1/youtube/access', input, this.connection));
        if (!current()) return; draft = ''; inputEl.value = ''; show(next); new Notice(clear ? uiText("已关闭YouTube官方接口，继续使用现有路线") : uiText("YouTube官方接口已验证并保存"));
      } catch (error) { if (current()) message.textContent = friendlyError(error); }
      finally { busy = false; if (current()) controls(); }
    };
    actions.addButton(button => { saveButton = button.buttonEl; button.setButtonText(uiText("验证并保存YouTube密钥")).onClick(() => void submit(false)); })
      .addButton(button => { clearButton = button.buttonEl; button.setButtonText(uiText("移除本地YouTube密钥")).onClick(() => void submit(true)); });
    controls();
    void this.plugin.service('/v1/youtube/access', undefined, this.connection).then(value => { if (current()) show(youtubeAccessViewSchema.parse(value)); }).catch(() => { if (current()) message.textContent = uiText("官方接口状态暂不可读，请核对后台连接和版本；现有订阅配置保留。"); });
  }
  onClose() { this.closed = true; clearTimeout(this.timer); this.contentEl.empty(); }
}
function friendlyError(error: unknown): string {
  if (error && typeof error === 'object' && 'issues' in error) {
    const issues = (error as { issues: { message: string }[] }).issues;
    return [...new Set(issues.map(issue => uiText(issue.message)))].slice(0, 4).join(uiText('；'));
  }
  return error instanceof Error ? uiText(error.message) : uiText("操作未完成");
}
class AddSourceModal extends Modal {
  private closed = false;
  constructor(app: App, private plugin: SourceWorkbench, private connection: Settings, private categories: SourceCategory[], private sources: SubscriptionConfig[], private save: (config: SubscriptionConfig, categories: SourceCategory[]) => Promise<void>) {
    super(app); this.categories = structuredClone(categories);
  }
  onOpen() {
    this.contentEl.createEl('h2', { text: uiText("添加来源") });
    this.contentEl.createEl('p', { text: uiText("选择平台，粘贴账号主页或订阅地址，验证成功后选择分类。") });
    let kind='auto'; let address = ''; let identified: ResolvedSource | null = null; let generation = 0; let name = ''; let categoryId = 'leisure'; let enabled = true; let busy = false;
    const status = this.contentEl.createEl('p', { attr: { role: 'status' } });
    const preview = this.contentEl.createDiv();
    new Setting(this.contentEl).setName(uiText("平台")).addDropdown(input=>{for(const [id,label] of Object.entries({auto:'RSS / Atom · YouTube · Bilibili',bluesky:'Bluesky',mastodon:'Mastodon',peertube:'PeerTube',newsletter:'Newsletter / Substack',podcast:'Podcast RSS'}))input.addOption(id,label);input.onChange(value=>{kind=value;identified=null;generation++;preview.empty();status.textContent='';});});
    new Setting(this.contentEl).setName(uiText("来源地址")).addText(input => {
      input.inputEl.type = 'password'; input.inputEl.setAttribute('aria-label',uiText("来源地址")); input.setPlaceholder(uiText("RSS / Atom / YouTube 主页 / B站 UP 主页"));
      input.onChange(value => { address = value.trim(); identified = null; generation++; preview.empty(); status.textContent = ''; });
    });
    const draw = () => {
      preview.empty(); if (!identified) return;
      preview.createEl('p', { text: uiText("已识别：{0} · {1}", {wechat:uiText("微信公众号"),youtube:'YouTube',bilibili:uiText("B站"),rss:'RSS / Atom'}[identified.platform], identified.name) });
      if (identified.platform === 'bilibili') preview.createEl('p', { text: identified.feedUrl.includes('/bilibili/user/video/') ? uiText("将通过已配置的 RSSHub 检查视频更新；可修改显示名称。") : uiText("UP 主页已识别。能否读取最新视频，以保存后的采集回执为准；可修改显示名称。") });
      new Setting(preview).setName(uiText("来源名称")).addText(input => { input.inputEl.setAttribute('aria-label',uiText("来源名称")); input.setValue(name).onChange(value => { name = value.trim(); }); });
      new Setting(preview).setName(uiText("分类")).addDropdown(input => {
        input.selectEl.setAttribute('aria-label',uiText("新来源分类"));
        for (const category of this.categories) input.addOption(category.id, category.name);
        input.setValue(categoryId).onChange(value => { categoryId = value; });
      });
      new Setting(preview).addButton(button => button.setButtonText(uiText("新建分类")).onClick(() => {
        new CategoryNameModal(this.app, nextName => {
          const category: SourceCategory = { id: `cat-${crypto.randomUUID()}`, name: nextName, topic: 'leisure' };
          categoriesSchema.parse([...this.categories, category]); this.categories.push(category); categoryId = category.id; draw();
        }).open();
      }));
      new Setting(preview).setName(uiText("自动检查")).addToggle(input => { input.toggleEl.setAttribute('aria-label',uiText("新来源自动检查")); input.setValue(enabled).onChange(value => { enabled = value; }); });
      new Setting(preview).setDesc(uiText("点击后保存此来源及当前订阅窗口中的修改；自动检查仅在材料服务运行时进行。")).addButton(button => button.setButtonText(uiText("添加订阅")).setCta().onClick(async () => {
        if (!identified || busy) return; busy = true; button.setDisabled(true);
        try {
          const category = this.categories.find(category => category.id === categoryId)!;
          await this.save({ ...makeSourceConfig(identified, category, name), enabled }, this.categories);
          if (!this.closed) this.close();
        } catch (error) { if (!this.closed) status.textContent = friendlyError(error); }
        finally { busy = false; if (!this.closed) button.setDisabled(false); }
      }));
    };
    new Setting(this.contentEl).addButton(button => button.setButtonText(uiText("识别来源")).setCta().onClick(async () => {
      if (busy) return; busy = true; button.setDisabled(true); const current = ++generation; identified = null; preview.empty(); status.textContent = uiText("正在识别来源…");
      try {
        const result = resolvedSourceSchema.parse(await this.plugin.service('/v1/sources/resolve', kind==='auto'?{input:address}:{input:address,kind}, this.connection));
        if (this.closed || generation !== current) return; identified = useConfiguredBilibiliFeed(result, this.sources); name = result.name; status.textContent = ''; draw();
      } catch (error) { if (!this.closed && generation === current) status.textContent = friendlyError(error); }
      finally { busy = false; if (!this.closed) button.setDisabled(false); }
    }));
    this.contentEl.append(status, preview);
  }
  onClose() { this.closed = true; this.contentEl.empty(); }
}
class CategoryNameModal extends Modal {
  constructor(app: App, private submit: (name: string) => void) { super(app); }
  onOpen() {
    this.contentEl.createEl('h2', { text: uiText("新建分类") }); let name = '';
    new Setting(this.contentEl).setName(uiText("分类名称")).addText(input => {
      input.inputEl.setAttribute('aria-label',uiText("分类名称")); input.setPlaceholder(uiText("例如 美食、娱乐、科技")).onChange(value => { name = value.trim(); });
    });
    const status = this.contentEl.createEl('p', { attr: { role: 'status' } });
    new Setting(this.contentEl).addButton(button => button.setButtonText(uiText("创建分类")).setCta().onClick(() => {
      try { if (!name || name.length > 60) throw new Error(uiText("请输入 1–60 字的分类名称")); this.submit(name); this.close(); }
      catch (error) { status.textContent = friendlyError(error); }
    }));
  }
  onClose() { this.contentEl.empty(); }
}
class CategoriesModal extends Modal {
  private closed = false;
  constructor(app: App, private categories: SourceCategory[], private sources: SubscriptionConfig[], private save: (categories: SourceCategory[]) => Promise<void>) {
    super(app); this.categories = structuredClone(categories);
  }
  onOpen() {
    this.contentEl.createEl('h2', { text: uiText("管理分类") });
    this.contentEl.createEl('p', { text: uiText("可以创建和改名。删除自建分类前，请先把其中来源移到其他分类；正文和阅读进度保留。") });
    const rows = this.contentEl.createDiv(); const status = this.contentEl.createEl('p', { attr: { role: 'status' } });
    const draw = () => {
      rows.empty();
      for (const category of this.categories) {
        const count = this.sources.filter(source => (source.categoryId ?? source.topic) === category.id).length;
        const row = new Setting(rows).setName(category.name).setDesc(uiText("{0} 个来源", count)).addText(input => {
          input.inputEl.setAttribute('aria-label',uiText("{0}分类名称", category.name)); input.setValue(category.name).onChange(value => { category.name = value.trim(); });
        });
        if (category.id.startsWith('cat-')) row.addButton(button => button.setButtonText(uiText("删除分类")).onClick(() => {
          if (count) { status.textContent = uiText("请先移动这个分类中的来源并保存，再删除分类。"); return; }
          this.categories = this.categories.filter(item => item.id !== category.id); draw();
        }));
      }
    };
    draw();
    new Setting(this.contentEl).addButton(button => button.setButtonText(uiText("新建分类")).onClick(() => new CategoryNameModal(this.app, name => {
      const category: SourceCategory = { id: `cat-${crypto.randomUUID()}`, name, topic: 'leisure' };
      categoriesSchema.parse([...this.categories, category]); this.categories.push(category); draw();
    }).open())).addButton(button => button.setButtonText(uiText("保存分类")).setCta().onClick(async () => {
      button.setDisabled(true);
      try { await this.save(categoriesSchema.parse(this.categories)); if (!this.closed) this.close(); }
      catch (error) { if (!this.closed) status.textContent = friendlyError(error); }
      finally { if (!this.closed) button.setDisabled(false); }
    }));
  }
  onClose() { this.closed = true; this.contentEl.empty(); }
}
class ReadingFolderPicker extends SuggestModal<string>{
  private paths:string[]=[];
  constructor(app:App,roots:string[],private choose:(path:string)=>void){super(app);this.setPlaceholder(uiText("选择库内已有的独立阅读文件夹"));
    const visit=(folder:TFolder)=>{for(const child of folder.children){if(!(child instanceof TFolder))continue;try{readingRoot(child.path);}catch{continue;}try{storageRoot(child.path,app.vault.configDir,roots);this.paths.push(child.path);}catch{}if(roots.some(root=>child.path===root||child.path.startsWith(root+'/'))||child.path===app.vault.configDir)continue;visit(child);}};visit(app.vault.getRoot());
  }
  getSuggestions(query:string){return this.paths.filter(path=>path.toLowerCase().includes(query.toLowerCase())).sort((a,b)=>a.localeCompare(b));}
  renderSuggestion(path:string,el:HTMLElement){el.setText(path);}
  onChooseSuggestion(path:string){this.choose(path);}
}
class WorkbenchSettings extends PluginSettingTab {
  constructor(app: App, private plugin: SourceWorkbench) { super(app, plugin); }
  display() {
    this.renderInto(this.containerEl);
  }
  renderInto(container:HTMLElement,selected?:SettingsSection) {
    container.empty();
    container.addClass('sw-settings-content');
    new Setting(container).setName(uiText("{0}设置", uiText(WORKBENCH_NAME))).setHeading();
    container.createEl('p',{cls:'sw-muted',text:uiText("按用途展开设置。修改先保留为草稿，点击底部保存后生效；关闭窗口放弃本次未保存修改。")});
    const group=(key:SettingsSection,name:string,description:string,open=false)=>{const section=container.createEl('details',{cls:'sw-settings-group'});section.open=selected?key===selected:open;section.dataset.section=key;section.createEl('summary',{text:name});section.createEl('p',{cls:'sw-muted',text:description});return section;};
    const storage=group('storage',uiText("阅读目录与文件保存"),uiText("选择存储位置，保留正文、原件和阅读进度。"),true);
    const connection=group('connection',uiText("订阅连接与自动同步"),uiText("连接本机材料服务；同步已采集内容不会调用模型。"),true);
    const daily=group('daily',uiText("今日阅读与短导读"),uiText("可选功能。阅读预算只影响今日选读清单。"));
    const history=group('history',uiText('拾遗设置'),uiText('设置每天补读的数量、题材和轮换方式。'));
    const incoming=group('incoming',uiText('来讯设置'),uiText('配置来讯和今日选读里默认看到的订阅材料。'));
    const exploration=group('exploration',uiText("兴趣与主动发现"),uiText("寻找关注范围之外的内容，检索与AI筛选按已有配置调用。"));
    const projects=group('projects',uiText('见微设置'),uiText('自定义你想从项目中学习的内容。'));
    const x=group('x',uiText("X账号与搜索"),uiText("使用自己的账号或已配置渠道；搜索与发现共用每日推荐上限。"));
    const updates=group('updates',uiText("版本与更新"),uiText("社区版通过 Obsidian 的官方渠道更新。"));
    const claudian=group('claudian',uiText("Claudian 接续"),uiText("Claudian 更新后，在这里重新验证接续接口。"));
    const footer=container.createDiv({cls:'sw-settings-footer'});
    const draft=structuredClone(this.plugin.settings);
    let corpusLocation=draft.archiveDirectory||draft.directory;
    new Setting(storage).setName(uiText("界面语言")).addDropdown(input=>input.addOption('system',uiText('跟随 Obsidian')).addOption('en','English').addOption('zh','简体中文').setValue(draft.interfaceLanguage).onChange(v=>{draft.interfaceLanguage=v as Settings['interfaceLanguage'];}));
    const claudianStatus=claudian.createEl('p',{attr:{role:'status','aria-label':uiText("Claudian 验证结果")},text:this.plugin.claudianStatus});
    new Setting(claudian).setName(uiText("验证当前 Claudian")).setDesc(uiText("检查会话、草稿保护和发送接口；通过后立即保存，无需点击底部保存配置。不会发送消息或调用模型。接口不兼容时显示具体原因。")).addButton(button=>button.setButtonText(uiText("验证 Claudian 接续")).onClick(async()=>{button.setDisabled(true);claudianStatus.setText(uiText("正在验证 Claudian 接续接口…"));try{const message=await this.plugin.verifyClaudian();claudianStatus.setText(message);new Notice(message);}catch(error){const message=friendlyError(error);claudianStatus.setText(uiText("验证未通过：{0}", message));new Notice(message);}finally{button.setDisabled(false);}}));
    const limit=(parent:HTMLElement,name:string,description:string,value:number,min:number,max:number,change:(n:number)=>void)=>{
      new Setting(parent).setName(name).setDesc(description).addText(input=>{
        input.inputEl.type='number';input.inputEl.min=String(min);input.inputEl.max=String(max);input.inputEl.setAttribute('aria-label',name);
        input.setValue(String(value)).onChange(raw=>change(raw.trim()?Number(raw):NaN));
      });
    };
    limit(history,uiText('历史精选每日上限'),uiText('1–12 项，默认 2 项。从次日清单开始按新配置选取。'),draft.historyMaxItems,1,maxHistoryItems,n=>{draft.historyMaxItems=n;});
    limit(history,uiText('拾遗回看天数'),uiText('填写 0 时查看全部历史。'),draft.historyPreferences.lookback,0,3650,n=>{draft.historyPreferences.lookback=n;});
    new Setting(history).setName(uiText('拾遗顺序')).addDropdown(input=>input.addOption('balanced',uiText('兼顾价值与轮换')).addOption('oldest',uiText('优先更早')).addOption('recent',uiText('优先较近')).setValue(draft.historyPreferences.order).onChange(raw=>{draft.historyPreferences.order=raw as Settings['historyPreferences']['order'];}));
    new Setting(history).setName(uiText('纳入稍后读')).addToggle(input=>input.setValue(draft.historyPreferences.includeLater).onChange(value=>{draft.historyPreferences.includeLater=value;}));
    new Setting(incoming).setName(uiText('来讯排序')).addDropdown(input=>input.addOption('sources',uiText('按来源分组')).addOption('newest',uiText('按发布时间倒序')).setValue(draft.updatesPreferences.order).onChange(raw=>{draft.updatesPreferences.order=raw as Settings['updatesPreferences']['order'];}));
    limit(incoming,uiText('每组先展示几条'),uiText('用于按来源分组，展开可以查看其余更新。'),draft.updatesPreferences.preview,1,20,n=>{draft.updatesPreferences.preview=n;});
    for(const [section,prefs] of [[history,draft.historyPreferences],[incoming,draft.updatesPreferences]] as const){
      for(const [key,label] of [['include','匹配关键词'],['exclude','排除关键词']] as const)
        new Setting(section).setName(uiText(label)).setDesc(uiText('用逗号或换行分隔，在标题和已有正文中匹配。')).addTextArea(input=>{
          input.inputEl.maxLength=600;input.inputEl.setAttribute('aria-label',uiText(label));input.setValue(prefs[key]).onChange(value=>{prefs[key]=value;});
        });
      const choices=section.createEl('details');
      choices.createEl('summary',{text:uiText('限定题材')});
      choices.createEl('p',{text:uiText('全部关闭时显示所有题材。'),cls:'sw-muted'});
      for(const topic of topics)new Setting(choices).setName(uiText(topicLabels[topic])).addToggle(input=>input.setValue(prefs.topics.includes(topic)).onChange(on=>{prefs.topics=on?[...prefs.topics,topic]:prefs.topics.filter(id=>id!==topic);}));
    }
    new Setting(updates).setName(uiText("当前版本 v{0}", this.plugin.manifest.version)).setDesc(uiText("请在 Obsidian 的第三方插件页面检查和安装更新。"));
    const issueRow=this.plugin.configurationIssue?storage.createEl('p',{text:this.plugin.configurationIssue,cls:'sw-gap'}):null;
    const pathRow=new Setting(storage).setName(uiText('语料库路径')).setDesc(uiText('使用 Vault 内的相对路径，或库外专用文件夹的绝对路径。'));
    new Setting(storage).setName(uiText('知识库路径')).setDesc(uiText('填入 Vault 内或库外的专用文件夹。留空时沿用旧 08_LLM Wiki 接续协议。')).addText(input=>{
      input.inputEl.setAttribute('aria-label',uiText('知识库路径'));
      input.setPlaceholder('Guanlan Wiki').setValue(draft.wikiLocation).onChange(value=>{draft.wikiLocation=value;showPreview();});
    });

    const preview=storage.createDiv({cls:'sw-muted'});preview.setAttribute('aria-label',uiText("存储位置预览"));
    const showPreview=()=>{
      preview.empty();try{
        const {directory,archiveDirectory}=this.plugin.corpusLocation(corpusLocation,draft.directory);
        const dir=storageRoot(directory,this.app.vault.configDir);
        const destination=archiveDirectory?path.join(archiveDirectory,dir):this.app.vault.getName()+' / '+dir;
        preview.createEl('p',{text:uiText('材料保存到 {0}',destination)});
        preview.createEl('p',{text:uiText('新知识产物保存到 {0}',draft.wikiLocation.trim()||'08_LLM Wiki')});
      }catch(error){preview.createEl('p',{cls:'sw-gap',text:friendlyError(error)});}
    };
    pathRow.addText(input=>{input.setValue(corpusLocation);input.inputEl.setAttribute('aria-label',uiText('语料库路径'));input.onChange(value=>{corpusLocation=value;showPreview();});pathRow.addButton(button=>button.setButtonText(uiText("选择已有文件夹")).onClick(()=>new ReadingFolderPicker(this.app,this.plugin.readingDirectories,folder=>{corpusLocation=folder;input.setValue(folder);showPreview();}).open()));});
    if(this.plugin.canCopyCorpus)new Setting(storage).setName(uiText('复制当前语料库到库外')).setDesc(uiText('把上方路径填成库外绝对路径。复制并校验后切换，旧库保留供回退。')).addButton(button=>button.setButtonText(uiText('复制并切换')).onClick(async()=>{
      button.setDisabled(true);
      try{const copy=await this.plugin.migrateVaultCorpus(corpusLocation);new Notice(uiText('已校验并复制 {0} 个文件，现已切换语料库。',copy.files));this.renderInto(container,'storage');}
      catch(error){new Notice(friendlyError(error));}finally{button.setDisabled(false);}
    }));
    showPreview();
    type TextKey = { [K in keyof Settings]: Settings[K] extends string ? string extends Settings[K] ? K : never : never }[keyof Settings];
    const fields: [TextKey,string,string][] = [['serviceUrl',uiText("材料服务地址"),uiText("使用当前运行实例的地址。")],['serviceToken',uiText("材料服务令牌"),uiText("保存在本机，按实际服务数据目录取得。")],['guideUrl',uiText("轻处理模型 API 基础地址"),uiText("用于每日精选与短导读的 DeepSeek Flash 或兼容接口基础地址。")],['guideModel',uiText("轻处理模型名称"),uiText("按提供方控制台填实际模型名。每批最多12篇、每篇前2400字符。")],['guideKey',uiText("轻处理模型 API Key"),uiText("点击生成 AI 精选时发送候选摘选；仅用在所配置提供方。密钥保存在本仓库插件配置中，若同步配置目录，密钥也会随之同步。")]];
    for (const [key,name,description] of fields) new Setting(key.startsWith('service')?connection:daily).setName(name).setDesc(description).addText(input => {
      input.setValue(draft[key]);input.inputEl.setAttribute('aria-label',name); if (/Token|Key/.test(key)) input.inputEl.type = 'password';
      input.onChange(value=>{draft[key]=value;});
    });

    new Setting(connection).setName(uiText("自动同步订阅")).setDesc(uiText("打开 Obsidian、打开工作台和定时检查时同步新材料；后台同步不调用 AI。")).addToggle(input => { input.toggleEl.setAttribute('aria-label', uiText("自动同步订阅")); input.setValue(draft.autoSync).onChange(value => { draft.autoSync = value; }); });
    new Setting(connection).setName(uiText("自动同步间隔")).setDesc(uiText("1～60分钟，默认5分钟；来源抓取间隔在订阅中设置。")).addText(input => { input.inputEl.type='number'; input.inputEl.setAttribute('aria-label',uiText("自动同步间隔")); input.setValue(String(draft.syncIntervalMinutes)).onChange(value=>{draft.syncIntervalMinutes=value.trim()?Number(value):NaN;}); });
    for (const [key, name, description] of [['dailyBudget', uiText("每日正文阅读预算"), uiText("5～180分钟；视频观看时间未知，另列更新。")], ['dailyMaxItems', uiText("每日主要材料上限"), uiText("1～5项；默认3项，没有合适正文时少选。")], ['dailyAiLimit', uiText("每日 AI 批次上限"), uiText("1～5批；默认1批。失败和结果未知也计入；已有结果复用不计新增调用。")]] as const) new Setting(daily).setName(name).setDesc(description).addText(input => {
      input.inputEl.type = 'number'; input.inputEl.setAttribute('aria-label', name); input.setValue(String(draft[key])).onChange(value => { draft[key] = value.trim() ? Number(value) : NaN; });
    });
    new Setting(daily).setName(uiText("学习目标与起点")).setDesc(uiText("用于 AI 阅读价值评分；可以修改，旧导读仍保留但不沿用旧目标评分。")).addTextArea(input => { input.inputEl.setAttribute('aria-label', uiText("学习目标与起点")); input.inputEl.maxLength = 2000; input.setValue(draft.learningGoals).onChange(value => { draft.learningGoals = value; }); });
    new Setting(daily).setName(uiText("同步后自动生成 AI 精选")).setDesc(uiText("默认关闭。开启且配置轻处理模型后，每次同步按每日上限处理；相同批次复用，失败或结果未知不会重发。")).addToggle(input => { input.toggleEl.setAttribute('aria-label', uiText("同步后自动生成 AI 精选")); input.setValue(draft.autoDailyAi).onChange(value => { draft.autoDailyAi = value; }); });

    new Setting(exploration).setName(uiText('每日自动远眺')).setDesc(uiText('Obsidian 运行时查当天，缺额用公开来源补齐。')).addToggle(input=>input.setValue(draft.autoExplore).onChange(value=>{draft.autoExplore=value;}));
    new Setting(projects).setName(uiText('自动生成见微报告')).setDesc(uiText('Obsidian 运行时每天生成一份。模型调用由你的接口计费。')).addToggle(input=>input.setValue(draft.projectAuto).onChange(value=>{draft.projectAuto=value;}));
    new Setting(projects).setName(uiText('想看哪些项目')).setDesc(uiText('可填写你要学习的主题、应用场景和作品类型。')).addTextArea(input=>{
      input.inputEl.maxLength=1400;input.inputEl.setAttribute('aria-label',uiText('想看哪些项目'));input.setValue(draft.projectInterests).onChange(value=>{draft.projectInterests=value;});
    });
    new Setting(exploration).setName(uiText("远眺每日条数")).setDesc(uiText("可填 11–30 条，默认 12 条。当天已开始的批次沿用原目标，修改次日生效。")).addText(input=>{
      input.inputEl.type='number'; input.inputEl.min=String(minDiscoveryTarget); input.inputEl.max=String(maxDiscoveryTarget);
      input.inputEl.setAttribute('aria-label',uiText("远眺每日条数"));
      input.setValue(String(draft.explorationMaxItems)).onChange(value=>{draft.explorationMaxItems=value.trim()?Number(value):NaN;});
    });
    for(const topic of discoveryTopics)new Setting(exploration).setName(uiText(topic.name)).setDesc(uiText("纳入远眺。")).addToggle(input=>{input.toggleEl.setAttribute('aria-label',uiText("发现板块：{0}", uiText(topic.name)));input.setValue(draft.discoveryTopics.includes(topic.id)).onChange(value=>{const next=value?[...draft.discoveryTopics.filter(id=>id!==topic.id),topic.id]:draft.discoveryTopics.filter(id=>id!==topic.id);if(!next.some(id=>id!=='industry')){new Notice(uiText("请至少保留一个行业动态以外的主题。"));input.setValue(true);return;}draft.discoveryTopics=next;});});
    new Setting(exploration).setName(uiText("探索检索渠道")).setDesc(uiText("DeepSeek原生联网复用上方模型Key，无需另买搜索服务，会产生模型用量；公开检索以技术社区为主；Tavily需要搜索Key。")).addDropdown(input => { input.selectEl.setAttribute('aria-label',uiText("探索检索渠道")); input.addOption('deepseek-web',uiText("DeepSeek原生联网")).addOption('public',uiText("免Key技术社区检索")).addOption('tavily',uiText("Tavily网页检索")).setValue(draft.searchProvider).onChange(value=>{draft.searchProvider=value as Settings['searchProvider'];}); });
    new Setting(exploration).setName(uiText("搜索 API Key")).setDesc(uiText("仅Tavily需要；本地保存，发送到该检索提供方。")).addText(input=>{input.inputEl.type='password';input.inputEl.setAttribute('aria-label',uiText("搜索 API Key"));input.setValue(draft.searchKey).onChange(value=>{draft.searchKey=value;});});
    new Setting(exploration).setName(uiText("探索关键词")).setDesc(uiText("1～2行补充偏好；开启板块中的任一方向即可相关，不要求所有关键词同时命中。原生联网适合跨板块发现，公开技术社区覆盖较窄。")).addTextArea(input=>{input.inputEl.setAttribute('aria-label',uiText("探索关键词"));input.inputEl.maxLength=500;input.setValue(draft.searchQueries===settingsDefaults.searchQueries?uiText(settingsDefaults.searchQueries):draft.searchQueries).onChange(value=>{draft.searchQueries=value;});});
    new Setting(exploration).setName(uiText("探索兴趣与内容偏好")).setDesc(uiText("关注哪些方向、希望看什么形式的内容；与每日正文阅读的学习起点分别保存。")).addTextArea(input=>{input.inputEl.setAttribute('aria-label',uiText("探索兴趣与内容偏好"));input.inputEl.maxLength=2000;input.setValue(draft.explorationGoals===settingsDefaults.explorationGoals?uiText(settingsDefaults.explorationGoals):draft.explorationGoals).onChange(value=>{draft.explorationGoals=value;});});

    new Setting(x).setName(uiText("X 搜索方式")).setDesc(uiText("X 的候选与其他网站一起排名。")).addDropdown(input=>input.addOption('mixed',uiText("按远眺主题")).addOption('x',uiText("按自定义兴趣组")).setValue(draft.recommendationMode).onChange(v=>{draft.recommendationMode=v as Settings['recommendationMode'];}));
    new Setting(x).setName(uiText("X 兴趣组")).setDesc(uiText("每行填写 名称 | 条数 | 板块 | 关键词或 @作者。可设 1–3 组。")).addTextArea(input=>input.setValue(draft.xProfile).onChange(v=>{draft.xProfile=v;}));
    new Setting(x).setName(uiText("允许更多组内候选参与排序")).addToggle(input=>input.setValue(draft.xFill).onChange(v=>{draft.xFill=v;}));
    new Setting(x).setName(uiText("加入X热门搜索")).setDesc(uiText("按开启板块搜索近七天Top帖子，每日最多三个首页。免费接法使用你自己的X账号，与其他渠道共用每日推荐上限。")).addToggle(input=>{input.toggleEl.setAttribute('aria-label',uiText("加入X热门搜索"));input.setValue(draft.xEnabled).onChange(value=>{draft.xEnabled=value;});});
    new Setting(x).setName(uiText("X接入方式")).setDesc(uiText("默认免费账号接入；SocialData保留为可选付费渠道，不会自动切换或代充值。AI筛选仍使用已有模型连接。")).addDropdown(input=>{input.selectEl.setAttribute('aria-label',uiText("X接入方式"));input.addOption('free',uiText("免费 · 自己的X账号")).addOption('socialdata',uiText("SocialData · 付费")).setValue(draft.xProvider).onChange(value=>{draft.xProvider=value as Settings['xProvider'];});});
    new Setting(x).setName(uiText("免费X账号连接")).setDesc(uiText("打开专用登录窗口，完成登录后只在本机保存X登录状态。登录失效时可再次连接，不用在聊天里发送凭据。")).addButton(button=>button.setButtonText(uiText("连接X账号")).onClick(async()=>{button.setDisabled(true);try{await this.plugin.service('/v1/exploration/x/free/login',{},parseSettings(draft));new Notice(uiText("请在专用X窗口完成登录，随后点击检查X连接"));}catch(error){new Notice(friendlyError(error));}finally{button.setDisabled(false);}}));
    new Setting(x).setName('SocialData API Key').setDesc(uiText("仅选择付费渠道时使用。当前因最低充值门槛暂缓；免费接法不需要此Key，也不调用此接口。")).addText(input=>{input.inputEl.type='password';input.inputEl.setAttribute('aria-label','SocialData API Key');input.setValue(draft.socialDataKey).onChange(value=>{draft.socialDataKey=value;});});
    new Setting(x).setName(uiText("X连接与用量")).setDesc(uiText("免费渠道查看本日搜索与缓存状态。选择SocialData时查看$0.50月度调用阈值；实际最低充值额度以支付页为准。")).addButton(button=>button.setButtonText(uiText("检查X连接")).onClick(async()=>{button.setDisabled(true);try{new Notice(await this.plugin.refreshXStatus(parseSettings(draft)));}catch(error){new Notice(friendlyError(error));}finally{button.setDisabled(false);}}));
    const errorRow=footer.createEl('p',{cls:'sw-gap'});errorRow.setAttribute('aria-label',uiText("配置保存结果"));
    new Setting(footer).setName(uiText("保存配置")).setDesc(uiText("修改后点击保存；正在处理的材料继续保存到发起操作时的目录。")).addButton(button=>button.setButtonText(uiText("保存配置")).setCta().onClick(async()=>{button.setDisabled(true);try{await this.plugin.applySettings({...draft,...this.plugin.corpusLocation(corpusLocation,draft.directory)});errorRow.setText(uiText("配置已保存"));issueRow?.remove();showPreview();new Notice(uiText("配置已保存"));}catch(error){const message=settingsError(error, uiText);errorRow.setText(message);new Notice(message);}finally{button.setDisabled(false);}}));
    new Setting(connection).setName(uiText("检查服务连接")).addButton(button => button.setButtonText(uiText("检查连接")).onClick(async () => {button.setDisabled(true); try { const status = await this.plugin.service('/v1/status',undefined,parseSettings(draft)) as { subscriptions?: string }; new Notice(uiText("本地材料服务连接成功；{0}", status.subscriptions === 'configured' ? uiText("订阅已配置，实际结果见来源订阅") : uiText("更新收集器尚未配置"))); } catch(error) { new Notice(error instanceof Error ? error.message : uiText("连接失败")); } finally{button.setDisabled(false);} }));
  }
}
