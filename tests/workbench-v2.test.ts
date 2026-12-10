import { describe, expect, it, vi } from 'vitest';
import { parseHTML } from 'linkedom';
import { WorkbenchV2, type WorkbenchV2Host, type WorkbenchV2Source, type WorkbenchV2Summary } from '../src/ui/workbench-v2';

function makeSummary(overrides: Partial<WorkbenchV2Summary> = {}): WorkbenchV2Summary {
  return {
    id: 'a'.repeat(64),
    version: 'b'.repeat(64),
    title: 'Zero-Backend Obsidian Reading',
    source: 'Simon Willison',
    url: 'https://simonwillison.net/2026/zero-backend/',
    identity: 'https://simonwillison.net/2026/zero-backend/',
    topic: 'ai-news',
    kind: 'article',
    purpose: 'reading',
    publishedAt: '2026-12-04T06:00:00.000Z',
    capturedAt: '2026-12-04T06:05:00.000Z',
    coverage: 'full',
    gaps: [],
    guide: '',
    guideKind: 'none',
    path: 'pool/阅读材料/sample.md',
    progress: 'unread',
    position: '',
    savedAt: '2026-12-04T06:05:00.000Z',
    bodyLength: 1800,
    excerpt: 'A practical deep dive into pure-plugin local-first feeds.',
    ...overrides,
  };
}

function withDom(run: (root: HTMLElement) => Promise<void>) {
  const { document } = parseHTML('<!doctype html><html><body><div id="root"></div></body></html>');
  const prevDoc = globalThis.document;
  const prevEl = globalThis.HTMLElement;
  (globalThis as unknown as { document: Document }).document = document as unknown as Document;
  (globalThis as unknown as { HTMLElement: unknown }).HTMLElement = (document.defaultView as unknown as { HTMLElement: unknown }).HTMLElement;
  return run(document.getElementById('root') as unknown as HTMLElement).finally(() => {
    (globalThis as unknown as { document: unknown }).document = prevDoc;
    (globalThis as unknown as { HTMLElement: unknown }).HTMLElement = prevEl;
  });
}

describe('WorkbenchV2 & OnboardingView', () => {
  it('shows 3-step onboarding for fresh installs without backend errors, then transitions to 4-view workbench', async () => {
    await withDom(async root => {
      let onboarded = false;
      const summaries: WorkbenchV2Summary[] = [];
      const sources: WorkbenchV2Source[] = [];

      const host: WorkbenchV2Host = {
        needsOnboarding: () => !onboarded,
        onboardingHost: () => ({
          presetPacks: [
            {
              id: 'ai-tech',
              name: { zh: 'AI 与工程精选', en: 'AI & Engineering' },
              description: { zh: '高质量技术博客', en: 'High-signal tech blogs' },
              sources: [{ name: 'Simon Willison', url: 'https://simonwillison.net/atom/everything/', kind: 'rss', category: 'AI' }],
            },
          ],
          applySelectedPacks: async () => {
            sources.push({
              id: 'src-1',
              name: 'Simon Willison',
              url: 'https://simonwillison.net/atom/everything/',
              kind: 'rss',
              category: 'AI',
              enabled: true,
            });
            return 1;
          },
          importOpmlFile: async () => 0,
          runInitialSync: async onProgress => {
            summaries.push(makeSummary());
            onProgress({ done: 1, total: 1, sourceName: 'Simon Willison', imported: 1, status: 'ok' });
            return { totalSources: 1, totalImported: 1, errors: 0 };
          },
          saveOptionalAiConfig: async () => {},
          finishOnboarding: async () => { onboarded = true; },
        }),
        poolDisplayPath: () => '.obsidian/plugins/source-workbench/pool',
        guideConfigured: false,
        companionEnabled: false,
        listSummaries: async () => summaries,
        listTrashSummaries: async () => [],
        readBody: async () => '# Full Markdown Body\n\nLazy loaded on demand.',
        updateProgress: async () => {},
        updateManyProgress: async () => 0,
        trashItems: async () => 0,
        restoreItems: async () => 0,
        clipUrl: async url => ({ item: makeSummary({ title: 'Clipped Article', url }), degraded: false }),
        importLocalFile: async () => null,
        openOriginal: vi.fn(),
        renderMarkdown: async (md, container) => { container.textContent = md; },
        listDirectSources: () => sources,
        presetPacks: () => [],
        addDirectSource: async input => ({
          id: 'src-2',
          name: input.name || 'New Feed',
          url: input.url,
          kind: 'rss',
          category: 'General',
          enabled: true,
        }),
        toggleDirectSource: async () => {},
        removeDirectSource: async () => {},
        syncDirectSource: async () => ({ imported: 0, status: 'ok' }),
        syncAllDirectSources: async () => ({ totalImported: 0, errors: 0, totalSources: sources.length }),
        importOpml: async () => 0,
        exportOpml: async () => 'guanlan-feeds.opml',
        applyPresetPack: async () => 0,
        openSettings: vi.fn(),
      };

      const view = new WorkbenchV2(root, host);
      await new Promise(r => setTimeout(r, 10));

      // Step 1 onboarding visible, zero "后台无法连接" error
      expect(root.textContent).toContain('30 秒');
      expect(root.textContent).not.toContain('后台无法连接');

      // Click Next to run initial fetch
      const nextBtn = [...root.querySelectorAll('button')].find(b => b.textContent?.includes('下一步'))!;
      nextBtn.click();
      await new Promise(r => setTimeout(r, 20));
      expect(root.textContent).toContain('Simon Willison');
      expect(root.textContent).toContain('+1 篇');

      // Enter 4-view workbench
      const enterBtn = [...root.querySelectorAll('button')].find(b => b.textContent?.includes('立即开始阅读'))!;
      enterBtn.click();
      await new Promise(r => setTimeout(r, 20));

      // Verify unified topbar: zero duplicate top-left brand label, 4 main nav tabs + right-side quick actions
      expect(root.querySelector('.gl-topbar .gl-brand-name')).toBeNull();
      const navLabels = [...root.querySelectorAll('.gl-nav-list .gl-nav-label')].map(n => n.textContent);
      expect(navLabels).toEqual(['今日', '发现', '资料库', '订阅']);
      expect(root.querySelectorAll('.gl-topbar-actions .gl-topbar-action').length).toBeGreaterThanOrEqual(3);

      // Click article title to lazy-load body
      const titleBtn = root.querySelector<HTMLButtonElement>('.gl-item-title')!;
      titleBtn.click();
      await new Promise(r => setTimeout(r, 20));
      expect(root.querySelector('.gl-reader-body')?.textContent).toContain('Lazy loaded on demand');

      // Switch to Discover -> friendly AI Key prompt instead of backend error
      const discoverBtn = [...root.querySelectorAll<HTMLButtonElement>('.gl-nav-list button')].find(b => b.textContent?.includes('发现'))!;
      discoverBtn.click();
      await new Promise(r => setTimeout(r, 20));
      expect(root.textContent).toContain('AI API Key');
      expect(root.textContent).not.toContain('后台无法连接');

      view.destroy();
    });
  });

  it('Tidepool v1.0 UI shell: supports runCommand, true fullscreen shell class, and zero inline display styles', async () => {
    await withDom(async root => {
      const summaries = [makeSummary()];
      const syncAll = vi.fn(async () => ({ totalImported: 2, errors: 0, totalSources: 1 }));
      const host: WorkbenchV2Host = {
        needsOnboarding: () => false,
        onboardingHost: () => ({
          presetPacks: [],
          applySelectedPacks: async () => 0,
          importOpmlFile: async () => 0,
          runInitialSync: async () => ({ totalSources: 0, totalImported: 0, errors: 0 }),
          saveOptionalAiConfig: async () => {},
          finishOnboarding: async () => {},
        }),
        poolDisplayPath: () => 'pool',
        guideConfigured: false,
        companionEnabled: false,
        listSummaries: async () => summaries,
        listTrashSummaries: async () => [],
        readBody: async () => 'Hello Tidepool body text.',
        updateProgress: async () => {},
        updateManyProgress: async () => 0,
        trashItems: async () => 0,
        restoreItems: async () => 0,
        clipUrl: async () => { throw new Error('unused'); },
        importLocalFile: async () => null,
        openOriginal: vi.fn(),
        renderMarkdown: async (md, container) => { container.textContent = md; },
        listDirectSources: () => [{
          id: 'src-1',
          name: 'Simon Willison',
          url: 'https://simonwillison.net/atom/everything/',
          kind: 'rss',
          category: 'AI',
          enabled: true,
        }],
        presetPacks: () => [],
        addDirectSource: async () => { throw new Error('unused'); },
        toggleDirectSource: async () => {},
        removeDirectSource: async () => {},
        syncDirectSource: async () => ({ imported: 0, status: 'ok' }),
        syncAllDirectSources: syncAll,
        importOpml: async () => 0,
        exportOpml: async () => '',
        applyPresetPack: async () => 0,
        openSettings: vi.fn(),
      };

      const view = new WorkbenchV2(root, host);
      await new Promise(r => setTimeout(r, 20));

      // Zero inline style attributes on layout slots
      for (const sel of ['.gl-split', '.gl-item-list', '.gl-reader-pane', '.gl-slot-other-tab']) {
        const node = root.querySelector(sel);
        expect(node).not.toBeNull();
        expect(node!.getAttribute('style')).toBeNull();
      }

      // Open article & toggle fullscreen via runCommand
      root.querySelector<HTMLButtonElement>('.gl-item-title')!.click();
      await new Promise(r => setTimeout(r, 20));
      view.runCommand('fullscreen');
      expect(root.querySelector('.gl-shell')?.classList.contains('is-reader-fullscreen')).toBe(true);
      view.runCommand('fullscreen');
      expect(root.querySelector('.gl-shell')?.classList.contains('is-reader-fullscreen')).toBe(false);

      // Switch to Discover via runCommand & run sync command
      await view.runCommand('discover');
      expect(root.querySelector('.gl-slot-other-tab')?.classList.contains('is-hidden')).toBe(false);
      await view.runCommand('sync');
      expect(syncAll).toHaveBeenCalledTimes(1);

      view.destroy();
    });
  });

  it('supports dismissible red error banners, topbar quick actions, and Library multi-dimensional filtering & sorting', async () => {
    await withDom(async root => {
      const now = Date.now();
      const daysAgo = (d: number) => new Date(now - d * 86_400_000).toISOString();
      const summaries: WorkbenchV2Summary[] = [
        makeSummary({
          id: 'a',
          title: 'Zeta Deep Essay',
          source: 'Quanta Magazine',
          url: 'https://quantamagazine.org/zeta',
          savedAt: daysAgo(2),
          publishedAt: daysAgo(2),
          bodyLength: 4200,
        }),
        makeSummary({
          id: 'b',
          title: 'Alpha Short Note',
          source: 'BBC Technology',
          url: 'https://bbc.co.uk/alpha',
          savedAt: daysAgo(45),
          publishedAt: daysAgo(45),
          bodyLength: 600,
        }),
        makeSummary({
          id: 'c',
          title: 'Essence of Linear Algebra',
          source: '3Blue1Brown',
          url: 'https://www.youtube.com/watch?v=fNk_zzaMoSs',
          identity: 'youtube:fNk_zzaMoSs',
          savedAt: daysAgo(5),
          publishedAt: daysAgo(5),
          bodyLength: 1800,
        }),
      ];
      const openHelp = vi.fn();
      const openQuickClip = vi.fn();
      const openSettings = vi.fn();
      const host: WorkbenchV2Host = {
        needsOnboarding: () => false,
        onboardingHost: () => ({
          presetPacks: [],
          applySelectedPacks: async () => 0,
          importOpmlFile: async () => 0,
          runInitialSync: async () => ({ totalSources: 0, totalImported: 0, errors: 0 }),
          saveOptionalAiConfig: async () => {},
          finishOnboarding: async () => {},
        }),
        poolDisplayPath: () => 'pool',
        guideConfigured: false,
        companionEnabled: false,
        syncSummary: '材料同步失败，保留已保存内容 · 直连订阅同步失败：r/askscience',
        nativeActions: {
          setIcon: (el, name) => { el.dataset.icon = name; },
          showMenu: () => {},
          openHelpModal: openHelp,
          openQuickClipModal: openQuickClip,
        },
        listSummaries: async () => summaries,
        listTrashSummaries: async () => [],
        readBody: async () => 'Body',
        updateProgress: async () => {},
        updateManyProgress: async () => 0,
        trashItems: async () => 0,
        restoreItems: async () => 0,
        clipUrl: async () => { throw new Error('unused'); },
        importLocalFile: async () => null,
        openOriginal: vi.fn(),
        renderMarkdown: async (md, container) => { container.textContent = md; },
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
        openSettings,
      };

      const view = new WorkbenchV2(root, host);
      await new Promise(r => setTimeout(r, 20));

      // 1. All 4 topbar action buttons live on the same row as nav tabs and fire their handlers
      const topActions = [...root.querySelectorAll<HTMLButtonElement>('.gl-topbar-actions .gl-topbar-action')];
      expect(topActions.map(b => b.dataset.glAction)).toEqual(['clip', 'sync', 'help', 'settings']);
      topActions[0]!.click();
      expect(openQuickClip).toHaveBeenCalledTimes(1);
      topActions[2]!.click();
      expect(openHelp).toHaveBeenCalledTimes(1);
      topActions[3]!.click();
      expect(openSettings).toHaveBeenCalledTimes(1);

      // 2. Red sync error banner has a close button and stays dismissed until a new error arrives
      const errBanner = root.querySelector('.gl-banner.is-error');
      expect(errBanner?.textContent).toContain('r/askscience');
      const closeBtn = errBanner?.querySelector<HTMLButtonElement>('.gl-banner-close');
      expect(closeBtn).not.toBeNull();
      closeBtn!.click();
      expect(root.querySelector('.gl-banner.is-error')).toBeNull();
      host.syncSummary = '材料同步失败 · 新的同步错误';
      view.render();
      expect(root.querySelector('.gl-banner.is-error')?.textContent).toContain('新的同步错误');

      // 3. Switch to Library & verify source, media type, time window, and sort order
      const libNav = [...root.querySelectorAll<HTMLButtonElement>('.gl-nav-item')].find(b => b.textContent?.includes('资料库'))!;
      libNav.click();
      await new Promise(r => setTimeout(r, 20));

      const titles = () => [...root.querySelectorAll('.gl-item-title')].map(n => n.textContent);
      expect(titles()).toEqual(['Zeta Deep Essay', 'Essence of Linear Algebra', 'Alpha Short Note']);

      const chooseFacet = (facet: string, val: string) => {
        const sel = root.querySelector<HTMLSelectElement>(`select[data-gl-library-facet="${facet}"]`)!;
        const opts = Array.from(sel.children) as HTMLOptionElement[];
        for (const opt of opts) {
          if (opt.selected || opt.hasAttribute('selected')) {
            opt.selected = false;
            opt.removeAttribute('selected');
          }
        }
        const target = opts.find(opt => (opt.getAttribute('value') ?? opt.value ?? '') === val);
        if (target) target.selected = true;
        sel.dispatchEvent(new (root.ownerDocument!.defaultView as unknown as { Event: typeof Event }).Event('change'));
      };

      // Sort by title A-Z
      chooseFacet('sort', 'title_asc');
      expect(titles()).toEqual(['Alpha Short Note', 'Essence of Linear Algebra', 'Zeta Deep Essay']);

      // Filter by video type
      chooseFacet('kind', 'video');
      expect(titles()).toEqual(['Essence of Linear Algebra']);

      // Reset clears all facets & sort
      root.querySelector<HTMLButtonElement>('.gl-facet-reset')!.click();
      expect(titles()).toEqual(['Zeta Deep Essay', 'Essence of Linear Algebra', 'Alpha Short Note']);

      // Filter by last 7 days + source
      chooseFacet('time', '7d');
      expect(titles()).toEqual(['Zeta Deep Essay', 'Essence of Linear Algebra']);

      chooseFacet('source', 'Quanta Magazine');
      expect(titles()).toEqual(['Zeta Deep Essay']);

      // Verify alternate sort orders (saved_asc, length_desc, source_asc) & data-gl-focus attributes
      root.querySelector<HTMLButtonElement>('.gl-facet-reset')!.click();
      expect(root.querySelector<HTMLSelectElement>('select[data-gl-library-facet="sort"]')?.dataset.glFocus).toBe('library-sort');
      chooseFacet('sort', 'saved_asc');
      expect(titles()).toEqual(['Alpha Short Note', 'Essence of Linear Algebra', 'Zeta Deep Essay']);
      chooseFacet('sort', 'length_desc');
      expect(titles()).toEqual(['Zeta Deep Essay', 'Essence of Linear Algebra', 'Alpha Short Note']);
      chooseFacet('sort', 'source_asc');
      expect(titles()).toEqual(['Essence of Linear Algebra', 'Alpha Short Note', 'Zeta Deep Essay']);
      root.querySelector<HTMLButtonElement>('.gl-facet-reset')!.click();

      // Regression (Codex R2 Blocker 2): filtering out a selected article clears it from batch selection before Move to Trash
      const trashSpy = vi.fn(async (ids: string[]) => ids.length);
      host.trashItems = trashSpy;
      const selectToggle = [...root.querySelectorAll<HTMLButtonElement>('button')].find(b => b.textContent?.includes('批量整理'))!;
      selectToggle.click();
      const firstCheckbox = root.querySelector<HTMLInputElement>('.gl-item-card input[type="checkbox"]')!;
      firstCheckbox.checked = true;
      firstCheckbox.dispatchEvent(new (root.ownerDocument!.defaultView as unknown as { Event: typeof Event }).Event('change'));
      expect(root.querySelector('.gl-batch-bar')?.textContent).toContain('已选 1 篇');
      chooseFacet('kind', 'video');
      expect(root.querySelector('.gl-batch-bar')).toBeNull();
      expect(trashSpy).not.toHaveBeenCalled();

      // Regression (Codex R2 Blocker 4): Sources success banner stays dismissed after clicking close
      host.syncSummary = '上次同步成功 · 新增 3 篇';
      const sourcesNav = [...root.querySelectorAll<HTMLButtonElement>('.gl-nav-item')].find(b => b.textContent?.includes('订阅'))!;
      sourcesNav.click();
      await new Promise(r => setTimeout(r, 20));
      const successBanner = root.querySelector('.gl-banner:not(.is-error)');
      expect(successBanner?.textContent).toContain('上次同步成功');
      successBanner?.querySelector<HTMLButtonElement>('.gl-banner-close')?.click();
      expect(root.querySelector('.gl-banner:not(.is-error)')).toBeNull();

      // Regression (Codex R2 Blocker 1): '?' shortcut ignores events when a modal is open and prevents duplicate triggers
      const doc = root.ownerDocument!;
      const win = doc.defaultView as unknown as { KeyboardEvent?: typeof KeyboardEvent; Event: typeof Event };
      const fireQuestion = (target: EventTarget) => {
        const evt = new win.Event('keydown', { cancelable: true }) as KeyboardEvent;
        Object.defineProperty(evt, 'key', { value: '?' });
        Object.defineProperty(evt, 'target', { value: target });
        doc.defaultView?.dispatchEvent(evt);
      };
      const callsBefore = openHelp.mock.calls.length;
      const modalOverlay = doc.createElement('div');
      modalOverlay.className = 'modal-container';
      const modalBtn = doc.createElement('button');
      modalOverlay.append(modalBtn);
      doc.body.append(modalOverlay);
      fireQuestion(modalBtn);
      expect(openHelp.mock.calls.length).toBe(callsBefore);
      modalOverlay.remove();
      fireQuestion(root);
      expect(openHelp.mock.calls.length).toBe(callsBefore + 1);

      view.destroy();
    });
  });
});
