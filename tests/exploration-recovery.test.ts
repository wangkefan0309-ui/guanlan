import { describe, expect, it } from 'vitest';
import { ExplorationLibrary } from '../src/core/exploration';
import type { ExplorationCandidate, ExplorationOptions } from '../src/core/exploration';
import { dailyDiscoveryTopics, type DiscoveryTopic } from '../src/core/discovery-topics';
import { dailyEntries, selectDailyDiscovery } from '../src/core/daily-discovery';
import { hash, type FileStore } from '../src/core/model';

const root = '09_测试', now = new Date('2026-10-19T04:00:00Z'), statePath = `${root}/_工作台/探索/state.json`;
class Files implements FileStore {
  data = new Map<string, string>(); fail = '';
  async read(path: string) { return this.data.get(path) ?? null; }
  async readBinary() { return null; }
  async writeBinary() {}
  async write(path: string, content: string, expected?: string | null) {
    if (this.fail && path.includes(this.fail)) throw Error('模拟保存失败');
    if (expected !== undefined && (this.data.get(path) ?? null) !== expected) throw Error('比较写入失败');
    this.data.set(path, content);
  }
}
async function failedReceipt(files: Files) {
  const candidates = await Promise.all(Array.from({ length: 4 }, async (_, i) => ({ id: await hash(`https://example.org/episode/${i}`), url: `https://example.org/episode/${i}`, title: `具体节目 ${i}`, source: `作者 ${i}`, query: 'AI', excerpt: '节目介绍列出具体议题、方法、案例和适用条件，提供可打开的本期节目页面。'.repeat(3), evidence: ['节目介绍列出具体议题、方法、案例和适用条件。'], coverage: 'page-excerpt', dateKind: 'unknown' })));
  const rawModel = JSON.stringify({ items: candidates.map(c => ({ id: c.id, score: 5, assessment: { basis: 'preview', substance: null, novelty: 8, relevance: 8, utility: 8, support: 'attributed' }, label: 'PASS', kind: 'learning', section: 'technology', reason: '节目介绍涉及具体方法，值得打开', uncertainty: '尚未收听节目', quoteIndex: 0, event: '' })) });
  const original = { id: await hash('original-batch'), date: '2026-10-19', createdAt: now.toISOString(), provider: 'public', queries: ['AI'], goals: '学习具体方法', model: 'original-model', endpoint: 'https://example.org', promptVersion: 'exploration-8', status: 'failed', maxItems: 3, sections: ['technology'], search: { candidates, snapshots: [{ source: '原检索回执', query: 'AI', json: '{}' }], warnings: [], credits: 0 }, entries: [], selected: [], usage: { inputTokens: 100, outputTokens: 40 }, rawModel, error: '探索预览评价缺少实际内容入口' };
  const journalPath = `${root}/_工作台/探索/${original.id}.json`, journal = JSON.stringify(original, null, 2);
  files.data.set(journalPath, journal);
  const indexed = { ...original, rawModel: undefined, search: { ...original.search, snapshots: [] }, journalHash: await hash(journal) };
  files.data.set(statePath, JSON.stringify({ schema: 1, runs: [indexed], dismissed: [] }));
  return { original: JSON.parse(JSON.stringify(indexed)), journal, journalPath, rawModel, candidates };
}
describe('首次模型回答的本地重校验', () => {
  it('保留原失败和原回答，新建派生回执获得3条；重启和再次点击都不发新请求', async () => {
    const files = new Files(), source = await failedReceipt(files), library = new ExplorationLibrary(files, root, () => now);
    const result = await library.recoverFirstEvaluation();
    expect(result.status).toBe('completed'); expect(result.selected).toHaveLength(3); expect(result.recoveredFrom).toBe(source.original.id);
    expect(result.model).toBe('original-model'); expect(result.rawModel).toBe(source.rawModel); expect(result.usage).toEqual(source.original.usage);
    expect(await files.read(source.journalPath)).toBe(source.journal);
    const state = JSON.parse((await files.read(statePath))!); expect(state.runs).toEqual([source.original]); expect(state.recoveries).toHaveLength(1);
    expect((await library.archive()).days).toHaveLength(1); expect((await library.archive()).days[0]?.summary).toContain('无新调用');
    const restarted = new ExplorationLibrary(files, root, () => now);
    expect((await restarted.recoverFirstEvaluation()).id).toBe(result.id);
    const existing = await restarted.run({ provider: 'public', queries: ['AI'], goals: 'changed', model: 'changed', endpoint: 'https://example.org' }, () => { throw Error('不应重新检索'); }, () => { throw Error('不应调用模型'); });
    expect(existing.id).toBe(result.id); expect(await restarted.recommendations()).toHaveLength(3);
    expect((await restarted.excludedIds()).size).toBe(3);
  });
  it('原始回执哈希不符时拒绝重校验，保留首次失败和篡改文件', async () => {
    const files = new Files(), source = await failedReceipt(files), state = await files.read(statePath);
    files.data.set(source.journalPath, source.journal + ' ');
    await expect(new ExplorationLibrary(files, root, () => now).recoverFirstEvaluation()).rejects.toThrow('已修改');
    expect(await files.read(statePath)).toBe(state); expect(await files.read(source.journalPath)).toBe(source.journal + ' ');
  });
  it('笔记保存中断后只补保存首次重校验，原始失败和模型配置不变', async () => {
    const files = new Files(), source = await failedReceipt(files), library = new ExplorationLibrary(files, root, () => now);
    files.fail = '/探索推荐/'; await expect(library.recoverFirstEvaluation()).rejects.toThrow('保存失败'); expect(library.pendingSave).toBe(true);
    files.fail = ''; const restarted = new ExplorationLibrary(files, root, () => now);
    const result = await restarted.run({ provider: 'public', queries: ['AI'], goals: 'changed', model: 'changed', endpoint: 'https://example.org' }, () => { throw Error('不应重新检索'); }, () => { throw Error('不应调用模型'); });
    expect(result.status).toBe('completed'); expect(result.model).toBe('original-model'); expect(await restarted.recommendations()).toHaveLength(3);
    expect(await files.read(source.journalPath)).toBe(source.journal); expect(JSON.parse((await files.read(statePath))!).runs).toEqual([source.original]);
  });
});

it('远眺以外部原文补齐固定目标，保存首批并且不重送模型', async () => {
  const files = new Files();
  let time = new Date(now);
  const library = new ExplorationLibrary(files, root, () => time);
  const candidate = async (url: string, title: string, topicHint: DiscoveryTopic): Promise<ExplorationCandidate> => ({
    url, id: await hash(url), title, topicHint, source: new URL(url).hostname, date: now.toISOString(), dateKind: 'published',
    excerpt: '来源摘要具体说明了做法、背景、案例与适用场景。'.repeat(3), evidence: ['来源摘要具体说明了做法和背景。'], query: '公众题材', coverage: 'search-excerpt',
  });
  const first = await Promise.all([
    candidate('https://www.bbc.co.uk/news/stories/used?at_medium=RSS', '旧订阅同一篇', 'business'),
    candidate('https://examples.org/blocked', '模型已排除的内容', 'youth'),
    candidate('https://examples.org/new', '人工智能调查', 'ai'),
    candidate('https://subscribed.example.org/post/1', '订阅导入内容', 'cognition'),
    candidate('https://x.com/maker/status/123', '独立思考如何练习', 'cognition'),
  ]);
  first[3]!.origin = 'subscription';
  const paid = { searches: 0, answers: 0 };
  const options: ExplorationOptions = { provider: 'public', queries: ['AI'], goals: '兴趣', model: 'model', endpoint: 'https://example.org', maxItems: 12, sections: [...dailyDiscoveryTopics], dailyLanguage: 'zh' };
  const supply = (candidates: ExplorationCandidate[]) => ({ candidates, snapshots: [], warnings: [], credits: 0 });
  const knownUrls = ['https://www.bbc.com/news/stories/used?utm_source=subscription'];
  await library.run(options, async () => { paid.searches++; return supply(first); }, async () => {
    paid.answers++;
    return { content: JSON.stringify({ items: [{ id: first[1]!.id, section: 'youth', label: 'BLOCK', score: 20, reason: '内容是促销。' },
      { id: first[2]!.id, section: 'ai', label: 'PASS', score: 31, reason: '含可供参考的例子。', novelty: null }] }) };
  }, knownUrls);
  expect((await library.archive()).days[0]).toMatchObject({ count: 2, savedCount: 2, target: 12, summary: expect.stringContaining('还差 10 条') });
  const old = await library.runs();
  const originalNote = await files.read(old[0]!.path!);
  time = new Date(time.getTime() + 3_600_000);
  const additional = await Promise.all(Array.from({ length: 25 }, (_, index) =>
    candidate(`https://feed${index % 5}.example${index % 5}.com/post/${index}`, '具体且各不相同的外部内容 ' + index, dailyDiscoveryTopics[index % dailyDiscoveryTopics.length]!)));
  const publicSearch = async () => supply([...first, ...additional]);
  files.fail = '/探索推荐/';
  await expect(library.supplementDaily(publicSearch, knownUrls, 'zh', true)).rejects.toThrow('保存失败');
  files.fail = '';
  const reopened = new ExplorationLibrary(files, root, () => time);
  time=new Date(time.getTime()+86_400_000);
  await reopened.supplementDaily(async () => { throw new Error('跨日只恢复已取到的公开结果'); }, knownUrls, 'zh', true);
  const archive = await reopened.archive();
  expect(archive.days[0]).toMatchObject({ count: 12, savedCount: 12, target: 12 });
  expect(new Set(archive.recommendations.map(item => new URL(item.candidate.url).hostname)).size).toBeGreaterThan(3);
  expect(archive.recommendations.filter(item => item.entry.section === 'industry')).toHaveLength(1);
  expect(archive.recommendations.every(item => ![first[0]!.id, first[1]!.id, first[3]!.id].includes(item.candidate.id))).toBe(true);
  expect(await files.read(old[0]!.path!)).toBe(originalNote);
  expect(await reopened.runs()).toEqual(old);
  expect(paid).toEqual({ searches: 1, answers: 1 });
});

it('升级当天可用公开来源补齐失败的旧批次，保留原响应与固定数量', async () => {
  const files=new Files(), source=await failedReceipt(files), library=new ExplorationLibrary(files,root,()=>now);
  const candidates=await Promise.all(Array.from({length:16},async (_,index)=>{
    const url='https://site'+(index%4)+'.example/news/'+index;
    const excerpt='一篇具体解释技术怎么应用、原理是什么以及如何尝试的文章。'.repeat(3);
    return {id:await hash(url),title:'技术说明 '+index,topicHint:'applied-tech' as const,source:'外部站点',url,excerpt,
      date:now.toISOString(),dateKind:'published' as const,evidence:[excerpt],query:'公开来源',coverage:'search-excerpt' as const};
  }));
  const result=await library.supplementDaily(async()=>({candidates,warnings:[],snapshots:[],credits:0}),[],'zh',true,{maxItems:11,sections:['applied-tech']});
  expect(result?.selected).toHaveLength(11);
  expect((await library.archive()).days[0]).toMatchObject({target:11,savedCount:11,status:'completed'});
  expect(await files.read(source.journalPath)).toBe(source.journal);
  expect((await library.runs())[0]).toEqual(source.original);
});

it('以不同事件填满目标，将纯行业发布计入行业，合并引用同一篇原文的多个 X 帖', async () => {
  const make=async (site:string,number:number,title='用案例解释代码 '+site+number):Promise<ExplorationCandidate>=>{
    const url='https://'+site+'/posts/'+number,excerpt='这段原文解释了软件的原理和一个可验证的实际例子。'.repeat(3);
    return {id:await hash(url),title,topicHint:'ai',source:site,url,excerpt,evidence:[excerpt],query:'test',dateKind:'unknown',coverage:'search-excerpt'};
  };
  const candidates=await Promise.all([
    ...Array.from({length:7},(_,index)=>make('a.example',index)),
    ...Array.from({length:3},(_,index)=>make('b.example',index)),
    ...Array.from({length:2},(_,index)=>make('c.example',index)),
  ]);
  const entries=dailyEntries(candidates,[],undefined,['ai'],'zh');
  entries[0]!.event=entries[7]!.event='same-event';
  entries[0]!.score=100;
  const chosen=selectDailyDiscovery(candidates,entries,'2026-10-19',11,['ai']);
  expect(chosen).toHaveLength(11);
  expect(chosen).not.toContain(candidates[0]!.id);
  const launch=await make('news.example',1,'Company launches new AI product');
  expect(dailyEntries([launch],[],undefined,['ai','industry'],'zh')[0]?.section).toBe('industry');
  const responses=JSON.stringify({items:[{id:launch.id,section:'ai',score:99,label:'PASS',reason:'这个新产品当前有人关注'}]});
  expect(dailyEntries([launch],[launch],responses,['ai','industry'],'zh')[0]?.section).toBe('industry');
  expect(dailyEntries([launch],[launch],responses,['ai'],'zh')[0]?.section).toBeUndefined();
  const picks=[candidates[0]!,await make('x.com',1),await make('other.example',1)];
  picks[1]!.contentLinks=[{url:picks[0]!.url,kind:'article',label:'原文'}];
  picks[2]!.contentLinks=[{url:picks[0]!.url,kind:'article',label:'原文'}];
  expect(selectDailyDiscovery(picks,dailyEntries(picks,[],undefined,['ai'],'zh'),'2026-10-19',11,['ai'])).toHaveLength(1);
});

it('补齐前筛去每页已经收录的材料，后面的可用候选不会被截掉', async () => {
  const files=new Files();
  await failedReceipt(files);
  const library=new ExplorationLibrary(files,root,()=>now), known:string[]=[];
  const pages=await Promise.all(Array.from({length:3},async(_,page)=>{
    const candidates=await Promise.all(Array.from({length:96},async(_,index)=>{
      const source='site'+(index%5)+'.example', url='https://'+source+'/'+page+'/'+index;
      if(index<32)known.push(url);
      const excerpt='文章用实际做法、可以复查的过程和例子解释开放工具怎样用。'.repeat(3);
      return {id:await hash(url),title:'软件使用案例 '+page+'-'+index,source,url,excerpt,evidence:[excerpt],query:'公开站点',
        dateKind:'unknown' as const,topicHint:'applied-tech' as const,coverage:'search-excerpt' as const};
    }));
    return {candidates,warnings:[],snapshots:[],credits:0};
  }));
  const result=await library.supplementDaily(async()=>pages,known,'zh',false,{maxItems:11,sections:['applied-tech']});
  expect(result?.selected).toHaveLength(11);
  expect(result?.search?.candidates.every(candidate=>!known.includes(candidate.url))).toBe(true);
});

it('a public refill before midnight does not block the next Beijing day', async () => {
  const files = new Files();
  let clock = new Date('2026-10-19T15:59:00Z');
  const library = new ExplorationLibrary(files, root, () => clock);
  const options: ExplorationOptions = { provider: 'public', queries: ['software'], goals: 'Learn a practical approach',
    model: '', endpoint: '', maxItems: 11, sections: ['applied-tech'], dailyLanguage: 'en' };
  const empty = { candidates: [], warnings: [], snapshots: [], credits: 0 };
  let refills = 0;
  const refill = async () => { refills++; return empty; };
  await library.run(options, async () => empty, undefined);
  await library.supplementDaily(refill, [], 'en', true);
  clock = new Date('2026-10-19T16:01:00Z');
  await library.run(options, async () => empty, undefined);
  await library.supplementDaily(refill, [], 'en', true);
  await library.supplementDaily(refill, [], 'en', true);
  expect(refills).toBe(2);
});

it('checks a replacement public service without waiting for the old service cooldown', async () => {
  const library = new ExplorationLibrary(new Files(), root, () => now);
  const options: ExplorationOptions = { provider: 'public', queries: ['tools'], goals: 'Learn something practical',
    model: '', endpoint: '', maxItems: 11, sections: ['applied-tech'], dailyLanguage: 'en' };
  const empty = { candidates: [], warnings: [], snapshots: [], credits: 0 };
  await library.run(options, async () => empty, undefined);
  let attempts = 0;
  const refill = async () => { attempts++; return empty; };
  const goal = { maxItems: 11, sections: ['applied-tech'] as DiscoveryTopic[] };
  await library.supplementDaily(refill, [], 'en', true, { ...goal, sourceKey: 'old service' });
  await library.supplementDaily(refill, [], 'en', true, { ...goal, sourceKey: 'new service' });
  await library.supplementDaily(refill, [], 'en', true, { ...goal, sourceKey: 'new service' });
  expect(attempts).toBe(2);
});

it('keeps a saved English Discover note when the interface later switches to Chinese', async () => {
  const files = new Files(), library = new ExplorationLibrary(files, root, () => now);
  const options: ExplorationOptions = { provider: 'public', queries: ['software'], goals: 'Find a practical approach',
    model: '', endpoint: '', maxItems: 12, sections: ['applied-tech'], dailyLanguage: 'en' };
  const run = await library.run(options, async () => ({ candidates: [], warnings: [], snapshots: [], credits: 0 }), undefined);
  const note = await files.read(run.path!);
  expect(note).toContain('# 2026-10-19 · Discover');
  const reopened = new ExplorationLibrary(files, root, () => now);
  await reopened.run({ ...options, dailyLanguage: 'zh' }, async () => { throw new Error('Unexpected new search'); }, undefined);
  expect(await files.read(run.path!)).toBe(note);
});

it('keeps a material arriving during AI ranking out of Discover', async () => {
  const files = new Files(), library = new ExplorationLibrary(files, root, () => now);
  const options: ExplorationOptions = { provider: 'public', queries: ['software'], goals: 'Find a practical approach',
    model: 'fixture', endpoint: 'https://example.org', maxItems: 12, sections: ['applied-tech'], dailyLanguage: 'en' };
  const url = 'https://site.example/software/tutorial', id = await hash(url);
  const candidate: ExplorationCandidate = { id, url, title: 'Practical software tutorial', source: 'Public feed',
    query: 'software', coverage: 'page-excerpt', dateKind: 'unknown', topicHint: 'applied-tech',
    excerpt: 'A detailed software tutorial with evidence and several practical examples.', evidence: ['A detailed software tutorial.'] };
  let savedUrls: string[] = [];
  const run = await library.run(options, async () => ({ candidates: [candidate], warnings: [], snapshots: [], credits: 0 }), async () => {
    savedUrls = [url + '?utm_source=rss'];
    return { content: JSON.stringify({ items: [{ id, section: 'applied-tech', score: 100, label: 'PASS', reason: 'A practical tutorial.' }] }) };
  }, { read: async () => savedUrls, publish: save => save(savedUrls) });
  expect(run.selected).toEqual([]);
  expect(run.search?.candidates).toEqual([candidate]);
  expect(run.entries[0]?.id).toBe(id);
  expect(await files.read(run.path!)).not.toContain('Ranking model');
});

it('does not send yesterday’s reserved request when the intent is saved after midnight', async () => {
  const files = new Files();
  let clock = new Date('2026-10-19T15:59:59Z');
  const library = new ExplorationLibrary(files, root, () => clock);
  const write = files.write.bind(files);
  files.write = async (path, text, expected) => {
    await write(path, text, expected);
    if (path === statePath) clock = new Date('2026-10-19T16:00:01Z');
  };
  const options: ExplorationOptions = { provider: 'public', queries: ['software'], goals: 'Find a practical approach',
    model: '', endpoint: '', maxItems: 12, sections: ['applied-tech'], dailyLanguage: 'en' };
  let requests = 0;
  const search = async () => { requests++; return { candidates: [], warnings: [], snapshots: [], credits: 0 }; };
  expect((await library.run(options, search, undefined)).status).toBe('failed');
  expect(requests).toBe(0);
  expect((await library.run(options, search, undefined)).date).toBe('2026-10-20');
  expect(requests).toBe(1);
});
