import { expect, it, vi } from 'vitest';
import { ProjectReportLibrary } from '../src/core/project-report';
import type { FileStore } from '../src/core/model';
import { searchProjects } from '../src/server/project-discovery';

const now = new Date('2026-12-01T12:00:00Z');
const project = {
  full_name: 'maker/study-card', description: 'Turn your course notes into study cards.', stargazers_count: 1240, created_at: '2026-11-20T12:00:00Z',
  pushed_at: '2026-11-29T12:00:00Z', private: false, archived: false, fork: false,
};
const quote = 'The project turns a folder of Markdown notes into a deck of study cards.';
const readme = quote + ' The reader can edit the question and answer before each card is included in the deck.';
const x = { repository: project.full_name, post: 'https://x.com/maker/status/123', date: '2026-11-29T12:00:00Z', observedAt: now.toISOString(), likes: 42, reposts: 7 };

it('同时核对 GitHub 说明和近期 X 线索，过滤已写过的项目', async () => {
  const transport = vi.fn(async (url: URL) => {
    expect(url.hostname).toBe('api.github.com');
    if (url.pathname.endsWith('/readme')) return JSON.stringify({ encoding: 'base64', content: Buffer.from(readme).toString('base64') });
    if (url.pathname.startsWith('/repos/')) return JSON.stringify(project);
    expect(url.searchParams.get('q')).toContain('created:>=');
    return JSON.stringify({ items: [project] });
  });
  const result = await searchProjects({ x: [x] }, transport, now);
  expect(result.candidates).toHaveLength(1);
  expect(result.candidates[0]).toMatchObject({ repository: project.full_name, readme, x, stars: 1240 });
  const next = await searchProjects({ exclude: [project.full_name.toUpperCase()], x: [x] }, transport, now);
  expect(next.candidates).toEqual([]);
  expect(transport.mock.calls.filter(([url]) => url.pathname.endsWith('/readme'))).toHaveLength(1);
});

it('一次模型回答交付五段人话报告，重启时只补保存并核对原句', async () => {
  const data = new Map<string, string>();
  let fail = true;
  const store: FileStore = {
    async read(path) { return data.get(path) ?? null; },
    async write(path, value, expected) {
      if (fail && path.endsWith('2026-12-01.json') && data.has(path)) throw new Error('模拟索引写入失败');
      if (expected !== undefined && (data.get(path) ?? null) !== expected) throw new Error('比较写入失败');
      data.set(path, value);
    },
    async readBinary() { return null; },
    async writeBinary() {},
  };
  const options = { model: 'model', language: 'zh' as const, interests: '学习与技术', automatic: false };
  const search = vi.fn(async () => ({ warnings: [], candidates: [{ repository: project.full_name, description: project.description, stars: 1240, readme, x, createdAt: project.created_at, pushedAt: project.pushed_at, observedAt: now.toISOString() }] }));
  const answer = vi.fn(async (messages) => {
    expect(messages[0].content).toContain('第一次用术语时用一句家常话解释');
    const text = '做一套错题卡时，先挑一章试试，把最容易忘的三道题写成卡片。';
    return { content: JSON.stringify({ repository: project.full_name, quote, explanation: text, howItWorks: text, dailyUse: text, projectLesson: text, caveat: text }) };
  });
  await expect(new ProjectReportLibrary(store, '阅读库', () => now).generate(options, search, answer)).rejects.toThrow('索引写入失败');
  fail = false;
  const tomorrow=new Date(now.getTime()+86_400_000);
  const reopened = new ProjectReportLibrary(store, '阅读库', () => tomorrow);
  const nextSearch=vi.fn(async (exclude:string[])=>{
    expect(exclude).toContain(project.full_name);
    return {warnings:[],candidates:[]};
  });
  await expect(reopened.generate(options,nextSearch,answer)).rejects.toThrow('近期项目');
  expect((await reopened.read('2026-12-01'))?.report?.quote).toBe(quote);
  expect((await reopened.read('2026-12-01'))?.status).toBe('completed');
  expect(search).toHaveBeenCalledTimes(1);
  expect(answer).toHaveBeenCalledTimes(1);
});

it('retries Project Lens on a new Beijing day after a source failure before midnight', async () => {
  const store: FileStore = { async read() { return null; }, async write() {}, async readBinary() { return null; }, async writeBinary() {} };
  let clock = new Date('2026-12-01T15:59:00Z');
  const library = new ProjectReportLibrary(store, '阅读库', () => clock);
  const options = { model: 'model', language: 'en' as const, interests: 'Software', automatic: true };
  const search = vi.fn(async () => { throw new Error('Source unavailable'); });
  const answer = vi.fn(async () => ({ content: '{}' }));
  await expect(library.generate(options, search, answer)).rejects.toThrow('Source unavailable');
  await expect(library.generate(options, search, answer)).resolves.toBeUndefined();
  await expect(library.generate({ ...options, sourceKey: 'replacement' }, search, answer)).rejects.toThrow('Source unavailable');
  clock = new Date('2026-12-01T16:01:00Z');
  await expect(library.generate({ ...options, sourceKey: 'replacement' }, search, answer)).rejects.toThrow('Source unavailable');
  expect(search).toHaveBeenCalledTimes(3);
  expect(answer).not.toHaveBeenCalled();
});
