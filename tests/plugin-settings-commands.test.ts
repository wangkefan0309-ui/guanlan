import { afterEach, describe, expect, it, vi } from 'vitest';
import { parseHTML } from 'linkedom';
import type { App } from 'obsidian';
import type { ChatPostTransport } from '../src/core/reader-chat';
import type { PluginV2Bridge } from '../src/plugin/v2-host';

interface Command {
  id: string;
  name: string;
  callback(): void;
}

interface View {
  onOpen(): Promise<void>;
  onClose(): Promise<void>;
}

const mocks = vi.hoisted(() => ({
  addCommand: vi.fn<(command: Command) => void>(),
  registerView: vi.fn<(type: string, factory: (leaf: unknown) => View) => void>(),
  addAction: vi.fn((_icon: string, _title: string, _callback: () => void) => ({ remove: vi.fn() })),
  post: vi.fn<ChatPostTransport>(),
  runCommand: vi.fn().mockResolvedValue(undefined),
  createHost: vi.fn((_bridge: PluginV2Bridge) => ({ onboardingHost: () => ({}) })),
  notice: vi.fn(),
}));

vi.mock('obsidian', () => ({
  ItemView: class {
    app;
    contentEl = { empty: vi.fn() };
    addAction = mocks.addAction;
    constructor(readonly leaf: { app: App }) { this.app = leaf.app; }
  },
  Menu: class {},
  Modal: class {},
  Notice: class { constructor(message: string) { mocks.notice(message); } },
  Plugin: class {
    addCommand = mocks.addCommand;
    registerView = mocks.registerView;
    constructor(readonly app: App, readonly manifest: unknown) {}
    async loadData() { return { onboardingCompleted: true, autoSync: false }; }
    async saveData() {}
    registerEvent() {}
    registerDomEvent() {}
    registerInterval(id: number) { return id; }
    addRibbonIcon() {}
    addSettingTab() {}
  },
  PluginSettingTab: class {},
  Setting: class {},
  DropdownComponent: class {},
  TextComponent: class {},
  SuggestModal: class {},
  TFile: class {},
  TFolder: class {},
  addIcon: vi.fn(),
  setIcon: vi.fn(),
  normalizePath: (value: string) => value,
  getLanguage: () => 'en',
  requestUrl: vi.fn(),
}));

vi.mock('../src/plugin/obsidian-http', () => ({
  obsidianChatPostTransport: mocks.post,
  obsidianHttpTransport: vi.fn(),
}));
vi.mock('../src/plugin/v2-host', () => ({ createWorkbenchV2Host: mocks.createHost }));
vi.mock('../src/ui/workbench-v2', () => ({
  WorkbenchV2: class {
    runCommand = mocks.runCommand;
    destroy() {}
  },
}));

import type { ModelConnectionDraft } from '../src/core/model-presets';
import { configureLanguage } from '../src/ui/i18n';
import SourceWorkbench from '../src/plugin/main';
import { OnboardingView } from '../src/ui/onboarding';

const manifest = { id: 'source-workbench', name: 'Tidepool', version: '1.0.0' } as never;

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  mocks.post.mockReset();
  configureLanguage('zh', 'zh');
});

describe('Tidepool host entry points', () => {
  it('routes stable palette commands through the v1 view and registers native leaf actions', async () => {
    vi.stubGlobal('window', { setInterval: vi.fn() });
    vi.stubGlobal('document', {});
    let leaf: { app: App; view?: View; setViewState(): Promise<void> } | undefined;
    const revealLeaf = vi.fn().mockResolvedValue(undefined);
    const app = {
      vault: { configDir: '.custom-config', adapter: { exists: async () => false }, on: vi.fn() },
      workspace: {
        getActiveViewOfType: () => null,
        getLeavesOfType: () => leaf ? [leaf] : [],
        getLeaf: () => {
          leaf = {
            app: app as unknown as App,
            async setViewState() {
              const factory = mocks.registerView.mock.calls[0]?.[1];
              if (!factory) throw new Error('View was never registered');
              this.view = factory(this);
              await this.view.onOpen();
            },
          };
          return leaf;
        },
        revealLeaf,
        onLayoutReady: vi.fn(),
      },
    };
    const plugin = new SourceWorkbench(app as unknown as App, manifest);
    await plugin.onload();
    try {
      const commands = new Map(mocks.addCommand.mock.calls.map(([command]) => [command.id, command]));
      expect([...commands.keys()]).toEqual(['open', 'import-url', 'sync', 'explore', 'fullscreen']);
      const commandNames = [...commands.values()].map(command => command.name);
      expect(commandNames).toEqual([
        'Open reading workbench', 'Clip a link', 'Refresh all subscriptions', 'Open Discover', 'Toggle full-screen reading',
      ]);
      expect(plugin.libraryDisplayPath).toBe('.custom-config/plugins/source-workbench/pool');
      commands.get('open')?.callback();
      await vi.waitFor(() => expect(revealLeaf).toHaveBeenCalledOnce());
      expect(mocks.createHost.mock.calls[0]?.[0].nativeActions).toMatchObject({
        setIcon: expect.any(Function), showMenu: expect.any(Function),
        openHelpModal: expect.any(Function), openQuickClipModal: expect.any(Function),
      });
      // Workbench actions live in the unified Tidepool topbar instead of crowding Obsidian's view-header
      expect(mocks.addAction).not.toHaveBeenCalled();

      for (const id of ['import-url', 'sync', 'explore', 'fullscreen']) commands.get(id)?.callback();
      await vi.waitFor(() => expect(mocks.runCommand.mock.calls.map(([value]) => value)).toEqual([
        'clip', 'sync', 'discover', 'fullscreen',
      ]));
      await leaf?.view?.onClose();
    } finally {
      plugin.onunload();
    }
  });

  it('only offers corpus copying for an active Vault corpus', () => {
    const plugin = new SourceWorkbench({ vault: { configDir: '.custom-config', adapter: {} } } as unknown as App, manifest);
    plugin.createLibrary();
    expect(plugin.canCopyCorpus).toBe(false);
    plugin.settings = { ...plugin.settings, usePluginPool: false };
    plugin.createLibrary();
    expect(plugin.canCopyCorpus).toBe(true);
    plugin.configurationIssue = 'Storage is unavailable';
    expect(plugin.canCopyCorpus).toBe(false);
  });
});

describe('Draft model connection test', () => {
  const draft: ModelConnectionDraft = {
    guidePreset: 'custom', guideProtocol: 'openai-chat', guideUrl: 'https://model.example.org/v1',
    guideModel: 'draft-model', guideKey: 'draft-key',
  };

  it('uses the unsaved draft once, caps output, and leaves plugin settings intact', async () => {
    configureLanguage('en', 'en');
    const plugin = new SourceWorkbench({} as App, manifest);
    let answer!: (response: { status: number; text: string }) => void;
    mocks.post.mockImplementationOnce(() => new Promise(resolve => { answer = resolve; }));
    const request = plugin.testModelDraft(draft);
    await expect(plugin.testModelDraft(draft)).rejects.toMatchObject({ code: 'config' });
    expect(mocks.post).toHaveBeenCalledOnce();
    const sent = mocks.post.mock.calls[0]?.[0];
    expect(sent).toMatchObject({ url: 'https://model.example.org/v1/chat/completions', headers: { Authorization: 'Bearer draft-key' } });
    expect(JSON.parse(sent!.body)).toMatchObject({ model: 'draft-model', max_tokens: 64, messages: [{ role: 'user', content: 'Reply with OK.' }] });
    expect(sent!.body).not.toContain('draft-key');
    answer({ status: 200, text: JSON.stringify({ choices: [{ message: { content: 'OK' } }] }) });
    expect(await request).toBeGreaterThanOrEqual(0);
    expect(plugin.settings.guideKey).toBe('');
  });

  it('supports Anthropic Messages and Gemini native protocol drafts in testModelDraft', async () => {
    configureLanguage('en', 'en');
    const plugin = new SourceWorkbench({} as App, manifest);
    mocks.post.mockResolvedValueOnce({ status: 200, text: JSON.stringify({ content: [{ type: 'text', text: 'OK' }], stop_reason: 'end_turn' }) });
    await expect(plugin.testModelDraft({
      guidePreset: 'anthropic', guideProtocol: 'anthropic-messages',
      guideUrl: 'https://api.anthropic.com', guideModel: 'claude-sonnet-4-6', guideKey: 'sk-ant-test',
    })).resolves.toBeGreaterThanOrEqual(0);
    expect(mocks.post.mock.calls[0]?.[0]).toMatchObject({
      url: 'https://api.anthropic.com/v1/messages',
      headers: { 'x-api-key': 'sk-ant-test', 'anthropic-version': '2023-06-01' },
    });

    mocks.post.mockResolvedValueOnce({ status: 200, text: JSON.stringify({ candidates: [{ content: { parts: [{ text: 'OK' }] }, finishReason: 'STOP' }] }) });
    await expect(plugin.testModelDraft({
      guidePreset: 'gemini', guideProtocol: 'gemini-content',
      guideUrl: 'https://generativelanguage.googleapis.com', guideModel: 'gemini-2.5-flash', guideKey: 'gem-test-key',
    })).resolves.toBeGreaterThanOrEqual(0);
    expect(mocks.post.mock.calls[1]?.[0]).toMatchObject({
      url: 'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent',
      headers: { 'x-goog-api-key': 'gem-test-key' },
    });
  });

  it('requires a key for remote endpoints and keeps provider error bodies private', async () => {
    const plugin = new SourceWorkbench({} as App, manifest);
    await expect(plugin.testModelDraft({ ...draft, guideKey: '' })).rejects.toMatchObject({ code: 'config' });
    await expect(plugin.testModelDraft({ ...draft, guideUrl: 'http://model.example.org' })).rejects.toMatchObject({ code: 'config' });
    await expect(plugin.testModelDraft({ ...draft, guideUrl: draft.guideUrl + '/draft-key' })).rejects.toMatchObject({ code: 'config' });
    expect(mocks.post).not.toHaveBeenCalled();
    mocks.post.mockResolvedValueOnce({ status: 401, text: 'The request echoed draft-key.' });
    await expect(plugin.testModelDraft(draft)).rejects.toMatchObject({
      code: 'auth', message: expect.not.stringContaining('draft-key'),
    });
  });

  it('can test local Ollama without sending an authorization header', async () => {
    const plugin = new SourceWorkbench({} as App, manifest);
    const local = { ...draft, guidePreset: 'ollama', guideUrl: 'http://127.0.0.1:11434/v1', guideKey: '' } as const;
    mocks.post.mockResolvedValueOnce({ status: 200, text: '{"choices":[{"message":{"content":"OK"}}]}' });
    await expect(plugin.testModelDraft(local)).resolves.toBeGreaterThanOrEqual(0);
    expect(mocks.post.mock.calls[0]?.[0].headers).not.toHaveProperty('Authorization');
  });

  it('uses the model transport for legacy reviews and rejects truncated output', async () => {
    const plugin = new SourceWorkbench({} as App, manifest);
    mocks.post.mockResolvedValueOnce({ status: 200, text: JSON.stringify({
      choices: [{ message: { content: '{"entries":[]}' }, finish_reason: 'length' }],
    }) });
    await expect(plugin.answerReview([{ role: 'user', content: 'Return JSON.' }], { ...plugin.settings, ...draft }, 300)).rejects.toThrow();
    expect(mocks.post).toHaveBeenCalledOnce();
    const sent = mocks.post.mock.calls[0]?.[0];
    expect(JSON.parse(sent!.body)).toMatchObject({ max_tokens: 300, response_format: { type: 'json_object' } });
  });
});

it('changes presets during onboarding without using an existing key or replacing the finished workbench', async () => {
  configureLanguage('en', 'en');
  const { document, Event } = parseHTML('<html><body><main></main></body></html>');
  const root = document.querySelector('main') as unknown as HTMLElement;
  const save = vi.fn().mockResolvedValue(undefined);
  new OnboardingView(root, {
    presetPacks: [{ id: 'sample', name: { zh: '示例', en: 'Sample' }, description: { zh: '', en: '' }, sources: [] }],
    initialAiConfig: { guideUrl: 'https://api.deepseek.com', guideModel: 'prior-model', guidePreset: 'deepseek', hasKey: true },
    applySelectedPacks: async () => 1,
    importOpmlFile: async () => 0,
    runInitialSync: async () => ({ totalSources: 1, totalImported: 1, errors: 0 }),
    saveOptionalAiConfig: save,
    finishOnboarding: async () => { root.textContent = 'Reading workbench'; },
  });
  const button = (label: string) => Array.from(root.querySelectorAll('button')).find(entry => entry.textContent === label);
  button('Next, sync subscriptions')?.click();
  await vi.waitFor(() => expect(button('Connect AI (optional)')?.disabled).toBe(false));
  button('Connect AI (optional)')?.click();

  const provider = root.querySelector<HTMLSelectElement>('[aria-label="Provider"]')!;
  const ollama = Array.from(provider.options).find(option => option.value === 'ollama')!;
  ollama.selected = true;
  provider.dispatchEvent(new Event('change'));
  expect(root.querySelector<HTMLInputElement>('[aria-label="API URL"]')?.value).toBe('http://127.0.0.1:11434/v1');
  const model = root.querySelector<HTMLInputElement>('[aria-label="Model ID"]')!;
  model.value = 'local-model';
  model.dispatchEvent(new Event('input'));
  button('Save and start reading')?.click();
  await vi.waitFor(() => expect(root.textContent).toBe('Reading workbench'));
  expect(save).toHaveBeenCalledWith({
    guideUrl: 'http://127.0.0.1:11434/v1', guidePreset: 'ollama', guideProtocol: 'openai-chat',
    guideModel: 'local-model', guideKey: '', keepSavedKey: false,
  });
});
