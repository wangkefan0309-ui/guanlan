import type { App } from 'obsidian';
import { expect, it, vi } from 'vitest';
import { createDirectSource } from '../src/core/direct-sources';
import type { HttpTransport } from '../src/core/direct-fetch';
import { ReadingLibrary } from '../src/core/library';
import { materialSchema, type FileStore } from '../src/core/model';
import type { ChatPostTransport } from '../src/core/reader-chat';
import { settingsDefaults } from '../src/core/settings';
import { createWorkbenchV2Host, type PluginV2Bridge } from '../src/plugin/v2-host';

const transport = vi.hoisted(() => ({ post: vi.fn<ChatPostTransport>(), get: vi.fn<HttpTransport>() }));
vi.mock('../src/plugin/obsidian-http', () => ({ obsidianChatPostTransport: transport.post, obsidianHttpTransport: transport.get }));

function makeHost() {
  const store: FileStore = { read: async () => null, write: async () => {}, readBinary: async () => null, writeBinary: async () => {} };
  const library = new ReadingLibrary(store, 'Host test');
  const nextLibrary = new ReadingLibrary(store, 'Other library');
  const nativeActions = { setIcon: vi.fn(), showMenu: vi.fn(), openHelpModal: vi.fn() };
  const source = createDirectSource({ url: 'https://publisher.org/rss' });
  const unused = (): never => { throw new Error('Unexpected host action'); };
  const bridge: PluginV2Bridge = {
    app: {} as App, library, nativeActions, guideConfigured: true, filesFor: () => store,
    configurationIssue: '', claudianReason: '', subscriptionSummary: '', libraryDisplayPath: library.root,
    saveSettings: vi.fn().mockResolvedValue(undefined), applySettings: unused,
    openOriginal: unused, openFile: unused, configure: unused, pickFile: unused, downloadTextFile: unused,
    readHistoryHighlights: unused, readExploration: unused, exploreNow: unused, collectExploration: unused, dismissExploration: unused,
    readProjectReport: unused, generateProject: unused, syncCompanion: unused, handoffKnowledge: unused,
    settings: { ...settingsDefaults, directSources: [source], guideProtocol: 'anthropic-messages', guideUrl: 'https://api.anthropic.com', guideKey: 'provider-test-key' },
  };
  const host = createWorkbenchV2Host(bridge);
  return { host, bridge, library, nextLibrary, nativeActions, source };
}

it('passes native actions and the selected model protocol through a captured reader', async () => {
  const { host, library, nativeActions } = makeHost();
  const session = host.captureLibrarySession!();
  const reader = session.createImmersiveHost!({
    onNavigate: vi.fn(), onClose: vi.fn(), onFullscreenChange: vi.fn(), onTrash: vi.fn(), onProgressUpdated: vi.fn(),
  });
  expect(host.nativeActions).toBe(nativeActions);
  expect(reader.nativeActions).toBe(nativeActions);
  await library.import(materialSchema.parse({
    title: 'Feed story', source: 'Publisher', identity: 'https://publisher.org/story', url: 'https://publisher.org/story',
    kind: 'article', topic: 'headlines', coverage: 'partial', body: 'A short excerpt', capturedAt: new Date().toISOString(),
  }));
  const [item] = await session.listSummaries();
  transport.post.mockResolvedValueOnce({ status: 200, text: '{"content":[{"type":"text","text":"Answer"}]}' });
  await expect(reader.askAssistant({ item: item!, bodyText: 'A short excerpt', annotations: [], history: [], question: 'Explain.' }))
    .resolves.toMatchObject({ answer: 'Answer' });
  expect(transport.post).toHaveBeenLastCalledWith(expect.objectContaining({ url: 'https://api.anthropic.com/v1/messages' }));
});

it('persists the auto-full-text source option and refuses upgrades from a detached library session', async () => {
  const { host, bridge, nextLibrary, source } = makeHost();
  expect(host.listDirectSources()[0]?.autoFetchFullText).toBeUndefined();
  await host.toggleSourceAutoFullText!(source.id, true);
  expect(bridge.saveSettings).toHaveBeenCalledTimes(1);
  expect(host.listDirectSources()[0]?.autoFetchFullText).toBe(true);
  const session = host.captureLibrarySession!();
  bridge.library = nextLibrary;
  transport.get.mockClear();
  await expect(session.upgradeFullText!('id', 'version')).resolves.toMatchObject({ status: 'stale' });
  expect(transport.get).not.toHaveBeenCalled();
});
