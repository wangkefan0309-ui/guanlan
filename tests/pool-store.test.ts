import { describe, expect, it } from 'vitest';
import type { App } from 'obsidian';
import { PluginPoolStore } from '../src/plugin/pool-store';

function makeMockApp(configDir = '.obsidian') {
  const files = new Map<string, string | ArrayBuffer>();
  const folders = new Set<string>();
  const adapter = {
    exists: async (p: string) => files.has(p) || folders.has(p),
    mkdir: async (p: string) => { folders.add(p); },
    read: async (p: string) => {
      const val = files.get(p);
      if (typeof val !== 'string') throw new Error(`Missing text file: ${p}`);
      return val;
    },
    readBinary: async (p: string) => {
      const val = files.get(p);
      if (!(val instanceof ArrayBuffer)) throw new Error(`Missing binary file: ${p}`);
      return val;
    },
    write: async (p: string, data: string) => { files.set(p, data); },
    writeBinary: async (p: string, data: ArrayBuffer) => { files.set(p, data); },
    remove: async (p: string) => { files.delete(p); },
  };
  return {
    app: { vault: { configDir, adapter } } as unknown as App,
    files,
  };
}

describe('PluginPoolStore', () => {
  it('stores pool files strictly inside <vault.configDir>/plugins/source-workbench/pool and enforces FileStore expected semantics', async () => {
    const { app, files } = makeMockApp('.custom-config');
    const store = new PluginPoolStore(app, 'pool');

    expect(store.displayPath()).toBe('.custom-config/plugins/source-workbench/pool');

    // Create only when expected === null
    await store.write('pool/_工作台/state.json', '{"v":1}', null);
    expect(files.has('.custom-config/plugins/source-workbench/pool/_工作台/state.json')).toBe(true);
    await expect(store.write('pool/_工作台/state.json', '{"v":2}', null)).rejects.toThrow('已被修改');

    // Compare-and-swap when expected is string
    await expect(store.write('pool/_工作台/state.json', '{"v":2}', '{"v":999}')).rejects.toThrow('已被修改');
    await store.write('pool/_工作台/state.json', '{"v":2}', '{"v":1}');
    expect(await store.read('pool/_工作台/state.json')).toBe('{"v":2}');

    // Reject path traversal outside pool root
    await expect(store.read('other/secret.md')).rejects.toThrow();
    await expect(store.write('pool/../escape.md', 'x', null)).rejects.toThrow();

    // Only allow removing pending recovery files
    await store.write('pool/_工作台/待提交/rec.json', '{}', null);
    await store.remove('pool/_工作台/待提交/rec.json');
    expect(await store.read('pool/_工作台/待提交/rec.json')).toBeNull();
    await expect(store.remove('pool/_工作台/state.json')).rejects.toThrow('只允许清理');

    // Missing index after initialization sentinel must refuse reads & writes rather than silently replacing the pool
    files.delete('.custom-config/plugins/source-workbench/pool/_工作台/state.json');
    await expect(store.read('pool/_工作台/state.json')).rejects.toThrow('信息池索引缺失');
    await expect(store.write('pool/_工作台/state.json', '{"v":3}', null)).rejects.toThrow('信息池索引缺失');
  });

  it('uses desktop atomic write, lock, and sentinel guard when adapter exposes getBasePath', async () => {
    const { mkdtempSync, rmSync, unlinkSync } = await import('node:fs');
    const os = await import('node:os');
    const path = await import('node:path');
    const tempVault = mkdtempSync(path.join(os.tmpdir(), 'guanlan-pool-'));
    try {
      const app = { vault: { configDir: '.obsidian', adapter: { getBasePath: () => tempVault } } } as unknown as App;
      const store = new PluginPoolStore(app, 'pool');
      await store.write('pool/_工作台/state.json', '{"schema":2}', null);
      expect(await store.read('pool/_工作台/state.json')).toBe('{"schema":2}');
      await expect(store.write('pool/_工作台/state.json', '{"schema":2,"x":1}', 'wrong')).rejects.toThrow('已被修改');
      await store.write('pool/_工作台/state.json', '{"schema":2,"x":1}', '{"schema":2}');
      expect(await store.read('pool/_工作台/state.json')).toBe('{"schema":2,"x":1}');

      // Remove state.json while sentinel exists -> must block silent empty-pool overwrite
      unlinkSync(path.join(tempVault, '.obsidian', 'plugins', 'source-workbench', 'pool', '_工作台', 'state.json'));
      await expect(store.read('pool/_工作台/state.json')).rejects.toThrow('信息池索引缺失');
      await expect(store.write('pool/_工作台/state.json', '{"schema":2}', null)).rejects.toThrow('信息池索引缺失');
    } finally {
      rmSync(tempVault, { recursive: true, force: true });
    }
  });

  it('allows first ReadingLibrary.import on a fresh desktop pool after writing note and body shards', async () => {
    const { mkdtempSync, rmSync } = await import('node:fs');
    const os = await import('node:os');
    const path = await import('node:path');
    const { ReadingLibrary } = await import('../src/core/library');
    const tempVault = mkdtempSync(path.join(os.tmpdir(), 'guanlan-fresh-pool-'));
    try {
      const app = { vault: { configDir: '.obsidian', adapter: { getBasePath: () => tempVault } } } as unknown as App;
      const store = new PluginPoolStore(app, 'pool');
      const lib = new ReadingLibrary(store, 'pool');
      const saved = await lib.import({
        title: 'First Fresh Article',
        source: 'Test RSS',
        url: 'https://example.org/first',
        identity: 'https://example.org/first',
        topic: 'headlines',
        kind: 'article',
        purpose: 'reading',
        capturedAt: '2026-12-04T09:00:00.000Z',
        body: 'Fresh pool initial import body content.',
        coverage: 'full',
        gaps: [],
        guide: '',
        guideKind: 'none',
      });
      expect(saved.title).toBe('First Fresh Article');
      const reopened = new ReadingLibrary(new PluginPoolStore(app, 'pool'), 'pool');
      expect(await reopened.listSummaries()).toHaveLength(1);
    } finally {
      rmSync(tempVault, { recursive: true, force: true });
    }
  });
});
