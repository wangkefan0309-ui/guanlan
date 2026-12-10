import { z } from 'zod';
import { canonicalIdentity, checkReadingPath, coverageLabels, decodeBase64, escapeLine, feedSchema, hash, itemSchema, materialSchema, materialVersion, readingRoot, safeLink, stateSchema, topicLabels } from './model';
import type { FileStore, Material, ReadingItem } from './model';
import { beijingDate, makeDailyPlan, itemKey, type DailyOptions, type ReviewReceipt, type ReviewResponse } from './daily';
import { reviewReceiptSchema, reviewRequestSchema, reviewResponseSchema } from './daily-model';
import { historyCandidates, selectHistoryDay, type HistoryOptions, type HistoryArchive } from './history';
import { extendsArticleSummary, fullTextArticleIdentity, fullTextArticleUrl, type ClipResult } from './direct-clipper';
import type { FullTextResult, MaterialKey } from './phase35-contract';
import { publicationItems } from './subscription-days';
import { articleMatches } from './reading-preferences';
import { assembleItem, checkBodyPath, PoolBodies, poolIndexSchema, summarizeItem, type PoolIndex, type ReadingItemSummary } from './pool-storage';
export { estimateMinutes } from './daily';

const legacyByline = '---\nauthor: Silas\n---\n\n';

function latestSummary(state: PoolIndex, matches: (item: ReadingItemSummary) => boolean): ReadingItemSummary | undefined {
  for (let index = state.items.length - 1; index >= 0; index--) {
    const item = state.items[index]!;
    if (matches(item)) return item;
  }
}

function keepsFullArticle(state: PoolIndex, material: Material, identity: string): boolean {
  return material.kind === 'article' && material.coverage !== 'full'
    && latestSummary(state, item => canonicalIdentity(item.identity) === identity)?.coverage === 'full';
}

export class ReadingLibrary {
  private queue: Promise<unknown> = Promise.resolve();
  private pendingOperations = 0;
  get busy(){return this.pendingOperations>0;}
  private state: PoolIndex | null = null;
  private savedIndex: string | null = null;
  private loadedLegacySnapshot: string | null = null;
  private legacyBodies = new Map<string, string>();
  private bodies: PoolBodies;
  readonly root: string;
  constructor(private files: FileStore, root: string, private now = () => new Date().toISOString()) {
    this.root = readingRoot(root);
    this.bodies = new PoolBodies(files, this.root);
  }
  private serial<T>(work: () => Promise<T>): Promise<T> {
    this.pendingOperations++;const result = this.queue.then(work).finally(()=>{this.pendingOperations--;}); this.queue = result.catch(() => {}); return result;
  }
  private get indexPath() { return `${this.root}/_工作台/state.json`; }

  private async load(): Promise<PoolIndex> {
    if (this.state) return this.state;
    const contents = await this.files.read(this.indexPath);
    const raw = contents === null ? { schema: 2, items: [] } : JSON.parse(contents);
    let candidate: PoolIndex;
    const legacyBodies = new Map<string, string>();
    let legacySnapshot: string | null = null;
    if (raw?.schema === 1) {
      const legacy = stateSchema.parse(raw);
      legacySnapshot = contents;
      const summarize = async (item: ReadingItem) => {
        const summary = summarizeItem(item, this.root, await hash(item.body));
        const path = summary.bodyPath!;
        if (legacyBodies.has(path) && legacyBodies.get(path) !== item.body) throw new Error('旧索引正文版本冲突');
        legacyBodies.set(path, item.body);
        return summary;
      };
      const items = await Promise.all(legacy.items.map(summarize));
      const trash = await Promise.all(legacy.trash.map(async entry => ({ ...entry, item: await summarize(entry.item) })));
      candidate = { ...legacy, schema: 2, items, trash };
    } else {
      candidate = poolIndexSchema.parse(raw);
    }
    // Persisted paths must remain inside this library, including after a manual state edit.
    for (const item of [...candidate.items, ...candidate.trash.map(entry => entry.item)]) {
      checkReadingPath(this.root, item.path);
      if (item.originalPath) checkReadingPath(this.root, item.originalPath);
      if (item.bodyPath !== undefined) checkBodyPath(this.root, item.bodyPath);
    }
    for (const dialogue of candidate.dialogues) checkReadingPath(this.root, dialogue.path);
    for (const receipt of candidate.reviews) if (receipt.path) checkReadingPath(this.root, receipt.path);
    this.savedIndex = contents;
    this.loadedLegacySnapshot = legacySnapshot;
    this.legacyBodies = legacyBodies;
    this.state = candidate; return candidate;
  }

  private async commit(next: PoolIndex, canCommit?: () => boolean): Promise<boolean> {
    if (this.loadedLegacySnapshot !== null) {
      const backupPath = `${this.root}/_工作台/state.v1.backup.json`;
      if (await this.files.read(backupPath) === null) {
        await this.files.write(backupPath, this.loadedLegacySnapshot, null);
      }
    }
    for (const [path, body] of this.legacyBodies) await this.bodies.write(path, body);
    const contents = JSON.stringify(next);
    if (canCommit && !canCommit()) return false;
    try {
      await this.files.write(this.indexPath, contents, this.savedIndex);
    } catch (error) {
      // Reload before retrying if a second library instance or external edit won the write.
      this.state = null;
      this.savedIndex = null;
      this.loadedLegacySnapshot = null;
      this.legacyBodies.clear();
      throw error;
    }
    this.savedIndex = contents;
    this.loadedLegacySnapshot = null;
    this.legacyBodies.clear();
    this.state = next;
    return true;
  }

  private find(state: PoolIndex, id: string, version: string): ReadingItemSummary | undefined {
    return state.items.find(item => item.id === id && item.version === version)
      ?? state.trash.find(({ item }) => item.id === id && item.version === version)?.item;
  }

  private async loadBody(item: ReadingItemSummary): Promise<string> {
    if (item.bodyPath) {
      const legacy = this.legacyBodies.get(item.bodyPath);
      if (legacy !== undefined) return legacy;
      const body = await this.bodies.read(item.bodyPath);
      if (body !== null) return body;
    }
    if (!item.bodyLength) return '';
    const note = await this.files.read(item.path);
    const fallback = bodyFromReadingNote(item, note);
    if (item.bodyHash) {
      if (await hash(fallback) !== item.bodyHash) {
        throw new Error(`正文分片缺失且阅读笔记已被修改，为防批注覆盖原正文已拒绝回退：${item.bodyPath ?? item.path}`);
      }
    } else if (note !== null) {
      const rendered = renderMaterial(assembleItem(item, fallback));
      if (note !== rendered && note !== legacyByline + rendered) {
        throw new Error(`正文分片缺失且阅读笔记与原文模板不一致，已拒绝回退：${item.bodyPath ?? item.path}`);
      }
    }
    return fallback;
  }

  private async hydrate(item: ReadingItemSummary): Promise<ReadingItem> {
    return assembleItem(structuredClone(item), await this.loadBody(item));
  }

  async listSummaries(): Promise<ReadingItemSummary[]> {
    return this.serial(async () => structuredClone((await this.load()).items));
  }
  async listTrashSummaries(): Promise<{ item: ReadingItemSummary; deletedAt: string }[]> {
    return this.serial(async () => structuredClone((await this.load()).trash));
  }

  async readBody(id: string, version: string): Promise<string> {
    return this.serial(async () => {
      const item = this.find(await this.load(), id, version);
      return item ? this.loadBody(item) : '';
    });
  }

  async getItem(id: string, version: string): Promise<ReadingItem | null> {
    return this.serial(async () => {
      const item = this.find(await this.load(), id, version);
      return item ? this.hydrate(item) : null;
    });
  }

  /** Only the current, active version may be used as the base for a full-text upgrade. */
  readFullTextTarget(target: MaterialKey): Promise<ReadingItemSummary | undefined> {
    return this.serial(async () => {
      const item = latestSummary(await this.load(), entry => entry.id === target.id);
      return item?.version === target.version ? structuredClone(item) : undefined;
    });
  }

  applyFullText(target: MaterialKey, clip: ClipResult, canCommit?: () => boolean): Promise<FullTextResult> {
    return this.serial(async () => {
      const stale = { status: 'stale', message: '材料已变化，请重新打开后再试。' } as const;
      if (canCommit && !canCommit()) return stale;
      const state = await this.load();
      const current = latestSummary(state, item => item.id === target.id);
      if (!current || current.version !== target.version) return stale;
      if (current.coverage === 'full') return { status: 'already-full', item: structuredClone(current) };
      const sourceUrl = fullTextArticleUrl(current, true);
      if (!sourceUrl) return { status: 'unavailable', message: '这篇材料没有可抓取的原文。' };
      const identity = fullTextArticleIdentity(sourceUrl);
      if (clip.evidence.quality !== 'public-article' || clip.degraded || !clip.material.url
        || fullTextArticleIdentity(clip.evidence.finalUrl) !== identity || fullTextArticleIdentity(clip.material.url) !== identity) {
        return { status: 'incomplete', message: clip.reason || '未取得可确认的公开全文，已保留现有正文。' };
      }
      if (!extendsArticleSummary(clip.material.body, await this.loadBody(current), current.guide)) {
        return { status: 'incomplete', message: '页面正文未能补全现有摘要。' };
      }
      const {
        id, version: _version, path: _path, originalPath: _original, originalHash: _hash,
        savedAt: _saved, progress, position, ...data
      } = assembleItem(current, clip.material.body);
      const material = materialSchema.parse({ ...data, coverage: 'full', gaps: [] });
      const contentVersion = await materialVersion(material);
      // An earlier full import may share the content hash but have different source metadata or a user-edited note.
      const version = state.items.some(item => item.id === id && item.version === contentVersion)
        ? await hash(JSON.stringify([target.version, contentVersion])) : contentVersion;
      if (canCommit && !canCommit()) return stale;
      const { summary, preparedPath } = await this.prepareVersion(material, id, version, null);
      const updated = { ...summary, author: current.author, progress, position };
      const expectedIndex = this.savedIndex;
      try {
        if (!(await this.commit({ ...state, items: [...state.items, updated] }, canCommit))) return stale;
      } catch (error) {
        if (await this.files.read(this.indexPath) !== expectedIndex) return stale;
        throw error;
      }
      await this.files.remove?.(preparedPath).catch(() => {});
      return { status: 'updated', item: structuredClone(updated) };
    });
  }

  async list(): Promise<ReadingItem[]> {
    return this.serial(async () => {
      const items: ReadingItem[] = [];
      for (const item of (await this.load()).items) items.push(await this.hydrate(item));
      return items;
    });
  }

  async listTrash(): Promise<{ item: ReadingItem; deletedAt: string }[]> {
    return this.serial(async () => {
      const entries: { item: ReadingItem; deletedAt: string }[] = [];
      for (const { item, deletedAt } of (await this.load()).trash) entries.push({ item: await this.hydrate(item), deletedAt });
      return entries;
    });
  }
  materialUrls(includeActive = true): Promise<string[]> {
    return this.withMaterialUrls(async urls => urls, includeActive);
  }
  /** Keep the URL snapshot stable through a local publication that depends on it. */
  withMaterialUrls<T>(publish: (urls: string[]) => Promise<T>, includeActive = true): Promise<T> {
    return this.serial(async () => {
      const state = await this.load();
      const urls = state.trash.flatMap(({ item }) => item.url ? [item.url] : []);
      if (includeActive) for (const { url } of state.items) if (url) urls.push(url);
      return publish(urls);
    });
  }
  /** Save only references; reading files, annotations and progress are never rewritten. */
  historyHighlights(options: HistoryOptions = {}): Promise<HistoryArchive> {
    const captured = structuredClone(options), now = this.now(), date = beijingDate(new Date(now));
    return this.serial(async () => {
      let state = await this.load();
      const items = publicationItems(state.items.map(item => assembleItem(item, '')), captured.sources ?? []);
      if (!state.historyDays.some(day => day.date === date)) {
        let pool = items;
        let selection = captured;
        const preferences = captured.preferences;
        if (preferences?.include?.trim() || preferences?.exclude?.trim()) {
          // Full-body keyword filters are an explicit opt-in. Read only eligible latest versions.
          const matches = articleMatches(preferences);
          const summaries = new Map(state.items.map(item => [itemKey(item), item]));
          pool = [];
          for (const item of historyCandidates(items, date)) {
            if (matches({ title: item.title, body: await this.loadBody(summaries.get(itemKey(item))!) })) pool.push(item);
          }
          selection = { ...captured, preferences: { ...preferences, include: '', exclude: '' } };
        }
        const day = selectHistoryDay(pool, state.historyDays, state.reviews, selection, now);
        // An empty library can receive real history later today; don't freeze an empty day.
        if (day.picks.length) { await this.commit({ ...state, historyDays: [...state.historyDays, day] }); state = await this.load(); }
      }
      const candidates = historyCandidates(items, date), exposed = new Set(state.historyDays.flatMap(day => day.picks.map(pick => pick.id)));
      return structuredClone({ date, days: state.historyDays, remainingCount: candidates.length, rotatedCount: candidates.filter(item => exposed.has(item.id)).length });
    });
  }
  historyUrls(date = beijingDate(new Date(this.now()))): Promise<string[]> {
    return this.serial(async () => {
      const state = await this.load(), keys = new Set(state.historyDays.find(day => day.date === date)?.picks.map(pick => `${pick.id}:${pick.version}`) ?? []);
      return state.items.filter(item => keys.has(itemKey(item))).flatMap(item => item.url ? [item.url] : []);
    });
  }
  /** Reversible removal of an article and all its versions. Files and downstream evidence stay intact. */
  trashItems(ids: string[]): Promise<number> {
    const captured = new Set(ids);
    return this.serial(async () => {
      const state = await this.load(), removed = state.items.filter(item => captured.has(item.id));
      if (!removed.length) return 0;
      const deletedAt = this.now();
      await this.commit({ ...state, items: state.items.filter(item => !captured.has(item.id)), trash: [...state.trash, ...removed.map(item => ({ item, deletedAt }))] });
      return new Set(removed.map(item => item.id)).size;
    });
  }
  restoreItems(ids: string[]): Promise<number> {
    const captured = new Set(ids);
    return this.serial(async () => {
      const state = await this.load(), restored = state.trash.filter(entry => captured.has(entry.item.id));
      if (!restored.length) return 0;
      // Restore the exact saved metadata, progress, paths and version order, never rewrite user files.
      if (restored.some(entry => state.items.some(item => item.id === entry.item.id))) throw new Error('材料与回收站身份冲突，已保留原状态');
      await this.commit({ ...state, items: [...state.items, ...restored.map(entry => entry.item)], trash: state.trash.filter(entry => !captured.has(entry.item.id)) });
      return new Set(restored.map(entry => entry.item.id)).size;
    });
  }
  updateManyProgress(ids: string[], progress: ReadingItem['progress']): Promise<number> {
    const captured = new Set(ids);
    return this.serial(async () => {
      if (!['unread', 'later', 'reading', 'done'].includes(progress)) throw new Error('阅读进度无效');
      const state = await this.load();
      const selected = state.items.filter(item => captured.has(item.id));
      if (selected.length) await this.commit({ ...state, items: state.items.map(item => captured.has(item.id) ? { ...item, progress } : item) });
      return new Set(selected.map(item => item.id)).size;
    });
  }
  async conflicts(): Promise<string[]> { return this.serial(async () => [...(await this.load()).conflicts]); }
  async checkpoint(): Promise<{ instance: string; cursor: number }> {
    return this.serial(async () => { const state = await this.load(); return { instance: state.feedInstance, cursor: state.cursor }; });
  }
  import(input: unknown): Promise<ReadingItem> { return this.serial(() => this.importOne(materialSchema.parse(input))); }

  importDirect(inputs: Material[], collectCandidates = false): Promise<{ imported: number; skipped: number; candidates?: ReadingItemSummary[] }> {
    return this.serial(async () => {
      const materials = inputs.map(input => materialSchema.parse(input));
      const candidates: MaterialKey[] = [];
      let imported = 0;
      for (const material of materials) {
        const state = await this.load();
        const identity = canonicalIdentity(material.identity);
        if (state.trash.some(({ item }) => canonicalIdentity(item.identity) === identity) || keepsFullArticle(state, material, identity)) continue;
        const saved = await this.importOne(material, true);
        if (collectCandidates && saved.coverage !== 'full') candidates.push({ id: saved.id, version: saved.version });
        if ((await this.load()).items.length > state.items.length) imported++;
      }
      const counts = { imported, skipped: materials.length - imported };
      if (!candidates.length) return counts;
      const current = new Map((await this.load()).items.map(item => [item.id, item]));
      return { ...counts, candidates: candidates.flatMap(key => {
        const item = current.get(key.id);
        return item?.version === key.version ? [structuredClone(item)] : [];
      }) };
    });
  }
  attachPdfMarkdown(id:string,version:string,body:string):Promise<ReadingItem> {
    return this.serial(async()=>{
      const saved=(await this.load()).items.find(item=>item.id===id&&item.version===version);
      if(!saved||saved.kind!=='pdf'||!saved.originalPath)throw new Error('请选择已保存原件的 PDF');
      if(!body.trim()||body.length>1_500_000)throw new Error('转换稿为空或超过大小限制');
      const hydrated = await this.hydrate(saved);
      await this.verifyOriginal(hydrated);const bytes=(await this.files.readBinary(saved.originalPath))!;
      const {id:_id,version:_version,path:_path,originalPath:_original,originalHash:_hash,progress:_progress,position:_position,savedAt:_saved,...material}=hydrated;
      return this.importOne(materialSchema.parse({...material,body,coverage:'partial',guide:'',guideKind:'none',gaps:['用户提供的 PDF 转换稿；页码、图片、表格及完整性需对照原 PDF 核验。',...saved.gaps.map(gap=>`原 PDF 提取记录：${gap}`)].slice(0,40),original:{extension:'pdf',base64:Buffer.from(bytes).toString('base64')}}));
    });
  }
  private async ensureText(path: string, contents: string, acceptLegacyByline = false): Promise<void> {
    const existing = await this.files.read(path);
    if (existing !== null && existing !== contents && !(acceptLegacyByline && existing === legacyByline + contents)) throw new Error(`文件已被修改，已保留原内容：${path}`);
    if (existing === null) await this.files.write(path, contents, null);
  }
  private async verifyOriginal(item: ReadingItem): Promise<string | undefined> {
    if (!item.originalPath) return undefined;
    const bytes = await this.files.readBinary(item.originalPath);
    if (!bytes) throw new Error(`来源原件缺失，请从备份恢复：${item.originalPath}`);
    const digest = await hash(bytes);
    if (item.originalHash && digest !== item.originalHash) throw new Error(`原件已被修改，已保留：${item.originalPath}`);
    if (!item.originalHash && (item.kind === 'pdf' || item.coverage === 'metadata')) {
      const {id:_id,version:_version,path:_path,originalPath:_pathOriginal,originalHash:_hash,progress:_progress,position:_position,savedAt:_saved,...contents}=item;
      const original:Material['original']={extension:item.kind==='pdf'?'pdf':item.kind==='markdown'?'md':'html',base64:''};
      if(await materialVersion({...contents,original},bytes,true)!==item.version && await materialVersion({...contents,original},bytes)!==item.version) throw new Error(`原件已被修改，已保留：${item.originalPath}`);
    }
    return digest;
  }
  private async importOne(material: Material, preserveAnnotations = false): Promise<ReadingItem> {
    let state = await this.load();
    const identity = canonicalIdentity(material.identity);
    if (state.trash.some(entry => canonicalIdentity(entry.item.identity) === identity)) throw new Error('这篇材料已移入回收站，请先恢复后再导入');
    const alias = state.items.find(item => canonicalIdentity(item.identity) === identity);
    const defaultManual = material.kind === 'article' ? identity.startsWith('local:html:') : identity === `local:${material.kind}:${material.title}`;
    const oldManual = defaultManual ? state.items.filter(item => item.kind === material.kind && item.title === material.title && item.source === material.source && (new RegExp(`^${material.kind}:.+:[a-f0-9]{64}$`).test(item.identity) || (material.kind==='article' && item.identity===`html:${material.title}:${material.source}`))) : [];
    const id = alias?.id ?? oldManual[0]?.id ?? await hash(identity);
    if (oldManual.length) {
      const oldIds = new Set(oldManual.map(item=>item.id));
      // Earlier manual versions had separate IDs. Associate the whole group, keeping all paths and progress.
      const next = { ...state, items:state.items.map(item=>oldManual.includes(item)?{...item,id,identity}:item),dialogues:state.dialogues.map(dialogue=>oldIds.has(dialogue.id)?{...dialogue,id}:dialogue) };
      await this.commit(next);state=next;
    }
    const originalBytes = material.original ? decodeBase64(material.original.base64) : null;
    const version = await materialVersion(material, originalBytes ?? undefined);
    // Upgrade 0.1.0 indexes without moving their files or losing reading positions.
    const legacyVersion = await materialVersion(material, originalBytes ?? undefined, true);
    const previous = state.items.find(item => item.id === id && (item.version === version || (item.version === legacyVersion && item.publishedAt === material.publishedAt)));
    if (previous) {
      const hydrated = await this.hydrate(previous);
      const originalHash = await this.verifyOriginal(hydrated);
      // A refetch may change tracking scripts in HTML. Reuse the first captured original of this text version.
      const note = await this.files.read(previous.path);
      const rendered = renderMaterial({ ...hydrated, body: material.body });
      if (note === null) await this.ensureText(previous.path, rendered);
      else if (note !== rendered && note !== legacyByline + rendered) {
        const conflict = `文件已被修改，已保留原内容：${previous.path}`;
        if (!preserveAnnotations) throw new Error(conflict);
        if (!state.conflicts.includes(conflict)) await this.commit({ ...state, conflicts: [...state.conflicts, conflict] });
      }
      if ((!previous.originalHash && originalHash) || (!previous.author && material.author)) {
        const current = await this.load();
        const upgraded = {
          ...previous,
          ...(!previous.originalHash && originalHash ? { originalHash, identity: material.identity } : {}),
          ...(!previous.author && material.author ? { author: material.author } : {}),
        };
        await this.commit({ ...current, items: current.items.map(item => item.id === previous.id && item.version === previous.version ? upgraded : item) });
        return structuredClone(assembleItem(upgraded, hydrated.body));
      }
      return structuredClone(hydrated);
    }
    const { item, summary, preparedPath } = await this.prepareVersion(material, id, version, originalBytes);
    await this.commit({ ...state, items: [...state.items, summary] });
    await this.files.remove?.(preparedPath).catch(() => {});
    return structuredClone(item);
  }

  private async prepareVersion(material: Material, id: string, version: string, originalBytes: Uint8Array | null) {
    const key = `${id.slice(0, 20)}-${version.slice(0, 20)}`;
    const path = `${this.root}/阅读材料/${key}.md`;
    const originalPath = material.original ? `${this.root}/原件/${key}.${material.original.extension}` : undefined;
    const { original: _original, ...contents } = material;
    // Persist first-capture metadata before writing files. A failed final commit can then be retried.
    const preparedPath = `${this.root}/_工作台/待提交/${key}.json`;
    const prepared = await this.files.read(preparedPath);
    const recovery = prepared === null ? null : z.object({
      item: itemSchema,
      original: materialSchema.shape.original,
    }).parse(JSON.parse(prepared));
    const item = recovery?.item ?? itemSchema.parse({ ...contents, id, version, path, originalPath, originalHash: originalBytes ? await hash(originalBytes) : undefined, progress: 'unread', position: '', savedAt: this.now() });
    if (item.id !== id || item.version !== version || item.path !== path || item.originalPath !== originalPath
      || item.coverage !== material.coverage || item.body !== material.body) throw new Error('导入恢复记录不匹配，请检查工作台状态');
    if (prepared === null) await this.ensureText(preparedPath, JSON.stringify({item,original:material.original}));
    if (originalPath && originalBytes) {
      const existing = await this.files.readBinary(originalPath);
      if (existing) {
        if (await hash(existing) !== item.originalHash) throw new Error(`原件已被修改，已保留：${originalPath}`);
      } else {
        const recovered = recovery?.original ?? material.original!;
        const bytes = recovery?.original ? decodeBase64(recovered.base64) : originalBytes;
        if (recovered.extension !== material.original?.extension || await hash(bytes) !== item.originalHash) throw new Error('原件恢复记录校验失败，请检查工作台状态');
        await this.files.writeBinary(originalPath, bytes);
      }
    }
    await this.ensureText(item.path, renderMaterial(item), true);
    const summary = summarizeItem(item, this.root, await hash(item.body));
    await this.bodies.write(summary.bodyPath!, item.body);
    return { item, summary, preparedPath };
  }
  sync(input: unknown): Promise<number> {
    return this.serial(async () => {
      const feed = feedSchema.parse(input); const state = await this.load();
      if (state.feedInstance === feed.instance && feed.cursor < state.cursor) throw new Error('同步游标倒退，已保留当前进度');
      // Avoid writing an empty no-op page (prevents unsolicited v1->v2 rewrite on idle auto-sync).
      if (feed.items.length === 0 && state.feedInstance === feed.instance && state.cursor === feed.cursor) return 0;
      for (const material of feed.items) {
        const current = await this.load();
        const identity = canonicalIdentity(material.identity);
        if (current.trash.some(entry => canonicalIdentity(entry.item.identity) === identity) || keepsFullArticle(current, material, identity)) continue;
        await this.importOne(material, true);
      }
      await this.commit({ ...(await this.load()), feedInstance: feed.instance, cursor: feed.cursor });
      return feed.items.length;
    });
  }
  updateProgress(id: string, version: string, progress: ReadingItem['progress'], position = ''): Promise<void> {
    return this.serial(async () => {
      const state = await this.load();
      const item = state.items.find(item => item.id === id && item.version === version);
      if (!item) throw new Error('材料不存在');
      if (!['unread', 'later', 'reading', 'done'].includes(progress) || position.length > 1000) throw new Error('阅读进度无效');
      await this.commit({ ...state, items: state.items.map(entry => entry === item ? { ...entry, progress, position } : entry) });
    });
  }
  reviews(): Promise<ReviewReceipt[]> { return this.serial(async () => structuredClone((await this.load()).reviews)); }
  beginReview(input: ReviewReceipt, dailyLimit: number): Promise<ReviewReceipt> {
    return this.serial(async () => {
      const receipt = reviewReceiptSchema.parse(input); const state = await this.load();
      const previous = state.reviews.find(entry => entry.fingerprint === receipt.fingerprint);
      if (previous?.status === 'completed') return structuredClone(previous);
      if (previous?.status === 'started') {
        const pending = await this.files.read(`${this.root}/_工作台/待提交/AI-${receipt.fingerprint}.json`);
        if (pending !== null) {
          const recovered = reviewReceiptSchema.parse(JSON.parse(pending));
          if (recovered.status !== 'completed' || recovered.path || JSON.stringify(reviewRequestSchema.parse(previous)) !== JSON.stringify(reviewRequestSchema.parse(recovered))) throw new Error('AI 导读恢复记录不匹配');
          return recovered;
        }
      }
      if (previous) throw new Error('这一批已发起过模型调用，结果可能已计费；不会重复发送。请核对提供方记录，或在候选/学习目标变化后生成新批次');
      if (receipt.status !== 'started' || receipt.entries.length || receipt.path || receipt.date !== beijingDate(new Date(this.now()))) throw new Error('AI 调用起始记录无效');
      if (!Number.isInteger(dailyLimit) || dailyLimit < 1 || dailyLimit > 5 || state.reviews.filter(entry => entry.date === receipt.date).length >= dailyLimit) throw new Error('已达到今日 AI 批次上限；规则精选和已有导读仍可用');
      if (!receipt.keys.every(key => state.items.some(item => itemKey(item) === key && item.coverage !== 'metadata' && item.purpose === 'reading'))) throw new Error('AI 候选材料不存在或没有正文');
      await this.commit({ ...state, reviews: [...state.reviews, receipt] }); return structuredClone(receipt);
    });
  }
  failReview(fingerprint: string, error: string, input?: ReviewResponse): Promise<void> {
    return this.serial(async () => {
      const state = await this.load();
      const previous = state.reviews.find(receipt => receipt.fingerprint === fingerprint);
      if (!previous || previous.status === 'completed') throw new Error('失败回执没有匹配的调用记录');
      const response = input ? reviewResponseSchema.parse(input) : undefined;
      if (response) await this.ensureText(`${this.root}/_工作台/模型回执/AI-${previous.fingerprint}.json`, JSON.stringify({ validation: 'failed', request: reviewRequestSchema.parse(previous), response, error: error.slice(0, 500) }));
      await this.commit({ ...state, reviews: state.reviews.map(receipt => receipt.fingerprint === fingerprint ? { ...receipt, status: 'failed' as const, error: error.slice(0, 500), ...(response?.usage ? { usage: response.usage } : {}) } : receipt) });
    });
  }
  finishReview(input: ReviewReceipt): Promise<string> {
    return this.serial(async () => {
      const { path: _oldPath, ...receipt } = reviewReceiptSchema.parse(input); const state = await this.load();
      const previous = state.reviews.find(entry => entry.fingerprint === receipt.fingerprint);
      if (!previous || previous.status === 'failed' || receipt.status !== 'completed' || JSON.stringify(reviewRequestSchema.parse(previous)) !== JSON.stringify(reviewRequestSchema.parse(receipt))) throw new Error('AI 导读恢复记录不匹配');
      if (receipt.entries.length !== receipt.keys.length || new Set(receipt.entries.map(itemKey)).size !== receipt.keys.length || !receipt.entries.every(entry => receipt.keys.includes(itemKey(entry)))) throw new Error('AI 导读材料标识不匹配');
      for (const entry of receipt.entries) {
        const item = state.items.find(item => itemKey(item) === itemKey(entry));
        const body = item ? await this.loadBody(item) : '';
        if (!item || entry.totalChars !== body.length || entry.sampledChars !== Math.min(2400, body.length) || !body.slice(0, entry.sampledChars).includes(entry.quote)) throw new Error('AI 导读来源证据不匹配');
      }
      const path = `${this.root}/AI导读/${receipt.fingerprint}.md`;
      const pendingPath = `${this.root}/_工作台/待提交/AI-${receipt.fingerprint}.json`;
      await this.ensureText(pendingPath, JSON.stringify(receipt));
      const contents = `# AI 阅读选编\n\n模型 ${escapeLine(receipt.model)}；生成时间 ${receipt.createdAt}；提示版本 ${receipt.promptVersion}。\n\n${receipt.usage ? `提供方回执：输入 ${receipt.usage.inputTokens} tokens，输出 ${receipt.usage.outputTokens} tokens；金额按提供方账单核对。` : '提供方未返回 token 用量；费用待核对。'}\n\n${receipt.entries.map(entry => { const item = state.items.find(item => itemKey(item) === itemKey(entry))!; return `## ${escapeLine(item.title)}\n\n材料 [[${item.path}]] · ${entry.label} · 阅读价值 ${entry.score}/100\n\n推荐理由 ${escapeLine(entry.reason)}\n\n${escapeLine(entry.guide)}\n\n读取范围：前 ${entry.sampledChars} / ${entry.totalChars} 字符；来源覆盖 ${coverageLabels[item.coverage]}。${entry.sampledChars < entry.totalChars ? '只评估正文摘选。' : ''}\n\n原文证据 ${escapeLine(entry.quote)}`; }).join('\n\n')}\n`;
      await this.ensureText(path, contents, true);
      await this.commit({ ...state, reviews: state.reviews.map(entry => entry.fingerprint === receipt.fingerprint ? { ...receipt, path } : entry) }); await this.files.remove?.(pendingPath).catch(() => {}); return path;
    });
  }
  saveDaily(options: Partial<DailyOptions> = {}, contextHash = '', itemKeys?: readonly string[], grouping?:ReadonlyMap<string,Pick<ReadingItem,'topic'|'categoryId'|'categoryName'>>): Promise<string> {
    return this.serial(async () => {
      const state = await this.load(); const path = `${this.root}/今日阅读.md`;
      const existing = await this.files.read(path);
      const selected = itemKeys && new Set(itemKeys);
      const eligible=selected ? state.items.filter(item => selected.has(itemKey(item))) : state.items;
      const items: ReadingItem[] = [];
      for (const item of eligible) items.push({ ...await this.hydrate(item), ...grouping?.get(itemKey(item)) });
      const plan = makeDailyPlan(items, options, state.reviews, contextHash, new Date(this.now()));
      const contents = `# 今日阅读 · ${plan.date}\n\n预算 ${plan.options.budgetMinutes} 分钟，最多 ${plan.options.maxItems} 项；已选 ${plan.picks.length} 项，约 ${plan.totalMinutes} 分钟。${plan.mode === 'rules' ? '规则精选；尚无当前配置的 AI 评分。' : '采用已保存的 AI 评价，未评估材料仍按规则选取。'}\n\n${plan.missingTopics.length ? `当前待读正文缺少 ${plan.missingTopics.join('、')}。\n\n` : ''}${plan.picks.map(({ item, minutes, reason, review, model }) => `- [[${item.path}|${escapeLine(item.title)}]] · ${topicLabels[item.topic]} · 约 ${minutes} 分钟${item.url ? ` · [原文](${safeLink(item.url)})` : ''}\n  推荐理由 ${escapeLine(reason)}\n  ${review ? `AI 导读（${escapeLine(model!)}；前 ${review.sampledChars}/${review.totalChars} 字符）${escapeLine(review.guide)}` : escapeLine(item.guide || coverageLabels[item.coverage])}`).join('\n\n') || '暂时没有预算内可选的待阅读正文；全部材料和视频更新仍可查看。'}\n\n视频链接在工作台“视频更新”中查看，观看耗时未知，不计入上述正文预算。\n`;
      const pendingPath=`${this.root}/_工作台/待提交/今日阅读.json`;
      const pending = await this.files.read(pendingPath);
      const recovery = pending === null ? null : z.object({
        previousHash: z.string().optional(),
        nextHash: z.string(),
      }).parse(JSON.parse(pending));
      const nextHash = await hash(contents);
      if (existing !== contents) {
        if (existing !== null && await hash(existing) !== state.dailyHash && !(recovery?.previousHash===state.dailyHash && recovery?.nextHash===await hash(existing))) throw new Error('今日阅读清单已被修改，已保留；工作台仍可直接阅读材料');
        await this.files.write(pendingPath,JSON.stringify({previousHash:state.dailyHash,nextHash}));
        await this.files.write(path, contents, existing);
      } else if (state.dailyHash === nextHash && pending === null) {
        return path;
      }
      await this.commit({ ...state, dailyHash: nextHash });await this.files.remove?.(pendingPath).catch(()=>{});return path;
    });
  }
  dialogue(item: ReadingItem) {
    return this.serial(async()=>structuredClone((await this.load()).dialogues.find(entry=>entry.id===item.id&&entry.version===item.version)??null));
  }
  prepareRaw(item: ReadingItem): Promise<string> {
    return this.serial(async () => {
      const state = await this.load();
      const saved = state.items.find(entry => entry.id === item.id && entry.version === item.version);
      if (!saved) throw new Error('材料不存在');
      item = await this.hydrate(saved); await this.verifyOriginal(item);
      if (await this.files.read(item.path) === null) throw new Error('阅读材料缺失，请先恢复正文');
      const path = `${this.root}/交接材料/${item.id.slice(0, 20)}-${item.version.slice(0, 20)}.md`;
      await this.ensureText(path, `# RAW 交接准备 · ${escapeLine(item.title)}\n\n状态为交接材料已准备，尚未登记 RAW。\n\n阅读材料 [[${item.path}]]\n\n${item.originalPath ? `来源原件 [[${item.originalPath}]]` : '尚无来源原件，正式登记前补齐来源证据。'}\n\n材料版本 ${item.version}\n\n覆盖范围 ${coverageLabels[item.coverage]}\n\n${item.gaps.map(gap => `- ${escapeLine(gap)}`).join('\n')}\n\n正式处理沿用 fanos-raw 的登记、讨论、归纳和晋升规则。\n`, true);
      return path;
    });
  }
}
function materialHeader(item: ReadingItem): string {
  return `# ${escapeLine(item.title)}\n\n## 来源\n\n${escapeLine(item.source)}${item.url ? ` · [打开原文](${safeLink(item.url)})` : ''}\n\n${item.publishedAt ? `发布时间 ${escapeLine(item.publishedAt)}\n\n` : ''}采集时间 ${item.capturedAt}；${coverageLabels[item.coverage]}。\n\n${item.originalPath ? `原件 [[${item.originalPath}]]\n\n` : ''}${item.gaps.length ? `覆盖说明\n\n${item.gaps.map(gap => `- ${escapeLine(gap)}`).join('\n')}\n\n` : ''}${item.guide ? `## ${item.guideKind === 'ai' ? 'AI 导读' : '正文摘录提示'}\n\n${item.guide}\n\n` : ''}## 正文\n\n`;
}
export function renderMaterial(item: ReadingItem): string {
  return materialHeader(item) + (item.body || '正文暂未取得，请打开原文阅读。') + '\n';
}

export function bodyFromReadingNote(item: ReadingItemSummary, note: string | null): string {
  if (!item.bodyLength) return '';
  const prefix = materialHeader(assembleItem(item, ''));
  const contents = note?.startsWith(legacyByline) ? note.slice(legacyByline.length) : note;
  // Generated notes append exactly one LF, even if the source body ends in CR.
  if (contents?.startsWith(prefix)) return contents.slice(prefix.length).replace(/\n$/, '');
  const section = contents?.match(/(?:^|\r?\n)## 正文[ \t]*\r?\n(?:\r?\n)?([\s\S]*)$/);
  if (section) return section[1]!.replace(/\r?\n$/, '');
  throw new Error(`正文缺失，请从备份恢复：${item.path}`);
}

export function selectDaily(items: ReadingItem[], budget = 50): ReadingItem[] {
  return makeDailyPlan(items, { budgetMinutes: budget }).picks.map(pick => pick.item);
}
