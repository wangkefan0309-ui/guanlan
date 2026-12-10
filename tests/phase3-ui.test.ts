import { readFileSync } from 'node:fs';
import { parseHTML } from 'linkedom';
import { describe, expect, it, vi } from 'vitest';
import type { DiscoveryV2Run, DiscoveryV2State } from '../src/core/discovery-v2';
import type { GithubCandidate, GithubCandidateBoard, GithubTeardown } from '../src/core/github-teardown';
import { ReadingLibrary } from '../src/core/library';
import { localDate } from '../src/core/local-date';
import { computeContentHash, sanitizeVaultNoteName, type ReadingCardDraft } from '../src/core/reading-card';
import { parseSettings, settingsDefaults } from '../src/core/settings';
import { renderVaultNote, validateVaultNoteRoot } from '../src/core/vault-notes';
import { createWorkbenchV2Host, type PluginV2Bridge } from '../src/plugin/v2-host';
import { configureLanguage } from '../src/ui/i18n';
import { ImmersiveReader, type AnnotationView, type CachedWikiFusionPlan, type ImmersiveReaderHost, type ImmersiveReaderItem } from '../src/ui/immersive-reader';
import { WorkbenchV2, type CapturedLibrarySession, type DiscoveryV2Snapshot, type GithubV2Snapshot, type WorkbenchV2Host } from '../src/ui/workbench-v2';
import { CasFiles } from './phase3-fixtures';

function withDom(run: (root: HTMLElement) => Promise<void> | void) {
  const dom = parseHTML('<!doctype html><html><body><div id="root"></div></body></html>');
  const prevDoc = globalThis.document;
  const prevWin = globalThis.window;
  const prevHtml = globalThis.HTMLElement;
  const prevNode = globalThis.Node;
  const prevInput = globalThis.HTMLInputElement;
  const prevTextarea = globalThis.HTMLTextAreaElement;
  (globalThis as unknown as { document: Document }).document = dom.document as unknown as Document;
  (globalThis as unknown as { window: Window }).window = dom.window as unknown as Window;
  (globalThis as unknown as { HTMLElement: typeof HTMLElement }).HTMLElement = dom.HTMLElement as unknown as typeof HTMLElement;
  (globalThis as unknown as { Node: typeof Node }).Node = dom.Node as unknown as typeof Node;
  (globalThis as unknown as { HTMLInputElement: typeof HTMLInputElement }).HTMLInputElement = dom.HTMLInputElement as unknown as typeof HTMLInputElement;
  (globalThis as unknown as { HTMLTextAreaElement: typeof HTMLTextAreaElement }).HTMLTextAreaElement = dom.HTMLTextAreaElement as unknown as typeof HTMLTextAreaElement;
  return Promise.resolve()
    .then(() => run(dom.document.getElementById('root') as unknown as HTMLElement))
    .finally(() => {
      (globalThis as unknown as { document: Document }).document = prevDoc;
      (globalThis as unknown as { window: Window }).window = prevWin;
      (globalThis as unknown as { HTMLElement: typeof HTMLElement }).HTMLElement = prevHtml;
      (globalThis as unknown as { Node: typeof Node }).Node = prevNode;
      (globalThis as unknown as { HTMLInputElement: typeof HTMLInputElement }).HTMLInputElement = prevInput;
      (globalThis as unknown as { HTMLTextAreaElement: typeof HTMLTextAreaElement }).HTMLTextAreaElement = prevTextarea;
    });
}

function makeItem(): ImmersiveReaderItem {
  return {
    id: 'a'.repeat(64),
    version: 'b'.repeat(64),
    title: 'High-Signal Architecture Notes',
    source: 'Engineering Blog',
    url: 'https://example.com/arch',
    path: 'Guanlan/arch.md',
    publishedAt: '2026-12-04T06:00:00.000Z',
    savedAt: '2026-12-04T06:00:00.000Z',
    progress: 'reading',
    position: '',
    bodyLength: 1200,
    coverage: 'full',
    gaps: [],
  };
}

describe('Phase 3 UI Integration: Distill Drawer, Discovery 2.0 & GitHub Teardown 2.0', () => {
  it('generates Reading Card, handles Vault conflict without re-calling LLM, and resumes _index.md write on Wiki Fusion', async () => {
    await withDom(async root => {
      const bodyMarkdown = '## 一句话核心结论\n\n隔离信息池与知识库。\n\n## 我的划线与思考\n\n> 关键句';
      const metadata = {
        title: 'High-Signal Architecture Notes',
        author: 'Engineering Blog',
        source: 'Engineering Blog',
        url: 'https://example.com/arch',
        published: '2026-12-04T06:00:00.000Z',
        saved: '2026-12-04T12:00:00.000Z',
        tags: ['architecture'],
        content_hash: computeContentHash('Source body text'),
        card_hash: computeContentHash(bodyMarkdown),
        material_id: 'a'.repeat(64),
        body_version: 'b'.repeat(64),
        highlight_count: 1,
      };
      const draft: ReadingCardDraft = {
        frontmatter: { schema: 'guanlan-reading-card-v2', ...metadata },
        bodyMarkdown,
        markdown: renderVaultNote('guanlan-reading-card-v2', metadata, bodyMarkdown),
        suggestedFilename: sanitizeVaultNoteName(metadata.title) + '.md',
        metrics: { sourceChars: 16, cardChars: bodyMarkdown.length, ratio: 1, targetMinChars: 60, targetMaxChars: 120, withinTarget: true, trimmedForLength: false },
      };
      const wikiCached: CachedWikiFusionPlan = {
        plan: {
          action: 'update',
          topicName: 'AI Agent 架构设计',
          scope: 'Agent 记忆、工具与工作流设计',
          mergedMarkdown: '## 核心原则\n\n融入新论点 [[Guanlan/Readings/High-Signal Architecture Notes (2)|High-Signal Architecture Notes (2)]]',
          changeSummary: '新增信息池与知识库物理隔离原则',
          cardNotePath: 'Guanlan/Readings/High-Signal Architecture Notes (2).md',
          updatedAt: '2026-12-04T12:05:00.000Z',
        },
        expectedIndex: '- [[AI Agent 架构设计]] — Agent 记忆、工具与工作流设计\n',
        expectedPage: '---\nschema: guanlan-wiki-topic-v2\n---\n\nOld body',
        wikiDir: 'Guanlan/Wiki',
      };

      const generateReadingCard = vi.fn(async () => draft);
      const saveReadingCard = vi.fn(async (_item, _draft, onConflict) => {
        if (onConflict === 'abort') {
          return { status: 'conflict' as const, path: 'Guanlan/Readings/High-Signal Architecture Notes.md', existingContent: 'User edited note' };
        }
        return { status: 'saved' as const, path: 'Guanlan/Readings/High-Signal Architecture Notes (2).md' };
      });
      const planWikiFusion = vi.fn(async () => wikiCached);
      const applyWikiFusion = vi.fn(async (_item, _cached, opts) => {
        if (!opts?.rebaseIndex) {
          return {
            status: 'conflict' as const,
            path: 'Guanlan/Wiki/_index.md',
            existingContent: '- [[Other]] — scope\n',
            pagePath: 'Guanlan/Wiki/AI Agent 架构设计.md',
            indexPath: 'Guanlan/Wiki/_index.md',
            pageApplied: true,
          };
        }
        return {
          status: 'saved' as const,
          pagePath: 'Guanlan/Wiki/AI Agent 架构设计.md',
          indexPath: 'Guanlan/Wiki/_index.md',
          pageApplied: true,
        };
      });
      const openVaultNote = vi.fn(async () => {});

      const host: ImmersiveReaderHost = {
        guideConfigured: true,
        readingsDirectory: 'Guanlan/Readings',
        wikiDirectory: 'Guanlan/Wiki',
        extractYoutubeId: () => null,
        formatTimestamp: () => '00:00',
        groupTranscript: () => [],
        buildAnchor: (plain, start, end) => ({ exact: plain.slice(start, end), prefix: '', suffix: '', offset: start }),
        resolveAnnotations: () => [],
        listAnnotations: async () => [],
        addAnnotation: async input => ({ ...input, id: '1', note: '', createdAt: '', updatedAt: '' }),
        updateAnnotation: async () => { throw new Error('unused'); },
        removeAnnotation: async () => true,
        readTranscript: async () => null,
        fetchYoutubeTranscriptDirect: async () => ({ ok: false }),
        importSubtitleFile: async () => ({ ok: false }),
        askAssistant: async () => ({ answer: '' }),
        copyContextToClipboard: async () => {},
        generateReadingCard,
        saveReadingCard,
        planWikiFusion,
        applyWikiFusion,
        openVaultNote,
        updateProgress: async () => {},
        openOriginal: vi.fn(),
        trashItem: async () => {},
        openSettings: vi.fn(),
        onNavigate: vi.fn(),
        onClose: vi.fn(),
        onFullscreenChange: vi.fn(),
      };

      const reader = new ImmersiveReader(root, makeItem(), 'Source body text', host);
      await new Promise(r => setTimeout(r, 15));

      // Open Distill drawer
      const distillBtn = [...root.querySelectorAll<HTMLButtonElement>('.gl-reader-topbar button')].find(b => b.textContent?.includes('整理入库'))!;
      distillBtn.click();

      // Generate Reading Card
      const genBtn = [...root.querySelectorAll<HTMLButtonElement>('.gl-distill-drawer button')].find(b => b.textContent?.includes('生成精读卡'))!;
      genBtn.click();
      await new Promise(r => setTimeout(r, 15));
      expect(generateReadingCard).toHaveBeenCalledTimes(1);
      expect(root.textContent).toContain('隔离信息池与知识库');

      // Save to Vault -> hits conflict -> click 另存新副本 WITHOUT re-calling generateReadingCard!
      const saveBtn = [...root.querySelectorAll<HTMLButtonElement>('.gl-distill-drawer button')].find(b => b.textContent?.includes('保存到笔记库'))!;
      saveBtn.click();
      await new Promise(r => setTimeout(r, 15));
      expect(root.textContent).toContain('不会静默覆盖');

      const copyBtn = [...root.querySelectorAll<HTMLButtonElement>('.gl-distill-drawer button')].find(b => b.textContent?.includes('另存新副本'))!;
      copyBtn.click();
      await new Promise(r => setTimeout(r, 15));
      expect(generateReadingCard).toHaveBeenCalledTimes(1);
      expect(saveReadingCard).toHaveBeenLastCalledWith(expect.anything(), draft, 'rename', undefined);

      // Plan Wiki Fusion -> apply -> hits _index.md conflict with pageApplied=true -> resume WITHOUT re-calling planWikiFusion!
      const planBtn = [...root.querySelectorAll<HTMLButtonElement>('.gl-distill-drawer button')].find(b => b.textContent?.includes('规划主题融合'))!;
      planBtn.click();
      await new Promise(r => setTimeout(r, 15));
      expect(planWikiFusion).toHaveBeenCalledTimes(1);

      const applyBtn = [...root.querySelectorAll<HTMLButtonElement>('.gl-distill-drawer button')].find(b => b.textContent?.includes('写入主题 Wiki'))!;
      applyBtn.click();
      await new Promise(r => setTimeout(r, 15));
      expect(root.textContent).toContain('基于最新索引补写目录');

      const resumeBtn = [...root.querySelectorAll<HTMLButtonElement>('.gl-distill-drawer button')].find(b => b.textContent?.includes('基于最新索引补写'))!;
      resumeBtn.click();
      await new Promise(r => setTimeout(r, 15));
      expect(planWikiFusion).toHaveBeenCalledTimes(1);
      expect(applyWikiFusion).toHaveBeenLastCalledWith(expect.anything(), wikiCached, { rebaseIndex: true });

      const openTopicBtn = [...root.querySelectorAll<HTMLButtonElement>('.gl-distill-drawer button')].find(b => b.textContent?.includes('打开主题页'))!;
      openTopicBtn.click();
      expect(openVaultNote).toHaveBeenCalledWith('Guanlan/Wiki/AI Agent 架构设计.md');
      reader.destroy();
    });
  });

  it('renders Discovery 2.0 (3-stage stats, shortfall, taste memory votes) and free GitHub 2.0 board with per-repo teardown', async () => {
    await withDom(async root => {
      const discRun: DiscoveryV2Run = {
        date: '2026-12-04',
        generatedAt: '2026-12-04T12:00:00.000Z',
        language: 'zh',
        topN: 5,
        candidateCount: 52,
        shortlistedCount: 16,
        fetchedBodyCount: 14,
        items: [{
          url: 'https://example.org/deep-dive',
          title: 'Designing Deterministic Agents',
          source: 'Hacker News',
          coreTakeaway: '用单调代次锁消灭并发乱序写回。',
          whyForYou: '与你关注的工程稳定性直接相关。',
          topic: 'Agent Engineering',
          readingMinutes: 8,
          coverage: 'article',
        }],
        shortfallReason: '本轮仅 1 条达到证据标准，未强行凑数。',
      };
      const discState: DiscoveryV2State = {
        schema: 1,
        runs: [discRun],
        feedback: [],
        dismissedUrls: [],
        tasteMemory: '',
        attempts: [],
      };
      const cand: GithubCandidate = {
        repoFullName: 'cli/cli',
        url: 'https://github.com/cli/cli',
        description: 'GitHub official command line tool',
        language: 'Go',
        stars: 39000,
        sources: ['show-hn', 'github-search'],
      };
      const board: GithubCandidateBoard = {
        date: '2026-12-04',
        generatedAt: '2026-12-04T12:00:00.000Z',
        candidates: [cand],
        sourceDiagnostics: [
          { source: 'show-hn', status: 'ok', count: 5 },
          { source: 'github-search', status: 'error', count: 0, message: 'GitHub refused anonymous search.' },
        ],
      };
      const teardown: GithubTeardown = {
        repoFullName: 'cli/cli',
        commitSha: '0ad2a63ac09cdab3dca1c2bd36fc4f3c09767940',
        generatedAt: '2026-12-04T12:05:00.000Z',
        painPoint: '解决浏览器频繁切换管理 PR/Issue 的低效问题。',
        architecture: '基于 Go + Cobra 命令树与 GraphQL 客户端分层。',
        gettingStarted: 'brew install gh && gh auth login',
        designLessons: ['命令与传输层解耦'],
        markdown: '## 解决什么痛点\n\n基于 Go + Cobra 命令树。',
      };
      const ghSnapshot: GithubV2Snapshot = {
        board,
        teardowns: [],
        failures: [],
        pendingTeardowns: [],
        hasGithubToken: false,
      };
      const discSnapshot: DiscoveryV2Snapshot = {
        state: discState,
        pendingRun: null,
        topN: 5,
        interests: 'AI Engineering',
      };

      const voteDiscoveryV2 = vi.fn(async (url: string, vote: 'up' | 'down') => {
        discState.feedback = [{ url, topic: 'Agent Engineering', vote, at: '2026-12-04T12:01:00.000Z' }];
        discState.tasteMemory = '多推荐 Agent Engineering（1 赞，0 踩）';
        return discState.tasteMemory;
      });
      const teardownGithubRepo = vi.fn(async () => {
        ghSnapshot.teardowns = [teardown];
        return teardown;
      });

      const host: WorkbenchV2Host = {
        needsOnboarding: () => false,
        onboardingHost: () => ({
          presetPacks: [],
          initialAiConfig: { guideUrl: '', guideModel: '', hasKey: false },
          applySelectedPacks: async () => 0,
          importOpmlFile: async () => 0,
          runInitialSync: async () => ({ totalSources: 0, totalImported: 0, errors: 0 }),
          saveOptionalAiConfig: async () => {},
          finishOnboarding: async () => {},
        }),
        poolDisplayPath: () => 'pool',
        guideConfigured: true,
        companionEnabled: false,
        listSummaries: async () => [],
        listTrashSummaries: async () => [],
        readBody: async () => '',
        updateProgress: async () => {},
        updateManyProgress: async () => 0,
        trashItems: async () => 0,
        restoreItems: async () => 0,
        clipUrl: async () => { throw new Error('unused'); },
        importLocalFile: async () => null,
        openOriginal: vi.fn(),
        renderMarkdown: async () => {},
        listDirectSources: () => [],
        presetPacks: () => [],
        addDirectSource: async () => { throw new Error('unused'); },
        toggleDirectSource: async () => {},
        removeDirectSource: async () => {},
        syncDirectSource: async () => ({ imported: 0, status: 'ok' }),
        syncAllDirectSources: async () => ({ totalImported: 0, errors: 0, totalSources: 0 }),
        importOpml: async () => 0,
        exportOpml: async () => '',
        applyPresetPack: async () => 0,
        readDiscoveryV2: async () => discSnapshot,
        voteDiscoveryV2,
        readGithubV2: async () => ghSnapshot,
        refreshGithubCandidates: async () => board,
        teardownGithubRepo,
        openSettings: vi.fn(),
      };

      const wb = new WorkbenchV2(root, host);
      await new Promise(r => setTimeout(r, 20));

      // Switch to Discover tab
      const discoverNav = [...root.querySelectorAll<HTMLButtonElement>('.gl-nav-item')].find(b => b.textContent?.includes('发现'))!;
      discoverNav.click();
      await new Promise(r => setTimeout(r, 20));

      expect(root.textContent).toContain('Designing Deterministic Agents');
      expect(root.textContent).toContain('未强行凑数');

      // Vote 👍 -> Taste Memory box appears immediately!
      const upBtn = [...root.querySelectorAll<HTMLButtonElement>('.gl-vote-btn')].find(b => b.textContent?.includes('喜欢'))!;
      upBtn.click();
      await new Promise(r => setTimeout(r, 20));
      expect(voteDiscoveryV2).toHaveBeenCalledWith('https://example.org/deep-dive', 'up');
      expect(root.textContent).toContain('多推荐 Agent Engineering');

      // Switch to GitHub 2.0 sub-tab -> shows candidate + diagnostic + runs per-repo teardown!
      const ghTab = [...root.querySelectorAll<HTMLButtonElement>('.gl-filter-bar button')].find(b => b.textContent?.includes('GitHub'))!;
      ghTab.click();
      expect(root.textContent).toContain('cli/cli');
      expect(root.textContent).toContain('GitHub 搜索：GitHub refused anonymous search.');

      const tearBtn = [...root.querySelectorAll<HTMLButtonElement>('.gl-gh-board button')].find(b => b.textContent?.includes('源码拆解'))!;
      tearBtn.click();
      await new Promise(r => setTimeout(r, 20));
      expect(teardownGithubRepo).toHaveBeenCalledTimes(1);
      expect(root.textContent).toContain('0ad2a63');
      expect(root.textContent).toContain('基于 Go + Cobra 命令树');
      wb.destroy();
    });
  });

  it('P0-1: saves GitHub teardown into a real ReadingLibrary with kind=markdown', async () => {
    const files = new CasFiles();
    const lib = new ReadingLibrary(files, 'Guanlan');
    const bridge: PluginV2Bridge = {
      app: {} as PluginV2Bridge['app'],
      settings: structuredClone(settingsDefaults),
      library: lib,
      configurationIssue: '',
      guideConfigured: true,
      claudianReason: '',
      subscriptionSummary: '',
      libraryDisplayPath: 'Guanlan',
      saveSettings: async () => {},
      applySettings: async () => {},
      filesFor: () => files,
      openOriginal: () => {},
      openFile: async () => {},
      configure: () => {},
      pickFile: async () => null,
      downloadTextFile: () => {},
      readHistoryHighlights: async () => ({ date: '2026-12-04', remainingCount: 0, rotatedCount: 0, days: [] }),
      readExploration: async () => [],
      exploreNow: async () => '',
      collectExploration: async () => '',
      dismissExploration: async () => {},
      readProjectReport: async () => undefined,
      generateProject: async () => '',
      syncCompanion: async () => '',
      handoffKnowledge: async () => 'Sent to Claudian',
    };
    const host = createWorkbenchV2Host(bridge);
    const cand: GithubCandidate = {
      repoFullName: 'cli/cli',
      url: 'https://github.com/cli/cli',
      description: 'GitHub CLI',
      language: 'Go',
      stars: 40000,
      pushedAt: '2026-12-03T10:00:00.000Z',
      sources: ['github-search'],
    };
    const td: GithubTeardown = {
      repoFullName: 'cli/cli',
      commitSha: 'a'.repeat(40),
      generatedAt: '2026-12-04T12:00:00.000Z',
      painPoint: 'Manage PRs without browser switching.',
      architecture: 'Cobra CLI.',
      gettingStarted: 'brew install gh',
      designLessons: ['Keep transport decoupled.'],
      markdown: '## Architecture\n\nCobra command tree.',
    };
    const summary = await host.saveGithubTeardownToLibrary!(cand, td);
    expect(summary.title).toBe('GitHub 拆解 · cli/cli');
    expect(summary.kind).toBe('markdown');
    expect(summary.publishedAt).toBe('2026-12-03T10:00:00.000Z');
    const handoffMsg = await host.handoffGithubTeardownToClaudian!(cand, td);
    expect(handoffMsg).toBe('Sent to Claudian');
  });

  it('P0-2: ignores stale Discover refresh from Library A finishing after Library B so actions never cross libraries', async () => {
    await withDom(async root => {
      let resolveDiscA!: (snap: DiscoveryV2Snapshot) => void;
      const dismissA = vi.fn(async () => {});
      const dismissB = vi.fn(async () => {});

      const makeRun = (url: string, title: string): DiscoveryV2Snapshot => ({
        state: {
          schema: 1,
          runs: [{
            date: '2026-12-04',
            generatedAt: '2026-12-04T12:00:00.000Z',
            language: 'zh',
            topN: 5,
            candidateCount: 10,
            shortlistedCount: 5,
            fetchedBodyCount: 5,
            items: [{
              url,
              title,
              source: 'HN',
              coreTakeaway: 'Key insight',
              whyForYou: 'Matches interest',
              topic: 'Systems',
              readingMinutes: 5,
              coverage: 'article',
            }],
          }],
          feedback: [],
          dismissedUrls: [],
          tasteMemory: '',
          attempts: [],
        },
        pendingRun: null,
        topN: 5,
        interests: '',
      });

      let activeLib: 'A' | 'B' = 'A';
      const sessionA: CapturedLibrarySession = {
        token: 'lib-A',
        sessionNamespace: 'lib-A',
        listSummaries: async () => [],
        listTrashSummaries: async () => [],
        readBody: async () => '',
        updateProgress: async () => {},
        updateManyProgress: async () => 0,
        trashItems: async () => 0,
        restoreItems: async () => 0,
        readDiscoveryV2: () => new Promise(resolve => { resolveDiscA = resolve; }),
        dismissDiscoveryV2: dismissA,
      };
      const sessionB: CapturedLibrarySession = {
        token: 'lib-B',
        sessionNamespace: 'lib-B',
        listSummaries: async () => [],
        listTrashSummaries: async () => [],
        readBody: async () => '',
        updateProgress: async () => {},
        updateManyProgress: async () => 0,
        trashItems: async () => 0,
        restoreItems: async () => 0,
        readDiscoveryV2: async () => makeRun('https://example.org/b-item', 'Library B Pick'),
        dismissDiscoveryV2: dismissB,
      };

      const host: WorkbenchV2Host = {
        needsOnboarding: () => false,
        onboardingHost: () => ({
          presetPacks: [],
          initialAiConfig: { guideUrl: '', guideModel: '', hasKey: false },
          applySelectedPacks: async () => 0,
          importOpmlFile: async () => 0,
          runInitialSync: async () => ({ totalSources: 0, totalImported: 0, errors: 0 }),
          saveOptionalAiConfig: async () => {},
          finishOnboarding: async () => {},
        }),
        poolDisplayPath: () => activeLib,
        libraryToken: () => (activeLib === 'A' ? 'lib-A' : 'lib-B'),
        captureLibrarySession: () => (activeLib === 'A' ? sessionA : sessionB),
        guideConfigured: true,
        companionEnabled: false,
        listSummaries: async () => [],
        listTrashSummaries: async () => [],
        readBody: async () => '',
        updateProgress: async () => {},
        updateManyProgress: async () => 0,
        trashItems: async () => 0,
        restoreItems: async () => 0,
        clipUrl: async () => { throw new Error('unused'); },
        importLocalFile: async () => null,
        openOriginal: vi.fn(),
        renderMarkdown: async () => {},
        listDirectSources: () => [],
        presetPacks: () => [],
        addDirectSource: async () => { throw new Error('unused'); },
        toggleDirectSource: async () => {},
        removeDirectSource: async () => {},
        syncDirectSource: async () => ({ imported: 0, status: 'ok' }),
        syncAllDirectSources: async () => ({ totalImported: 0, errors: 0, totalSources: 0 }),
        importOpml: async () => 0,
        exportOpml: async () => '',
        applyPresetPack: async () => 0,
        openSettings: vi.fn(),
      };

      const wb = new WorkbenchV2(root, host);
      await new Promise(r => setTimeout(r, 15));

      // Switch to Discover tab while on Library A (starts slow readDiscoveryV2 for A)
      const discoverNav = [...root.querySelectorAll<HTMLButtonElement>('.gl-nav-item')].find(b => b.textContent?.includes('发现'))!;
      discoverNav.click();
      await new Promise(r => setTimeout(r, 15));

      // Switch to Library B and refresh (B completes first)
      activeLib = 'B';
      await wb.refresh();
      expect(root.textContent).toContain('Library B Pick');

      // Now stale A resolves late -> MUST NOT overwrite B's discoveryV2!
      resolveDiscA(makeRun('https://example.org/a-item', 'Library A Stale Pick'));
      await new Promise(r => setTimeout(r, 15));
      wb.render();
      expect(root.textContent).toContain('Library B Pick');
      expect(root.textContent).not.toContain('Library A Stale Pick');

      // Clicking Dismiss routes B's card to B's handler, never A's card to B's handler
      const skipBtn = [...root.querySelectorAll<HTMLButtonElement>('.gl-discover-card button')].find(b => b.textContent?.includes('忽略'))!;
      skipBtn.click();
      await new Promise(r => setTimeout(r, 15));
      expect(dismissB).toHaveBeenCalledWith('https://example.org/b-item');
      expect(dismissA).not.toHaveBeenCalled();
      wb.destroy();
    });
  });

  it('P0-3 + P1-5 + P1-6 + P2: surfaces recovery controls after errors, keeps conflict controls on CAS reject, shows pushedAt & unverified PAT', async () => {
    await withDom(async root => {
      configureLanguage('en', 'en');
      try {
        const pendingTd: GithubTeardown = {
          repoFullName: 'owner/off-board-repo',
          commitSha: 'c'.repeat(40),
          generatedAt: '2026-12-04T12:00:00.000Z',
          painPoint: 'Pending teardown off today board.',
          architecture: 'Modular design.',
          gettingStarted: 'npm test',
          designLessons: ['Keep CAS strict.'],
          markdown: '## Architecture\n\nPending markdown.',
        };
        const onBoardCand: GithubCandidate = {
          repoFullName: 'cli/cli',
          url: 'https://github.com/cli/cli',
          description: 'GitHub CLI',
          language: 'Go',
          stars: 39000,
          pushedAt: '2026-12-03T08:00:00.000Z',
          sources: ['github-search'],
        };
        const onBoardTd: GithubTeardown = {
          ...pendingTd,
          repoFullName: 'cli/cli',
          commitSha: 'd'.repeat(40),
        };
        const today = localDate();
        let discSnap: DiscoveryV2Snapshot = {
          state: {
            schema: 1,
            runs: [],
            feedback: [],
            dismissedUrls: [],
            tasteMemory: '',
            attempts: [{ date: today, id: '00000000-0000-4000-8000-000000000001', status: 'started', expiresAt: '2020-01-01T00:00:00.000Z' }],
          },
          pendingRun: null,
          topN: 5,
          interests: '',
        };
        const ghSnap: GithubV2Snapshot = {
          board: { date: '2026-12-04', generatedAt: '2026-12-04T12:00:00.000Z', candidates: [onBoardCand], sourceDiagnostics: [] },
          teardowns: [onBoardTd],
          failures: [],
          pendingTeardowns: [pendingTd],
          hasGithubToken: true,
          githubTokenStatus: 'unverified',
        };
        const saveCard = vi.fn(async (_cand, _td, onConflict, overwriteTarget) => {
          if (onConflict === 'abort') {
            return { status: 'conflict' as const, path: 'Guanlan/Readings/cli cli 源码拆解.md', existingContent: 'Version 1' };
          }
          expect(overwriteTarget).toEqual({ path: 'Guanlan/Readings/cli cli 源码拆解.md', expectedContent: 'Version 1' });
          // Simulate concurrent external edit rejecting CAS overwrite!
          return { status: 'conflict' as const, path: 'Guanlan/Readings/cli cli 源码拆解.md', existingContent: 'Version 2' };
        });

        const host: WorkbenchV2Host = {
          needsOnboarding: () => false,
          onboardingHost: () => ({
            presetPacks: [],
            initialAiConfig: { guideUrl: '', guideModel: '', hasKey: false },
            applySelectedPacks: async () => 0,
            importOpmlFile: async () => 0,
            runInitialSync: async () => ({ totalSources: 0, totalImported: 0, errors: 0 }),
            saveOptionalAiConfig: async () => {},
            finishOnboarding: async () => {},
          }),
          poolDisplayPath: () => 'pool',
          guideConfigured: true,
          companionEnabled: false,
          claudianAvailable: false,
          listSummaries: async () => [],
          listTrashSummaries: async () => [],
          readBody: async () => '',
          updateProgress: async () => {},
          updateManyProgress: async () => 0,
          trashItems: async () => 0,
          restoreItems: async () => 0,
          clipUrl: async () => { throw new Error('unused'); },
          importLocalFile: async () => null,
          openOriginal: vi.fn(),
          renderMarkdown: async () => {},
          listDirectSources: () => [],
          presetPacks: () => [],
          addDirectSource: async () => { throw new Error('unused'); },
          toggleDirectSource: async () => {},
          removeDirectSource: async () => {},
          syncDirectSource: async () => ({ imported: 0, status: 'ok' }),
          syncAllDirectSources: async () => ({ totalImported: 0, errors: 0, totalSources: 0 }),
          importOpml: async () => 0,
          exportOpml: async () => '',
          applyPresetPack: async () => 0,
          readDiscoveryV2: async () => discSnap,
          runDiscoveryV2: async () => {
            discSnap = {
              ...discSnap,
              pendingRun: {
                date: '2026-12-04', generatedAt: '2026-12-04T12:00:00.000Z', language: 'en',
                topN: 5, candidateCount: 10, shortlistedCount: 5, fetchedBodyCount: 5, items: [],
              },
            };
            throw new Error('Save failed');
          },
          retryDiscoveryV2Save: vi.fn(async () => null),
          readGithubV2: async () => ghSnap,
          retryGithubTeardownSave: vi.fn(async () => pendingTd),
          saveGithubTeardownCardToVault: saveCard,
          openSettings: vi.fn(),
        };

        const wb = new WorkbenchV2(root, host);
        await new Promise(r => setTimeout(r, 15));
        const discoverNav = [...root.querySelectorAll<HTMLButtonElement>('.gl-nav-item')].find(b => b.textContent?.includes('Discover'))!;
        discoverNav.click();
        await new Promise(r => setTimeout(r, 15));

        // P1-5: expired started attempt exposes Retry Discovery immediately
        expect(root.textContent).toContain('Retry Discovery');

        // P1-5: after runDiscoveryV2 throws, refresh runs automatically and exposes Retry Save!
        const runBtn = [...root.querySelectorAll<HTMLButtonElement>('button')].find(b => b.textContent?.includes('Run Discovery'))!;
        runBtn.click();
        await new Promise(r => setTimeout(r, 25));
        expect(root.textContent).toContain('Retry Save');

        // Switch to GitHub sub-tab
        const ghTab = [...root.querySelectorAll<HTMLButtonElement>('.gl-filter-bar button')].find(b => b.textContent?.includes('GitHub'))!;
        ghTab.click();

        // P2: unverified PAT label + pushedAt date shown
        expect(root.textContent).toContain('GitHub Token set (unverified)');
        expect(root.textContent).not.toContain('GitHub Token active');
        expect(root.textContent).toContain('Updated 2026-12-03');
        // P1-5: pending teardown off today's board is STILL accessible via independent recovery bar!
        expect(root.textContent).toContain('owner/off-board-repo');

        // Open cli/cli teardown, trigger conflict, then click Overwrite -> CAS rejects -> MUST NOT claim "Overwrote card" and MUST retain conflict controls!
        const viewBtn = [...root.querySelectorAll<HTMLButtonElement>('.gl-gh-board button')].find(b => b.textContent?.includes('View Teardown'))!;
        viewBtn.click();
        const saveVaultBtn = [...root.querySelectorAll<HTMLButtonElement>('.gl-gh-teardown button')].find(b => b.textContent?.includes('Save Reading Card'))!;
        saveVaultBtn.click();
        await new Promise(r => setTimeout(r, 20));
        expect(root.textContent).toContain('Target note already exists');

        const overwriteBtn = [...root.querySelectorAll<HTMLButtonElement>('.gl-gh-teardown button')].find(b => b.textContent?.trim() === 'Overwrite')!;
        overwriteBtn.click();
        await new Promise(r => setTimeout(r, 20));
        expect(root.textContent).not.toContain('Overwrote card');
        expect(root.textContent).toContain('changed externally before overwrite');
        expect([...root.querySelectorAll<HTMLButtonElement>('.gl-gh-teardown button')].some(b => b.textContent?.trim() === 'Overwrite')).toBe(true);
        wb.destroy();
      } finally {
        configureLanguage('zh', 'zh-CN');
      }
    });
  });

  it('P1-1 + P1-7: rejects custom configDir and case aliases and verifies all settings uiText keys exist in english.json', () => {
    expect(() => validateVaultNoteRoot('.obsidian-dev/Readings', '.obsidian-dev')).toThrow();
    expect(() => validateVaultNoteRoot('obs-config/Readings', 'obs-config')).toThrow('配置目录');
    expect(() => validateVaultNoteRoot('OBS-CONFIG/Readings', 'obs-config')).toThrow('配置目录');
    expect(() => validateVaultNoteRoot('obs', 'obs/config')).toThrow('配置目录');
    expect(validateVaultNoteRoot('Guanlan/Readings', 'obs-config')).toBe('Guanlan/Readings');

    // Verify parseSettings validates discoveryFeeds
    expect(parseSettings({ ...settingsDefaults, discoveryFeeds: 'Blog | https://jvns.ca/atom.xml' }).discoveryFeeds)
      .toBe('Blog | https://jvns.ca/atom.xml');
    expect(() => parseSettings({ ...settingsDefaults, discoveryFeeds: 'Bad | ftp://example.com/feed' })).toThrow();

    // Verify zero duplicate keys in english.json and zero missing English i18n keys in main.ts and vault-note-store.ts
    const rawEn = readFileSync('src/ui/english.json', 'utf8');
    const seenKeys = new Set<string>();
    const dupKeys: string[] = [];
    for (const m of rawEn.matchAll(/^\s*"((?:\\.|[^"\\])*)"\s*:/gm)) {
      if (seenKeys.has(m[1]!)) dupKeys.push(m[1]!);
      else seenKeys.add(m[1]!);
    }
    expect(dupKeys).toEqual([]);
    const en = JSON.parse(rawEn) as Record<string, string>;
    const sourcesToCheck = [
      readFileSync('src/plugin/main.ts', 'utf8'),
      readFileSync('src/plugin/vault-note-store.ts', 'utf8'),
    ];
    const re = /uiText\(\s*(?:"([^"\\]*(?:\\.[^"\\]*)*)"|'([^'\\]*(?:\\.[^'\\]*)*)')/g;
    const missing: string[] = [];
    for (const src of sourcesToCheck) {
      let match: RegExpExecArray | null;
      while ((match = re.exec(src))) {
        const key = (match[1] ?? match[2] ?? '').replace(/\\n/g, '\n');
        if (!Object.prototype.hasOwnProperty.call(en, key)) missing.push(key);
      }
    }
    expect(missing).toEqual([]);
  });

  it('P1-2 + P1-3: deduplicates in-flight Reading Card generation, captures Wiki LLM config before reads, and waits for initial annotations', async () => {
    await withDom(async root => {
      let releaseAnns!: (list: Awaited<ReturnType<ImmersiveReaderHost['listAnnotations']>>) => void;
      const receivedAnnotations: unknown[] = [];
      const host: ImmersiveReaderHost = {
        guideConfigured: true,
        readingsDirectory: 'Guanlan/Readings',
        wikiDirectory: 'Guanlan/Wiki',
        extractYoutubeId: () => null,
        formatTimestamp: () => '00:00',
        groupTranscript: () => [],
        buildAnchor: (plain, start, end) => ({ exact: plain.slice(start, end), prefix: '', suffix: '', offset: start }),
        resolveAnnotations: () => [],
        listAnnotations: () => new Promise(resolve => { releaseAnns = resolve; }),
        addAnnotation: async input => ({ ...input, id: '1', note: '', createdAt: '', updatedAt: '' }),
        updateAnnotation: async () => { throw new Error('unused'); },
        removeAnnotation: async () => true,
        readTranscript: async () => null,
        fetchYoutubeTranscriptDirect: async () => ({ ok: false }),
        importSubtitleFile: async () => ({ ok: false }),
        askAssistant: async () => ({ answer: '' }),
        copyContextToClipboard: async () => {},
        generateReadingCard: vi.fn(async params => {
          receivedAnnotations.push(...params.annotations);
          const bodyMarkdown = '## 一句话核心结论\n\n结论';
          const metadata = {
            title: params.item.title, author: params.item.source, source: params.item.source,
            url: params.item.url ?? null, published: null, saved: '2026-12-04T12:00:00.000Z',
            tags: [], content_hash: computeContentHash(params.bodyText), card_hash: computeContentHash(bodyMarkdown),
            material_id: params.item.id, body_version: params.item.version, highlight_count: params.annotations.length,
          };
          return {
            frontmatter: { schema: 'guanlan-reading-card-v2' as const, ...metadata },
            bodyMarkdown,
            markdown: renderVaultNote('guanlan-reading-card-v2', metadata, bodyMarkdown),
            suggestedFilename: 'Note.md',
            metrics: { sourceChars: 10, cardChars: bodyMarkdown.length, ratio: 1, targetMinChars: 60, targetMaxChars: 120, withinTarget: true, trimmedForLength: false },
          };
        }),
        updateProgress: async () => {},
        openOriginal: vi.fn(),
        trashItem: async () => {},
        openSettings: vi.fn(),
        onNavigate: vi.fn(),
        onClose: vi.fn(),
        onFullscreenChange: vi.fn(),
      };

      const reader = new ImmersiveReader(root, makeItem(), 'Source body text', host);
      const distillBtn = [...root.querySelectorAll<HTMLButtonElement>('.gl-reader-topbar button')].find(b => b.textContent?.includes('整理入库'))!;
      distillBtn.click();

      // While listAnnotations is still pending, Generate Card button MUST be disabled!
      const genBtnPending = [...root.querySelectorAll<HTMLButtonElement>('.gl-distill-drawer button')].find(b => b.textContent?.includes('加载批注'))!;
      expect(genBtnPending.disabled).toBe(true);

      releaseAnns([{
        id: 'ann-1', materialId: 'a'.repeat(64), bodyVersion: 'b'.repeat(64), color: 'key',
        anchor: { exact: 'Source', prefix: '', suffix: ' body', offset: 0 },
        note: 'Important note', createdAt: '2026-12-04T12:00:00.000Z', updatedAt: '2026-12-04T12:00:00.000Z',
      }]);
      await new Promise(r => setTimeout(r, 15));

      const genBtnReady = [...root.querySelectorAll<HTMLButtonElement>('.gl-distill-drawer button')].find(b => b.textContent?.includes('生成精读卡'))!;
      expect(genBtnReady.disabled).toBe(false);
      genBtnReady.click();
      await new Promise(r => setTimeout(r, 15));
      expect(receivedAnnotations).toHaveLength(1);
      reader.destroy();
    });
  });

  it('Round 2 P0-1: rejects trashed GitHub teardown instead of handing off unrelated item, and hands off regenerated body for same commit', async () => {
    const files = new CasFiles();
    const lib = new ReadingLibrary(files, 'Guanlan');
    // Seed an unrelated active item first
    await lib.import({
      title: 'Unrelated First Note',
      source: 'Blog',
      url: 'https://example.org/unrelated',
      identity: 'https://example.org/unrelated',
      topic: 'headlines',
      kind: 'article',
      purpose: 'reading',
      capturedAt: '2026-12-04T08:00:00.000Z',
      body: 'Completely unrelated body content.',
      coverage: 'full',
      gaps: [],
      guide: '',
      guideKind: 'none',
    });

    const handedOff: Array<{ id: string; version: string; body: string }> = [];
    const bridge: PluginV2Bridge = {
      app: {} as PluginV2Bridge['app'],
      settings: structuredClone(settingsDefaults),
      library: lib,
      configurationIssue: '',
      guideConfigured: true,
      claudianReason: '',
      subscriptionSummary: '',
      libraryDisplayPath: 'Guanlan',
      saveSettings: async () => {},
      applySettings: async () => {},
      filesFor: () => files,
      openOriginal: () => {},
      openFile: async () => {},
      configure: () => {},
      pickFile: async () => null,
      downloadTextFile: () => {},
      readHistoryHighlights: async () => ({ date: '2026-12-04', remainingCount: 0, rotatedCount: 0, days: [] }),
      readExploration: async () => [],
      exploreNow: async () => '',
      collectExploration: async () => '',
      dismissExploration: async () => {},
      readProjectReport: async () => undefined,
      generateProject: async () => '',
      syncCompanion: async () => '',
      handoffKnowledge: async item => {
        handedOff.push({ id: item.id, version: item.version, body: item.body });
        return 'ok';
      },
    };
    const host = createWorkbenchV2Host(bridge);
    const cand: GithubCandidate = {
      repoFullName: 'cli/cli',
      url: 'https://github.com/cli/cli',
      description: 'GitHub CLI',
      language: 'Go',
      stars: 40000,
      sources: ['github-search'],
    };
    const tdV1: GithubTeardown = {
      repoFullName: 'cli/cli',
      commitSha: 'a'.repeat(40),
      generatedAt: '2026-12-04T12:00:00.000Z',
      painPoint: 'V1 pain point',
      architecture: 'V1 arch',
      gettingStarted: 'V1 start',
      designLessons: ['L1'],
      markdown: '## V1 Teardown Body',
    };
    const tdV2: GithubTeardown = {
      ...tdV1,
      generatedAt: '2026-12-04T13:00:00.000Z',
      markdown: '## V2 Regenerated Teardown Body',
    };

    // Save V1, then regenerate V2 for SAME commit -> Claudian MUST receive V2 body, not V1!
    const s1 = await host.saveGithubTeardownToLibrary!(cand, tdV1);
    await host.handoffGithubTeardownToClaudian!(cand, tdV2);
    expect(handedOff).toHaveLength(1);
    expect(handedOff[0]!.body).toBe('## V2 Regenerated Teardown Body');

    // Trash teardown -> Send to Claudian & Save to Library MUST throw Trash conflict, NEVER hand off Unrelated First Note!
    await lib.trashItems([s1.id]);
    await expect(host.handoffGithubTeardownToClaudian!(cand, tdV2)).rejects.toThrow('回收站');
    await expect(host.saveGithubTeardownToLibrary!(cand, tdV2)).rejects.toThrow('回收站');
    expect(handedOff).toHaveLength(1);
  });

  it('Round 2 P1-1 + P1-2 + P1-3 + P1-4: guards missing card on Wiki apply, shares in-flight across hosts, blocks failed annotations, scopes Force Retry to today', async () => {
    const files = new CasFiles();
    const vaultFiles = new CasFiles();
    const lib = new ReadingLibrary(files, 'Guanlan');
    const bridge: PluginV2Bridge = {
      app: {} as PluginV2Bridge['app'],
      settings: { ...structuredClone(settingsDefaults), guideUrl: 'https://api.example.org', guideModel: 'm', guideKey: 'sk-test' },
      library: lib,
      configurationIssue: '',
      guideConfigured: true,
      claudianReason: '',
      subscriptionSummary: '',
      libraryDisplayPath: 'Guanlan',
      saveSettings: async () => {},
      applySettings: async () => {},
      filesFor: () => files,
      vaultNoteStoreFor: () => vaultFiles,
      openOriginal: () => {},
      openFile: async () => {},
      configure: () => {},
      pickFile: async () => null,
      downloadTextFile: () => {},
      readHistoryHighlights: async () => ({ date: '2026-12-04', remainingCount: 0, rotatedCount: 0, days: [] }),
      readExploration: async () => [],
      exploreNow: async () => '',
      collectExploration: async () => '',
      dismissExploration: async () => {},
      readProjectReport: async () => undefined,
      generateProject: async () => '',
      syncCompanion: async () => '',
      handoffKnowledge: async () => 'ok',
    };

    // P1-1: applyWikiFusion MUST throw if the source card was deleted from Vault!
    const host1 = createWorkbenchV2Host(bridge);
    const imm1 = host1.createImmersiveHost!({
      onNavigate: () => {}, onClose: () => {}, onFullscreenChange: () => {},
      onTrash: async () => {}, onProgressUpdated: async () => {},
    });
    const fakePlan: CachedWikiFusionPlan = {
      plan: {
        action: 'create', topicName: 'Deleted Card Topic', scope: 'Scope',
        mergedMarkdown: '## Notes\n\n[[Guanlan/Readings/Deleted|Deleted]]',
        changeSummary: 'Summary', cardNotePath: 'Guanlan/Readings/Deleted.md',
        updatedAt: '2026-12-04T12:00:00.000Z',
      },
      expectedIndex: null,
      expectedPage: null,
      wikiDir: 'Guanlan/Wiki',
    };
    await expect(imm1.applyWikiFusion!(makeItem(), fakePlan)).rejects.toThrow('来源精读卡已不存在');

    // P1-2: two recreated WorkbenchV2Host instances for the SAME ReadingLibrary share Distill cache state
    const host2 = createWorkbenchV2Host(bridge);
    const imm2 = host2.createImmersiveHost!({
      onNavigate: () => {}, onClose: () => {}, onFullscreenChange: () => {},
      onTrash: async () => {}, onProgressUpdated: async () => {},
    });
    expect(imm1.getInFlightReadingCard!(makeItem())).toBe(imm2.getInFlightReadingCard!(makeItem()));

    // P1-3: failed listAnnotations displays error and disables Generate Card
    await withDom(async root => {
      const failHost: ImmersiveReaderHost = {
        guideConfigured: true,
        readingsDirectory: 'Guanlan/Readings',
        wikiDirectory: 'Guanlan/Wiki',
        extractYoutubeId: () => null,
        formatTimestamp: () => '00:00',
        groupTranscript: () => [],
        buildAnchor: (p, s, e) => ({ exact: p.slice(s, e), prefix: '', suffix: '', offset: s }),
        resolveAnnotations: () => [],
        listAnnotations: async () => { throw new Error('disk read failure'); },
        addAnnotation: async input => ({ ...input, id: '1', note: '', createdAt: '', updatedAt: '' }),
        updateAnnotation: async () => { throw new Error('unused'); },
        removeAnnotation: async () => true,
        readTranscript: async () => null,
        fetchYoutubeTranscriptDirect: async () => ({ ok: false }),
        importSubtitleFile: async () => ({ ok: false }),
        askAssistant: async () => ({ answer: '' }),
        copyContextToClipboard: async () => {},
        generateReadingCard: vi.fn(),
        planWikiFusion: vi.fn(),
        applyWikiFusion: vi.fn(),
        getCachedWikiPlan: () => fakePlan,
        updateProgress: async () => {},
        openOriginal: vi.fn(),
        trashItem: async () => {},
        openSettings: vi.fn(),
        onNavigate: vi.fn(),
        onClose: vi.fn(),
        onFullscreenChange: vi.fn(),
      };
      const reader = new ImmersiveReader(root, makeItem(), 'Body text', failHost);
      await new Promise(r => setTimeout(r, 15));
      const distillBtn = [...root.querySelectorAll<HTMLButtonElement>('.gl-reader-topbar button')].find(b => b.textContent?.includes('整理入库'))!;
      distillBtn.click();
      expect(root.textContent).toContain('批注读取失败');
      expect(root.textContent).toContain('重试加载批注');
      const genBtn = [...root.querySelectorAll<HTMLButtonElement>('.gl-distill-drawer button')].find(b => b.textContent?.includes('生成精读卡'))!;
      expect(genBtn.disabled).toBe(true);
      // P1-1: Write to Wiki MUST NOT appear when cardSavedPath is null even if getCachedWikiPlan returned a plan!
      expect([...root.querySelectorAll<HTMLButtonElement>('.gl-distill-drawer button')].some(b => b.textContent?.includes('写入主题 Wiki'))).toBe(false);
      reader.destroy();
    });

    // P1-4: earlier day's expired started attempt does NOT show Force Retry Unknown for today!
    await withDom(async root => {
      configureLanguage('en', 'en');
      try {
        const wbHost: WorkbenchV2Host = {
          needsOnboarding: () => false,
          onboardingHost: () => ({
            presetPacks: [], initialAiConfig: { guideUrl: '', guideModel: '', hasKey: false },
            applySelectedPacks: async () => 0, importOpmlFile: async () => 0,
            runInitialSync: async () => ({ totalSources: 0, totalImported: 0, errors: 0 }),
            saveOptionalAiConfig: async () => {}, finishOnboarding: async () => {},
          }),
          poolDisplayPath: () => 'pool',
          guideConfigured: true,
          companionEnabled: false,
          listSummaries: async () => [],
          listTrashSummaries: async () => [],
          readBody: async () => '',
          updateProgress: async () => {},
          updateManyProgress: async () => 0,
          trashItems: async () => 0,
          restoreItems: async () => 0,
          clipUrl: async () => { throw new Error('unused'); },
          importLocalFile: async () => null,
          openOriginal: vi.fn(),
          renderMarkdown: async () => {},
          listDirectSources: () => [],
          presetPacks: () => [],
          addDirectSource: async () => { throw new Error('unused'); },
          toggleDirectSource: async () => {},
          removeDirectSource: async () => {},
          syncDirectSource: async () => ({ imported: 0, status: 'ok' }),
          syncAllDirectSources: async () => ({ totalImported: 0, errors: 0, totalSources: 0 }),
          importOpml: async () => 0,
          exportOpml: async () => '',
          applyPresetPack: async () => 0,
          readDiscoveryV2: async () => ({
            state: {
              schema: 1, runs: [], feedback: [], dismissedUrls: [], tasteMemory: '',
              attempts: [{ date: '2020-01-01', id: '00000000-0000-4000-8000-000000000002', status: 'started', expiresAt: '2020-01-01T01:00:00.000Z' }],
            },
            pendingRun: null, topN: 5, interests: '',
          }),
          runDiscoveryV2: vi.fn(),
          openSettings: vi.fn(),
        };
        const wb = new WorkbenchV2(root, wbHost);
        await new Promise(r => setTimeout(r, 15));
        const discoverNav = [...root.querySelectorAll<HTMLButtonElement>('.gl-nav-item')].find(b => b.textContent?.includes('Discover'))!;
        discoverNav.click();
        await new Promise(r => setTimeout(r, 15));
        expect(root.textContent).not.toContain('Retry Discovery');
        wb.destroy();
      } finally {
        configureLanguage('zh', 'zh-CN');
      }
    });
  });

  it('Round 3 P1-1 + P1-3 + P1-4 + P1-13 + P2-1 + P2-2 + P2-5: blocks edited card Wiki apply in English, handles empty/refresh annotation failures, blocks midnight Force Retry, keeps off-board GitHub reports/retries, isolates PATs, and keeps HTML byline', async () => {
    // P2-2: clipHtmlToMaterial preserves explicit author separately from og:site_name while no-byline stays undefined
    const { clipHtmlToMaterial } = await import('../src/core/direct-clipper');
    const withByline = clipHtmlToMaterial(
      '<html><head><title>Deep Essay</title><meta property="og:site_name" content="Tech Weekly"><meta name="author" content="Ada Lovelace"></head><body><article><p>' + 'Detailed technical analysis. '.repeat(20) + '</p></article></body></html>',
      'https://example.org/essay',
    );
    expect(withByline.material.source).toBe('Tech Weekly');
    expect(withByline.material.author).toBe('Ada Lovelace');
    const withoutByline = clipHtmlToMaterial(
      '<html><head><title>Plain Essay</title><meta property="og:site_name" content="Tech Weekly"></head><body><article><p>' + 'Detailed technical analysis. '.repeat(20) + '</p></article></body></html>',
      'https://example.org/plain',
    );
    expect(withoutByline.material.source).toBe('Tech Weekly');
    expect(withoutByline.material.author).toBeUndefined();

    // Round 4 P2-1: explicit byline equal to publisher name is preserved
    const selfPublished = clipHtmlToMaterial(
      '<html><head><title>Self Post</title><meta property="og:site_name" content="Julia Evans"><meta name="author" content="Julia Evans"></head><body><article><p>' + 'Detailed technical analysis. '.repeat(20) + '</p></article></body></html>',
      'https://example.org/self',
    );
    expect(selfPublished.material.author).toBe('Julia Evans');

    // P1-3: initial empty `new Error()` AND later refresh rejection both disable Generate Card & surface Retry
    await withDom(async root => {
      let call = 0;
      const host: ImmersiveReaderHost = {
        guideConfigured: true,
        readingsDirectory: 'Guanlan/Readings',
        wikiDirectory: 'Guanlan/Wiki',
        extractYoutubeId: () => null,
        formatTimestamp: () => '00:00',
        groupTranscript: () => [],
        buildAnchor: (p, s, e) => ({ exact: p.slice(s, e), prefix: '', suffix: '', offset: s }),
        resolveAnnotations: () => [],
        listAnnotations: async () => {
          call++;
          if (call === 1) throw new Error();
          if (call === 2) return [];
          throw new Error('later refresh failed');
        },
        addAnnotation: async input => ({ ...input, id: '1', note: '', createdAt: '', updatedAt: '' }),
        updateAnnotation: async () => { throw new Error('unused'); },
        removeAnnotation: async () => true,
        readTranscript: async () => null,
        fetchYoutubeTranscriptDirect: async () => ({ ok: false }),
        importSubtitleFile: async () => ({ ok: false }),
        askAssistant: async () => ({ answer: '' }),
        copyContextToClipboard: async () => {},
        generateReadingCard: vi.fn(),
        updateProgress: async () => {},
        openOriginal: vi.fn(),
        trashItem: async () => {},
        openSettings: vi.fn(),
        onNavigate: vi.fn(),
        onClose: vi.fn(),
        onFullscreenChange: vi.fn(),
      };
      const item = makeItem();
      const reader = new ImmersiveReader(root, item, 'Body text', host);
      await new Promise(r => setTimeout(r, 15));
      [...root.querySelectorAll<HTMLButtonElement>('.gl-reader-topbar button')].find(b => b.textContent?.includes('整理入库'))!.click();
      expect(root.textContent).toContain('重试加载批注');
      expect([...root.querySelectorAll<HTMLButtonElement>('.gl-distill-drawer button')].find(b => b.textContent?.includes('生成精读卡'))!.disabled).toBe(true);
      // Retry succeeds -> enabled
      [...root.querySelectorAll<HTMLButtonElement>('.gl-distill-drawer button')].find(b => b.textContent?.includes('重试加载批注'))!.click();
      await new Promise(r => setTimeout(r, 15));
      expect([...root.querySelectorAll<HTMLButtonElement>('.gl-distill-drawer button')].find(b => b.textContent?.includes('生成精读卡'))!.disabled).toBe(false);
      // Later updateItem refresh fails -> disabled again
      reader.updateItem({ ...item, bodyLength: item.bodyLength + 1 });
      await new Promise(r => setTimeout(r, 15));
      expect([...root.querySelectorAll<HTMLButtonElement>('.gl-distill-drawer button')].find(b => b.textContent?.includes('生成精读卡'))!.disabled).toBe(true);
      reader.destroy();
    });

    // P1-13: off-board saved teardowns & failed retries remain visible and clickable after board rollover
    await withDom(async root => {
      configureLanguage('en', 'en');
      try {
        const teardownFn = vi.fn(async (cand: GithubCandidate) => ({
          repoFullName: cand.repoFullName,
          commitSha: 'c'.repeat(40),
          generatedAt: '2026-12-05T00:00:00.000Z',
          painPoint: 'Recovered teardown',
          architecture: 'Clean layers',
          gettingStarted: 'npm test',
          designLessons: ['Keep it modular'],
          markdown: '## Recovered',
        }));
        const wbHost: WorkbenchV2Host = {
          needsOnboarding: () => false,
          onboardingHost: () => ({
            presetPacks: [], initialAiConfig: { guideUrl: '', guideModel: '', hasKey: false },
            applySelectedPacks: async () => 0, importOpmlFile: async () => 0,
            runInitialSync: async () => ({ totalSources: 0, totalImported: 0, errors: 0 }),
            saveOptionalAiConfig: async () => {}, finishOnboarding: async () => {},
          }),
          poolDisplayPath: () => 'pool',
          guideConfigured: true,
          companionEnabled: false,
          listSummaries: async () => [],
          listTrashSummaries: async () => [],
          readBody: async () => '',
          updateProgress: async () => {},
          updateManyProgress: async () => 0,
          trashItems: async () => 0,
          restoreItems: async () => 0,
          clipUrl: async () => { throw new Error('unused'); },
          importLocalFile: async () => null,
          openOriginal: vi.fn(),
          renderMarkdown: async () => {},
          listDirectSources: () => [],
          presetPacks: () => [],
          addDirectSource: async () => { throw new Error('unused'); },
          toggleDirectSource: async () => {},
          removeDirectSource: async () => {},
          syncDirectSource: async () => ({ imported: 0, status: 'ok' }),
          syncAllDirectSources: async () => ({ totalImported: 0, errors: 0, totalSources: 0 }),
          importOpml: async () => 0,
          exportOpml: async () => '',
          applyPresetPack: async () => 0,
          readGithubV2: async () => ({
            board: { date: '2026-12-05', generatedAt: '2026-12-05T01:00:00.000Z', candidates: [], sourceDiagnostics: [] },
            teardowns: [{
              repoFullName: 'saved/old-repo', commitSha: 'a'.repeat(40), generatedAt: '2026-12-04T10:00:00.000Z',
              painPoint: 'Saved earlier', architecture: 'Arch', gettingStarted: 'Run', designLessons: ['L1'], markdown: '## Saved Report Body',
              unavailableEvidence: ['release'],
            }],
            failures: [
              { repoFullName: 'failed/retry-repo', at: '2026-12-04T11:00:00.000Z', stage: 'model', status: 'failed', code: 'rate_limit' },
              { repoFullName: 'saved/old-repo', at: '2026-12-05T00:30:00.000Z', stage: 'evidence', status: 'failed', code: 'rate_limit' },
            ],
            attempts: [{ repoFullName: 'stuck/unknown-repo', id: '00000000-0000-4000-8000-000000000009', expiresAt: '2020-01-01T00:00:00.000Z' }],
            pendingTeardowns: [],
            hasGithubToken: true,
            githubTokenStatus: 'verified',
            githubRateLimit: { limit: 30, remaining: 0 },
          }),
          teardownGithubRepo: teardownFn,
          openSettings: vi.fn(),
        };
        const wb = new WorkbenchV2(root, wbHost);
        await new Promise(r => setTimeout(r, 15));
        [...root.querySelectorAll<HTMLButtonElement>('.gl-nav-item')].find(b => b.textContent?.includes('Discover'))!.click();
        await new Promise(r => setTimeout(r, 15));
        [...root.querySelectorAll<HTMLButtonElement>('.gl-filter-bar button')].find(b => b.textContent?.includes('GitHub'))!.click();
        expect(root.textContent).toContain('saved/old-repo');
        expect(root.textContent).toContain('failed/retry-repo');
        // Round 4 P2-3: displays observed rate limit 0/30 instead of hardcoded 5,000/hr
        expect(root.textContent).toContain('0/30');
        expect(root.textContent).not.toContain('5,000/hr');
        // Round 4 P1-9: off-board saved report surfaces latest refresh failure AND detail panel surfaces unavailableEvidence
        expect(root.textContent).toContain('Latest refresh failed');
        // Round 4 P1-8: expired unknown attempt exposes Retry Teardown and calls retryUnknown=true
        const forceUnknownBtn = [...root.querySelectorAll<HTMLButtonElement>('.gl-gh-unknown-recovery button')].find(b => b.textContent?.includes('Retry Teardown'))!;
        expect(forceUnknownBtn).toBeTruthy();
        forceUnknownBtn.click();
        await new Promise(r => setTimeout(r, 15));
        expect(teardownFn).toHaveBeenCalledWith(expect.objectContaining({ repoFullName: 'stuck/unknown-repo' }), true, true);
        const viewSaved = [...root.querySelectorAll<HTMLButtonElement>('.gl-gh-offboard button')].find(b => b.textContent?.includes('View Teardown'))!;
        viewSaved.click();
        expect(root.textContent).toContain('Saved Report Body');
        expect(root.textContent).toContain('Partial repository info unavailable (release)');
        const retryFailed = [...root.querySelectorAll<HTMLButtonElement>('.gl-gh-offboard button')].find(b => b.textContent?.includes('Retry Teardown'))!;
        retryFailed.click();
        await new Promise(r => setTimeout(r, 15));
        expect(teardownFn).toHaveBeenCalledWith(expect.objectContaining({ repoFullName: 'failed/retry-repo' }), false);
        wb.destroy();
      } finally {
        configureLanguage('zh', 'zh-CN');
      }
    });
  });

  it('Round 5 P1-1, P1-2, P1-3, P2-5, P2-6: rejects overwritten card identity on Wiki plan/apply, preserves paid Wiki plan on reader reopen after manual edit, prevents stale refresh restoring deleted highlight, shows refresh failure on current-board teardown, and routes Chat AI key button to daily', async () => {
    // 1. P1-1: Card B overwrites Card A at shared filename -> planWikiFusion & applyWikiFusion for A must reject
    const libFiles = new CasFiles();
    const lib = new ReadingLibrary(libFiles, 'Guanlan');
    const vaultFiles = new CasFiles();
    const bridge: PluginV2Bridge = {
      app: {} as PluginV2Bridge['app'],
      settings: structuredClone({ ...settingsDefaults, guideUrl: 'https://api.example.com/v1', guideModel: 'm', guideKey: 'k', readingsDirectory: 'Readings', wikiDirectory: 'Wiki' }),
      library: lib,
      configurationIssue: '',
      guideConfigured: true,
      claudianReason: '',
      subscriptionSummary: '',
      libraryDisplayPath: 'Guanlan',
      saveSettings: async () => {},
      applySettings: async () => {},
      filesFor: () => libFiles,
      vaultNoteStoreFor: () => vaultFiles,
      openOriginal: () => {},
      openFile: async () => {},
      configure: () => {},
      pickFile: async () => null,
      downloadTextFile: () => {},
      readHistoryHighlights: async () => ({ date: '2026-12-05', remainingCount: 0, rotatedCount: 0, days: [] }),
      readExploration: async () => [],
      exploreNow: async () => '',
      collectExploration: async () => '',
      dismissExploration: async () => {},
      readProjectReport: async () => undefined,
      generateProject: async () => '',
      syncCompanion: async () => '',
      handoffKnowledge: async () => '',
    };
    const hostV2 = createWorkbenchV2Host(bridge);
    const readerBridge = hostV2.createImmersiveHost!({
      onNavigate: () => {},
      onClose: () => {},
      onFullscreenChange: () => {},
      onTrash: async () => {},
      onProgressUpdated: async () => {},
    });
    const sharedPath = 'Readings/Shared.md';
    const cardBBody = '## Core takeaway\nCard B body.';
    await vaultFiles.write(sharedPath, renderVaultNote('guanlan-reading-card-v2', {
      title: 'Shared',
      author: null,
      source: 'B',
      url: 'https://example.org/b',
      published: null,
      saved: '2026-12-05T00:00:00.000Z',
      tags: [],
      content_hash: 'c'.repeat(64),
      card_hash: computeContentHash(cardBBody),
      material_id: 'b'.repeat(64),
      body_version: 'd'.repeat(64),
      highlight_count: 0,
    }, cardBBody), null);
    const itemA: ImmersiveReaderItem = {
      id: 'a'.repeat(64), version: '1'.repeat(64), title: 'Shared', source: 'A', path: 'A.md',
      savedAt: '2026-12-05T00:00:00.000Z', progress: 'unread', position: '', bodyLength: 100, coverage: 'full', gaps: [],
    };
    const draftA: ReadingCardDraft = {
      frontmatter: {
        schema: 'guanlan-reading-card-v2', title: 'Shared', author: null, source: 'A', url: 'https://example.org/a',
        published: null, saved: '2026-12-05T00:00:00.000Z', tags: [], content_hash: 'e'.repeat(64),
        card_hash: computeContentHash('Card A'), material_id: itemA.id, body_version: itemA.version, highlight_count: 0,
      },
      bodyMarkdown: 'Card A',
      markdown: 'Card A',
      suggestedFilename: 'Shared.md',
      metrics: { sourceChars: 100, cardChars: 6, ratio: 0.06, targetMinChars: 20, targetMaxChars: 30, withinTarget: false, trimmedForLength: false },
    };
    await expect(readerBridge.planWikiFusion!({ item: itemA, card: draftA, cardNotePath: sharedPath })).rejects.toThrow(/其他材料|different item/);
    await expect(readerBridge.applyWikiFusion!(itemA, {
      plan: {
        action: 'create', topicName: 'Shared Topic', scope: 'Scope', mergedMarkdown: 'Merged',
        changeSummary: 'Created', cardNotePath: sharedPath, updatedAt: '2026-12-05T00:00:00.000Z',
      },
      expectedIndex: null,
      expectedPage: null,
      wikiDir: 'Wiki',
      cardHash: computeContentHash(cardBBody),
    })).rejects.toThrow(/其他材料|different item/);

    await withDom(async () => {
      // 2. P1-2, P1-3, P2-6 in ImmersiveReader
      const editedHash = computeContentHash('Edited on disk');
      let cachedPlan: CachedWikiFusionPlan | null = null;
      let releaseStaleList!: (anns: AnnotationView[]) => void;
      const initialAnn: AnnotationView = {
        id: 'ann-del', materialId: itemA.id, bodyVersion: itemA.version, color: 'key',
        anchor: { exact: 'Source', prefix: '', suffix: '', offset: 0 }, note: '',
        createdAt: '2026-12-05T00:00:00.000Z', updatedAt: '2026-12-05T00:00:00.000Z',
      };
      let listCall = 0;
      const openSettingsSpy = vi.fn();
      const receivedCardAnns: AnnotationView[][] = [];
      const readerHost: ImmersiveReaderHost = {
        guideConfigured: false,
        extractYoutubeId: () => null,
        formatTimestamp: () => '0:00',
        groupTranscript: () => [],
        buildAnchor: () => ({ exact: 'Source', prefix: '', suffix: '', offset: 0 }),
        resolveAnnotations: (_t, anns) => anns.map(annotation => ({ annotation, status: 'exact' as const, start: 0, end: 6 })),
        listAnnotations: async () => {
          listCall++;
          if (listCall === 1) return [initialAnn];
          return new Promise<AnnotationView[]>(resolve => { releaseStaleList = resolve; });
        },
        addAnnotation: async () => initialAnn,
        updateAnnotation: async () => initialAnn,
        removeAnnotation: async () => true,
        readTranscript: async () => null,
        fetchYoutubeTranscriptDirect: async () => ({ ok: false }),
        importSubtitleFile: async () => ({ ok: false }),
        askAssistant: async () => ({ answer: 'ok' }),
        copyContextToClipboard: async () => {},
        readingsDirectory: 'Readings',
        wikiDirectory: 'Wiki',
        getCachedReadingCard: () => draftA,
        getCachedWikiPlan: () => cachedPlan,
        generateReadingCard: async ({ annotations }) => {
          receivedCardAnns.push([...annotations]);
          return draftA;
        },
        saveReadingCard: async () => ({ status: 'saved', path: sharedPath }),
        planWikiFusion: async (): Promise<CachedWikiFusionPlan> => {
          const next: CachedWikiFusionPlan = {
            plan: {
              action: 'create', topicName: 'Edited Topic', scope: 'Scope', mergedMarkdown: 'Merged',
              changeSummary: 'Created', cardNotePath: sharedPath, updatedAt: '2026-12-05T00:00:00.000Z',
            },
            expectedIndex: null,
            expectedPage: null,
            wikiDir: 'Wiki',
            cardHash: editedHash,
          };
          cachedPlan = next;
          return next;
        },
        updateProgress: async () => {},
        openOriginal: vi.fn(),
        trashItem: async () => {},
        openSettings: openSettingsSpy,
        onNavigate: vi.fn(),
        onClose: vi.fn(),
        onFullscreenChange: vi.fn(),
      };

      const root = document.createElement('div');
      document.body.append(root);
      const r1 = new ImmersiveReader(root, itemA, 'Source body text', readerHost);
      await new Promise(r => setTimeout(r, 10));

      // P2-6: Reader Chat Configure AI button routes to 'daily'
      [...root.querySelectorAll<HTMLButtonElement>('.gl-reader-topbar button')].find(b => b.textContent?.includes('问 AI'))!.click();
      [...root.querySelectorAll<HTMLButtonElement>('.gl-drawer button')].find(b => b.textContent?.includes('配置 AI 模型'))!.click();
      expect(openSettingsSpy).toHaveBeenCalledWith('daily');

      // P1-3: Start a refresh read, delete highlight before it finishes, then resolve stale read -> highlight stays deleted!
      readerHost.guideConfigured = true;
      r1.updateItem({ ...itemA }); // triggers listCall === 2 (in-flight stale read)
      [...root.querySelectorAll<HTMLButtonElement>('.gl-reader-topbar button')].find(b => b.textContent?.includes('批注'))!.click();
      const delBtn = [...root.querySelectorAll<HTMLButtonElement>('.gl-drawer button')].find(b => b.textContent === '删除')!;
      delBtn.click();
      await new Promise(r => setTimeout(r, 10));
      releaseStaleList([initialAnn]); // stale read arrives AFTER deletion
      await new Promise(r => setTimeout(r, 10));
      [...root.querySelectorAll<HTMLButtonElement>('.gl-reader-topbar button')].find(b => b.textContent?.includes('整理入库'))!.click();
      const genBtn = [...root.querySelectorAll<HTMLButtonElement>('.gl-distill-drawer button')].find(b => b.textContent?.includes('重新生成精读卡'))!;
      genBtn.click();
      await new Promise(r => setTimeout(r, 15));
      expect(receivedCardAnns[0]).toHaveLength(0);

      // P1-2: Save card, plan against manually edited disk hash, reopen reader -> paid Wiki plan survives!
      const saveBtn = [...root.querySelectorAll<HTMLButtonElement>('.gl-distill-drawer button')].find(b => b.textContent?.includes('保存到笔记库'))!;
      saveBtn.click();
      await new Promise(r => setTimeout(r, 15));
      const planBtn = [...root.querySelectorAll<HTMLButtonElement>('.gl-distill-drawer button')].find(b => b.textContent?.includes('规划主题融合'))!;
      planBtn.click();
      await new Promise(r => setTimeout(r, 15));
      const exported = r1.exportSessionState();
      r1.destroy();

      listCall = 0;
      const r2 = new ImmersiveReader(root, itemA, 'Source body text', readerHost, exported);
      await new Promise(r => setTimeout(r, 15));
      expect(root.textContent).toContain('Edited Topic');
      r2.destroy();

      // 3. P2-5: Saved teardown on the current board displays its latest refresh failure
      const wbRoot = document.createElement('div');
      document.body.append(wbRoot);
      const wbHost: WorkbenchV2Host = {
        needsOnboarding: () => false,
        onboardingHost: () => ({
          presetPacks: [], initialAiConfig: { guideUrl: '', guideModel: '', hasKey: false },
          applySelectedPacks: async () => 0, importOpmlFile: async () => 0,
          runInitialSync: async () => ({ totalSources: 0, totalImported: 0, errors: 0 }),
          saveOptionalAiConfig: async () => {}, finishOnboarding: async () => {},
        }),
        poolDisplayPath: () => 'pool',
        guideConfigured: true,
        companionEnabled: false,
        listSummaries: async () => [],
        listTrashSummaries: async () => [],
        readBody: async () => '',
        updateProgress: async () => {},
        updateManyProgress: async () => 0,
        trashItems: async () => 0,
        restoreItems: async () => 0,
        clipUrl: async () => { throw new Error('unused'); },
        importLocalFile: async () => null,
        openOriginal: vi.fn(),
        renderMarkdown: async () => {},
        listDirectSources: () => [],
        presetPacks: () => [],
        addDirectSource: async () => { throw new Error('unused'); },
        toggleDirectSource: async () => {},
        removeDirectSource: async () => {},
        syncDirectSource: async () => ({ imported: 0, status: 'ok' }),
        syncAllDirectSources: async () => ({ totalImported: 0, errors: 0, totalSources: 0 }),
        importOpml: async () => 0,
        exportOpml: async () => '',
        applyPresetPack: async () => 0,
        readGithubV2: async () => ({
          board: {
            date: '2026-12-05',
            generatedAt: '2026-12-05T01:00:00.000Z',
            candidates: [{
              repoFullName: 'acme/onboard', url: 'https://github.com/acme/onboard', description: 'On-board repo',
              language: 'TypeScript', stars: 900, sources: ['github-trending'], score: 10,
            }],
            sourceDiagnostics: [],
          },
          teardowns: [{
            repoFullName: 'acme/onboard', commitSha: 'a'.repeat(40), generatedAt: '2026-12-04T10:00:00.000Z',
            painPoint: 'Saved', architecture: 'Arch', gettingStarted: 'Run', designLessons: ['L1'], markdown: '## Saved',
          }],
          failures: [{ repoFullName: 'acme/onboard', at: '2026-12-05T02:00:00.000Z', stage: 'evidence', status: 'failed', code: 'rate_limit' }],
          attempts: [],
          pendingTeardowns: [],
          hasGithubToken: false,
          githubTokenStatus: 'none',
        }),
        openSettings: vi.fn(),
      };
      const wb = new WorkbenchV2(wbRoot, wbHost);
      await new Promise(r => setTimeout(r, 15));
      [...wbRoot.querySelectorAll<HTMLButtonElement>('.gl-nav-item')].find(b => b.textContent?.includes('发现'))!.click();
      await new Promise(r => setTimeout(r, 15));
      [...wbRoot.querySelectorAll<HTMLButtonElement>('.gl-filter-bar button')].find(b => b.textContent?.includes('GitHub'))!.click();
      expect(wbRoot.textContent).toContain('上次刷新未完成');
      wb.destroy();
    });
  });

  it('Round 6 P1-1, P1-2, P2-1: claims Wiki plan completed while reader closed, merges initial highlights with mid-load new highlight, and keeps GitHub quota monotonic within one reset window', async () => {
    await withDom(async () => {
      // 1. P1-1: Manual edit on disk -> start Wiki plan -> close reader before model returns -> reopen -> claims cached plan with ZERO extra model calls
      const itemA = { ...makeItem(), id: 'e'.repeat(64), version: 'f'.repeat(64), title: 'Closed Reader Wiki' };
      const origDraftBody = '## 一句话核心结论\n\n原始草稿正文';
      const origDraftHash = computeContentHash(origDraftBody);
      const editedDiskHash = computeContentHash('## 一句话核心结论\n\n用户手动修改后的磁盘正文');
      const origDraft: ReadingCardDraft = {
        frontmatter: {
          schema: 'guanlan-reading-card-v2',
          title: itemA.title, author: null, source: itemA.source, url: null, published: null,
          saved: '2026-12-06T00:00:00.000Z', tags: [], content_hash: computeContentHash('Source body text'),
          card_hash: origDraftHash, material_id: itemA.id, body_version: itemA.version, highlight_count: 0,
        },
        bodyMarkdown: origDraftBody,
        markdown: '---\n---\n' + origDraftBody,
        suggestedFilename: 'Closed Reader Wiki.md',
        metrics: { sourceChars: 16, cardChars: origDraftBody.length, ratio: 1, targetMinChars: 3, targetMaxChars: 4, withinTarget: true, trimmedForLength: false },
      };

      let cachedWiki: CachedWikiFusionPlan | null = null;
      let releaseWikiPlan!: (v: CachedWikiFusionPlan) => void;
      const planWikiSpy = vi.fn(() => new Promise<CachedWikiFusionPlan>(resolve => {
        releaseWikiPlan = value => {
          cachedWiki = value;
          resolve(value);
        };
      }));

      // 2. P1-2: Initial listAnnotations pending (disk has A1) -> user creates A2 -> initial load resolves -> BOTH A1 and A2 sent to generateReadingCard
      const diskAnnA1 = {
        id: 'ann-disk-1', materialId: itemA.id, bodyVersion: itemA.version, color: 'key' as const,
        anchor: { exact: 'Source', prefix: '', suffix: ' body text', offset: 0 },
        note: 'Existing disk highlight', createdAt: '2026-12-05T00:00:00.000Z', updatedAt: '2026-12-05T00:00:00.000Z',
      };
      let releaseInitialAnns!: (list: typeof diskAnnA1[]) => void;
      let listCount = 0;
      const receivedCardAnns: unknown[][] = [];

      const readerHost: ImmersiveReaderHost = {
        guideConfigured: true,
        readingsDirectory: 'Readings',
        wikiDirectory: 'Wiki',
        extractYoutubeId: () => null,
        formatTimestamp: () => '00:00',
        groupTranscript: () => [],
        buildAnchor: (plain, start, end) => ({ exact: plain.slice(start, end), prefix: '', suffix: '', offset: start }),
        resolveAnnotations: () => [],
        listAnnotations: () => {
          listCount++;
          if (listCount === 1) {
            return new Promise(resolve => { releaseInitialAnns = resolve; });
          }
          return Promise.resolve([diskAnnA1]);
        },
        addAnnotation: async input => ({
          ...input,
          id: 'ann-new-2',
          note: input.note ?? '',
          createdAt: '2026-12-06T00:00:00.000Z',
          updatedAt: '2026-12-06T00:00:00.000Z',
        }),
        updateAnnotation: async () => { throw new Error('unused'); },
        removeAnnotation: async () => true,
        readTranscript: async () => null,
        fetchYoutubeTranscriptDirect: async () => ({ ok: false }),
        importSubtitleFile: async () => ({ ok: false }),
        askAssistant: async () => ({ answer: '' }),
        copyContextToClipboard: async () => {},
        getCachedReadingCard: () => origDraft,
        getCachedWikiPlan: () => cachedWiki,
        generateReadingCard: async params => {
          receivedCardAnns.push([...params.annotations]);
          return origDraft;
        },
        saveReadingCard: async () => ({ status: 'saved', path: 'Readings/Closed Reader Wiki.md' }),
        planWikiFusion: planWikiSpy,
        applyWikiFusion: async () => ({ status: 'saved', pagePath: 'Wiki/Topic.md', indexPath: 'Wiki/_index.md', pageApplied: true }),
        updateProgress: async () => {},
        openOriginal: vi.fn(),
        trashItem: async () => {},
        openSettings: vi.fn(),
        onNavigate: vi.fn(),
        onClose: vi.fn(),
        onFullscreenChange: vi.fn(),
      };

      const root = document.createElement('div');
      document.body.append(root);
      const r1 = new ImmersiveReader(root, itemA, 'Source body text', readerHost);
      // While initial listAnnotations is still pending, add highlight A2 via keyboard 'h' after setting selection
      const readerAny = r1 as unknown as {
        pendingSelection: { start: number; end: number; text: string } | null;
        pendingSelectionVersion: string | null;
        commitHighlight: (c: 'key', n: string) => Promise<void>;
      };
      readerAny.pendingSelection = { start: 7, end: 11, text: 'body' };
      readerAny.pendingSelectionVersion = itemA.version;
      await readerAny.commitHighlight('key', 'New highlight');
      // Now initial listAnnotations resolves with A1
      releaseInitialAnns([diskAnnA1]);
      await new Promise(r => setTimeout(r, 15));

      // Open distill panel and generate card -> BOTH A1 and A2 must be sent!
      [...root.querySelectorAll<HTMLButtonElement>('.gl-reader-topbar button')].find(b => b.textContent?.includes('整理入库'))!.click();
      [...root.querySelectorAll<HTMLButtonElement>('.gl-distill-drawer button')].find(b => b.textContent?.includes('重新生成精读卡'))!.click();
      await new Promise(r => setTimeout(r, 15));
      expect(receivedCardAnns[0]).toHaveLength(2);
      expect((receivedCardAnns[0] as Array<{ id: string }>).map(a => a.id).sort()).toEqual(['ann-disk-1', 'ann-new-2']);

      // Save card, start Wiki plan, close reader BEFORE plan resolves
      [...root.querySelectorAll<HTMLButtonElement>('.gl-distill-drawer button')].find(b => b.textContent?.includes('保存到笔记库'))!.click();
      await new Promise(r => setTimeout(r, 15));
      [...root.querySelectorAll<HTMLButtonElement>('.gl-distill-drawer button')].find(b => b.textContent?.includes('规划主题融合'))!.click();
      expect(planWikiSpy).toHaveBeenCalledTimes(1);
      const sessionBeforePlanFinish = r1.exportSessionState();
      r1.destroy();

      // Plan finishes while reader is closed (with editedDiskHash !== origDraftHash)
      releaseWikiPlan({
        plan: {
          action: 'create',
          topicName: 'Edited Background Topic',
          scope: 'Background scope',
          mergedMarkdown: '## Merged\n[[Readings/Closed Reader Wiki|Closed Reader Wiki]]',
          cardNotePath: 'Readings/Closed Reader Wiki.md',
          changeSummary: 'Created from edited card',
          updatedAt: '2026-12-06T00:01:00.000Z',
        },
        expectedIndex: null,
        expectedPage: null,
        wikiDir: 'Wiki',
        cardHash: editedDiskHash,
        cardDraftHash: origDraftHash,
      });
      await new Promise(r => setTimeout(r, 15));

      // Reopen reader -> MUST claim completed cachedWiki and show Write to Wiki with zero extra planWikiSpy calls!
      const r2 = new ImmersiveReader(root, itemA, 'Source body text', readerHost, sessionBeforePlanFinish);
      await new Promise(r => setTimeout(r, 15));
      expect(root.textContent).toContain('Edited Background Topic');
      expect([...root.querySelectorAll<HTMLButtonElement>('.gl-distill-drawer button')].some(b => b.textContent?.includes('写入主题 Wiki'))).toBe(true);
      expect(planWikiSpy).toHaveBeenCalledTimes(1);
      r2.destroy();
    });

    // 3. P2-1: Late response in the same GitHub quota reset window must NOT overwrite 0/5000 with 1/5000
    const obsidianHttp = await import('../src/plugin/obsidian-http');
    const lib = new ReadingLibrary(new CasFiles(), 'Guanlan');
    const files = new CasFiles();
    const settings = { ...structuredClone(settingsDefaults), githubToken: 'ghp_' + 'x'.repeat(36) };
    const bridge: PluginV2Bridge = {
      app: {} as PluginV2Bridge['app'],
      settings,
      library: lib,
      configurationIssue: '',
      guideConfigured: true,
      claudianReason: '',
      subscriptionSummary: '',
      libraryDisplayPath: 'Guanlan',
      saveSettings: async () => {},
      applySettings: async () => {},
      filesFor: () => files,
      openOriginal: () => {},
      openFile: async () => {},
      configure: () => {},
      pickFile: async () => null,
      downloadTextFile: () => {},
      readHistoryHighlights: async () => ({ date: '2026-12-06', remainingCount: 0, rotatedCount: 0, days: [] }),
      readExploration: async () => [],
      exploreNow: async () => '',
      collectExploration: async () => '',
      dismissExploration: async () => {},
      readProjectReport: async () => undefined,
      generateProject: async () => '',
      syncCompanion: async () => '',
      handoffKnowledge: async () => 'ok',
    };
    const host = createWorkbenchV2Host(bridge);
    const resetWindow = Math.floor(Date.now() / 1000) + 1800;
    let releaseLateResp!: () => void;
    const latePromise = new Promise<void>(resolve => { releaseLateResp = resolve; });
    const spyTransport = vi.spyOn(obsidianHttp, 'obsidianHttpTransport').mockImplementation(async (req): Promise<{ status: number; url: string; headers: Record<string, string>; text: string; byteLength: number }> => {
      if (req.url.includes('/repos/acme/quota-race/commits/main')) {
        return {
          status: 200, url: req.url,
          headers: { 'x-ratelimit-limit': '5000', 'x-ratelimit-remaining': '2', 'x-ratelimit-reset': String(resetWindow) },
          text: JSON.stringify({ sha: 'a'.repeat(40), commit: { tree: { sha: 'b'.repeat(40) } } }),
          byteLength: 100,
        };
      }
      if (req.url.includes('/repos/acme/quota-race/git/trees/')) {
        return {
          status: 200, url: req.url,
          headers: { 'x-ratelimit-limit': '5000', 'x-ratelimit-remaining': '2', 'x-ratelimit-reset': String(resetWindow) },
          text: JSON.stringify({ truncated: false, tree: [{ path: 'package.json', type: 'blob' }] }),
          byteLength: 100,
        };
      }
      if (req.url.includes('/repos/acme/quota-race/readme')) {
        // Completes FIRST with 429 and 0/5000, then releases the slower 1/5000 response
        setTimeout(() => releaseLateResp(), 5);
        return {
          status: 429, url: req.url,
          headers: { 'x-ratelimit-limit': '5000', 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(resetWindow) },
          text: JSON.stringify({ message: 'rate limit' }),
          byteLength: 40,
        };
      }
      if (req.url.includes('/repos/acme/quota-race/contents/package.json')) {
        // Arrives LATE in the same reset window with stale remaining=1
        await latePromise;
        return {
          status: 200, url: req.url,
          headers: { 'x-ratelimit-limit': '5000', 'x-ratelimit-remaining': '1', 'x-ratelimit-reset': String(resetWindow) },
          text: JSON.stringify({ encoding: 'base64', content: Buffer.from('{"name":"demo"}').toString('base64') }),
          byteLength: 80,
        };
      }
      if (req.url.endsWith('/repos/acme/quota-race')) {
        return {
          status: 200, url: req.url,
          headers: { 'x-ratelimit-limit': '5000', 'x-ratelimit-remaining': '3', 'x-ratelimit-reset': String(resetWindow) },
          text: JSON.stringify({ full_name: 'acme/quota-race', private: false, visibility: 'public', default_branch: 'main' }),
          byteLength: 100,
        };
      }
      return { status: 404, url: req.url, headers: {}, text: 'not found', byteLength: 9 };
    });
    const spyChat = vi.spyOn(obsidianHttp, 'obsidianChatPostTransport').mockResolvedValue({
      status: 200,
      text: JSON.stringify({
        choices: [{ message: { content: JSON.stringify({
          painPoint: 'P', architecture: 'A', gettingStarted: 'G', designLessons: ['L'], markdown: '## M',
        }) } }],
      }),
    });
    try {
      await host.teardownGithubRepo!({
        repoFullName: 'acme/quota-race',
        url: 'https://github.com/acme/quota-race',
        description: 'Race test',
        language: 'TypeScript',
        stars: 10,
        sources: ['github-search'],
      });
      const snap = await host.readGithubV2!();
      expect(snap.githubRateLimit?.limit).toBe(5000);
      expect(snap.githubRateLimit?.remaining).toBe(0);
    } finally {
      spyTransport.mockRestore();
      spyChat.mockRestore();
    }
  });

  it('Round 7 P0-1, P1-5, P2-6, P2-7: persists Distill drafts/Wiki plans/attempt locks across restarts, blocks YouTube description-only cards, keeps offline save controls after clearing key, and localizes save errors', async () => {
    const obsidianHttp = await import('../src/plugin/obsidian-http');
    const poolFiles = new CasFiles();
    const vaultFiles = new CasFiles();
    const itemA = { ...makeItem(), id: 'c'.repeat(64), version: 'd'.repeat(64), title: 'Durable Distill Note' };
    const cardBody = [
      '## Core takeaway in one sentence', 'Durable persistence prevents re-billing after crashes.',
      '## Key arguments and evidence', 'Disk state survives restarts cleanly with atomic CAS updates.',
      '## My highlights and reflections', 'Keep paid drafts and partial Wiki saves recoverable.',
      '## Transferable actions and further questions', 'Verify restart recovery for both card and Wiki flows.',
    ].join('\n\n');
    const makeBridge = (guideConfigured = true) => {
      const lib = new ReadingLibrary(poolFiles, 'Guanlan');
      const settings = {
        ...structuredClone(settingsDefaults),
        guideUrl: 'https://api.example.com/v1',
        guideModel: 'test-model',
        guideKey: guideConfigured ? 'sk-test' : '',
        readingsDirectory: 'Readings',
        wikiDirectory: 'Wiki',
      };
      const bridge: PluginV2Bridge = {
        app: {} as PluginV2Bridge['app'],
        settings,
        library: lib,
        configurationIssue: '',
        guideConfigured,
        claudianReason: '',
        subscriptionSummary: '',
        libraryDisplayPath: 'Guanlan',
        saveSettings: async () => {},
        applySettings: async () => {},
        filesFor: () => poolFiles,
        vaultNoteStoreFor: () => vaultFiles,
        openOriginal: () => {},
        openFile: async () => {},
        configure: () => {},
        pickFile: async () => null,
        downloadTextFile: () => {},
        readHistoryHighlights: async () => ({ date: '2026-12-06', remainingCount: 0, rotatedCount: 0, days: [] }),
        readExploration: async () => [],
        exploreNow: async () => '',
        collectExploration: async () => '',
        dismissExploration: async () => {},
        readProjectReport: async () => undefined,
        generateProject: async () => '',
        syncCompanion: async () => '',
        handoffKnowledge: async () => 'ok',
      };
      return { bridge, lib };
    };

    const chatCalls: string[] = [];
    const spyChat = vi.spyOn(obsidianHttp, 'obsidianChatPostTransport').mockImplementation(async req => {
      chatCalls.push(req.body);
      if (chatCalls.length === 1) {
        return { status: 200, text: JSON.stringify({ choices: [{ message: { content: cardBody } }] }) };
      }
      return {
        status: 200,
        text: JSON.stringify({
          choices: [{
            message: {
              content: JSON.stringify({
                action: 'create',
                topicName: 'Durable Recovery',
                scope: 'Persisting paid drafts and Wiki plans across restarts',
                mergedMarkdown: '## Durable Recovery\nSynthesized across sessions.',
                changeSummary: 'Created durable topic.',
              }),
            },
          }],
        }),
      };
    });

    try {
      configureLanguage('en', 'en-US');
      await withDom(async () => {
        // 1. P0-1 + P2-7: Generate card, fail Vault write (verify English error), then RESTART (brand-new host + library + reader) -> recovers draft & saves with 0 extra model calls!
        const { bridge: b1 } = makeBridge(true);
        const h1 = createWorkbenchV2Host(b1).createImmersiveHost!({
          onProgressUpdated: async () => {},
          onTrash: async () => {},
          onNavigate: () => {},
          onClose: () => {},
          onFullscreenChange: () => {},
        });
        vaultFiles.beforeWrite = () => { throw new Error('disk busy'); };
        const root = document.createElement('div');
        document.body.append(root);
        const r1 = new ImmersiveReader(root, itemA, 'Source body '.repeat(60), h1);
        await new Promise(r => setTimeout(r, 15));
        [...root.querySelectorAll<HTMLButtonElement>('.gl-reader-topbar button')].find(b => b.textContent?.includes('Distill'))!.click();
        [...root.querySelectorAll<HTMLButtonElement>('.gl-distill-drawer button')].find(b => b.textContent?.includes('Generate Card'))!.click();
        await new Promise(r => setTimeout(r, 20));
        expect(chatCalls).toHaveLength(1);
        [...root.querySelectorAll<HTMLButtonElement>('.gl-distill-drawer button')].find(b => b.textContent?.includes('Save to Vault'))!.click();
        await new Promise(r => setTimeout(r, 20));
        // P2-7: English error shown on save failure
        expect(root.textContent).toContain('Failed to save the reading card');
        expect(root.textContent).not.toContain('精读卡保存失败');
        r1.destroy();

        // P2-6 + P0-1: Restart with AI key CLEARED (`guideConfigured: false`) -> offline Save to Vault MUST stay visible and work with 0 extra model calls!
        vaultFiles.beforeWrite = undefined;
        const { bridge: b2 } = makeBridge(false);
        const h2 = createWorkbenchV2Host(b2).createImmersiveHost!({
          onProgressUpdated: async () => {},
          onTrash: async () => {},
          onNavigate: () => {},
          onClose: () => {},
          onFullscreenChange: () => {},
        });
        const r2 = new ImmersiveReader(root, itemA, 'Source body '.repeat(60), h2);
        await new Promise(r => setTimeout(r, 25));
        [...root.querySelectorAll<HTMLButtonElement>('.gl-reader-topbar button')].find(b => b.textContent?.includes('Distill'))!.click();
        const saveAfterRestart = [...root.querySelectorAll<HTMLButtonElement>('.gl-distill-drawer button')].find(b => b.textContent?.includes('Save to Vault'));
        expect(saveAfterRestart).toBeTruthy();
        expect(saveAfterRestart!.disabled).toBe(false);
        saveAfterRestart!.click();
        await new Promise(r => setTimeout(r, 20));
        expect(vaultFiles.files.has('Readings/Durable Distill Note.md')).toBe(true);
        expect(chatCalls).toHaveLength(1);
        r2.destroy();

        // 2. P0-1 Wiki page-first partial failure across restart: page writes, _index.md fails -> restart -> resumes _index.md with 0 extra model calls!
        const { bridge: b3 } = makeBridge(true);
        const h3 = createWorkbenchV2Host(b3).createImmersiveHost!({
          onProgressUpdated: async () => {},
          onTrash: async () => {},
          onNavigate: () => {},
          onClose: () => {},
          onFullscreenChange: () => {},
        });
        const r3 = new ImmersiveReader(root, itemA, 'Source body '.repeat(60), h3);
        await new Promise(r => setTimeout(r, 25));
        [...root.querySelectorAll<HTMLButtonElement>('.gl-reader-topbar button')].find(b => b.textContent?.includes('Distill'))!.click();
        [...root.querySelectorAll<HTMLButtonElement>('.gl-distill-drawer button')].find(b => b.textContent?.includes('Plan Wiki Fusion'))!.click();
        await new Promise(r => setTimeout(r, 25));
        expect(chatCalls).toHaveLength(2);
        vaultFiles.beforeWrite = p => { if (p === 'Wiki/_index.md') throw new Error('index write fail'); };
        [...root.querySelectorAll<HTMLButtonElement>('.gl-distill-drawer button')].find(b => b.textContent?.includes('Write to Wiki'))!.click();
        await new Promise(r => setTimeout(r, 25));
        expect(vaultFiles.files.has('Wiki/Durable Recovery.md')).toBe(true);
        expect(vaultFiles.files.has('Wiki/_index.md')).toBe(false);
        r3.destroy();

        // Restart completely -> persisted Wiki plan + pageApplied restores cleanly -> click Resume _index.md Write -> 0 extra model calls!
        vaultFiles.beforeWrite = undefined;
        const { bridge: b4 } = makeBridge(true);
        const h4 = createWorkbenchV2Host(b4).createImmersiveHost!({
          onProgressUpdated: async () => {},
          onTrash: async () => {},
          onNavigate: () => {},
          onClose: () => {},
          onFullscreenChange: () => {},
        });
        const r4 = new ImmersiveReader(root, itemA, 'Source body '.repeat(60), h4);
        await new Promise(r => setTimeout(r, 25));
        [...root.querySelectorAll<HTMLButtonElement>('.gl-reader-topbar button')].find(b => b.textContent?.includes('Distill'))!.click();
        const resumeBtn = [...root.querySelectorAll<HTMLButtonElement>('.gl-distill-drawer button')].find(b => b.textContent?.includes('Resume Index Write'));
        expect(resumeBtn).toBeTruthy();
        resumeBtn!.click();
        await new Promise(r => setTimeout(r, 25));
        expect(vaultFiles.files.get('Wiki/_index.md')).toContain('[[Durable Recovery]]');
        expect(chatCalls).toHaveLength(2);
        r4.destroy();

        // 3. P1-5: YouTube item with description only and zero transcript cues blocks Generate Card (0 model calls)
        const ytItem = { ...makeItem(), id: '9'.repeat(64), version: '8'.repeat(64), url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ' };
        const genYtSpy = vi.fn();
        const ytHost: ImmersiveReaderHost = {
          ...h4,
          extractYoutubeId: () => 'dQw4w9WgXcQ',
          readTranscript: async () => null,
          loadDistillState: undefined,
          getCachedReadingCard: () => null,
          getCachedWikiPlan: () => null,
          generateReadingCard: genYtSpy,
        };
        const rYt = new ImmersiveReader(root, ytItem, 'Short YouTube description only.', ytHost);
        await new Promise(r => setTimeout(r, 20));
        [...root.querySelectorAll<HTMLButtonElement>('.gl-reader-topbar button')].find(b => b.textContent?.includes('Distill'))!.click();
        const ytGenBtn = [...root.querySelectorAll<HTMLButtonElement>('.gl-distill-drawer button')].find(b => b.textContent?.includes('Generate Card'))!;
        expect(ytGenBtn.disabled).toBe(true);
        ytGenBtn.click();
        await new Promise(r => setTimeout(r, 10));
        expect(genYtSpy).toHaveBeenCalledTimes(0);
        rYt.destroy();
      });
    } finally {
      configureLanguage('zh', 'zh-CN');
      spyChat.mockRestore();
    }
  });

  it('Round 8 P1-1, P1-2, P1-3, P1-5, P2-2: enforces DistillStore fail-closed/non-eviction/CAS ownership, exposes pre-page Wiki index rebase, and localizes Chinese GitHub outage diagnostics', async () => {
    const { DistillStore } = await import('../src/core/distill-store');
    const makeSampleDraft = (title: string): ReadingCardDraft => {
      const body = '## Core takeaway in one sentence\n\nT\n\n## Key arguments and evidence\n\nA\n\n## My highlights and reflections\n\nH\n\n## Transferable actions and further questions\n\nN';
      return {
        frontmatter: {
          schema: 'guanlan-reading-card-v2',
          title, author: null, source: 'S', url: null, published: null, saved: '2026-12-06T00:00:00.000Z',
          tags: [], content_hash: computeContentHash(title), card_hash: computeContentHash(body),
          material_id: title, body_version: 'v1', highlight_count: 0,
        },
        bodyMarkdown: body,
        markdown: '---\n---\n' + body,
        suggestedFilename: title + '.md',
        metrics: { sourceChars: 100, cardChars: body.length, ratio: 0.25, targetMinChars: 20, targetMaxChars: 30, withinTarget: true, trimmedForLength: false },
      };
    };

    // P1-1 (A): Both state.json and fallback blocked -> saveCardDraft MUST throw
    const filesBothBlocked = new CasFiles();
    const sBoth = new DistillStore(filesBothBlocked, 'Guanlan');
    const attBoth = await sBoth.claimAttempt('item-both', 'card');
    filesBothBlocked.beforeWrite = () => { throw new Error('disk full'); };
    await expect(sBoth.saveCardDraft('item-both', attBoth, makeSampleDraft('Both'))).rejects.toThrow('disk full');

    // P1-1 (B): Only state.json blocked -> fallback saves draft, and loadItem suppresses stale started lock!
    const filesFbOnly = new CasFiles();
    let clock = new Date('2026-12-06T00:00:00.000Z');
    const sFb1 = new DistillStore(filesFbOnly, 'Guanlan', () => clock);
    const attFb = await sFb1.claimAttempt('item-fb', 'card');
    filesFbOnly.beforeWrite = p => { if (p.endsWith('/state.json')) throw new Error('state locked'); };
    await expect(sFb1.saveCardDraft('item-fb', attFb, makeSampleDraft('FallbackCard'))).resolves.toBe(true);
    filesFbOnly.beforeWrite = undefined;
    clock = new Date('2026-12-06T05:00:00.000Z'); // past lease expiry
    const sFb2 = new DistillStore(filesFbOnly, 'Guanlan', () => clock);
    const loadedFb = await sFb2.loadItem('item-fb');
    expect(loadedFb.cardDraft?.frontmatter.title).toBe('FallbackCard');
    expect(loadedFb.cardAttempt).toBeNull();

    // P1-2: 201 unsaved drafts & 101 unapplied Wiki plans MUST NOT evict the first unsaved/unapplied item
    const filesMany = new CasFiles();
    const sMany = new DistillStore(filesMany, 'Guanlan');
    for (let i = 0; i < 205; i++) {
      const id = await sMany.claimAttempt(`unsaved-${i}`, 'card');
      await sMany.saveCardDraft(`unsaved-${i}`, id, makeSampleDraft(`Draft ${i}`));
    }
    const sManyFresh = new DistillStore(filesMany, 'Guanlan');
    expect((await sManyFresh.loadItem('unsaved-0')).cardDraft?.frontmatter.title).toBe('Draft 0');
    expect((await sManyFresh.loadItem('unsaved-204')).cardDraft?.frontmatter.title).toBe('Draft 204');

    for (let i = 0; i < 105; i++) {
      const wid = await sMany.claimAttempt(`wiki-${i}`, 'wiki');
      await sMany.saveWikiPlan(`wiki-${i}`, wid, {
        plan: {
          action: 'create', topicName: `Topic ${i}`, scope: 'Scope', mergedMarkdown: 'Body',
          cardNotePath: `Readings/Card ${i}.md`, changeSummary: 'New', updatedAt: '2026-12-06T00:00:00.000Z',
        },
        expectedIndex: null, expectedPage: null, wikiDir: 'Wiki',
      });
    }
    const sWikiFresh = new DistillStore(filesMany, 'Guanlan');
    expect((await sWikiFresh.loadItem('wiki-0')).wikiPlan?.plan.topicName).toBe('Topic 0');
    expect((await sWikiFresh.loadItem('wiki-104')).wikiPlan?.plan.topicName).toBe('Topic 104');

    // P1-3: Superseded attempt arriving late CANNOT overwrite the newer attempt's saved draft
    const filesRace = new CasFiles();
    let raceClock = new Date('2026-12-06T00:00:00.000Z');
    const storeOld = new DistillStore(filesRace, 'Guanlan', () => raceClock);
    const oldId = await storeOld.claimAttempt('race-item', 'card');
    raceClock = new Date('2026-12-06T04:00:00.000Z'); // old lease expired
    const storeNew = new DistillStore(filesRace, 'Guanlan', () => raceClock);
    const newId = await storeNew.claimAttempt('race-item', 'card', { retryUnknown: true });
    await expect(storeNew.saveCardDraft('race-item', newId, makeSampleDraft('Newer Draft'))).resolves.toBe(true);
    await expect(storeOld.saveCardDraft('race-item', oldId, makeSampleDraft('Stale Older Draft'))).resolves.toBe(false);
    expect((await storeNew.loadItem('race-item')).cardDraft?.frontmatter.title).toBe('Newer Draft');

    // P1-5: Unrelated _index.md edit BEFORE page write exposes Rebase _index.md & Write button in reader
    await withDom(async () => {
      configureLanguage('en', 'en-US');
      try {
        const draft = makeSampleDraft('Rebase Test');
        const applyCalls: Array<boolean | undefined> = [];
        const planSpy = vi.fn();
        const cachedPlan: CachedWikiFusionPlan = {
          plan: {
            action: 'create', topicName: 'New Topic', scope: 'Scope', mergedMarkdown: '## Body\n[[Readings/Rebase Test|Rebase Test]]',
            cardNotePath: 'Readings/Rebase Test.md', changeSummary: 'New', updatedAt: '2026-12-06T00:00:00.000Z',
          },
          expectedIndex: '- [[Old]] — Old scope\n',
          expectedPage: null,
          wikiDir: 'Wiki',
          cardHash: draft.frontmatter.card_hash,
          cardDraftHash: draft.frontmatter.card_hash,
        };
        const host: ImmersiveReaderHost = {
          guideConfigured: true,
          readingsDirectory: 'Readings',
          wikiDirectory: 'Wiki',
          extractYoutubeId: () => null,
          formatTimestamp: () => '00:00',
          groupTranscript: () => [],
          buildAnchor: (p, s, e) => ({ exact: p.slice(s, e), prefix: '', suffix: '', offset: s }),
          resolveAnnotations: () => [],
          listAnnotations: async () => [],
          addAnnotation: async i => ({ ...i, id: '1', note: '', createdAt: '', updatedAt: '' }),
          updateAnnotation: async () => { throw new Error('unused'); },
          removeAnnotation: async () => true,
          readTranscript: async () => null,
          fetchYoutubeTranscriptDirect: async () => ({ ok: false }),
          importSubtitleFile: async () => ({ ok: false }),
          askAssistant: async () => ({ answer: '' }),
          copyContextToClipboard: async () => {},
          getCachedReadingCard: () => draft,
          getCachedWikiPlan: () => cachedPlan,
          planWikiFusion: planSpy,
          applyWikiFusion: async (_item, _cached, opts) => {
            applyCalls.push(opts?.rebaseIndex);
            if (!opts?.rebaseIndex) {
              return { status: 'conflict', path: 'Wiki/_index.md', indexPath: 'Wiki/_index.md', pagePath: 'Wiki/New Topic.md', pageApplied: false, existingContent: '- [[Old]] — Old scope\n- [[Unrelated]] — Added\n' };
            }
            return { status: 'saved', indexPath: 'Wiki/_index.md', pagePath: 'Wiki/New Topic.md', pageApplied: true };
          },
          updateProgress: async () => {},
          openOriginal: vi.fn(),
          trashItem: async () => {},
          openSettings: vi.fn(),
          onNavigate: vi.fn(),
          onClose: vi.fn(),
          onFullscreenChange: vi.fn(),
        };
        const root = document.createElement('div');
        document.body.append(root);
        const r = new ImmersiveReader(root, makeItem(), 'Body text', host, {
          fullscreen: false, fontSize: 'md', sidePanel: 'distill', activeAnnotationId: null,
          noteDrafts: [], pendingSelection: null, showNoteBox: false, pendingNoteDraft: '',
          chatHistory: [], chatInput: '', activeCueStartMs: null,
          savedCardPath: 'Readings/Rebase Test.md', savedCardHash: draft.frontmatter.card_hash, savedCardDraftHash: draft.frontmatter.card_hash,
        });
        await new Promise(res => setTimeout(res, 15));
        [...root.querySelectorAll<HTMLButtonElement>('.gl-distill-drawer button')].find(b => b.textContent?.includes('Write to Wiki'))!.click();
        await new Promise(res => setTimeout(res, 15));
        const rebaseBtn = [...root.querySelectorAll<HTMLButtonElement>('.gl-distill-drawer button')].find(b => b.textContent?.includes('Rebase Index & Write'));
        expect(rebaseBtn).toBeTruthy();
        rebaseBtn!.click();
        await new Promise(res => setTimeout(res, 15));
        expect(applyCalls).toEqual([false, true]);
        expect(planSpy).toHaveBeenCalledTimes(0);
        r.destroy();

        // P2-2: Chinese GitHub board localizes English outage diagnostics & English web-search toggle discloses extra model usage
        configureLanguage('zh', 'zh-CN');
        const enDict = JSON.parse(readFileSync('src/ui/english.json', 'utf8')) as Record<string, string>;
        expect(enDict['默认关闭。开启后在跨界精选候选池中额外混入 DeepSeek 原生联网检索结果（复用上方模型 Key，会产生额外模型用量）。']).toContain('additional model usage');
      } finally {
        configureLanguage('zh', 'zh-CN');
      }
    });
  });

  it('Round 9 P0-5, P0-6, P0-7, P1-4, P2-1, P2-2: retains in-session paid results on dual outage, enforces fallback ownership, scopes Wiki plan clear, protects Wiki-linked cards from pruning, fixes off-board unknown labels, and preserves ingestion savedAt', async () => {
    const { DistillStore } = await import('../src/core/distill-store');
    const { generateReadingCard } = await import('../src/core/reading-card');
    const { completion, modelConfig } = await import('./phase3-fixtures');
    const sampleCard = (title: string): ReadingCardDraft => ({
      frontmatter: {
        schema: 'guanlan-reading-card-v2',
        title,
        author: null,
        source: 'Src',
        url: null,
        published: null,
        saved: '2026-12-01T08:00:00.000Z',
        tags: [],
        content_hash: 'a'.repeat(64),
        card_hash: computeContentHash(title),
        material_id: 'a'.repeat(64),
        body_version: 'b'.repeat(64),
        highlight_count: 0,
      },
      bodyMarkdown: '## 一句话核心结论\n\n' + title,
      markdown: '---\nschema: guanlan-reading-card-v2\n---\n\n' + title,
      suggestedFilename: title + '.md',
      metrics: { sourceChars: 500, cardChars: 120, ratio: 0.24, targetMinChars: 100, targetMaxChars: 150, withinTarget: true, trimmedForLength: false },
    });

    // P0-5: Transient dual write outage (both state.json & fallback fail) keeps paid card & Wiki plan in same-session cache for save-only retry
    const filesOut = new CasFiles();
    const storeOut = new DistillStore(filesOut, 'Guanlan');
    const attCard = await storeOut.claimAttempt('item-out', 'card');
    filesOut.beforeWrite = () => { throw new Error('disk full'); };
    await expect(storeOut.saveCardDraft('item-out', attCard, sampleCard('Paid Outage Draft'))).rejects.toThrow('disk full');
    filesOut.beforeWrite = undefined;
    // Storage recovered in same session -> loadItem recovers & flushes the paid draft without re-calling model
    const recoveredOut = await storeOut.loadItem('item-out');
    expect(recoveredOut.cardDraft?.frontmatter.title).toBe('Paid Outage Draft');
    expect(recoveredOut.cardAttempt).toBeNull();

    // P0-6: Superseded attempt A writing fallback during transient state.json read failure CANNOT override committed draft B
    const filesOwn = new CasFiles();
    let ownClock = new Date('2026-12-06T00:00:00.000Z');
    const storeOwnA = new DistillStore(filesOwn, 'Guanlan', () => ownClock);
    const idA = await storeOwnA.claimAttempt('own-item', 'card');
    ownClock = new Date('2026-12-06T04:00:00.000Z');
    const storeOwnB = new DistillStore(filesOwn, 'Guanlan', () => ownClock);
    const idB = await storeOwnB.claimAttempt('own-item', 'card', { retryUnknown: true });
    await expect(storeOwnB.saveCardDraft('own-item', idB, sampleCard('Committed Draft B'))).resolves.toBe(true);
    ownClock = new Date('2026-12-06T05:00:00.000Z'); // A finishes later with newer timestamp
    const origRead = filesOwn.read.bind(filesOwn);
    let failOnce = true;
    filesOwn.read = async p => {
      if (failOnce && p.endsWith('distill-v2/state.json')) {
        failOnce = false;
        throw new Error('transient read error');
      }
      return origRead(p);
    };
    await storeOwnA.saveCardDraft('own-item', idA, sampleCard('Stale Draft A'));
    const reopenedOwn = new DistillStore(filesOwn, 'Guanlan', () => ownClock);
    expect((await reopenedOwn.loadItem('own-item')).cardDraft?.frontmatter.title).toBe('Committed Draft B');

    // P0-7: Applying older Wiki plan A MUST NOT delete newer stored Wiki plan B
    const filesTwoPlans = new CasFiles();
    const storePlans = new DistillStore(filesTwoPlans, 'Guanlan');
    const wIdA = await storePlans.claimAttempt('plan-item', 'wiki');
    const planA: CachedWikiFusionPlan = {
      attemptId: wIdA,
      plan: {
        action: 'create', topicName: 'Topic A', scope: 'Scope A', mergedMarkdown: 'Body A',
        cardNotePath: 'Readings/Card.md', changeSummary: 'A', updatedAt: '2026-12-06T01:00:00.000Z',
      },
      expectedIndex: null, expectedPage: null, wikiDir: 'Wiki',
    };
    await storePlans.saveWikiPlan('plan-item', wIdA, planA);
    const wIdB = await storePlans.claimAttempt('plan-item', 'wiki');
    const planB: CachedWikiFusionPlan = {
      attemptId: wIdB,
      plan: {
        action: 'create', topicName: 'Topic B', scope: 'Scope B', mergedMarkdown: 'Body B',
        cardNotePath: 'Readings/Card.md', changeSummary: 'B', updatedAt: '2026-12-06T02:00:00.000Z',
      },
      expectedIndex: null, expectedPage: null, wikiDir: 'Wiki',
    };
    await storePlans.saveWikiPlan('plan-item', wIdB, planB);
    await storePlans.clearWikiPlan('plan-item', { attemptId: wIdA, updatedAt: planA.plan.updatedAt, topicName: planA.plan.topicName });
    const afterClearA = await new DistillStore(filesTwoPlans, 'Guanlan').loadItem('plan-item');
    expect(afterClearA.wikiPlan?.plan.topicName).toBe('Topic B');

    // P1-4: Pruning the 201st saved card MUST NOT evict the oldest saved card while it has a pending Wiki plan
    const filesPrune = new CasFiles();
    const storePrune = new DistillStore(filesPrune, 'Guanlan');
    const oldCardId = await storePrune.claimAttempt('card-0', 'card');
    const oldDraft = sampleCard('Oldest With Plan');
    await storePrune.saveCardDraft('card-0', oldCardId, oldDraft);
    await storePrune.recordCardSaved('card-0', oldDraft, 'Readings/Oldest.md', oldDraft.frontmatter.card_hash, oldDraft.frontmatter.card_hash);
    const oldWikiId = await storePrune.claimAttempt('card-0', 'wiki');
    await storePrune.saveWikiPlan('card-0', oldWikiId, {
      attemptId: oldWikiId,
      plan: {
        action: 'create', topicName: 'Pinned Topic', scope: 'Scope', mergedMarkdown: 'Body',
        cardNotePath: 'Readings/Oldest.md', changeSummary: 'Pending', updatedAt: '2026-12-06T00:00:00.000Z',
      },
      expectedIndex: null, expectedPage: null, wikiDir: 'Wiki',
      cardHash: oldDraft.frontmatter.card_hash, cardDraftHash: oldDraft.frontmatter.card_hash,
    });
    for (let i = 1; i <= 205; i++) {
      const cid = await storePrune.claimAttempt(`card-${i}`, 'card');
      const d = sampleCard(`Saved ${i}`);
      await storePrune.saveCardDraft(`card-${i}`, cid, d);
      await storePrune.recordCardSaved(`card-${i}`, d, `Readings/Saved ${i}.md`, d.frontmatter.card_hash, d.frontmatter.card_hash);
    }
    const afterPrune = await new DistillStore(filesPrune, 'Guanlan').loadItem('card-0');
    expect(afterPrune.cardDraft?.frontmatter.title).toBe('Oldest With Plan');
    expect(afterPrune.savedCardPath).toBe('Readings/Oldest.md');
    expect(afterPrune.wikiPlan?.plan.topicName).toBe('Pinned Topic');

    // P2-1: Off-board GitHub unknown failure labels outcome as unknown (zh & en) and hides ordinary Retry Teardown
    await withDom(async root => {
      try {
        for (const [lang, locale, expectedLabel, expectedBtn, forbiddenBtn] of [
          ['zh', 'zh-CN', '结果未知', '确认后手动重发', '重试源码拆解'],
          ['en', 'en-US', 'outcome unknown', 'Force Retry Unknown', 'Retry Teardown'],
        ] as const) {
          configureLanguage(lang, locale);
          root.innerHTML = '';
          const wb = new WorkbenchV2(root, {
            needsOnboarding: () => false,
            onboardingHost: () => ({
              presetPacks: [],
              initialAiConfig: { guideUrl: '', guideModel: '', hasKey: false },
              applySelectedPacks: async () => 0,
              importOpmlFile: async () => 0,
              runInitialSync: async () => ({ totalSources: 0, totalImported: 0, errors: 0 }),
              saveOptionalAiConfig: async () => {},
              finishOnboarding: async () => {},
            }),
            poolDisplayPath: () => 'pool',
            guideConfigured: true,
            companionEnabled: false,
            listSummaries: async () => [],
            listTrashSummaries: async () => [],
            readBody: async () => '',
            updateProgress: async () => {},
            updateManyProgress: async () => 0,
            trashItems: async () => 0,
            restoreItems: async () => 0,
            clipUrl: async () => { throw new Error('unused'); },
            importLocalFile: async () => null,
            openOriginal: vi.fn(),
            renderMarkdown: async () => {},
            listDirectSources: () => [],
            presetPacks: () => [],
            addDirectSource: async () => { throw new Error('unused'); },
            toggleDirectSource: async () => {},
            removeDirectSource: async () => {},
            syncDirectSource: async () => ({ imported: 0, status: 'ok' }),
            syncAllDirectSources: async () => ({ totalImported: 0, errors: 0, totalSources: 0 }),
            importOpml: async () => 0,
            exportOpml: async () => '',
            applyPresetPack: async () => 0,
            readGithubV2: async () => ({
              board: { date: '2026-12-06', generatedAt: '2026-12-06T08:00:00.000Z', candidates: [], sourceDiagnostics: [] },
              teardowns: [],
              failures: [{ repoFullName: 'acme/offboard-timeout', at: '2026-12-06T08:00:00.000Z', stage: 'model', status: 'unknown', code: 'timeout' }],
              pendingTeardowns: [],
              hasGithubToken: false,
            }),
            teardownGithubRepo: vi.fn(),
            openSettings: vi.fn(),
          });
          await new Promise(r => setTimeout(r, 20));
          // Switch to Discover -> GitHub sub-tab
          const discTab = [...root.querySelectorAll<HTMLButtonElement>('.gl-nav-item')].find(b => /发现|Discover/.test(b.textContent ?? ''))!;
          discTab.click();
          await new Promise(r => setTimeout(r, 15));
          const ghSubTab = [...root.querySelectorAll<HTMLButtonElement>('.gl-filter-bar button')].find(b => /GitHub/.test(b.textContent ?? ''))!;
          ghSubTab.click();
          await new Promise(r => setTimeout(r, 20));
          expect(root.textContent).toContain(expectedLabel);
          const buttons = [...root.querySelectorAll<HTMLButtonElement>('button')].map(b => b.textContent ?? '');
          expect(buttons).toContain(expectedBtn);
          expect(buttons).not.toContain(forbiddenBtn);
          wb.destroy();
        }
      } finally {
        configureLanguage('zh', 'zh-CN');
      }
    });

    // P2-2: Reading Card frontmatter `saved` preserves source item's ingestion date (`item.savedAt`)
    const itemEarlier = { ...makeItem(), savedAt: '2026-11-15T09:30:00.000Z' };
    const draftSavedAt = await generateReadingCard(
      {
        materialId: itemEarlier.id,
        bodyVersion: itemEarlier.version,
        title: itemEarlier.title,
        source: itemEarlier.source,
        savedAt: itemEarlier.savedAt,
        bodyText: 'Original ingestion test body text. '.repeat(25),
        annotations: [],
        language: 'en',
      },
      modelConfig,
      async () => completion([
        '## Core takeaway in one sentence', 'Takeaway.',
        '## Key arguments and evidence', 'Evidence.',
        '## My highlights and reflections', 'Notes.',
        '## Transferable actions and further questions', 'Actions.',
      ].join('\n\n')),
    );
    expect(draftSavedAt.frontmatter.saved).toBe('2026-11-15T09:30:00.000Z');

    // Round 10 hardening for DistillStore:
    // 1. Late card fallback from superseded attempt A MUST NOT overwrite active attempt B's durable fallback draft
    const filesFbRace = new CasFiles();
    let fbClock = new Date('2026-12-06T06:00:00.000Z');
    const stFbA = new DistillStore(filesFbRace, 'Guanlan', () => fbClock);
    const stFbB = new DistillStore(filesFbRace, 'Guanlan', () => fbClock);
    const oldFbId = await stFbA.claimAttempt('fb-race', 'card');
    fbClock = new Date(fbClock.getTime() + 3600_000);
    const newFbId = await stFbB.claimAttempt('fb-race', 'card', { retryUnknown: true });
    filesFbRace.beforeWrite = p => { if (p.endsWith('distill-v2/state.json')) throw new Error('state write outage'); };
    await expect(stFbB.saveCardDraft('fb-race', newFbId, sampleCard('Owned Fallback B'))).resolves.toBe(true);
    const origReadFb = filesFbRace.read.bind(filesFbRace);
    filesFbRace.read = async p => {
      if (p.endsWith('distill-v2/state.json')) throw new Error('state read outage');
      return origReadFb(p);
    };
    await expect(stFbA.saveCardDraft('fb-race', oldFbId, sampleCard('Superseded Fallback A'))).resolves.toBe(true);
    filesFbRace.read = origReadFb;
    filesFbRace.beforeWrite = undefined;
    const afterFbRace = await new DistillStore(filesFbRace, 'Guanlan', () => fbClock).loadItem('fb-race');
    expect(afterFbRace.cardDraft?.frontmatter.title).toBe('Owned Fallback B');
    expect(afterFbRace.cardAttempt).toBeNull();

    // 2. Stale recordCardSaved for superseded draft A MUST NOT overwrite or relabel committed draft B
    const filesBook = new CasFiles();
    const stBook = new DistillStore(filesBook, 'Guanlan');
    const bId = await stBook.claimAttempt('book-item', 'card');
    await stBook.saveCardDraft('book-item', bId, sampleCard('Committed B'));
    const staleA = sampleCard('Stale A');
    await stBook.recordCardSaved('book-item', staleA, 'Readings/A.md', staleA.frontmatter.card_hash, staleA.frontmatter.card_hash);
    expect((await new DistillStore(filesBook, 'Guanlan').loadItem('book-item')).cardDraft?.frontmatter.title).toBe('Committed B');

    // 3. Updating old Wiki preview A MUST NOT delete newer active fallback Wiki plan B
    const filesWikiUpd = new CasFiles();
    const stWA = new DistillStore(filesWikiUpd, 'Guanlan');
    const stWB = new DistillStore(filesWikiUpd, 'Guanlan');
    const wOld = await stWA.claimAttempt('w-upd', 'wiki');
    const olderPlanRec: CachedWikiFusionPlan = {
      attemptId: wOld,
      plan: { action: 'create', topicName: 'Topic A', scope: 'SA', mergedMarkdown: 'MA', cardNotePath: 'Readings/C.md', changeSummary: 'A', updatedAt: '2026-12-06T01:00:00.000Z' },
      expectedIndex: null, expectedPage: null, wikiDir: 'Wiki',
    };
    await stWA.saveWikiPlan('w-upd', wOld, olderPlanRec);
    const wNew = await stWB.claimAttempt('w-upd', 'wiki');
    filesWikiUpd.beforeWrite = p => { if (p.endsWith('distill-v2/state.json')) throw new Error('state write outage'); };
    await stWB.saveWikiPlan('w-upd', wNew, {
      attemptId: wNew,
      plan: { action: 'create', topicName: 'Topic B', scope: 'SB', mergedMarkdown: 'MB', cardNotePath: 'Readings/C.md', changeSummary: 'B', updatedAt: '2026-12-06T02:00:00.000Z' },
      expectedIndex: null, expectedPage: null, wikiDir: 'Wiki',
    });
    filesWikiUpd.beforeWrite = undefined;
    await stWA.updateWikiPlan('w-upd', { ...olderPlanRec, pageApplied: true });
    const loadedWU = await new DistillStore(filesWikiUpd, 'Guanlan').loadItem('w-upd');
    expect(loadedWU.wikiPlan?.plan.topicName).toBe('Topic B');
    expect(loadedWU.wikiAttempt).toBeNull();

    // 4. Clearing a memory-only Wiki plan after dual outage cleans up its started attempt in state.json
    const filesMemClear = new CasFiles();
    const stMC = new DistillStore(filesMemClear, 'Guanlan');
    const mcId = await stMC.claimAttempt('mc-item', 'wiki');
    const mcPlan: CachedWikiFusionPlan = {
      attemptId: mcId,
      plan: { action: 'create', topicName: 'MC Topic', scope: 'S', mergedMarkdown: 'M', cardNotePath: 'Readings/C.md', changeSummary: 'C', updatedAt: '2026-12-06T01:00:00.000Z' },
      expectedIndex: null, expectedPage: null, wikiDir: 'Wiki',
    };
    filesMemClear.beforeWrite = () => { throw new Error('all writes failed'); };
    await expect(stMC.saveWikiPlan('mc-item', mcId, mcPlan)).rejects.toThrow();
    filesMemClear.beforeWrite = undefined;
    await stMC.clearWikiPlan('mc-item', { attemptId: mcId, updatedAt: mcPlan.plan.updatedAt, topicName: mcPlan.plan.topicName });
    const afterMC = await new DistillStore(filesMemClear, 'Guanlan').loadItem('mc-item');
    expect(afterMC.wikiPlan).toBeNull();
    expect(afterMC.wikiAttempt).toBeNull();

    // 5. Fallback-only Wiki plan protects its saved card from 200-card history pruning
    const filesFbPrune = new CasFiles();
    const stFBP = new DistillStore(filesFbPrune, 'Guanlan');
    const origD = sampleCard('Orig Fallback Plan Card');
    const origCId = await stFBP.claimAttempt('fb-prune-0', 'card');
    await stFBP.saveCardDraft('fb-prune-0', origCId, origD);
    await stFBP.recordCardSaved('fb-prune-0', origD, 'Readings/Orig.md', origD.frontmatter.card_hash, origD.frontmatter.card_hash);
    const fbWId = await stFBP.claimAttempt('fb-prune-0', 'wiki');
    filesFbPrune.beforeWrite = p => { if (p.endsWith('distill-v2/state.json')) throw new Error('state write outage'); };
    await stFBP.saveWikiPlan('fb-prune-0', fbWId, {
      attemptId: fbWId,
      plan: { action: 'create', topicName: 'Protected FB Topic', scope: 'S', mergedMarkdown: 'M', cardNotePath: 'Readings/Orig.md', changeSummary: 'C', updatedAt: '2026-12-06T01:00:00.000Z' },
      expectedIndex: null, expectedPage: null, wikiDir: 'Wiki',
      cardDraftHash: origD.frontmatter.card_hash,
    });
    filesFbPrune.beforeWrite = undefined;
    const reloadedFBP = new DistillStore(filesFbPrune, 'Guanlan');
    for (let i = 1; i <= 205; i++) {
      const d = sampleCard(`Extra ${i}`);
      await reloadedFBP.recordCardSaved(`extra-${i}`, d, `Readings/Extra ${i}.md`, d.frontmatter.card_hash, d.frontmatter.card_hash);
    }
    const restoredFBP = await reloadedFBP.loadItem('fb-prune-0');
    expect(restoredFBP.wikiPlan?.plan.topicName).toBe('Protected FB Topic');
    expect(restoredFBP.cardDraft?.frontmatter.title).toBe('Orig Fallback Plan Card');
    expect(restoredFBP.savedCardPath).toBe('Readings/Orig.md');

    // Round 11 P0-3, P1-6, P1-7, P1-8:
    // P0-3 (A): Paused loadItem MUST NOT delete a card fallback created while paused
    const filesPause = new CasFiles();
    const stPauseA = new DistillStore(filesPause, 'Guanlan');
    const stPauseB = new DistillStore(filesPause, 'Guanlan');
    const origPauseRead = filesPause.read.bind(filesPause);
    let releasePauseLoad!: () => void;
    const pauseLoadGate = new Promise<void>(r => { releasePauseLoad = r; });
    let hitPauseRead!: () => void;
    const pauseReadEntered = new Promise<void>(r => { hitPauseRead = r; });
    let armedPause = true;
    filesPause.read = async p => {
      const res = await origPauseRead(p);
      if (armedPause && p.endsWith('distill-v2/state.json')) {
        armedPause = false;
        hitPauseRead();
        await pauseLoadGate;
      }
      return res;
    };
    const loadPromise = stPauseA.loadItem('pause-key');
    await pauseReadEntered;
    const pBId = await stPauseB.claimAttempt('pause-key', 'card');
    filesPause.beforeWrite = p => { if (p.endsWith('distill-v2/state.json')) throw new Error('state outage'); };
    await stPauseB.saveCardDraft('pause-key', pBId, sampleCard('Created While Paused'));
    filesPause.beforeWrite = undefined;
    releasePauseLoad();
    await loadPromise;
    expect((await new DistillStore(filesPause, 'Guanlan').loadItem('pause-key')).cardDraft?.frontmatter.title).toBe('Created While Paused');

    // P1-6: With older draft A committed and newer fallback draft B recovered, saving B updates savedCardPath cleanly
    const filesRecSave = new CasFiles();
    const stRS = new DistillStore(filesRecSave, 'Guanlan');
    const rsAId = await stRS.claimAttempt('rs-key', 'card');
    await stRS.saveCardDraft('rs-key', rsAId, sampleCard('Committed A'));
    const rsBId = await stRS.claimAttempt('rs-key', 'card');
    const draftB = sampleCard('Recovered B');
    filesRecSave.beforeWrite = p => { if (p.endsWith('distill-v2/state.json')) throw new Error('state outage'); };
    await stRS.saveCardDraft('rs-key', rsBId, draftB);
    filesRecSave.beforeWrite = undefined;
    const reopenedRS = new DistillStore(filesRecSave, 'Guanlan');
    const recB = await reopenedRS.loadItem('rs-key');
    expect(recB.cardDraft?.frontmatter.title).toBe('Recovered B');
    await expect(reopenedRS.recordCardSaved('rs-key', draftB, 'Readings/B.md', draftB.frontmatter.card_hash, draftB.frontmatter.card_hash)).resolves.toBe(true);
    const afterRecSave = await new DistillStore(filesRecSave, 'Guanlan').loadItem('rs-key');
    expect(afterRecSave.cardDraft?.frontmatter.title).toBe('Recovered B');
    expect(afterRecSave.savedCardPath).toBe('Readings/B.md');
    expect(afterRecSave.cardAttempt).toBeNull();

    // P1-8: With old Wiki plan A committed and newer Wiki plan B recovered from fallback, updateWikiPlan keeps B's progress and clearWikiPlan cleans up B's attempt & old A
    const filesRecWiki = new CasFiles();
    const stRW = new DistillStore(filesRecWiki, 'Guanlan');
    const rwAId = await stRW.claimAttempt('rw-key', 'wiki');
    await stRW.saveWikiPlan('rw-key', rwAId, {
      attemptId: rwAId,
      plan: { action: 'create', topicName: 'Old Topic A', scope: 'SA', mergedMarkdown: 'MA', cardNotePath: 'Readings/C.md', changeSummary: 'A', updatedAt: '2026-12-06T01:00:00.000Z' },
      expectedIndex: null, expectedPage: null, wikiDir: 'Wiki',
    });
    const rwBId = await stRW.claimAttempt('rw-key', 'wiki');
    const recPlanB: CachedWikiFusionPlan = {
      attemptId: rwBId,
      plan: { action: 'create', topicName: 'New Topic B', scope: 'SB', mergedMarkdown: 'MB', cardNotePath: 'Readings/C.md', changeSummary: 'B', updatedAt: '2026-12-06T02:00:00.000Z' },
      expectedIndex: null, expectedPage: null, wikiDir: 'Wiki',
    };
    filesRecWiki.beforeWrite = p => { if (p.endsWith('distill-v2/state.json')) throw new Error('state outage'); };
    await stRW.saveWikiPlan('rw-key', rwBId, recPlanB);
    filesRecWiki.beforeWrite = undefined;
    const rwReopen = new DistillStore(filesRecWiki, 'Guanlan');
    await rwReopen.updateWikiPlan('rw-key', { ...recPlanB, pageApplied: true });
    const afterUpdRW = await new DistillStore(filesRecWiki, 'Guanlan').loadItem('rw-key');
    expect(afterUpdRW.wikiPlan?.plan.topicName).toBe('New Topic B');
    expect(afterUpdRW.wikiPlan?.pageApplied).toBe(true);
    expect(afterUpdRW.wikiAttempt).toBeNull();
    await new DistillStore(filesRecWiki, 'Guanlan').clearWikiPlan('rw-key', { attemptId: rwBId, updatedAt: recPlanB.plan.updatedAt, topicName: recPlanB.plan.topicName });
    const afterClearRW = await new DistillStore(filesRecWiki, 'Guanlan').loadItem('rw-key');
    expect(afterClearRW.wikiPlan).toBeNull();
    expect(afterClearRW.wikiAttempt).toBeNull();

    // Also test clearWikiPlan directly on fallback-only B (without prior updateWikiPlan) while A is committed
    const filesRecWiki2 = new CasFiles();
    const stRW2 = new DistillStore(filesRecWiki2, 'Guanlan');
    const rw2A = await stRW2.claimAttempt('rw2-key', 'wiki');
    await stRW2.saveWikiPlan('rw2-key', rw2A, {
      attemptId: rw2A,
      plan: { action: 'create', topicName: 'Old A', scope: 'SA', mergedMarkdown: 'MA', cardNotePath: 'Readings/C.md', changeSummary: 'A', updatedAt: '2026-12-06T01:00:00.000Z' },
      expectedIndex: null, expectedPage: null, wikiDir: 'Wiki',
    });
    const rw2B = await stRW2.claimAttempt('rw2-key', 'wiki');
    const recPlanB2: CachedWikiFusionPlan = {
      attemptId: rw2B,
      plan: { action: 'create', topicName: 'New B', scope: 'SB', mergedMarkdown: 'MB', cardNotePath: 'Readings/C.md', changeSummary: 'B', updatedAt: '2026-12-06T02:00:00.000Z' },
      expectedIndex: null, expectedPage: null, wikiDir: 'Wiki',
    };
    filesRecWiki2.beforeWrite = p => { if (p.endsWith('distill-v2/state.json')) throw new Error('state outage'); };
    await stRW2.saveWikiPlan('rw2-key', rw2B, recPlanB2);
    filesRecWiki2.beforeWrite = undefined;
    await new DistillStore(filesRecWiki2, 'Guanlan').clearWikiPlan('rw2-key', { attemptId: rw2B, updatedAt: recPlanB2.plan.updatedAt, topicName: recPlanB2.plan.topicName });
    const afterClearRW2 = await new DistillStore(filesRecWiki2, 'Guanlan').loadItem('rw2-key');
    expect(afterClearRW2.wikiPlan).toBeNull();
    expect(afterClearRW2.wikiAttempt).toBeNull();

    // Round 12 P1-7, P1-8, P1-9, P1-10, P1-11:
    // P1-7: loadItem() flushing an unsaved draft MUST NOT erase a concurrent savedPath fallback for the same attemptId
    const filesP17 = new CasFiles();
    const stP17A = new DistillStore(filesP17, 'Guanlan');
    const stP17B = new DistillStore(filesP17, 'Guanlan');
    const p17Id = await stP17A.claimAttempt('p17-key', 'card');
    const p17Draft = sampleCard('Concurrent Save Card');
    // Stage unsaved draft in memory + fallback during state write outage
    filesP17.beforeWrite = p => { if (p.endsWith('distill-v2/state.json')) throw new Error('initial outage'); };
    await stP17A.saveCardDraft('p17-key', p17Id, p17Draft);
    // Allow state.json flush from loadItem, then intercept the moment state.json finishes writing so B stages savedPath during a new outage before A runs cleanup
    let injectedSaveB = false;
    const origWriteP17 = filesP17.write.bind(filesP17);
    filesP17.beforeWrite = undefined;
    filesP17.write = async (p, content, expected) => {
      await origWriteP17(p, content, expected);
      if (!injectedSaveB && p.endsWith('distill-v2/state.json') && JSON.parse(content).cards.length > 0) {
        injectedSaveB = true;
        // Simulate B saving to Vault during a state-write outage right after A's state.json flush
        filesP17.beforeWrite = wp => { if (wp.endsWith('distill-v2/state.json')) throw new Error('second outage'); };
        await stP17B.recordCardSaved('p17-key', p17Draft, 'Readings/Concurrent.md', p17Draft.frontmatter.card_hash, p17Draft.frontmatter.card_hash);
        filesP17.beforeWrite = undefined;
      }
    };
    await stP17A.loadItem('p17-key');
    filesP17.write = origWriteP17;
    const reopenedP17 = await new DistillStore(filesP17, 'Guanlan').loadItem('p17-key');
    expect(reopenedP17.savedCardPath).toBe('Readings/Concurrent.md');

    // P1-8: With draft B committed & cached, saving stale draft A during a state-read outage MUST NOT replace B with A in shared cache
    const filesP18 = new CasFiles();
    const vaultP18 = new CasFiles();
    const libP18 = new ReadingLibrary(filesP18, 'Guanlan');
    const itemP18 = makeItem();
    const keyP18 = `${itemP18.id}:${itemP18.version}`;
    const stP18 = new DistillStore(filesP18, 'Guanlan');
    const draftP18A = sampleCard('Stale Drawer A');
    const draftP18B = sampleCard('Newer Committed B');
    const idP18B = await stP18.claimAttempt(keyP18, 'card');
    await stP18.saveCardDraft(keyP18, idP18B, draftP18B);
    const bridgeP18: PluginV2Bridge = {
      app: {} as PluginV2Bridge['app'],
      settings: { ...structuredClone(settingsDefaults), readingsDirectory: 'Readings', wikiDirectory: 'Wiki' },
      library: libP18,
      configurationIssue: '',
      guideConfigured: true,
      claudianReason: '',
      subscriptionSummary: '',
      libraryDisplayPath: 'Guanlan',
      saveSettings: async () => {},
      applySettings: async () => {},
      filesFor: () => filesP18,
      vaultNoteStoreFor: () => vaultP18,
      openOriginal: () => {},
      openFile: async () => {},
      configure: () => {},
      pickFile: async () => null,
      downloadTextFile: () => {},
      readHistoryHighlights: async () => ({ date: '2026-12-06', remainingCount: 0, rotatedCount: 0, days: [] }),
      readExploration: async () => [],
      exploreNow: async () => '',
      collectExploration: async () => '',
      dismissExploration: async () => {},
      readProjectReport: async () => undefined,
      generateProject: async () => '',
      syncCompanion: async () => '',
      handoffKnowledge: async () => 'ok',
    };
    const hostP18 = createWorkbenchV2Host(bridgeP18);
    const immP18 = hostP18.createImmersiveHost!({
      onNavigate: () => {}, onClose: () => {}, onFullscreenChange: () => {},
      onTrash: async () => {}, onProgressUpdated: async () => {},
    });
    // Cache B via healthy loadDistillState
    expect((await immP18.loadDistillState!(itemP18)).cardDraft?.frontmatter.title).toBe('Newer Committed B');
    expect(immP18.getCachedReadingCard!(itemP18)?.frontmatter.title).toBe('Newer Committed B');
    // Inject state.json read outage while stale drawer saves A
    const origReadP18 = filesP18.read.bind(filesP18);
    filesP18.read = async p => {
      if (p.endsWith('distill-v2/state.json')) throw new Error('state read outage');
      return origReadP18(p);
    };
    const saveResP18 = await immP18.saveReadingCard!(itemP18, draftP18A);
    expect(saveResP18.status).toBe('saved');
    // Shared cache MUST still hold Newer Committed B, NEVER Stale Drawer A!
    expect(immP18.getCachedReadingCard!(itemP18)?.frontmatter.title).toBe('Newer Committed B');
    filesP18.read = origReadP18;

    // P1-9: Delayed loadDistillState from Reader A MUST NOT replace newer cached draft loaded by Reader B
    const filesP19 = new CasFiles();
    const libP19 = new ReadingLibrary(filesP19, 'Guanlan');
    const itemP19 = makeItem();
    const keyP19 = `${itemP19.id}:${itemP19.version}`;
    const stP19 = new DistillStore(filesP19, 'Guanlan');
    const idP19A = await stP19.claimAttempt(keyP19, 'card');
    await stP19.saveCardDraft(keyP19, idP19A, sampleCard('Older Draft A'));
    const hostP19 = createWorkbenchV2Host({ ...bridgeP18, library: libP19, filesFor: () => filesP19 });
    const immP19A = hostP19.createImmersiveHost!({
      onNavigate: () => {}, onClose: () => {}, onFullscreenChange: () => {},
      onTrash: async () => {}, onProgressUpdated: async () => {},
    });
    const immP19B = hostP19.createImmersiveHost!({
      onNavigate: () => {}, onClose: () => {}, onFullscreenChange: () => {},
      onTrash: async () => {}, onProgressUpdated: async () => {},
    });
    let releaseReadA!: () => void;
    const readGateA = new Promise<void>(r => { releaseReadA = r; });
    let enteredReadA!: () => void;
    const readEnteredA = new Promise<void>(r => { enteredReadA = r; });
    let pauseFirstFallbackRead = true;
    const origReadP19 = filesP19.read.bind(filesP19);
    filesP19.read = async p => {
      const res = await origReadP19(p);
      if (pauseFirstFallbackRead && p.includes('pending-card-')) {
        pauseFirstFallbackRead = false;
        enteredReadA();
        await readGateA;
      }
      return res;
    };
    const loadAPromise = immP19A.loadDistillState!(itemP19);
    await readEnteredA;
    // Commit newer Draft B and let Reader B load & cache it while Reader A is paused
    const idP19B = await stP19.claimAttempt(keyP19, 'card');
    await stP19.saveCardDraft(keyP19, idP19B, sampleCard('Fresh Draft B'));
    await immP19B.loadDistillState!(itemP19);
    expect(immP19B.getCachedReadingCard!(itemP19)?.frontmatter.title).toBe('Fresh Draft B');
    // Resuming Reader A MUST NOT regress the shared cache back to Older Draft A!
    releaseReadA();
    await loadAPromise;
    expect(immP19B.getCachedReadingCard!(itemP19)?.frontmatter.title).toBe('Fresh Draft B');
    filesP19.read = origReadP19;

    // P1-10: Clearing a recovered Wiki plan during a state-write outage MUST NOT revive old plan A or leave a started lock
    const filesP110 = new CasFiles();
    const stP110 = new DistillStore(filesP110, 'Guanlan');
    const p110A = await stP110.claimAttempt('p110-key', 'wiki');
    await stP110.saveWikiPlan('p110-key', p110A, {
      attemptId: p110A,
      plan: { action: 'create', topicName: 'Old Plan A', scope: 'SA', mergedMarkdown: 'MA', cardNotePath: 'Readings/C.md', changeSummary: 'A', updatedAt: '2026-12-06T01:00:00.000Z' },
      expectedIndex: null, expectedPage: null, wikiDir: 'Wiki',
    });
    const p110B = await stP110.claimAttempt('p110-key', 'wiki');
    const p110PlanB: CachedWikiFusionPlan = {
      attemptId: p110B,
      plan: { action: 'create', topicName: 'Recovered Plan B', scope: 'SB', mergedMarkdown: 'MB', cardNotePath: 'Readings/C.md', changeSummary: 'B', updatedAt: '2026-12-06T02:00:00.000Z' },
      expectedIndex: null, expectedPage: null, wikiDir: 'Wiki',
    };
    filesP110.beforeWrite = p => { if (p.endsWith('distill-v2/state.json')) throw new Error('state write outage'); };
    await stP110.saveWikiPlan('p110-key', p110B, p110PlanB);
    // State write is STILL failing when clearWikiPlan runs after apply returned saved!
    await new DistillStore(filesP110, 'Guanlan').clearWikiPlan('p110-key', { attemptId: p110B, updatedAt: p110PlanB.plan.updatedAt, topicName: p110PlanB.plan.topicName });
    // Even while state.json is still unwritable, reopening MUST NOT expose Old Plan A or a started lock
    const reopenedOutageP110 = await new DistillStore(filesP110, 'Guanlan').loadItem('p110-key');
    expect(reopenedOutageP110.wikiPlan).toBeNull();
    expect(reopenedOutageP110.wikiAttempt).toBeNull();
    // Once state.json recovers, loadItem flushes the tombstone cleanly
    filesP110.beforeWrite = undefined;
    const reopenedRecoveredP110 = await new DistillStore(filesP110, 'Guanlan').loadItem('p110-key');
    expect(reopenedRecoveredP110.wikiPlan).toBeNull();
    expect(reopenedRecoveredP110.wikiAttempt).toBeNull();
    // A subsequent fresh claim succeeds without lock errors
    await expect(new DistillStore(filesP110, 'Guanlan').claimAttempt('p110-key', 'wiki')).resolves.toBeTruthy();

    // P1-11: Delayed updateWikiPlan after another drawer already cleared the plan MUST NOT resurrect it
    const filesP111 = new CasFiles();
    const stP111 = new DistillStore(filesP111, 'Guanlan');
    const p111Id = await stP111.claimAttempt('p111-key', 'wiki');
    const p111Plan: CachedWikiFusionPlan = {
      attemptId: p111Id,
      plan: { action: 'create', topicName: 'Applied Topic', scope: 'S', mergedMarkdown: 'M', cardNotePath: 'Readings/C.md', changeSummary: 'C', updatedAt: '2026-12-06T03:00:00.000Z' },
      expectedIndex: null, expectedPage: null, wikiDir: 'Wiki',
    };
    await stP111.saveWikiPlan('p111-key', p111Id, p111Plan);
    // Second drawer rebases, applies, and clears the plan
    await new DistillStore(filesP111, 'Guanlan').clearWikiPlan('p111-key', { attemptId: p111Id, updatedAt: p111Plan.plan.updatedAt, topicName: p111Plan.plan.topicName });
    // First drawer resumes its delayed conflict progress update -> returns false and does NOT recreate the plan!
    await expect(stP111.updateWikiPlan('p111-key', { ...p111Plan, pageApplied: true })).resolves.toBe(false);
    const afterDelayedP111 = await new DistillStore(filesP111, 'Guanlan').loadItem('p111-key');
    expect(afterDelayedP111.wikiPlan).toBeNull();
    expect(afterDelayedP111.wikiAttempt).toBeNull();

    // Round 13 P1-4 & P1-5:
    // P1-4 (A): During a state-read outage after saving stale draft A, the next loadDistillState hydration STILL preserves newer cached draft B
    filesP18.read = async p => {
      if (p.endsWith('distill-v2/state.json')) throw new Error('still unreadable');
      return origReadP18(p);
    };
    const nextHydrationP14 = await immP18.loadDistillState!(itemP18);
    expect(nextHydrationP14.cardDraft?.frontmatter.title).toBe('Newer Committed B');
    expect(immP18.getCachedReadingCard!(itemP18)?.frontmatter.title).toBe('Newer Committed B');
    filesP18.read = origReadP18;

    // P1-4 (B): A delayed loadDistillState returning older draft A while shared cache holds newer draft B MUST display newer draft B in the open drawer
    const filesP14B = new CasFiles();
    const libP14B = new ReadingLibrary(filesP14B, 'Guanlan');
    const itemP14B = makeItem();
    const keyP14B = `${itemP14B.id}:${itemP14B.version}`;
    const stP14B = new DistillStore(filesP14B, 'Guanlan');
    const idP14BA = await stP14B.claimAttempt(keyP14B, 'card');
    await stP14B.saveCardDraft(keyP14B, idP14BA, sampleCard('Older Drawer Draft A'));
    const hostP14B = createWorkbenchV2Host({ ...bridgeP18, library: libP14B, filesFor: () => filesP14B });
    const immP14BA = hostP14B.createImmersiveHost!({
      onNavigate: () => {}, onClose: () => {}, onFullscreenChange: () => {},
      onTrash: async () => {}, onProgressUpdated: async () => {},
    });
    const immP14BB = hostP14B.createImmersiveHost!({
      onNavigate: () => {}, onClose: () => {}, onFullscreenChange: () => {},
      onTrash: async () => {}, onProgressUpdated: async () => {},
    });
    let releaseP14BRead!: () => void;
    const p14BReadGate = new Promise<void>(r => { releaseP14BRead = r; });
    let enteredP14BRead!: () => void;
    const p14BReadEntered = new Promise<void>(r => { enteredP14BRead = r; });
    let pauseP14B = true;
    const origReadP14B = filesP14B.read.bind(filesP14B);
    filesP14B.read = async p => {
      const res = await origReadP14B(p);
      if (pauseP14B && p.includes('pending-card-')) {
        pauseP14B = false;
        enteredP14BRead();
        await p14BReadGate;
      }
      return res;
    };
    const delayedResPromise = immP14BA.loadDistillState!(itemP14B);
    await p14BReadEntered;
    const idP14BB = await stP14B.claimAttempt(keyP14B, 'card');
    await stP14B.saveCardDraft(keyP14B, idP14BB, sampleCard('Newer Drawer Draft B'));
    await immP14BB.loadDistillState!(itemP14B);
    releaseP14BRead();
    const delayedRes = await delayedResPromise;
    expect(delayedRes.cardDraft?.frontmatter.title).toBe('Newer Drawer Draft B');
    filesP14B.read = origReadP14B;

    // P1-5 (A): Clearing a committed Wiki plan during a state-read outage writes a durable tombstone so reopen returns wikiPlan: null
    const filesP15A = new CasFiles();
    const stP15A = new DistillStore(filesP15A, 'Guanlan');
    const idP15A = await stP15A.claimAttempt('p15a-key', 'wiki');
    const planP15A: CachedWikiFusionPlan = {
      attemptId: idP15A,
      plan: { action: 'create', topicName: 'Applied During Read Outage', scope: 'S', mergedMarkdown: 'M', cardNotePath: 'Readings/C.md', changeSummary: 'C', updatedAt: '2026-12-06T04:00:00.000Z' },
      expectedIndex: null, expectedPage: null, wikiDir: 'Wiki',
    };
    await stP15A.saveWikiPlan('p15a-key', idP15A, planP15A);
    const origReadP15A = filesP15A.read.bind(filesP15A);
    filesP15A.read = async p => {
      if (p.endsWith('distill-v2/state.json')) throw new Error('EACCES: state.json unreadable');
      return origReadP15A(p);
    };
    await new DistillStore(filesP15A, 'Guanlan').clearWikiPlan('p15a-key', {
      attemptId: idP15A,
      updatedAt: planP15A.plan.updatedAt,
      topicName: planP15A.plan.topicName,
    });
    filesP15A.read = origReadP15A;
    const reopenedP15A = await new DistillStore(filesP15A, 'Guanlan').loadItem('p15a-key');
    expect(reopenedP15A.wikiPlan).toBeNull();
    expect(reopenedP15A.wikiAttempt).toBeNull();

    // P1-5 (B): Delayed partial updateWikiPlan during write outage MUST NOT replace an applied: true tombstone staged concurrently
    const filesP15B = new CasFiles();
    const stP15B1 = new DistillStore(filesP15B, 'Guanlan');
    const stP15B2 = new DistillStore(filesP15B, 'Guanlan');
    const idP15B = await stP15B1.claimAttempt('p15b-key', 'wiki');
    const planP15B: CachedWikiFusionPlan = {
      attemptId: idP15B,
      plan: { action: 'create', topicName: 'Tombstone Protected', scope: 'S', mergedMarkdown: 'M', cardNotePath: 'Readings/C.md', changeSummary: 'C', updatedAt: '2026-12-06T05:00:00.000Z' },
      expectedIndex: null, expectedPage: null, wikiDir: 'Wiki',
    };
    await stP15B1.saveWikiPlan('p15b-key', idP15B, planP15B);
    let releaseP15BUpd!: () => void;
    const p15BUpdGate = new Promise<void>(r => { releaseP15BUpd = r; });
    let enteredP15BUpd!: () => void;
    const p15BUpdEntered = new Promise<void>(r => { enteredP15BUpd = r; });
    const origWriteP15B = filesP15B.write.bind(filesP15B);
    let armedP15B = true;
    filesP15B.write = async (p, content, expected) => {
      if (p.endsWith('distill-v2/state.json')) {
        if (armedP15B) {
          armedP15B = false;
          enteredP15BUpd();
          await p15BUpdGate;
        }
        throw new Error('state write outage');
      }
      return origWriteP15B(p, content, expected);
    };
    const delayedUpdPromise = stP15B1.updateWikiPlan('p15b-key', { ...planP15B, pageApplied: true });
    await p15BUpdEntered;
    // Concurrently, drawer 2 finishes apply and writes the applied tombstone during the same state write outage
    await stP15B2.clearWikiPlan('p15b-key', { attemptId: idP15B, updatedAt: planP15B.plan.updatedAt, topicName: planP15B.plan.topicName });
    releaseP15BUpd();
    await expect(delayedUpdPromise).resolves.toBe(false);
    filesP15B.write = origWriteP15B;
    const reopenedP15B = await new DistillStore(filesP15B, 'Guanlan').loadItem('p15b-key');
    expect(reopenedP15B.wikiPlan).toBeNull();
    expect(reopenedP15B.wikiAttempt).toBeNull();

    // Round 14 P0-3, P1-1, P1-2, P1-3:
    // P0-3: Delayed clearWikiPlan of old plan A during dual write outage MUST NOT overwrite newer memory-only plan B
    const filesR14P03 = new CasFiles();
    const stR14P03 = new DistillStore(filesR14P03, 'Guanlan');
    const idR14A = await stR14P03.claimAttempt('r14-p03', 'wiki');
    const planR14A: CachedWikiFusionPlan = {
      attemptId: idR14A,
      plan: { action: 'create', topicName: 'Old Plan A', scope: 'SA', mergedMarkdown: 'MA', cardNotePath: 'Readings/C.md', changeSummary: 'A', updatedAt: '2026-12-06T06:00:00.000Z' },
      expectedIndex: null, expectedPage: null, wikiDir: 'Wiki',
    };
    await stR14P03.saveWikiPlan('r14-p03', idR14A, planR14A);
    // Claim newer attempt B in state.json BEFORE injecting the dual write outage
    const idR14B = await stR14P03.claimAttempt('r14-p03', 'wiki');
    let releaseClearA!: () => void;
    const clearAGate = new Promise<void>(r => { releaseClearA = r; });
    let enteredClearA!: () => void;
    const clearAEntered = new Promise<void>(r => { enteredClearA = r; });
    const origWriteP03 = filesR14P03.write.bind(filesR14P03);
    let armedP03 = true;
    filesR14P03.write = async (p, content, expected) => {
      if (armedP03 && p.endsWith('distill-v2/state.json')) {
        armedP03 = false;
        enteredClearA();
        await clearAGate;
        throw new Error('primary write outage');
      }
      if (p.endsWith('distill-v2/state.json') || p.includes('pending-wiki-')) {
        throw new Error('dual write outage');
      }
      return origWriteP03(p, content, expected);
    };
    const delayedClearA = stR14P03.clearWikiPlan('r14-p03', { attemptId: idR14A, updatedAt: planR14A.plan.updatedAt, topicName: planR14A.plan.topicName });
    await clearAEntered;
    // Meanwhile, newer plan B fails both writes and lives ONLY in stR14P03 memory
    const planR14B: CachedWikiFusionPlan = {
      attemptId: idR14B,
      plan: { action: 'create', topicName: 'Memory Plan B', scope: 'SB', mergedMarkdown: 'MB', cardNotePath: 'Readings/C.md', changeSummary: 'B', updatedAt: '2026-12-06T07:00:00.000Z' },
      expectedIndex: null, expectedPage: null, wikiDir: 'Wiki',
    };
    await expect(stR14P03.saveWikiPlan('r14-p03', idR14B, planR14B)).rejects.toThrow();
    expect((await stR14P03.loadItem('r14-p03')).wikiPlan?.plan.topicName).toBe('Memory Plan B');
    // Resume delayed clear of A -> rejects (P1-3 dual write failure) AND MUST NOT discard Memory Plan B!
    releaseClearA();
    await expect(delayedClearA).rejects.toThrow();
    filesR14P03.write = origWriteP03;
    expect((await stR14P03.loadItem('r14-p03')).wikiPlan?.plan.topicName).toBe('Memory Plan B');

    // P1-1: Delayed saveReadingCard of A finishing after B was cached MUST NOT overwrite shared cache with A
    const filesR14P11 = new CasFiles();
    const vaultR14P11 = new CasFiles();
    const libR14P11 = new ReadingLibrary(filesR14P11, 'Guanlan');
    const itemR14P11 = makeItem();
    const keyR14P11 = `${itemR14P11.id}:${itemR14P11.version}`;
    const stR14P11 = new DistillStore(filesR14P11, 'Guanlan');
    const draftR14A = sampleCard('Older Draft A');
    const draftR14B = sampleCard('Newer Draft B');
    const idCardA = await stR14P11.claimAttempt(keyR14P11, 'card');
    await stR14P11.saveCardDraft(keyR14P11, idCardA, draftR14A);
    const hostR14P11 = createWorkbenchV2Host({ ...bridgeP18, library: libR14P11, filesFor: () => filesR14P11, vaultNoteStoreFor: () => vaultR14P11 });
    const immR14P11 = hostR14P11.createImmersiveHost!({
      onNavigate: () => {}, onClose: () => {}, onFullscreenChange: () => {},
      onTrash: async () => {}, onProgressUpdated: async () => {},
    });
    await immR14P11.loadDistillState!(itemR14P11);
    let releaseSaveA!: () => void;
    const saveAGate = new Promise<void>(r => { releaseSaveA = r; });
    let enteredSaveA!: () => void;
    const saveAEntered = new Promise<void>(r => { enteredSaveA = r; });
    const origVaultWriteP11 = vaultR14P11.write.bind(vaultR14P11);
    let pauseVaultOnce = true;
    vaultR14P11.write = async (p, content, expected) => {
      if (pauseVaultOnce) {
        pauseVaultOnce = false;
        enteredSaveA();
        await saveAGate;
      }
      return origVaultWriteP11(p, content, expected);
    };
    const saveAPromise = immR14P11.saveReadingCard!(itemR14P11, draftR14A);
    await saveAEntered;
    // While A's save is paused, draft B is committed & hydrated into the shared cache
    const idCardB = await stR14P11.claimAttempt(keyR14P11, 'card');
    await stR14P11.saveCardDraft(keyR14P11, idCardB, draftR14B);
    await immR14P11.loadDistillState!(itemR14P11);
    expect(immR14P11.getCachedReadingCard!(itemR14P11)?.frontmatter.title).toBe('Newer Draft B');
    releaseSaveA();
    await saveAPromise;
    expect(immR14P11.getCachedReadingCard!(itemR14P11)?.frontmatter.title).toBe('Newer Draft B');

    // P1-2: Delayed loadDistillState finishing after applyWikiFusion cleared the cache MUST return wikiPlan: null
    const filesR14P12 = new CasFiles();
    const libR14P12 = new ReadingLibrary(filesR14P12, 'Guanlan');
    const itemR14P12 = makeItem();
    const keyR14P12 = `${itemR14P12.id}:${itemR14P12.version}`;
    const stR14P12 = new DistillStore(filesR14P12, 'Guanlan');
    const idWiki12 = await stR14P12.claimAttempt(keyR14P12, 'wiki');
    const plan12: CachedWikiFusionPlan = {
      attemptId: idWiki12,
      plan: { action: 'create', topicName: 'Applied Topic 12', scope: 'S', mergedMarkdown: 'M [[Guanlan/Readings/Card|Card]]', cardNotePath: 'Guanlan/Readings/Card.md', changeSummary: 'C', updatedAt: '2026-12-06T08:00:00.000Z' },
      expectedIndex: null, expectedPage: null, wikiDir: 'Guanlan/Wiki',
    };
    await stR14P12.saveWikiPlan(keyR14P12, idWiki12, plan12);
    const vaultR14P12 = new CasFiles();
    vaultR14P12.files.set('Guanlan/Readings/Card.md', renderVaultNote('guanlan-reading-card-v2', { material_id: itemR14P12.id, body_version: itemR14P12.version }, 'Card body'));
    const hostR14P12 = createWorkbenchV2Host({ ...bridgeP18, library: libR14P12, filesFor: () => filesR14P12, vaultNoteStoreFor: () => vaultR14P12 });
    const immR14P12 = hostR14P12.createImmersiveHost!({
      onNavigate: () => {}, onClose: () => {}, onFullscreenChange: () => {},
      onTrash: async () => {}, onProgressUpdated: async () => {},
    });
    let releaseHydrate12!: () => void;
    const hydrate12Gate = new Promise<void>(r => { releaseHydrate12 = r; });
    let enteredHydrate12!: () => void;
    const hydrate12Entered = new Promise<void>(r => { enteredHydrate12 = r; });
    const origReadP12 = filesR14P12.read.bind(filesR14P12);
    let armedP12 = true;
    filesR14P12.read = async p => {
      const res = await origReadP12(p);
      if (armedP12 && p.includes('pending-wiki-')) {
        armedP12 = false;
        enteredHydrate12();
        await hydrate12Gate;
      }
      return res;
    };
    const delayedHydrate12 = immR14P12.loadDistillState!(itemR14P12);
    await hydrate12Entered;
    filesR14P12.read = origReadP12;
    const applyRes12 = await immR14P12.applyWikiFusion!(itemR14P12, plan12);
    expect(applyRes12.status).toBe('saved');
    releaseHydrate12();
    const res12 = await delayedHydrate12;
    expect(res12.wikiPlan).toBeNull();
    expect(immR14P12.getCachedWikiPlan!(itemR14P12)).toBeNull();

    // P1-3: Delayed primary updateWikiPlan racing with a fallback tombstone returns false and leaves state clean
    const filesR14P13 = new CasFiles();
    const stR14P13A = new DistillStore(filesR14P13, 'Guanlan');
    const stR14P13B = new DistillStore(filesR14P13, 'Guanlan');
    const idP13 = await stR14P13A.claimAttempt('r14-p13', 'wiki');
    const planP13: CachedWikiFusionPlan = {
      attemptId: idP13,
      plan: { action: 'create', topicName: 'Primary Race Topic', scope: 'S', mergedMarkdown: 'M', cardNotePath: 'Readings/C.md', changeSummary: 'C', updatedAt: '2026-12-06T09:00:00.000Z' },
      expectedIndex: null, expectedPage: null, wikiDir: 'Wiki',
    };
    await stR14P13A.saveWikiPlan('r14-p13', idP13, planP13);
    let releaseUpd13!: () => void;
    const upd13Gate = new Promise<void>(r => { releaseUpd13 = r; });
    let enteredUpd13!: () => void;
    const upd13Entered = new Promise<void>(r => { enteredUpd13 = r; });
    const origWriteP13 = filesR14P13.write.bind(filesR14P13);
    let armedP13 = true;
    filesR14P13.write = async (p, content, expected) => {
      if (armedP13 && p.endsWith('distill-v2/state.json')) {
        armedP13 = false;
        enteredUpd13();
        await upd13Gate;
      }
      return origWriteP13(p, content, expected);
    };
    const delayedPrimaryUpd = stR14P13A.updateWikiPlan('r14-p13', { ...planP13, pageApplied: true });
    await upd13Entered;
    // Concurrently, drawer B clears the plan while primary state.json write fails -> persists fallback tombstone
    const origWriteForB = filesR14P13.write;
    filesR14P13.write = async (p, content, expected) => {
      if (p.endsWith('distill-v2/state.json')) throw new Error('primary write outage for B');
      return origWriteP13(p, content, expected);
    };
    await stR14P13B.clearWikiPlan('r14-p13', { attemptId: idP13, updatedAt: planP13.plan.updatedAt, topicName: planP13.plan.topicName });
    filesR14P13.write = origWriteForB;
    releaseUpd13();
    expect(await delayedPrimaryUpd).toBe(false);
    const afterRaceP13 = await new DistillStore(filesR14P13, 'Guanlan').loadItem('r14-p13');
    expect(afterRaceP13.wikiPlan).toBeNull();
  });
});
