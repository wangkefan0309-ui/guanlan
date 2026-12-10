import { describe, expect, it, vi } from 'vitest';

const { requestUrlMock, httpTransportMock } = vi.hoisted(() => ({
  requestUrlMock: vi.fn(),
  httpTransportMock: vi.fn(),
}));

vi.mock('../src/plugin/obsidian-http', () => ({
  obsidianHttpTransport: httpTransportMock,
  obsidianChatPostTransport: vi.fn(),
}));

vi.mock('obsidian', () => ({
  ItemView: class ItemView {
    containerEl = { children: [{}, { empty() {} }] };
    constructor(public leaf: unknown) {}
  },
  Modal: class Modal {
    contentEl = { empty() {} };
    constructor(public app: unknown) {}
    open() {}
    close() {}
  },
  SuggestModal: class SuggestModal {
    constructor(public app: unknown) {}
    open() {}
    close() {}
  },
  Component: class Component {},
  MarkdownRenderer: { render: async () => {} },
  Notice: class Notice {
    constructor(public message: string) {}
  },
  Platform: { isMobile: false },
  Plugin: class Plugin {
    app: unknown;
    manifest: unknown;
    constructor(app: unknown, manifest: unknown) {
      this.app = app;
      this.manifest = manifest;
    }
    registerView() {}
    addCommand() {}
    addRibbonIcon() {}
    addSettingTab() {}
    registerEvent() {}
    registerInterval() {}
    async loadData() { return {}; }
    async saveData() {}
  },
  PluginSettingTab: class PluginSettingTab {
    containerEl = { empty() {} };
    constructor(public app: unknown, public plugin: unknown) {}
  },
  Setting: class Setting {},
  TFile: class TFile { constructor(public path: string) {} },
  TFolder: class TFolder { constructor(public path: string) {} },
  normalizePath: (p: string) => p.replace(/\\/g, '/').replace(/\/+/g, '/').replace(/^\/|\/$/g, ''),
  requestUrl: requestUrlMock,
}));

import { ReadingLibrary } from '../src/core/library';
import { settingsDefaults } from '../src/core/settings';
import SourceWorkbench from '../src/plugin/main';
import { CasFiles } from './phase3-fixtures';

describe('Round 12 P0-1 & P1-4: SourceWorkbench autoExplore fail-closed and disabled companion guards', () => {
  it('P0-1: autoExplore fails closed and issues zero legacy DeepSeek requests when v2 discovery state is unreadable', async () => {
    requestUrlMock.mockReset();
    requestUrlMock.mockResolvedValue({ status: 200, text: JSON.stringify({ content: [{ type: 'text', text: '{}' }] }), headers: {} });
    const files = new CasFiles();
    const lib = new ReadingLibrary(files, 'Guanlan');
    const origRead = files.read.bind(files);
    files.read = async p => {
      if (p.includes('discovery-v2/state.json')) throw new Error('EACCES: v2 state unreadable');
      return origRead(p);
    };

    const plugin = new SourceWorkbench({ vault: { configDir: '.obsidian', adapter: {} } } as never, {} as never);
    const priv = plugin as unknown as {
      settings: typeof settingsDefaults;
      library: ReadingLibrary;
      filesFor: (l: ReadingLibrary) => CasFiles;
      binding: (l: ReadingLibrary) => { key: string; files: CasFiles };
      autoExplore: () => void;
    };
    priv.settings = {
      ...structuredClone(settingsDefaults),
      autoExplore: true,
      companionEnabled: false,
      searchProvider: 'deepseek-web',
      guideUrl: 'https://api.deepseek.com',
      guideModel: 'deepseek-chat',
      guideKey: 'sk-test-key',
    };
    priv.library = lib;
    priv.filesFor = () => files;
    priv.binding = () => ({ key: 'test-lib', files });

    priv.autoExplore();
    await new Promise(r => setTimeout(r, 40));

    expect(requestUrlMock).toHaveBeenCalledTimes(0);
  });

  it('P1-4: legacy exploreNow with companionEnabled=false and a retained serviceToken sends zero /v1/exploration/public-reading requests', async () => {
    requestUrlMock.mockReset();
    requestUrlMock.mockImplementation(async (req: { url: string }) => {
      if (req.url.includes('/v1/exploration/public-reading')) {
        throw new Error('Unexpected companion request while companionEnabled=false');
      }
      // Return empty DeepSeek search result so legacy refill path would run if unguarded
      return {
        status: 200,
        text: JSON.stringify({ content: [{ type: 'text', text: JSON.stringify({ items: [] }) }] }),
        headers: {},
      };
    });

    const files = new CasFiles();
    const lib = new ReadingLibrary(files, 'Guanlan');
    const plugin = new SourceWorkbench({ vault: { configDir: '.obsidian', adapter: {} } } as never, {} as never);
    const priv = plugin as unknown as {
      settings: typeof settingsDefaults;
      library: ReadingLibrary;
      filesFor: (l: ReadingLibrary) => CasFiles;
      binding: (l: ReadingLibrary) => { key: string; files: CasFiles };
      exploreNow: (automatic?: boolean) => Promise<string>;
      refresh: () => void;
    };
    priv.settings = {
      ...structuredClone(settingsDefaults),
      companionEnabled: false,
      serviceUrl: 'http://127.0.0.1:18421',
      serviceToken: 'retained-secret-token-12345',
      searchProvider: 'deepseek-web',
      guideUrl: 'https://api.deepseek.com',
      guideModel: 'deepseek-chat',
      guideKey: 'sk-test-key',
      xEnabled: false,
    };
    priv.library = lib;
    priv.filesFor = () => files;
    priv.binding = () => ({ key: 'test-lib', files });
    priv.refresh = () => {};

    await priv.exploreNow(false);

    const calledUrls = requestUrlMock.mock.calls.map(c => String((c[0] as { url?: string })?.url ?? ''));
    expect(calledUrls.some(u => u.includes('/v1/exploration/public-reading'))).toBe(false);
    expect(calledUrls.some(u => u.includes('127.0.0.1:18421'))).toBe(false);
  });

  it('Round 13 P0-1: autoExplore fails closed when first v2 state read succeeds and second read throws EACCES', async () => {
    requestUrlMock.mockReset();
    requestUrlMock.mockResolvedValue({ status: 200, text: JSON.stringify({ content: [{ type: 'text', text: '{}' }] }), headers: {} });
    const files = new CasFiles();
    const lib = new ReadingLibrary(files, 'Guanlan');
    const origRead = files.read.bind(files);
    let stateReads = 0;
    files.read = async p => {
      if (p.includes('discovery-v2/state.json')) {
        stateReads++;
        if (stateReads >= 2) throw new Error('EACCES: transient read failure on second read');
      }
      return origRead(p);
    };

    const plugin = new SourceWorkbench({ vault: { configDir: '.obsidian', adapter: {} } } as never, {} as never);
    const priv = plugin as unknown as {
      settings: typeof settingsDefaults;
      library: ReadingLibrary;
      filesFor: (l: ReadingLibrary) => CasFiles;
      binding: (l: ReadingLibrary) => { key: string; files: CasFiles };
      autoExplore: () => void;
    };
    priv.settings = {
      ...structuredClone(settingsDefaults),
      autoExplore: true,
      companionEnabled: false,
      searchProvider: 'deepseek-web',
      guideUrl: 'https://api.deepseek.com',
      guideModel: 'deepseek-chat',
      guideKey: 'sk-test-key',
    };
    priv.library = lib;
    priv.filesFor = () => files;
    priv.binding = () => ({ key: 'test-lib-2', files });

    priv.autoExplore();
    await new Promise(r => setTimeout(r, 40));

    expect(stateReads).toBeGreaterThanOrEqual(2);
    expect(requestUrlMock).toHaveBeenCalledTimes(0);
  });

  it('Round 13 P0-2: saving a legacy recommendation with companionEnabled=false never contacts /v1/import on companion', async () => {
    requestUrlMock.mockReset();
    httpTransportMock.mockReset();
    requestUrlMock.mockImplementation(async (req: { url: string }) => {
      throw new Error(`Unexpected requestUrl call while companionEnabled=false: ${req.url}`);
    });
    httpTransportMock.mockImplementation(async (req: { url: string }) => ({
      url: req.url,
      status: 200,
      headers: { 'content-type': 'text/html' },
      text: '<html><head><title>Direct Saved Essay</title></head><body><article><p>Substantive article body clipped directly in pure-plugin mode without calling any companion backend service.</p></article></body></html>',
    }));

    const files = new CasFiles();
    const lib = new ReadingLibrary(files, 'Guanlan');
    const plugin = new SourceWorkbench({ vault: { configDir: '.obsidian', adapter: {} } } as never, {} as never);
    const priv = plugin as unknown as {
      settings: typeof settingsDefaults;
      library: ReadingLibrary;
      filesFor: (l: ReadingLibrary) => CasFiles;
      binding: (l: ReadingLibrary) => { key: string; files: CasFiles };
      collectExploration: (rec: unknown) => Promise<string>;
      service: (path: string, body?: unknown, settings?: typeof settingsDefaults) => Promise<unknown>;
      refresh: () => void;
    };
    priv.settings = {
      ...structuredClone(settingsDefaults),
      companionEnabled: false,
      serviceUrl: 'http://127.0.0.1:18421',
      serviceToken: 'retained-secret-token-12345',
    };
    priv.library = lib;
    priv.filesFor = () => files;
    priv.binding = () => ({ key: 'test-lib-3', files });
    priv.refresh = () => {};

    // Direct service() guard also rejects immediately
    await expect(priv.service('/v1/import', { url: 'https://example.org/essay' }, priv.settings)).rejects.toThrow();

    // Saving a legacy web recommendation clips directly and NEVER hits companion
    await priv.collectExploration({
      run: { date: '2026-12-06' },
      entry: { section: 'technology', kind: 'article', reason: 'Good read' },
      candidate: { id: 'c1', origin: 'web', title: 'Direct Saved Essay', source: 'Blog', url: 'https://example.org/essay', excerpt: '' },
    });
    const calledUrls = requestUrlMock.mock.calls.map(c => String((c[0] as { url?: string })?.url ?? ''));
    expect(calledUrls.some(u => u.includes('127.0.0.1:18421') || u.includes('/v1/import'))).toBe(false);
    expect((await lib.list()).some(item => item.url === 'https://example.org/essay')).toBe(true);
  });

  it('Round 14 P0-1: autoExplore fails closed when Discovery 2.0 claims lock while first empty state read is paused', async () => {
    requestUrlMock.mockReset();
    requestUrlMock.mockResolvedValue({ status: 200, text: JSON.stringify({ content: [{ type: 'text', text: '{}' }] }), headers: {} });
    const files = new CasFiles();
    const lib = new ReadingLibrary(files, 'Guanlan');
    const { DiscoveryV2Store } = await import('../src/core/discovery-v2');
    const v2Store = new DiscoveryV2Store(files, 'Guanlan', () => new Date('2026-12-06T06:00:00.000Z'));

    let releaseFirstRead!: () => void;
    const firstReadGate = new Promise<void>(r => { releaseFirstRead = r; });
    let enteredFirstRead!: () => void;
    const firstReadEntered = new Promise<void>(r => { enteredFirstRead = r; });
    const origRead = files.read.bind(files);
    let paused = false;
    files.read = async p => {
      const res = await origRead(p);
      if (!paused && p.includes('discovery-v2/state.json')) {
        paused = true;
        enteredFirstRead();
        await firstReadGate;
      }
      return res;
    };

    const plugin = new SourceWorkbench({ vault: { configDir: '.obsidian', adapter: {} } } as never, {} as never);
    const priv = plugin as unknown as {
      settings: typeof settingsDefaults;
      library: ReadingLibrary;
      filesFor: (l: ReadingLibrary) => CasFiles;
      binding: (l: ReadingLibrary) => { key: string; files: CasFiles };
      autoExplore: () => void;
    };
    priv.settings = {
      ...structuredClone(settingsDefaults),
      autoExplore: true,
      companionEnabled: false,
      searchProvider: 'deepseek-web',
      guideUrl: 'https://api.deepseek.com',
      guideModel: 'deepseek-chat',
      guideKey: 'sk-test-key',
    };
    priv.library = lib;
    priv.filesFor = () => files;
    priv.binding = () => ({ key: 'test-lib-r14-p01', files });

    priv.autoExplore();
    await firstReadEntered;

    // While autoExplore's first empty state read is paused, Discovery 2.0 claims its durable lock and enters model call
    let releaseModel!: () => void;
    const modelGate = new Promise<void>(r => { releaseModel = r; });
    let enteredModel!: () => void;
    const modelEntered = new Promise<void>(r => { enteredModel = r; });
    const runPromise = v2Store.run({
      transport: async ({ url }) => ({ url, status: 200, text: '<article><p>Body text for active run.</p></article>', headers: { 'content-type': 'text/html' } }),
      feeds: [],
      webSearchCandidates: async () => [{ title: 'Item', source: 'Feed', url: 'https://example.org/1', snippet: 'Ex' }],
      llmConfig: { endpointUrl: 'https://api.deepseek.com', model: 'deepseek-chat', apiKey: 'sk-test', timeoutMs: 30_000 },
      chatTransport: async () => {
        enteredModel();
        await modelGate;
        return { status: 500, text: 'abort after check' };
      },
      date: '2026-12-06',
      language: 'en',
      topN: 3,
    });
    await modelEntered;

    // Release autoExplore's paused initial read -> re-check MUST see active v2 attempt and send 0 legacy requests!
    releaseFirstRead();
    await new Promise(r => setTimeout(r, 40));
    expect(requestUrlMock).toHaveBeenCalledTimes(0);

    releaseModel();
    await expect(runPromise).rejects.toThrow();
  });
});
