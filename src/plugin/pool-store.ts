import { promises as fs } from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import type { App } from 'obsidian';
import { checkReadingPath, readingRoot, type FileStore } from '../core/model';
import { contains, inspect, safeChain, writeAtomicFile } from './disk-archive';

const POOL_INIT_SENTINEL = '.guanlan-pool.initialized';
const missing = (error: unknown) => (error as NodeJS.ErrnoException).code === 'ENOENT';

function normalizePoolPath(input: string): string {
  return input.replace(/\\/g, '/').replace(/\/+/g, '/').replace(/^\/+|\/+$/g, '');
}

/**
 * Isolated plugin-private information pool stored under:
 *   `<vault.configDir>/plugins/source-workbench/pool/`
 *
 * Security & durability invariants:
 * - On desktop vaults (`adapter.getBasePath()`), uses atomic temp-file + link/rename,
 *   `.guanlan-lock` mutual exclusion, displaced-file rollback on CAS mismatch, and
 *   `safeChain()` symlink/junction rejection (matching `DiskArchive`).
 * - Tracks pool initialization in an out-of-band sentinel (`.guanlan-pool.initialized`):
 *   if a previously initialized pool reopens with `_工作台/state.json` missing, reads/writes
 *   refuse to proceed instead of silently treating the pool as empty and overwriting corpus data.
 */
export class PluginPoolStore implements FileStore {
  readonly root: string;
  readonly baseDir: string;
  private readonly physicalBase?: string;
  private verifiedEmptyOnRead = false;
  private queue: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly app: App,
    logicalRoot = 'pool',
    private readonly pluginId = 'source-workbench',
  ) {
    this.root = readingRoot(logicalRoot);
    const configDir = normalizePoolPath(app.vault.configDir);
    this.baseDir = normalizePoolPath(`${configDir}/plugins/${this.pluginId}/pool`);

    const adapter = app.vault.adapter as { getBasePath?: () => string };
    if (typeof adapter.getBasePath === 'function') {
      const vaultBase = path.resolve(adapter.getBasePath());
      this.physicalBase = path.resolve(vaultBase, ...this.baseDir.split('/'));
    }
  }

  displayPath(): string {
    return this.baseDir;
  }

  private isIndexPath(logical: string): boolean {
    return logical === `${this.root}/_工作台/state.json`;
  }

  private serial<T>(work: () => Promise<T>): Promise<T> {
    const next = this.queue.then(work, work);
    this.queue = next.catch(() => {});
    return next;
  }

  private resolveLogical(logical: string): string {
    checkReadingPath(this.root, logical);
    const relative = logical.slice(this.root.length + 1);
    const target = normalizePoolPath(`${this.baseDir}/${relative}`);
    if (!target.startsWith(`${this.baseDir}/`) || target === this.baseDir) {
      throw new Error('信息池路径越界，已拒绝访问');
    }
    return target;
  }

  private resolvePhysical(logical: string): string {
    if (!this.physicalBase) throw new Error('Physical base path unavailable');
    checkReadingPath(this.root, logical);
    const relative = logical.slice(this.root.length + 1);
    const target = path.resolve(this.physicalBase, ...relative.split('/'));
    if (!contains(this.physicalBase, target) || target === this.physicalBase) {
      throw new Error('信息池路径越界，已拒绝访问');
    }
    return target;
  }

  private async ensureIndexNotMissing(allowVerifiedInitialCreate = false): Promise<void> {
    const indexLogical = `${this.root}/_工作台/state.json`;
    if (this.physicalBase) {
      const sentinel = path.join(this.physicalBase, POOL_INIT_SENTINEL);
      const indexFile = this.resolvePhysical(indexLogical);
      await safeChain(sentinel);
      await safeChain(indexFile);
      const indexExists = Boolean(await inspect(indexFile));
      if (indexExists) {
        this.verifiedEmptyOnRead = false;
        await this.markInitialized();
        return;
      }
      if (await inspect(sentinel)) {
        throw new Error('信息池索引缺失，已暂停读取和写入以防覆盖已有语料；请从备份恢复 state.json。');
      }
      if (allowVerifiedInitialCreate && this.verifiedEmptyOnRead) {
        return;
      }
      // Guard legacy pools that predate the sentinel if corpus folders already contain files before first index exists
      for (const rel of ['_工作台/bodies', '阅读材料', '原件']) {
        const dir = path.join(this.physicalBase, ...rel.split('/'));
        try {
          const entries = await fs.readdir(dir);
          if (entries.length > 0) {
            throw new Error('信息池存在已有材料但缺少 state.json 索引，已暂停写入以防覆盖；请先恢复索引。');
          }
        } catch (error) {
          if (!missing(error)) throw error;
        }
      }
      if (!allowVerifiedInitialCreate) this.verifiedEmptyOnRead = true;
      return;
    }
    const sentinel = normalizePoolPath(`${this.baseDir}/${POOL_INIT_SENTINEL}`);
    const indexFile = this.resolveLogical(indexLogical);
    const indexExists = await this.app.vault.adapter.exists(indexFile);
    if (indexExists) {
      this.verifiedEmptyOnRead = false;
      await this.markInitialized();
      return;
    }
    if (await this.app.vault.adapter.exists(sentinel)) {
      throw new Error('信息池索引缺失，已暂停读取和写入以防覆盖已有语料；请从备份恢复 state.json。');
    }
    if (!allowVerifiedInitialCreate) this.verifiedEmptyOnRead = true;
  }

  private async markInitialized(): Promise<void> {
    if (this.physicalBase) {
      const sentinel = path.join(this.physicalBase, POOL_INIT_SENTINEL);
      await fs.mkdir(this.physicalBase, { recursive: true });
      await safeChain(sentinel);
      if (!(await inspect(sentinel))) {
        try {
          await writeAtomicFile(sentinel, Buffer.from('1'), true);
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
        }
      }
      return;
    }
    const sentinel = normalizePoolPath(`${this.baseDir}/${POOL_INIT_SENTINEL}`);
    if (!(await this.app.vault.adapter.exists(sentinel))) {
      await this.ensureAdapterParentFolders(sentinel);
      await this.app.vault.adapter.write(sentinel, '1');
    }
  }

  private async ensureAdapterParentFolders(filePath: string): Promise<void> {
    const parts = filePath.split('/');
    parts.pop();
    let current = '';
    for (const part of parts) {
      current = current ? `${current}/${part}` : part;
      if (!(await this.app.vault.adapter.exists(current))) {
        try {
          await this.app.vault.adapter.mkdir(current);
        } catch (error) {
          if (!(await this.app.vault.adapter.exists(current))) throw error;
        }
      }
    }
  }

  async read(logical: string): Promise<string | null> {
    if (this.isIndexPath(logical)) await this.ensureIndexNotMissing();
    if (this.physicalBase) {
      const target = this.resolvePhysical(logical);
      await safeChain(target);
      try {
        return await fs.readFile(target, 'utf8');
      } catch (error) {
        if (missing(error)) return null;
        throw error;
      }
    }
    const target = this.resolveLogical(logical);
    if (!(await this.app.vault.adapter.exists(target))) return null;
    return this.app.vault.adapter.read(target);
  }

  async readBinary(logical: string): Promise<Uint8Array | null> {
    if (this.physicalBase) {
      const target = this.resolvePhysical(logical);
      await safeChain(target);
      try {
        return await fs.readFile(target);
      } catch (error) {
        if (missing(error)) return null;
        throw error;
      }
    }
    const target = this.resolveLogical(logical);
    if (!(await this.app.vault.adapter.exists(target))) return null;
    const buffer = await this.app.vault.adapter.readBinary(target);
    return new Uint8Array(buffer);
  }

  private async savePhysical(logical: string, bytes: Uint8Array, expected?: string | null): Promise<void> {
    if (this.isIndexPath(logical)) await this.ensureIndexNotMissing(expected === null);
    const target = this.resolvePhysical(logical);
    await safeChain(target);
    await fs.mkdir(path.dirname(target), { recursive: true });
    await safeChain(target);

    if (expected === null) {
      try {
        await writeAtomicFile(target, bytes, true);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'EEXIST') {
          throw new Error(`文件已被修改，已保留原内容：${logical}`);
        }
        throw error;
      }
      if (this.isIndexPath(logical)) await this.markInitialized();
      return;
    }

    const lock = `${target}.guanlan-lock`;
    const handle = await fs.open(lock, 'wx', 0o600);
    try {
      if (typeof expected === 'string') {
        let current: string | null = null;
        try {
          current = await fs.readFile(target, 'utf8');
        } catch (error) {
          if (!missing(error)) throw error;
        }
        if (current === null) throw new Error('文件已被移动或删除，请重试');
        if (current !== expected) throw new Error(`文件已被修改，已保留原内容：${logical}`);

        const displaced = `${target}.${randomUUID()}.previous`;
        await fs.rename(target, displaced);
        try {
          if ((await fs.readFile(displaced, 'utf8')) !== expected) {
            throw new Error(`文件已被修改，已保留原内容：${logical}`);
          }
          await writeAtomicFile(target, bytes, true);
        } catch (error) {
          try {
            await fs.link(displaced, target);
            await fs.unlink(displaced);
          } catch {
            throw new Error(`并发修改已保留，请对比当前文件与 ${displaced}`);
          }
          throw error;
        }
        await fs.unlink(displaced);
      } else {
        await writeAtomicFile(target, bytes, false);
      }
      if (this.isIndexPath(logical)) await this.markInitialized();
    } finally {
      await handle.close();
      await fs.unlink(lock).catch(error => { if (!missing(error)) throw error; });
    }
  }

  async write(logical: string, contents: string, expected?: string | null): Promise<void> {
    return this.serial(async () => {
      if (this.physicalBase) {
        await this.savePhysical(logical, Buffer.from(contents, 'utf8'), expected);
        return;
      }
      if (this.isIndexPath(logical)) await this.ensureIndexNotMissing(expected === null);
      const target = this.resolveLogical(logical);
      await this.ensureAdapterParentFolders(target);
      const exists = await this.app.vault.adapter.exists(target);
      if (expected === null) {
        if (exists) throw new Error(`文件已被修改，已保留原内容：${logical}`);
        await this.app.vault.adapter.write(target, contents);
        if (this.isIndexPath(logical)) await this.markInitialized();
        return;
      }
      if (typeof expected === 'string') {
        if (!exists) throw new Error('文件已被移动或删除，请重试');
        const current = await this.app.vault.adapter.read(target);
        if (current !== expected) throw new Error(`文件已被修改，已保留原内容：${logical}`);
      }
      await this.app.vault.adapter.write(target, contents);
      if (this.isIndexPath(logical)) await this.markInitialized();
    });
  }

  async writeBinary(logical: string, contents: Uint8Array): Promise<void> {
    return this.serial(async () => {
      if (this.physicalBase) {
        await this.savePhysical(logical, contents, null);
        return;
      }
      const target = this.resolveLogical(logical);
      await this.ensureAdapterParentFolders(target);
      if (await this.app.vault.adapter.exists(target)) {
        throw new Error(`原件已被修改，已保留：${logical}`);
      }
      const copy = Uint8Array.from(contents);
      await this.app.vault.adapter.writeBinary(target, copy.buffer);
    });
  }

  async remove(logical: string): Promise<void> {
    return this.serial(async () => {
      if (!logical.startsWith(`${this.root}/_工作台/待提交/`)) {
        throw new Error('只允许清理工作台导入恢复记录');
      }
      if (this.physicalBase) {
        const target = this.resolvePhysical(logical);
        await safeChain(target);
        try {
          await fs.unlink(target);
        } catch (error) {
          if (!missing(error)) throw error;
        }
        return;
      }
      const target = this.resolveLogical(logical);
      if (await this.app.vault.adapter.exists(target)) {
        await this.app.vault.adapter.remove(target);
      }
    });
  }
}
