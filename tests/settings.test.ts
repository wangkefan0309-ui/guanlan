import { expect, it } from 'vitest';
import { apiBase, restoreSettings, withTimeout, parseSettings, settingsDefaults, settingsError, settingsForStorage } from '../src/core/settings';
import { dailyDiscoveryTopics, legacyDiscoveryTopics } from '../src/core/discovery-topics';
it('整份配置变成数组或文本时暂停自动任务，不当作首次安装',()=>{for(const input of [[], '损坏配置']){const restored=restoreSettings(input);expect(restored.repaired).toBe(true);expect(restored.settings.autoSync).toBe(false);expect(restored.settings.autoExplore).toBe(false);}expect(restoreSettings(null).repaired).toBe(false);});

it('旧伴读设置退出配置，保留每日导读 Key、限额、服务连接和目标', () => {
  const restored = restoreSettings({ modelUrl: 'https://retired.example.com', model: 'retired-model', modelKey: 'retired-key', guideKey: ' keep-guide-key ', serviceToken: ' keep-token ', dailyAiLimit: 2, learningGoals: '原来的阅读目标' });
  expect(restored.migrated).toBe(true); expect(restored.repaired).toBe(false);
  expect(restored.settings).not.toHaveProperty('model'); expect(restored.settings).not.toHaveProperty('modelUrl'); expect(restored.settings).not.toHaveProperty('modelKey');
  expect(restored.settings.guideKey).toBe('keep-guide-key'); expect(restored.settings.serviceToken).toBe('keep-token');
  expect(restored.settings.dailyAiLimit).toBe(2); expect(restored.settings.learningGoals).toBe('原来的阅读目标');
  expect(restoreSettings(restored.settings).migrated).toBe(false);
});
it('无效存储配置恢复，基础地址拒绝查询参数或远程明文 HTTP', () => {
  const restored = restoreSettings({ directory: '../private', serviceUrl: 42, guideKey: ' valid ' });
  expect(restored.repaired).toBe(true); expect(restored.settings.directory).toBe(settingsDefaults.directory); expect(restored.settings.guideKey).toBe('valid');
  expect(() => apiBase('https://example.org/v1?key=x')).toThrow('查询参数'); expect(() => apiBase('http://example.org')).toThrow('HTTPS'); expect(apiBase(' https://example.org/v1/ ')).toBe('https://example.org/v1');
});
it('无响应请求超时恢复控制权', async () => { await expect(withTimeout(new Promise(() => {}), 10, '响应超时')).rejects.toThrow('响应超时'); });
it('多板块和X设置本地保存、缺Key不启用请求；旧连接与自定义兴趣保留',()=>{
  const restored=restoreSettings({guideKey:'existing',searchProvider:'public',explorationGoals:'我自定义的兴趣'}).settings;
  expect(restored.discoveryTopics).toEqual(dailyDiscoveryTopics);expect(restored.explorationMaxItems).toBe(12);expect(restored.socialDataKey).toBe('');expect(restored.searchProvider).toBe('public');expect(restored.explorationGoals).toBe('我自定义的兴趣');expect(restored.autoExplore).toBe(false);
  const legacy = restoreSettings({ discoveryTopics: legacyDiscoveryTopics, explorationMaxItems: 6, autoExplore: true });
  expect(legacy.repaired).toBe(false);expect(legacy.settings.discoveryTopics).toEqual(dailyDiscoveryTopics);expect(legacy.settings.explorationMaxItems).toBe(12);expect(legacy.settings.autoExplore).toBe(true);
  expect(restoreSettings({ explorationMaxItems: 11 }).settings.explorationMaxItems).toBe(11);
  const next=parseSettings({...settingsDefaults,discoveryTopics:['life'],socialDataKey:' local-key ',explorationMaxItems:12});expect(next.socialDataKey).toBe('local-key');expect(next.discoveryTopics).toEqual(['life']);
  expect(()=>parseSettings({...settingsDefaults,discoveryTopics:[]})).toThrow();expect(()=>parseSettings({...settingsDefaults,explorationMaxItems:31})).toThrow();expect(()=>parseSettings({...settingsDefaults,explorationMaxItems:10})).toThrow();expect(()=>parseSettings({...settingsDefaults,discoveryTopics:['life','life']})).toThrow();
});

it('v2.0 新用户默认零后台+插件隔离信息池，老用户平滑沿用外部语料与伴侣配置', () => {
  const fresh = restoreSettings(null).settings;
  expect(fresh.onboardingCompleted).toBe(false);
  expect(fresh.companionEnabled).toBe(false);
  expect(fresh.usePluginPool).toBe(true);
  expect(fresh.guideModel).toBe('');
  expect(fresh.directory).toBe('Guanlan');

  const legacy = restoreSettings({
    directory: '09_Information Source',
    archiveDirectory: 'D:\\ExampleVault - Corpus',
    initializedDirectories: ['09_Information Source'],
    serviceToken: 'legacy-token',
  }).settings;
  expect(legacy.onboardingCompleted).toBe(true);
  expect(legacy.usePluginPool).toBe(false);
  expect(legacy.companionEnabled).toBe(true);
  expect(legacy.archiveDirectory).toBe('D:\\ExampleVault - Corpus');
});

it('单个订阅源的异常 ETag 或坏条目独立恢复，不清空其余有效订阅', () => {
  const restored = restoreSettings({
    directSources: [
      { id: 'RSS-1', name: 'Good Feed', url: 'https://example.org/feed.xml', kind: 'rss', category: 'Tech', topic: 'ai-news', enabled: true },
      { id: 'RSS-2', name: 'Overlong ETag Feed', url: 'https://example.org/long.xml', kind: 'rss', category: 'Tech', topic: 'ai-news', enabled: true, etag: 'x'.repeat(800) },
      { id: 'RSS-3', name: 'Corrupt URL', url: 'javascript:alert(1)', kind: 'rss', category: 'Tech', topic: 'ai-news', enabled: true },
    ],
  });
  expect(restored.settings.directSources.map(s => s.id)).toEqual(['RSS-1', 'RSS-2']);
  expect(restored.settings.directSources[1]?.etag).toBeUndefined();
  expect(restored.repaired).toBe(true);
});

it('round-trips model selection and source full-text preferences without changing legacy storage paths', () => {
  const legacy = { id: 'RSS-1', name: 'Existing feed', url: 'https://example.org/feed.xml' };
  const saved = {
    ...settingsDefaults,
    usePluginPool: false,
    directory: 'Saved reading',
    archiveDirectory: 'D:\\ExampleVault - External reading',
    guidePreset: 'gemini',
    guideProtocol: 'gemini-content',
    guideUrl: 'https://generativelanguage.googleapis.com/v1beta',
    guideModel: 'my-model',
    guideKey: 'model-credential',
    directSources: [legacy, { ...legacy, id: 'RSS-2', autoFetchFullText: true }, { ...legacy, id: 'RSS-3', autoFetchFullText: false }],
  };
  const settings = parseSettings(saved);
  expect(restoreSettings(settingsForStorage(settings))).toMatchObject({ repaired: false, settings });
  expect(settings.directSources.map(source => source.autoFetchFullText)).toEqual([undefined, true, false]);
  const old = restoreSettings({ guideUrl: saved.guideUrl, guideKey: saved.guideKey });
  expect(old.settings).toMatchObject({ guidePreset: '', guideProtocol: 'openai-chat', guideKey: saved.guideKey });
});

it('repairs an invalid full-text preference without losing the source or its valid sync receipt', () => {
  const restored = restoreSettings({
    guideProtocol: 'gemini-content',
    guidePreset: 'invalid',
    directSources: [{
      id: 'RSS-1', name: 'Existing feed', url: 'https://example.org/feed.xml',
      autoFetchFullText: 'true', etag: 'valid-etag', lastSuccessAt: '2026-12-09T00:00:00Z',
    }],
  });
  expect(restored.repaired).toBe(true);
  expect(restored.settings.guideProtocol).toBe('gemini-content');
  expect(restored.settings.guidePreset).toBe('');
  expect(restored.settings.directSources[0]).toMatchObject({ id: 'RSS-1', etag: 'valid-etag', lastSuccessAt: '2026-12-09T00:00:00Z' });
  expect(restored.settings.directSources[0]?.autoFetchFullText).toBeUndefined();
  expect(() => parseSettings({ ...settingsDefaults, guideProtocol: 'invalid' })).toThrow();
  expect(() => parseSettings({ ...settingsDefaults, guidePreset: 'invalid' })).toThrow();
});

it('keeps a repaired model URL empty so a saved key cannot reach the default provider', () => {
  const restored = restoreSettings({ guideUrl: 'http://wrong.example.org', guideKey: 'existing-token' });
  expect(restored).toMatchObject({ repaired: true, settings: { guideUrl: '', guideKey: 'existing-token' } });
});

it('supplies Phase 3 defaults for older settings and normalizes safe knowledge-note paths', () => {
  expect(restoreSettings({ directory: 'Guanlan', guideKey: 'existing' })).toMatchObject({
    repaired: false,
    settings: { readingsDirectory: 'Guanlan/Readings', wikiDirectory: 'Guanlan/Wiki', githubToken: '', discoveryTopN: 5, discoveryInterests: '' },
  });
  const next = parseSettings({
    ...settingsDefaults, readingsDirectory: ' Research\\Readings\\ ', wikiDirectory: '08_LLM Wiki\\Topics',
    discoveryInterests: ' queue design ', discoveryTopN: 20, githubToken: ' github_pat_mock ',
  });
  expect(next).toMatchObject({
    readingsDirectory: 'Research/Readings', wikiDirectory: '08_LLM Wiki/Topics',
    discoveryInterests: 'queue design', discoveryTopN: 20, githubToken: 'github_pat_mock',
  });
  expect(settingsForStorage(next)).not.toHaveProperty('githubToken');
  expect(JSON.stringify(settingsForStorage(next))).not.toContain('github_pat_mock');
});

it('recovers only invalid Phase 3 fields and reports credential format errors without the input', () => {
  const secret = 'github_pat_invalid_' + 'x'.repeat(510);
  const recovered = restoreSettings({
    readingsDirectory: '../outside', wikiDirectory: 'Working/Wiki', githubToken: secret,
    discoveryTopN: 2, discoveryInterests: 'Keep my interests', guideKey: 'existing',
  });
  expect(recovered).toMatchObject({
    repaired: true, settings: {
      readingsDirectory: 'Guanlan/Readings', wikiDirectory: 'Working/Wiki', githubToken: '', discoveryTopN: 5,
      discoveryInterests: 'Keep my interests', guideKey: 'existing', autoSync: false,
    },
  });
  for (const override of [
    { wikiDirectory: 'C:\\Outside' }, { readingsDirectory: '.obsidian/notes' }, { readingsDirectory: 'Notes/#reserved' },
    { discoveryTopN: 20.5 }, { discoveryInterests: 'x'.repeat(1001) }, { githubToken: 'bad\nheader' },
  ]) {
    expect(() => parseSettings({ ...settingsDefaults, ...override })).toThrow();
  }
  try {
    parseSettings({ ...settingsDefaults, githubToken: secret });
    expect.unreachable();
  } catch (error) {
    expect(settingsError(error)).toContain('GitHub Token');
    expect(settingsError(error)).not.toContain(secret);
  }
});

it('Round 7 P1-4, P1-8, P2-5: blocks overlapping note roots, drops persisted GitHub PAT on restore, and recognizes keyless loopback local LLM endpoints', async () => {
  // P1-4: identical or nested readingsDirectory and wikiDirectory rejected in parseSettings and repaired in restoreSettings
  expect(() => parseSettings({ ...settingsDefaults, readingsDirectory: 'Guanlan/Notes', wikiDirectory: 'Guanlan/Notes' })).toThrow(/独立目录/);
  expect(() => parseSettings({ ...settingsDefaults, readingsDirectory: 'Guanlan/Notes', wikiDirectory: 'Guanlan/Notes/Wiki' })).toThrow(/独立目录/);
  expect(() => parseSettings({ ...settingsDefaults, readingsDirectory: 'Guanlan/Notes/Readings', wikiDirectory: 'Guanlan/Notes' })).toThrow(/独立目录/);
  const repairedOverlap = restoreSettings({ readingsDirectory: 'Shared/Dir', wikiDirectory: 'Shared/Dir' });
  expect(repairedOverlap.repaired).toBe(true);
  expect(repairedOverlap.settings.readingsDirectory).not.toBe(repairedOverlap.settings.wikiDirectory);

  // P2-5: restoreSettings NEVER reloads a valid session-only GitHub PAT from persisted disk JSON
  const restoredPat = restoreSettings({ githubToken: 'ghp_' + 'a'.repeat(36), directory: 'Guanlan' });
  expect(restoredPat.settings.githubToken).toBe('');

  // P1-8: keyless loopback endpoints count as configured while keyless remote endpoints do not
  const { isLlmEndpointConfigured } = await import('../src/core/reader-chat');
  expect(isLlmEndpointConfigured({ endpointUrl: 'http://127.0.0.1:11434/v1', model: 'qwen2.5:14b', apiKey: '' })).toBe(true);
  expect(isLlmEndpointConfigured({ endpointUrl: 'http://localhost:1234/v1', model: 'llama3', apiKey: '' })).toBe(true);
  expect(isLlmEndpointConfigured({ endpointUrl: 'https://api.deepseek.com', model: 'deepseek-chat', apiKey: '' })).toBe(false);
  expect(isLlmEndpointConfigured({ endpointUrl: 'https://api.deepseek.com', model: 'deepseek-chat', apiKey: 'sk-test' })).toBe(true);

  // Round 8 P2-1: valid custom folder named __non_overlapping_wiki__ restores cleanly without resetting to default
  const customParsed = parseSettings({ ...settingsDefaults, readingsDirectory: '__non_overlapping_wiki__', wikiDirectory: 'Guanlan/Wiki' });
  expect(customParsed.readingsDirectory).toBe('__non_overlapping_wiki__');
  const customRestored = restoreSettings({ readingsDirectory: '__non_overlapping_wiki__', wikiDirectory: 'Guanlan/Wiki' });
  expect(customRestored.repaired).toBe(false);
  expect(customRestored.settings.readingsDirectory).toBe('__non_overlapping_wiki__');

  // Round 9 P1-10: Repairing overlapping directories MUST NOT reset unrelated settings (initializedNoteDirectories, discoveryTopN, discoveryInterests)
  const overlapWithExtras = restoreSettings({
    readingsDirectory: 'Shared',
    wikiDirectory: 'Shared/Wiki',
    initializedNoteDirectories: ['PriorReadings', 'PriorWiki'],
    discoveryTopN: 12,
    discoveryInterests: 'Distributed systems and compilers',
  });
  expect(overlapWithExtras.repaired).toBe(true);
  expect(overlapWithExtras.settings.readingsDirectory).toBe(settingsDefaults.readingsDirectory);
  expect(overlapWithExtras.settings.wikiDirectory).toBe(settingsDefaults.wikiDirectory);
  expect(overlapWithExtras.settings.initializedNoteDirectories).toEqual(['PriorReadings', 'PriorWiki']);
  expect(overlapWithExtras.settings.discoveryTopN).toBe(12);
  expect(overlapWithExtras.settings.discoveryInterests).toBe('Distributed systems and compilers');
});
