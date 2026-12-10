import { z } from 'zod';
import { checkReadingPath, itemSchema, stateSchema, type FileStore, type ReadingItem } from './model';

export type ReadingItemSummary = Omit<ReadingItem, 'body'> & {
  bodyLength: number;
  bodyPath?: string;
  bodyHash?: string;
  excerpt: string;
};

const { body: _body, ...metadata } = itemSchema.shape;
const summarySchema = z.strictObject({
  ...metadata,
  bodyLength: z.number().int().min(0).max(1_500_000),
  bodyPath: z.string().optional(),
  bodyHash: z.string().regex(/^[a-f0-9]{64}$/).optional(),
  excerpt: z.string().max(240),
}).refine(item => item.coverage === 'metadata' ? item.guideKind !== 'ai' : item.bodyLength > 0);

export const poolIndexSchema = stateSchema.extend({
  schema: z.literal(2),
  items: z.array(summarySchema),
  trash: z.array(z.object({ item: summarySchema, deletedAt: z.iso.datetime() })).default([]),
});
export type PoolIndex = z.infer<typeof poolIndexSchema>;

export function bodyShardPath(root: string, { id, version }: Pick<ReadingItem, 'id' | 'version'>): string {
  return `${root}/_工作台/bodies/${id}-${version}.md`;
}

export function checkBodyPath(root: string, path: string): void {
  checkReadingPath(root, path);
  // A legacy identity merge can change the indexed ID while retaining the original shard.
  const prefix = `${root}/_工作台/bodies/`;
  if (!path.startsWith(prefix) || !/^[a-f0-9]{64}-[a-f0-9]{64}\.md$/.test(path.slice(prefix.length))) {
    throw new Error('正文分片路径越过阅读目录，请检查工作台状态');
  }
}

export function summarizeItem(item: ReadingItem, root: string, bodyHash?: string): ReadingItemSummary {
  const { body, ...metadata } = item;
  const excerpt = body.slice(0, 4096)
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/<[^>]*>/g, '')
    .replace(/^\s*(?:#{1,6}\s+|>\s*|[-*+]\s+)/gm, '')
    .replace(/[`*_~]/g, '')
    .replace(/\s+/g, ' ').trim().slice(0, 240).trimEnd();
  return { ...metadata, bodyLength: body.length, bodyPath: bodyShardPath(root, item), ...(bodyHash ? { bodyHash } : {}), excerpt };
}

export function assembleItem(summary: ReadingItemSummary, body: string): ReadingItem {
  const { bodyPath: _path, bodyHash: _bodyHash, bodyLength: _length, excerpt: _excerpt, ...metadata } = summary;
  return { ...metadata, body };
}

export class PoolBodies {
  private cache = new Map<string, string>();
  private cachedChars = 0;

  constructor(private files: FileStore, private root: string) {}

  async write(path: string, body: string): Promise<void> {
    checkBodyPath(this.root, path);
    const existing = await this.files.read(path);
    if (existing !== null && existing !== body) throw new Error(`正文分片已被修改，已保留原内容：${path}`);
    if (existing === null) await this.files.write(path, body, null);
  }

  async read(path: string): Promise<string | null> {
    checkBodyPath(this.root, path);
    const cached = this.cache.get(path);
    if (cached !== undefined) {
      this.cache.delete(path);
      this.cache.set(path, cached);
      return cached;
    }
    const body = await this.files.read(path);
    if (body === null) return null;
    this.cache.set(path, body);
    this.cachedChars += body.length;
    while (this.cache.size > 64 || this.cachedChars > 2_000_000) {
      const [oldestPath, oldestBody] = this.cache.entries().next().value!;
      this.cache.delete(oldestPath);
      this.cachedChars -= oldestBody.length;
    }
    return body;
  }
}
