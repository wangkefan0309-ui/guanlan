import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';

const { MockTFile, MockTFolder } = vi.hoisted(() => ({
  MockTFile: class MockTFile {
    constructor(public path: string) {}
  },
  MockTFolder: class MockTFolder {
    constructor(public path: string) {}
  },
}));

vi.mock('obsidian', () => ({
  normalizePath: (p: string) => p.replace(/\\/g, '/').replace(/\/+/g, '/').replace(/^\/|\/$/g, ''),
  TFile: MockTFile,
  TFolder: MockTFolder,
}));

import type { App } from 'obsidian';
import { preflightVaultNoteDirectory, VaultNoteFileStore } from '../src/plugin/vault-note-store';

type MockFile = InstanceType<typeof MockTFile>;
type MockFolder = InstanceType<typeof MockTFolder>;

function makeMockVaultApp(options: { configDir?: string; basePath?: string; files?: Record<string, string>; folders?: string[] } = {}) {
  const files = new Map<string, { file: MockFile; content: string }>();
  const folders = new Map<string, MockFolder>();
  for (const dir of options.folders ?? []) folders.set(dir, new MockTFolder(dir));
  for (const [p, content] of Object.entries(options.files ?? {})) files.set(p, { file: new MockTFile(p), content });

  let beforeProcess: ((file: MockFile) => void) | undefined;

  const adapter = {
    ...(options.basePath ? { getBasePath: () => options.basePath! } : {}),
    exists: async (p: string) => files.has(p) || folders.has(p),
    stat: async (p: string) => (files.has(p) ? { type: 'file' } : folders.has(p) ? { type: 'folder' } : null),
  };

  const app = {
    vault: {
      configDir: options.configDir ?? '.obsidian',
      adapter,
      getAbstractFileByPath: (p: string) => files.get(p)?.file ?? folders.get(p) ?? null,
      read: async (f: MockFile) => {
        const hit = [...files.values()].find(e => e.file === f);
        if (!hit) throw new Error('missing');
        return hit.content;
      },
      createFolder: async (p: string) => {
        folders.set(p, new MockTFolder(p));
      },
      create: async (p: string, data: string) => {
        const f = new MockTFile(p);
        files.set(p, { file: f, content: data });
        return f;
      },
      process: async (f: MockFile, fn: (current: string) => string) => {
        beforeProcess?.(f);
        const hit = [...files.values()].find(e => e.file === f);
        if (!hit) throw new Error('missing');
        const next = fn(hit.content);
        hit.content = next;
        return next;
      },
    },
  } as unknown as App;

  return {
    app,
    files,
    folders,
    setBeforeProcess: (cb: ((file: MockFile) => void) | undefined) => { beforeProcess = cb; },
  };
}

describe('VaultNoteFileStore & Phase 3 Vault preflight (P1-1)', () => {
  it('rejects custom configDir and case aliases in both preflight and store construction', async () => {
    const { app } = makeMockVaultApp({ configDir: 'obs-config' });
    await expect(preflightVaultNoteDirectory(app, 'obs-config/Readings')).rejects.toThrow('配置目录');
    await expect(preflightVaultNoteDirectory(app, 'OBS-CONFIG/Readings')).rejects.toThrow('配置目录');
    expect(() => new VaultNoteFileStore(app, 'OBS-CONFIG/Readings')).toThrow('配置目录');
    await expect(preflightVaultNoteDirectory(app, 'Guanlan/Readings')).resolves.toBe('Guanlan/Readings');
  });

  it('rejects parent file collisions and Wiki _index.md folder collisions during preflight', async () => {
    const { app } = makeMockVaultApp({
      files: { 'Guanlan': 'actually a file' },
      folders: ['Wiki', 'Wiki/_index.md'],
    });
    await expect(preflightVaultNoteDirectory(app, 'Guanlan/Readings')).rejects.toThrow('同名文件占用');
    await expect(preflightVaultNoteDirectory(app, 'Wiki', { isWiki: true })).rejects.toThrow('同名文件夹占用');
  });

  it('re-checks entry.path inside vault.process and aborts if the note was renamed concurrently', async () => {
    const { app, files, setBeforeProcess } = makeMockVaultApp({
      folders: ['Guanlan', 'Guanlan/Readings'],
      files: { 'Guanlan/Readings/Note.md': 'Original content' },
    });
    const store = new VaultNoteFileStore(app, 'Guanlan/Readings');
    setBeforeProcess(file => {
      file.path = 'Elsewhere/Renamed.md';
    });
    await expect(store.write('Guanlan/Readings/Note.md', 'New content', 'Original content')).rejects.toThrow('已移动');
    expect(files.get('Guanlan/Readings/Note.md')?.content).toBe('Original content');
  });

  it('rejects desktop directory junctions/symlinks inside the Vault path chain', async () => {
    const tempRoot = mkdtempSync(path.join(os.tmpdir(), 'guanlan-vault-link-'));
    const vaultDir = path.join(tempRoot, 'vault');
    const outsideDir = path.join(tempRoot, 'outside');
    mkdirSync(vaultDir, { recursive: true });
    mkdirSync(outsideDir, { recursive: true });
    writeFileSync(path.join(outsideDir, 'secret.md'), 'outside secret');
    const linkPath = path.join(vaultDir, 'LinkedReadings');
    try {
      symlinkSync(outsideDir, linkPath, process.platform === 'win32' ? 'junction' : 'dir');
      const { app } = makeMockVaultApp({ basePath: vaultDir, folders: ['LinkedReadings'] });
      await expect(preflightVaultNoteDirectory(app, 'LinkedReadings')).rejects.toThrow('符号链接或目录联接');
      const store = new VaultNoteFileStore(app, 'LinkedReadings');
      await expect(store.read('LinkedReadings/secret.md')).rejects.toThrow('符号链接或目录联接');
    } finally {
      rmSync(tempRoot, { recursive: true, force: true });
    }
  });

  it('Round 3 P1-9: enforces writeGuard, blocks recreating a moved note root, and rejects overlap with active Vault corpus', async () => {
    const { app, folders } = makeMockVaultApp({ folders: ['ListedCorpus', 'UsedNotes'] });
    await expect(preflightVaultNoteDirectory(app, 'ListedCorpus/Topics', {
      isWiki: true,
      forbiddenRoots: ['ListedCorpus'],
    })).rejects.toThrow('重叠');

    // Moving a previously used note root blocks saving settings on that path AND blocks recreating it via store.write
    folders.delete('UsedNotes');
    await expect(preflightVaultNoteDirectory(app, 'UsedNotes', {
      existingNoteRoots: ['UsedNotes'],
    })).rejects.toThrow('尚未恢复');

    const movedStore = new VaultNoteFileStore(app, 'UsedNotes', {
      requireExistingRoot: () => true,
    });
    await expect(movedStore.write('UsedNotes/Card.md', '# Card', null)).rejects.toThrow('已移动或删除');
    expect(folders.has('UsedNotes')).toBe(false);

    // Configuration pause blocks writes even to default folder
    const pausedStore = new VaultNoteFileStore(app, 'Guanlan/Readings', {
      assertWritable: () => { throw new Error('旧配置无效，自动任务和文件写入已暂停'); },
    });
    await expect(pausedStore.write('Guanlan/Readings/Card.md', '# Card', null)).rejects.toThrow('已暂停');

    // Round 4 P1-5: failed root registration runs BEFORE creating the note file so writeVaultNote does not report saved
    const { app: app2, files: files2 } = makeMockVaultApp({ folders: ['FreshNotes'] });
    const regFailStore = new VaultNoteFileStore(app2, 'FreshNotes', {
      onRootReady: async () => { throw new Error('saveData failed'); },
    });
    await expect(regFailStore.write('FreshNotes/Card.md', '# Card', null)).rejects.toThrow('saveData failed');
    expect(files2.has('FreshNotes/Card.md')).toBe(false);

    // Round 5 P2-6 & Round 6 P2-4: occupied path & custom configDir overlap errors localize in English mode
    const { configureLanguage } = await import('../src/ui/i18n');
    try {
      configureLanguage('en', 'en-US');
      const { app: appEn } = makeMockVaultApp({ files: { 'OccupiedRoot': 'not a folder' }, configDir: 'custom-cfg/profile' });
      await expect(preflightVaultNoteDirectory(appEn, 'OccupiedRoot')).rejects.toThrow('occupied by an existing file');
      await expect(preflightVaultNoteDirectory(appEn, 'custom-cfg')).rejects.toThrow(/cannot be inside or contain Obsidian's config directory/i);
      await expect(preflightVaultNoteDirectory(appEn, 'Bad#Name')).rejects.toThrow(/reserved characters/i);
      expect(() => new VaultNoteFileStore(appEn, 'custom-cfg/profile/Notes')).toThrow(/cannot be inside or contain Obsidian's config directory/i);
    } finally {
      configureLanguage('zh', 'zh-CN');
    }

    // Round 12 P1-15: Existing folder with trailing NBSP (`Reading Cards\u00A0`) AND existing ancestor with NBSP (`Research\u00A0Notes/Readings`)
    // MUST both be rejected by preflightVaultNoteDirectory instead of redirecting to normalized ASCII-space siblings
    const { app: nbspApp } = makeMockVaultApp({ folders: ['Reading Cards\u00A0', 'Research\u00A0Notes'] });
    await expect(preflightVaultNoteDirectory(nbspApp, 'Reading Cards\u00A0')).rejects.toThrow('已有目录名称与规范路径不同');
    await expect(preflightVaultNoteDirectory(nbspApp, 'Research\u00A0Notes/Readings')).rejects.toThrow('已有目录名称与规范路径不同');

    // Round 13 P2-2 & Round 14 P1-7: Real temporary folder named `  Lab Notes` (leading ASCII spaces)
    // is rejected for exact spelling AND case-variant children on case-insensitive OS (e.g. `  lAb nOtEs/Readings`)
    const tempSpaceRoot = mkdtempSync(path.join(os.tmpdir(), 'guanlan-leading-space-'));
    try {
      mkdirSync(path.join(tempSpaceRoot, '  Lab Notes'), { recursive: true });
      const { app: realSpaceApp } = makeMockVaultApp({ basePath: tempSpaceRoot });
      await expect(preflightVaultNoteDirectory(realSpaceApp, '  Lab Notes')).rejects.toThrow('已有目录名称与规范路径不同');
      if (process.platform === 'win32' || process.platform === 'darwin') {
        await expect(preflightVaultNoteDirectory(realSpaceApp, '  lAb nOtEs/Readings')).rejects.toThrow('已有目录名称与规范路径不同');
      }
    } finally {
      rmSync(tempSpaceRoot, { recursive: true, force: true });
    }
  });
});
