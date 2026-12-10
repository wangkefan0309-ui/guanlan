import { expect, it } from 'vitest';
import { localDate } from '../src/core/local-date';
import { ReadingLibrary, renderMaterial } from '../src/core/library';
import { materialSchema, type FileStore, type ReadingItem } from '../src/core/model';

const root = 'Library';
const index = `${root}/_工作台/state.json`;
const now = '2026-12-04T12:00:00.000Z';
const oldDate = '2026-12-01T12:00:00.000Z';

class MemoryStore implements FileStore {
  files = new Map<string, string>();
  reads: string[] = [];
  writes: string[] = [];
  failNextIndex = false;

  async read(path: string) {
    this.reads.push(path);
    return this.files.get(path) ?? null;
  }
  async write(path: string, contents: string, expected?: string | null) {
    if (expected !== undefined && (this.files.get(path) ?? null) !== expected) throw new Error('concurrent edit');
    if (path === index && this.failNextIndex) {
      this.failNextIndex = false;
      throw new Error('index unavailable');
    }
    this.writes.push(path);
    this.files.set(path, contents);
  }
  async readBinary(path: string) {
    const text = await this.read(path);
    return text === null ? null : new TextEncoder().encode(text);
  }
  async writeBinary(path: string, bytes: Uint8Array) {
    await this.write(path, new TextDecoder().decode(bytes), null);
  }
  async remove(path: string) {
    if (!path.includes('/待提交/')) throw new Error('Cannot remove a committed file');
    this.files.delete(path);
  }
}

const material = materialSchema.parse({
  title: 'Sample', identity: 'https://example.org/article', url: 'https://example.org/article', source: 'Source',
  topic: 'cognition', kind: 'article', capturedAt: oldDate, body: 'First paragraph.\n\n## 正文\n\nFinal paragraph.\r',
  coverage: 'full', guide: 'A guide with its own heading.\n\n## 正文\n\nNotes.', guideKind: 'excerpt',
});

function legacyItem(i: number, body = material.body): ReadingItem {
  const id = i.toString(16).padStart(64, '0');
  const { original: _original, ...contents } = material;
  return {
    ...contents, id, body, version: 'a'.repeat(64), identity: `https://example.org/${i}`, url: `https://example.org/${i}`,
    path: `${root}/阅读材料/${i}.md`, progress: 'reading', position: 'paragraph 2', savedAt: oldDate,
  };
}

it('formats the same instant as a calendar day in the requested or system time zone', () => {
  const time = new Date('2026-12-04T00:30:00.000Z');
  expect(localDate(time, 'America/Los_Angeles')).toBe('2026-12-03');
  expect(localDate(time, 'Asia/Shanghai')).toBe('2026-12-04');
  expect(localDate(time)).toBe(localDate(time, Intl.DateTimeFormat().resolvedOptions().timeZone));
});

it('preserves versions, trash, original pointers, annotations, and auxiliary state when upgrading v1', async () => {
  const files = new MemoryStore();
  const first = { ...legacyItem(1), originalPath: `${root}/原件/a.md`, originalHash: 'f'.repeat(64) };
  const trashed = legacyItem(2);
  const legacyNote = '---\nauthor: Silas\n---\n\n' + renderMaterial(first);
  files.files.set(first.path, legacyNote + '\nUser annotation.');
  files.files.set(first.originalPath, 'Original file');
  const v1 = {
    schema: 1, items: [first], trash: [{ item: trashed, deletedAt: now }], feedInstance: 'old-server', cursor: 42,
    dialogues: [{ id: first.id, version: first.version, model: 'old', records: [], path: `${root}/dialogue.md` }],
    dailyHash: 'existing', conflicts: ['kept'],
  };
  files.files.set(index, JSON.stringify(v1));
  const reading = new ReadingLibrary(files, root, () => now);
  const [summary] = await reading.listSummaries();
  expect(summary).toMatchObject({ bodyLength: first.body.length, position: first.position, originalHash: first.originalHash });
  expect(summary).not.toHaveProperty('body');
  expect(files.reads).toEqual([index]);
  expect(await reading.list()).toEqual([first]);
  files.failNextIndex = true;
  await expect(reading.updateProgress(first.id, first.version, 'done')).rejects.toThrow('index unavailable');
  expect(JSON.parse(files.files.get(index)!)).toEqual(v1);
  const writesAfterFailure = files.writes.length;
  await reading.updateProgress(first.id, first.version, 'reading', first.position);
  expect(files.writes.slice(writesAfterFailure)).toEqual([index]);
  expect(files.files.get(first.path)).toBe(legacyNote + '\nUser annotation.');
  expect(files.files.get(first.originalPath)).toBe('Original file');
  const v2 = JSON.parse(files.files.get(index)!);
  expect(v2).toMatchObject({ schema: 2, cursor: 42, dialogues: v1.dialogues, conflicts: v1.conflicts, dailyHash: 'existing' });
  expect(v2.trash[0].item).not.toHaveProperty('body');
  const reopened = new ReadingLibrary(files, root);
  expect(await reopened.list()).toEqual([first]);
  expect(await reopened.listTrash()).toEqual(v1.trash);
  expect(await reopened.readBody(trashed.id, trashed.version)).toBe(trashed.body);
});

it('falls back to the precise reading-note body if the shard is missing', async () => {
  const files = new MemoryStore();
  const reading = new ReadingLibrary(files, root);
  const item = await reading.import(material);
  const [summary] = await reading.listSummaries();
  files.files.delete(summary!.bodyPath!);
  expect(await new ReadingLibrary(files, root).getItem(item.id, item.version)).toEqual(item);
  expect(await reading.getItem(item.id, 'missing')).toBeNull();
  expect(files.files.get(item.path)).not.toContain('author: Silas');
});

it('rejects a v2 body path outside the dedicated shard directory before reading it', async () => {
  const files = new MemoryStore();
  const reading = new ReadingLibrary(files, root);
  await reading.import(material);
  const tampered = JSON.parse(files.files.get(index)!);
  tampered.items[0].bodyPath = `${root}/原件/private.md`;
  files.files.set(index, JSON.stringify(tampered));
  files.reads = [];
  await expect(new ReadingLibrary(files, root).list()).rejects.toThrow('越过');
  expect(files.reads).toEqual([index]);
});

it('avoids shard reads for progress, trash and ordinary history while preserving full-text keyword matching', async () => {
  const files = new MemoryStore();
  const reading = new ReadingLibrary(files, root, () => now);
  const body = 'a'.repeat(5_000) + ' UniqueKeyword.';
  const item = await reading.import({ ...material, body, publishedAt: oldDate });
  files.reads = [];
  const reopened = new ReadingLibrary(files, root, () => now);
  await reopened.updateManyProgress([item.id], 'later');
  await reopened.trashItems([item.id]);
  await reopened.restoreItems([item.id]);
  await reopened.updateProgress(item.id, item.version, 'reading');
  expect(await reopened.materialUrls()).toEqual([item.url]);
  await reopened.historyHighlights({ excludedUrls: [item.url!] });
  expect(files.reads).toEqual([index]);
  const history = await reopened.historyHighlights({ preferences: { include: 'uniquekeyword', exclude: '', topics: [], order: 'balanced', lookback: 0, includeLater: true } });
  expect(history.days[0]?.picks[0]?.id).toBe(item.id);
  expect(files.reads.filter(path => path.includes('/bodies/'))).toHaveLength(1);
  await reopened.readBody(item.id, item.version);
  expect(files.reads.filter(path => path.includes('/bodies/'))).toHaveLength(1);
});

it('measures a 1,500-item, 30 MB pool and verifies zero shard I/O for summaries', async () => {
  const files = new MemoryStore();
  const total = 1_500, body = 'The source body has twenty thousand characters. '.repeat(450).slice(0, 20_000);
  expect(body.length * total).toBe(30_000_000);
  const items = Array.from({ length: total }, (_, i) => legacyItem(i, body));
  const v1 = JSON.stringify({ schema: 1, items });
  files.files.set(index, v1);
  const first = items[0]!;
  const startMigration = performance.now();
  await new ReadingLibrary(files, root).updateProgress(first.id, first.version, 'later', first.position);
  const migrationMs = performance.now() - startMigration;
  expect(files.writes.filter(path => path.includes('/bodies/'))).toHaveLength(total);
  const v2 = files.files.get(index)!;
  const v1Bytes = Buffer.byteLength(v1), v2Bytes = Buffer.byteLength(v2);
  expect(v2Bytes).toBeLessThan(v1Bytes / 10);
  const reopened = new ReadingLibrary(files, root);
  files.reads = [];
  const coldStart = performance.now();
  const summaries = await reopened.listSummaries();
  const coldMs = performance.now() - coldStart;
  expect(summaries).toHaveLength(total);
  expect(summaries.every(item => item.excerpt.length <= 240 && !('body' in item))).toBe(true);
  const samples: number[] = [];
  for (let i = 0; i < 20; i++) {
    const start = performance.now();
    await reopened.listSummaries();
    samples.push(performance.now() - start);
  }
  expect(files.reads).toEqual([index]);
  const bodyStart = performance.now();
  expect(await reopened.readBody(first.id, first.version)).toBe(body);
  const bodyMs = performance.now() - bodyStart;
  expect(files.reads).toEqual([index, summaries[0]!.bodyPath]);
  const p95 = samples.sort((a, b) => a - b)[18]!;
  console.info(`[pool benchmark] v1=${v1Bytes} bytes, v2=${v2Bytes} bytes, migration=${migrationMs.toFixed(2)} ms, cold summaries=${coldMs.toFixed(2)} ms, warm summaries P95=${p95.toFixed(2)} ms, one lazy body=${bodyMs.toFixed(2)} ms`);
});

it('preserves state.v1.backup.json before upgrading, ignores empty no-op sync, and refuses annotated note fallback on missing shard', async () => {
  const files = new MemoryStore();
  const root = 'Library';
  const indexPath = `${root}/_工作台/state.json`;
  const backupPath = `${root}/_工作台/state.v1.backup.json`;
  const origBody = 'Original verified article body text for rollback and digest tests.';
  const legacyItem = {
    id: '1'.repeat(64),
    version: '2'.repeat(64),
    title: 'Legacy Entry',
    source: 'Legacy Feed',
    url: 'https://example.org/legacy',
    identity: 'https://example.org/legacy',
    topic: 'headlines',
    kind: 'article',
    purpose: 'reading',
    capturedAt: '2026-12-01T00:00:00.000Z',
    body: origBody,
    coverage: 'full',
    gaps: [],
    guide: '',
    guideKind: 'none',
    path: `${root}/阅读材料/legacy.md`,
    progress: 'reading',
    position: 'Paragraph 2',
    savedAt: '2026-12-01T00:00:00.000Z',
  };
  const v1Json = JSON.stringify({ schema: 1, items: [legacyItem], trash: [], feedInstance: 'srv-1', cursor: 5, dailyHash: '', dialogues: [], conflicts: [], reviews: [], historyDays: [] });
  files.files.set(indexPath, v1Json);
  files.files.set(legacyItem.path, `# Legacy Entry\n\n## 正文\n\n${origBody}\n`);

  const lib = new ReadingLibrary(files, root);
  // Empty no-op sync must NOT trigger v1 -> v2 rewrite
  await expect(lib.sync({ instance: 'srv-1', cursor: 5, items: [], hasMore: false })).resolves.toBe(0);
  expect(JSON.parse(files.files.get(indexPath)!).schema).toBe(1);
  expect(files.files.has(backupPath)).toBe(false);

  // Real state mutation upgrades to v2 and preserves exact v1 backup
  await lib.updateProgress(legacyItem.id, legacyItem.version, 'done', 'Paragraph 4');
  expect(JSON.parse(files.files.get(indexPath)!).schema).toBe(2);
  expect(files.files.get(backupPath)).toBe(v1Json);

  // Missing shard + user annotation in reading note must fail digest check instead of returning user edits as original body
  const reopened = new ReadingLibrary(files, root);
  const [summary] = await reopened.listSummaries();
  expect(summary?.bodyHash).toMatch(/^[a-f0-9]{64}$/);
  files.files.delete(summary!.bodyPath!);
  files.files.set(legacyItem.path, `# Legacy Entry\n\n## 正文\n\n${origBody}\n\n> My private annotation\n`);
  await expect(reopened.readBody(legacyItem.id, legacyItem.version)).rejects.toThrow('正文分片缺失');
});
