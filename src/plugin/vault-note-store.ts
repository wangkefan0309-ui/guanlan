import { promises as fs } from 'node:fs';
import path from 'node:path';
import { normalizePath, TFile, TFolder, type App } from 'obsidian';
import type { FileStore } from '../core/model';
import { validateVaultNoteRoot } from '../core/vault-notes';
import { uiText } from '../ui/i18n';
import { contains } from './disk-archive';

function validateLocalizedVaultNoteRoot(value: string, configDir: string): string {
  try {
    return validateVaultNoteRoot(value, configDir);
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    throw new Error(uiText(msg));
  }
}

function vaultBasePath(app: App): string | null {
  const adapter = app.vault.adapter as { getBasePath?: () => string };
  if (typeof adapter.getBasePath !== 'function') return null;
  const base = adapter.getBasePath();
  return typeof base === 'string' && base.trim() ? path.resolve(base) : null;
}

/** Verify no segment from the vault root down to `relPath` crosses a symlink or Windows junction. */
export async function assertPhysicalVaultPath(app: App, relPath: string): Promise<void> {
  const base = vaultBasePath(app);
  if (!base) return;
  const parts = relPath.split('/').filter(Boolean);
  const resolved = path.resolve(base, ...parts);
  if (!contains(base, resolved)) {
    throw new Error(uiText('笔记路径越界：{0}', relPath));
  }
  let current = base;
  for (let i = 0; i < parts.length; i++) {
    current = path.join(current, parts[i]!);
    let stat;
    try {
      stat = await fs.lstat(current);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') break;
      throw error;
    }
    if (stat.isSymbolicLink()) {
      throw new Error(uiText('笔记路径不能经过符号链接或目录联接：{0}', parts.slice(0, i + 1).join('/')));
    }
    if (i < parts.length - 1 && !stat.isDirectory()) {
      throw new Error(uiText('路径冲突：{0} 是文件而非文件夹', parts.slice(0, i + 1).join('/')));
    }
  }
}

const pathsOverlap = (a: string, b: string) => {
  const left = a.toLowerCase();
  const right = b.toLowerCase();
  return left === right || left.startsWith(`${right}/`) || right.startsWith(`${left}/`);
};

/** Preflight a Phase 3 Vault note directory (Readings or Wiki) before saving settings. */
export async function preflightVaultNoteDirectory(
  app: App,
  rawDir: string,
  options: { isWiki?: boolean; forbiddenRoots?: readonly string[]; existingNoteRoots?: readonly string[] } = {},
): Promise<string> {
  const configDir = app.vault.configDir;
  const root = validateLocalizedVaultNoteRoot(rawDir, configDir);
  if (normalizePath(root) !== root) {
    throw new Error(uiText('知识笔记目录未规范化，请检查目录名称'));
  }
  // Preserve ALL leading/trailing whitespace (ASCII and non-ASCII such as U+00A0 NBSP) and check every ancestor
  // prefix against both Obsidian's vault index and real directory entries so existing non-normalized folders
  // (e.g. `  Existing notes`, `Reading Cards\u00A0`, or `Research\u00A0Notes/Readings`) cannot be silently redirected.
  const raw = rawDir.replace(/\r?\n/g, '').replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
  if (raw && raw !== root) {
    const rawParts = raw.split('/').filter(Boolean);
    const rootParts = root.split('/').filter(Boolean);
    const base = vaultBasePath(app);
    const caseInsensitiveFs = process.platform === 'win32' || process.platform === 'darwin';
    let currentPhysicalDir = base;
    for (let i = 1; i <= rawParts.length; i++) {
      const rawSeg = rawParts.slice(0, i).join('/');
      const rootSeg = rootParts.slice(0, i).join('/');
      const leafName = rawParts[i - 1]!;
      let matchedRealEntry: string | undefined;
      if (currentPhysicalDir) {
        try {
          const entries = await fs.readdir(currentPhysicalDir);
          matchedRealEntry = caseInsensitiveFs
            ? entries.find(e => e.toLowerCase() === leafName.toLowerCase())
            : entries.find(e => e === leafName);
        } catch {
          matchedRealEntry = undefined;
        }
      }
      if (rawSeg !== rootSeg) {
        const original = app.vault.getAbstractFileByPath(rawSeg);
        if (original && original.path !== rootSeg) {
          throw new Error(uiText('已有目录名称与规范路径不同，请先在 Obsidian 中规范目录名称，不会另建同名目录'));
        }
        if (!original) {
          const existsOnDisk = base
            ? Boolean(matchedRealEntry)
            : await app.vault.adapter.exists(rawSeg);
          if (existsOnDisk) {
            throw new Error(uiText('已有目录名称与规范路径不同，请先在 Obsidian 中规范目录名称，不会另建同名目录'));
          }
        }
      }
      if (currentPhysicalDir) {
        currentPhysicalDir = matchedRealEntry ? path.join(currentPhysicalDir, matchedRealEntry) : null;
      }
    }
  }
  for (const forbiddenRaw of options.forbiddenRoots ?? []) {
    const cleanForbidden = forbiddenRaw.trim().replace(/\\/g, '/').replace(/^\/+|\/+$/g, '').normalize('NFC');
    if (cleanForbidden && pathsOverlap(root, cleanForbidden)) {
      throw new Error(uiText('知识笔记目录不能与阅读语料库目录重叠（{0}），请选择独立目录', cleanForbidden));
    }
  }
  const wasUsed = (options.existingNoteRoots ?? []).some(entry => entry.toLowerCase() === root.toLowerCase());
  if (wasUsed && !(app.vault.getAbstractFileByPath(root) instanceof TFolder)) {
    throw new Error(uiText('原知识笔记目录尚未恢复；不能用空目录替代已移动或删除的知识目录'));
  }
  await assertPhysicalVaultPath(app, root);
  const parts = root.split('/');
  for (let i = 1; i <= parts.length; i++) {
    const seg = parts.slice(0, i).join('/');
    const entry = app.vault.getAbstractFileByPath(seg);
    if (entry instanceof TFolder) continue;
    if (entry) throw new Error(uiText('目录位置被同名文件占用，未更改配置：{0}', seg));
    if (await app.vault.adapter.exists(seg)) {
      const stat = await app.vault.adapter.stat(seg).catch(() => null);
      if (stat?.type === 'file') {
        throw new Error(uiText('目录位置被同名文件占用，未更改配置：{0}', seg));
      }
      throw new Error(uiText('已有路径的大小写或缓存不一致，请检查目录名称：{0}', seg));
    }
  }
  if (options.isWiki) {
    const indexPath = `${root}/_index.md`;
    await assertPhysicalVaultPath(app, indexPath);
    const indexEntry = app.vault.getAbstractFileByPath(indexPath);
    if (indexEntry instanceof TFolder) {
      throw new Error(uiText('文件位置被同名文件夹占用，未更改配置：{0}', indexPath));
    }
    if (!indexEntry && (await app.vault.adapter.exists(indexPath))) {
      const stat = await app.vault.adapter.stat(indexPath).catch(() => null);
      if (stat?.type === 'folder') {
        throw new Error(uiText('文件位置被同名文件夹占用，未更改配置：{0}', indexPath));
      }
    }
  }
  return root;
}

async function ensureParentFolders(
  app: App,
  filePath: string,
  noteRoot: string,
  requireExistingRoot: boolean,
): Promise<void> {
  const parts = filePath.split('/');
  parts.pop();
  // Reject any deeper file collision before creating earlier directories.
  for (let i = 1; i <= parts.length; i++) {
    const seg = parts.slice(0, i).join('/');
    const existing = app.vault.getAbstractFileByPath(seg);
    if (existing && !(existing instanceof TFolder)) {
      throw new Error(uiText('路径冲突：{0} 是文件而非文件夹', seg));
    }
  }
  if (requireExistingRoot && !(app.vault.getAbstractFileByPath(noteRoot) instanceof TFolder)) {
    throw new Error(uiText('原知识笔记目录已移动或删除，写入已暂停；请恢复原目录或在设置中选择独立新目录后保存'));
  }
  let current = '';
  for (const part of parts) {
    current = current ? `${current}/${part}` : part;
    const existing = app.vault.getAbstractFileByPath(current);
    if (existing instanceof TFolder) continue;
    if (existing) throw new Error(uiText('路径冲突：{0} 是文件而非文件夹', current));
    if (requireExistingRoot && (current === noteRoot || noteRoot.startsWith(`${current}/`))) {
      throw new Error(uiText('原知识笔记目录已移动或删除，写入已暂停；请恢复原目录或在设置中选择独立新目录后保存'));
    }
    try {
      await app.vault.createFolder(current);
    } catch {
      const recheck = app.vault.getAbstractFileByPath(current);
      if (!(recheck instanceof TFolder)) {
        const stat = await app.vault.adapter.stat(current).catch(() => null);
        if (stat?.type !== 'folder') throw new Error(uiText('无法创建文件夹：{0}', current));
      }
    }
  }
}

export interface VaultNoteWriteGuard {
  assertWritable?: () => void;
  requireExistingRoot?: () => boolean;
  onRootReady?: () => void | Promise<void>;
  onWritten?: () => void | Promise<void>;
}

/**
 * Obsidian Vault FileStore strictly confined to a single user-configured Vault relative folder
 * (e.g. `Guanlan/Readings` or `Guanlan/Wiki`), implementing atomic `expected` CAS semantics,
 * case-insensitive configDir exclusion, rename guards inside `vault.process`, and desktop symlink/junction checks.
 */
export class VaultNoteFileStore implements FileStore {
  readonly root: string;

  constructor(private readonly app: App, rawRoot: string, private readonly guard?: VaultNoteWriteGuard) {
    this.root = validateLocalizedVaultNoteRoot(rawRoot, app.vault.configDir);
    if (normalizePath(this.root) !== this.root) {
      throw new Error(uiText('知识笔记目录未规范化'));
    }
  }

  private assertCanWrite(): void {
    this.guard?.assertWritable?.();
    if (this.guard?.requireExistingRoot?.() && !(this.app.vault.getAbstractFileByPath(this.root) instanceof TFolder)) {
      throw new Error(uiText('原知识笔记目录已移动或删除，写入已暂停；请恢复原目录或在设置中选择独立新目录后保存'));
    }
  }

  private assertContained(rawPath: string): string {
    const configDir = this.app.vault.configDir;
    // Re-validate root & target against current configDir (case-insensitive overlap check).
    validateLocalizedVaultNoteRoot(this.root, configDir);
    const clean = validateLocalizedVaultNoteRoot(rawPath, configDir);
    if (normalizePath(clean) !== clean) {
      throw new Error(uiText('笔记路径未规范化'));
    }
    if (clean !== this.root && !clean.startsWith(`${this.root}/`)) {
      throw new Error(uiText('笔记路径越界：必须位于 {0} 目录内', this.root));
    }
    return clean;
  }

  async read(rawPath: string): Promise<string | null> {
    const path = this.assertContained(rawPath);
    await assertPhysicalVaultPath(this.app, path);
    const entry = this.app.vault.getAbstractFileByPath(path);
    if (!entry) {
      if (await this.app.vault.adapter.exists(path)) {
        throw new Error(uiText('目标路径存在大小写或缓存不一致，请稍后重试'));
      }
      return null;
    }
    if (!(entry instanceof TFile)) throw new Error(uiText('目标路径不是文件'));
    return this.app.vault.read(entry);
  }

  async readBinary(rawPath: string): Promise<Uint8Array | null> {
    const path = this.assertContained(rawPath);
    await assertPhysicalVaultPath(this.app, path);
    const entry = this.app.vault.getAbstractFileByPath(path);
    if (!entry) return null;
    if (!(entry instanceof TFile)) throw new Error(uiText('目标路径不是文件'));
    return new Uint8Array(await this.app.vault.readBinary(entry));
  }

  async write(rawPath: string, content: string, expected?: string | null): Promise<void> {
    const path = this.assertContained(rawPath);
    this.assertCanWrite();
    await assertPhysicalVaultPath(this.app, path);
    this.assertCanWrite();
    const entry = this.app.vault.getAbstractFileByPath(path);
    const registerRoot = async () => {
      await this.guard?.onRootReady?.();
      await this.guard?.onWritten?.();
    };
    if (expected === null) {
      if (entry || (await this.app.vault.adapter.exists(path))) {
        throw new Error(uiText('目标笔记已存在'));
      }
      await ensureParentFolders(this.app, path, this.root, Boolean(this.guard?.requireExistingRoot?.()));
      await assertPhysicalVaultPath(this.app, path);
      this.assertCanWrite();
      // Register the note root durably BEFORE creating the note file so a saveData failure
      // cannot leave a created note that looks "saved" or "unchanged" while the root stays unregistered.
      await registerRoot();
      this.assertCanWrite();
      await this.app.vault.create(path, content);
      return;
    }
    if (typeof expected === 'string') {
      if (!(entry instanceof TFile)) {
        throw new Error(uiText('目标笔记已被移除或修改'));
      }
      await registerRoot();
      await this.app.vault.process(entry, current => {
        this.assertCanWrite();
        if (entry.path !== path) throw new Error(uiText('写入目标已移动，保留原内容'));
        this.assertContained(entry.path);
        if (current !== expected) throw new Error(uiText('目标笔记在保存前已被外部修改'));
        return content;
      });
      return;
    }
    if (entry instanceof TFile) {
      await registerRoot();
      await this.app.vault.process(entry, () => {
        this.assertCanWrite();
        if (entry.path !== path) throw new Error(uiText('写入目标已移动，保留原内容'));
        this.assertContained(entry.path);
        return content;
      });
    } else if (entry) {
      throw new Error(uiText('目标路径不是文件'));
    } else {
      await ensureParentFolders(this.app, path, this.root, Boolean(this.guard?.requireExistingRoot?.()));
      await assertPhysicalVaultPath(this.app, path);
      this.assertCanWrite();
      await registerRoot();
      this.assertCanWrite();
      await this.app.vault.create(path, content);
    }
  }

  async writeBinary(rawPath: string, content: Uint8Array): Promise<void> {
    const path = this.assertContained(rawPath);
    this.assertCanWrite();
    await assertPhysicalVaultPath(this.app, path);
    this.assertCanWrite();
    const buf = Uint8Array.from(content).buffer;
    const entry = this.app.vault.getAbstractFileByPath(path);
    const registerRoot = async () => {
      await this.guard?.onRootReady?.();
      await this.guard?.onWritten?.();
    };
    if (entry instanceof TFile) {
      await registerRoot();
      await this.app.vault.modifyBinary(entry, buf);
    } else if (entry) {
      throw new Error(uiText('目标路径不是文件'));
    } else {
      await ensureParentFolders(this.app, path, this.root, Boolean(this.guard?.requireExistingRoot?.()));
      await assertPhysicalVaultPath(this.app, path);
      this.assertCanWrite();
      await registerRoot();
      this.assertCanWrite();
      await this.app.vault.createBinary(path, buf);
    }
  }
}

export async function openVaultMarkdownNote(app: App, allowedRoots: readonly string[], rawPath: string): Promise<void> {
  const configDir = app.vault.configDir;
  const path = validateLocalizedVaultNoteRoot(rawPath, configDir);
  const roots = allowedRoots.map(r => validateLocalizedVaultNoteRoot(r, configDir));
  if (!roots.some(root => path.startsWith(`${root}/`))) {
    throw new Error(uiText('笔记路径不在已配置的精读卡或主题 Wiki 目录内'));
  }
  await assertPhysicalVaultPath(app, path);
  const file = app.vault.getAbstractFileByPath(path);
  if (!(file instanceof TFile) || file.path !== path) {
    throw new Error(uiText('找不到目标笔记文件'));
  }
  await app.workspace.getLeaf('tab').openFile(file);
}
