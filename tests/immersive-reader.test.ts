import { describe, expect, it, vi } from 'vitest';
import { parseHTML } from 'linkedom';
import {
  ImmersiveReader,
  type AnnotationView,
  type ImmersiveReaderHost,
  type ImmersiveReaderItem,
} from '../src/ui/immersive-reader';

function makeItem(overrides: Partial<ImmersiveReaderItem> = {}): ImmersiveReaderItem {
  return {
    id: 'a'.repeat(64),
    version: 'b'.repeat(64),
    title: 'Deep Focus Reading',
    source: 'Quanta Magazine',
    url: 'https://www.quantamagazine.org/deep-focus/',
    path: 'pool/阅读材料/sample.md',
    publishedAt: '2026-12-04T06:00:00.000Z',
    savedAt: '2026-12-04T06:05:00.000Z',
    progress: 'unread',
    position: '',
    bodyLength: 320,
    coverage: 'full',
    gaps: [],
    ...overrides,
  };
}

function withDom(run: (root: HTMLElement, win: Window) => Promise<void>) {
  const { document } = parseHTML('<!doctype html><html><body><div id="root"></div></body></html>');
  const prevDoc = globalThis.document;
  const prevEl = globalThis.HTMLElement;
  const win = document.defaultView as unknown as Window;
  (globalThis as unknown as { document: Document }).document = document as unknown as Document;
  (globalThis as unknown as { HTMLElement: unknown }).HTMLElement = (win as unknown as { HTMLElement: unknown }).HTMLElement;
  return run(document.getElementById('root') as unknown as HTMLElement, win).finally(() => {
    (globalThis as unknown as { document: unknown }).document = prevDoc;
    (globalThis as unknown as { HTMLElement: unknown }).HTMLElement = prevEl;
  });
}

describe('ImmersiveReader (Phase 2)', () => {
  it('renders W3C highlights, preserves detached notes, supports focus toggle and AI companion', async () => {
    await withDom(async (root) => {
      const savedAnnotations: AnnotationView[] = [
        {
          id: 'ann-1',
          materialId: 'a'.repeat(64),
          bodyVersion: 'b'.repeat(64),
          color: 'insight',
          anchor: { exact: 'local-first reading', prefix: 'A practical ', suffix: ' experience.', offset: 12 },
          note: 'Core architecture principle',
          createdAt: '2026-12-04T07:00:00.000Z',
          updatedAt: '2026-12-04T07:00:00.000Z',
        },
        {
          id: 'ann-orphan',
          materialId: 'a'.repeat(64),
          bodyVersion: 'old-version',
          color: 'question',
          anchor: { exact: 'removed sentence', prefix: '', suffix: '', offset: 0 },
          note: 'Still kept safely',
          createdAt: '2026-12-03T07:00:00.000Z',
          updatedAt: '2026-12-03T07:00:00.000Z',
        },
      ];

      const onFullscreenChange = vi.fn();
      const askAssistant = vi.fn(async () => ({ answer: 'Here are the 3 key takeaways.' }));

      const host: ImmersiveReaderHost = {
        guideConfigured: true,
        extractYoutubeId: () => null,
        formatTimestamp: ms => `00:${String(Math.floor(ms / 1000)).padStart(2, '0')}`,
        groupTranscript: cues => cues.map(c => ({ startMs: c.startMs, endMs: c.endMs, text: c.text, cues: [c] })),
        buildAnchor: (plain, start, end) => ({ exact: plain.slice(start, end), prefix: plain.slice(Math.max(0, start - 32), start), suffix: plain.slice(end, end + 32), offset: start }),
        resolveAnnotations: (plain, list) =>
          list.map(annotation => {
            const idx = plain.indexOf(annotation.anchor.exact);
            return idx >= 0
              ? { annotation, status: 'exact', start: idx, end: idx + annotation.anchor.exact.length }
              : { annotation, status: 'orphaned' };
          }),
        listAnnotations: async () => savedAnnotations,
        addAnnotation: async input => ({ ...input, id: 'ann-new', note: input.note ?? '', createdAt: '2026-12-04T08:00:00.000Z', updatedAt: '2026-12-04T08:00:00.000Z' }),
        updateAnnotation: async (_m, id, patch) => ({ ...savedAnnotations[0]!, id, ...patch }),
        removeAnnotation: async () => true,
        readTranscript: async () => null,
        fetchYoutubeTranscriptDirect: async () => ({ ok: false, message: 'no captions' }),
        importSubtitleFile: async () => ({ ok: false }),
        askAssistant,
        copyContextToClipboard: async () => {},
        updateProgress: async () => {},
        openOriginal: vi.fn(),
        trashItem: async () => {},
        openSettings: vi.fn(),
        onNavigate: vi.fn(),
        onClose: vi.fn(),
        onFullscreenChange,
      };

      const reader = new ImmersiveReader(root, makeItem(), 'A practical local-first reading experience.', host);
      await new Promise(r => setTimeout(r, 20));

      // Verify exact highlight mark rendered cleanly in DOM
      const marks = root.querySelectorAll('mark.gl-hl.is-insight');
      expect(marks).toHaveLength(1);
      expect(marks[0]?.textContent).toBe('local-first reading');

      // Open Notes drawer and verify orphaned note is preserved (not silently dropped)
      const notesBtn = [...root.querySelectorAll<HTMLButtonElement>('button')].find(b => b.textContent?.includes('批注'))!;
      notesBtn.click();
      expect(root.textContent).toContain('原文已更新·保留原批注');
      expect(root.textContent).toContain('removed sentence');

      // Toggle Focus fullscreen mode
      reader.toggleFullscreen(true);
      expect(onFullscreenChange).toHaveBeenCalledWith(true);
      expect(root.querySelector('.gl-immersive.is-fullscreen')).not.toBeNull();

      // Open AI Companion and ask a quick question
      const aiBtn = [...root.querySelectorAll<HTMLButtonElement>('button')].find(b => b.textContent?.includes('问 AI'))!;
      aiBtn.click();
      const quickChip = [...root.querySelectorAll<HTMLButtonElement>('.gl-drawer .gl-chip-btn')][0]!;
      quickChip.click();
      await new Promise(r => setTimeout(r, 20));
      expect(askAssistant).toHaveBeenCalledTimes(1);
      expect(root.textContent).toContain('Here are the 3 key takeaways.');

      reader.destroy();
    });
  });

  it('renders YouTube embed with clickable timestamp transcript and 3-tier fallback controls', async () => {
    await withDom(async (root) => {
      const host: ImmersiveReaderHost = {
        guideConfigured: false,
        extractYoutubeId: url => (url?.includes('dQw4w9WgXcQ') ? 'dQw4w9WgXcQ' : null),
        formatTimestamp: ms => {
          const s = Math.floor(ms / 1000);
          return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
        },
        groupTranscript: cues => cues.map(c => ({ startMs: c.startMs, endMs: c.endMs, text: c.text, cues: [c] })),
        buildAnchor: (plain, start, end) => ({ exact: plain.slice(start, end), prefix: '', suffix: '', offset: start }),
        resolveAnnotations: () => [],
        listAnnotations: async () => [],
        addAnnotation: async input => ({ ...input, id: 'ann-1', note: '', createdAt: '', updatedAt: '' }),
        updateAnnotation: async () => { throw new Error('unused'); },
        removeAnnotation: async () => true,
        readTranscript: async () => ({
          videoId: 'dQw4w9WgXcQ',
          language: 'en',
          source: 'direct-innertube',
          isAutoGenerated: false,
          cues: [
            { startMs: 125_000, endMs: 130_000, text: 'Welcome to linear algebra.' },
            { startMs: 200_000, endMs: 210_000, text: 'Basis vectors and span.' },
          ],
        }),
        fetchYoutubeTranscriptDirect: async () => ({ ok: false, message: 'caption unavailable' }),
        fetchYoutubeTranscriptYtDlp: async () => ({ ok: false }),
        importSubtitleFile: async () => ({ ok: false }),
        askAssistant: async () => ({ answer: '' }),
        copyContextToClipboard: async () => {},
        updateProgress: async () => {},
        openOriginal: vi.fn(),
        trashItem: async () => {},
        openSettings: vi.fn(),
        onNavigate: vi.fn(),
        onClose: vi.fn(),
        onFullscreenChange: vi.fn(),
      };

      const ytItem = makeItem({
        title: '3Blue1Brown Essence',
        url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
      });
      const reader = new ImmersiveReader(root, ytItem, '', host);
      await new Promise(r => setTimeout(r, 20));

      // Poster-first default avoids unsolicited YouTube anti-bot walls in Electron; timestamp jumps open browser until inline player is opted in
      expect(root.querySelector('iframe.gl-yt-iframe')).toBeNull();
      expect(root.querySelector('.gl-yt-poster')).not.toBeNull();
      const tsChip = root.querySelector<HTMLButtonElement>('.gl-ts-chip');
      expect(tsChip?.textContent).toBe('02:05');
      tsChip?.click();
      expect(host.openOriginal).toHaveBeenCalledWith('https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=125s');

      // Opt into inline embedded player -> mounts youtube-nocookie iframe with strict-origin-when-cross-origin
      const inlineBtn = [...root.querySelectorAll<HTMLButtonElement>('.gl-yt-poster button')].find(b => b.textContent?.includes('页内播放'))!;
      expect(inlineBtn).toBeTruthy();
      inlineBtn.click();

      const iframe = root.querySelector<HTMLIFrameElement>('iframe.gl-yt-iframe');
      expect(iframe?.getAttribute('src')).toContain('youtube-nocookie.com/embed/dQw4w9WgXcQ');
      expect(iframe?.referrerPolicy).toBe('strict-origin-when-cross-origin');
      tsChip?.click();
      // P0-2: clicking timestamp must NOT recreate or replace the mounted iframe!
      expect(root.querySelector('iframe.gl-yt-iframe')).toBe(iframe);
      expect(root.querySelector('.gl-transcript-row.is-active')).not.toBeNull();
      expect(root.textContent).toContain('本机 yt-dlp');
      expect(root.textContent).toContain('导入 .srt/.vtt');

      // P0-2: bidirectional playback sync accepts verified youtube-nocookie origin & rejects forged origin
      const fakeWindow = { postMessage: vi.fn() };
      Object.defineProperty(iframe, 'contentWindow', { value: fakeWindow, configurable: true });
      const win = root.ownerDocument!.defaultView! as unknown as Window & { Event: typeof Event };
      const forged = new win.Event('message') as MessageEvent;
      Object.defineProperty(forged, 'origin', { value: 'https://evil.example' });
      Object.defineProperty(forged, 'source', { value: fakeWindow });
      Object.defineProperty(forged, 'data', { value: JSON.stringify({ event: 'infoDelivery', info: { currentTime: 200 } }) });
      win.dispatchEvent(forged);
      expect(root.querySelector<HTMLElement>('.gl-transcript-row.is-active')?.dataset.startMs).toBe('125000');

      const valid = new win.Event('message') as MessageEvent;
      Object.defineProperty(valid, 'origin', { value: 'https://www.youtube-nocookie.com' });
      Object.defineProperty(valid, 'source', { value: fakeWindow });
      Object.defineProperty(valid, 'data', { value: JSON.stringify({ event: 'infoDelivery', info: { currentTime: 205 } }) });
      win.dispatchEvent(valid);
      expect(root.querySelector<HTMLElement>('.gl-transcript-row.is-active')?.dataset.startMs).toBe('200000');
      expect(root.querySelector('iframe.gl-yt-iframe')).toBe(iframe);

      // P1-4: seeking before the first cue clears any previously active transcript row
      const beforeFirst = new win.Event('message') as MessageEvent;
      Object.defineProperty(beforeFirst, 'origin', { value: 'https://www.youtube-nocookie.com' });
      Object.defineProperty(beforeFirst, 'source', { value: fakeWindow });
      Object.defineProperty(beforeFirst, 'data', { value: JSON.stringify({ event: 'infoDelivery', info: { currentTime: 10 } }) });
      win.dispatchEvent(beforeFirst);
      expect(root.querySelector('.gl-transcript-row.is-active')).toBeNull();

      // P1-5: failed track switch keeps error status visible alongside loaded transcript
      const directBtn = [...root.querySelectorAll<HTMLButtonElement>('button')].find(b => b.textContent?.includes('获取字幕'))!;
      directBtn.click();
      await new Promise(r => setTimeout(r, 20));
      expect(root.querySelector('.gl-yt-sub-status')?.textContent).toContain('caption unavailable');

      // Regression: hiding inline player clears any queued pre-ready seek so reopening never jumps to a stale timestamp
      const hideBtn = [...root.querySelectorAll<HTMLButtonElement>('.gl-yt-embed-bar button')].find(b => b.textContent?.includes('收起播放器'))!;
      hideBtn.click();
      expect(root.querySelector('iframe.gl-yt-iframe')).toBeNull();
      expect(root.querySelector('.gl-yt-poster')).not.toBeNull();
      const reopenBtn = [...root.querySelectorAll<HTMLButtonElement>('.gl-yt-poster button')].find(b => b.textContent?.includes('页内播放'))!;
      reopenBtn.click();
      // Queue seek 02:05 (125s) BEFORE onReady, then hide player
      tsChip?.click();
      const hideBtn2 = [...root.querySelectorAll<HTMLButtonElement>('.gl-yt-embed-bar button')].find(b => b.textContent?.includes('收起播放器'))!;
      hideBtn2.click();
      // Click 03:20 (200s) while back in poster mode -> opens external browser, does not queue inline seek
      const secondTsChip = [...root.querySelectorAll<HTMLButtonElement>('.gl-ts-chip')][1]!;
      secondTsChip.click();
      expect(host.openOriginal).toHaveBeenCalledWith('https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=200s');
      // Reopen inline player and fire onReady -> MUST NOT replay stale seekTo(125)!
      const reopenBtn2 = [...root.querySelectorAll<HTMLButtonElement>('.gl-yt-poster button')].find(b => b.textContent?.includes('页内播放'))!;
      reopenBtn2.click();
      const reopenedIframe = root.querySelector<HTMLIFrameElement>('iframe.gl-yt-iframe')!;
      const reopenedWin = { postMessage: vi.fn() };
      Object.defineProperty(reopenedIframe, 'contentWindow', { value: reopenedWin, configurable: true });
      const readyEvt = new win.Event('message') as MessageEvent;
      Object.defineProperty(readyEvt, 'origin', { value: 'https://www.youtube-nocookie.com' });
      Object.defineProperty(readyEvt, 'source', { value: reopenedWin });
      Object.defineProperty(readyEvt, 'data', { value: JSON.stringify({ event: 'onReady' }) });
      win.dispatchEvent(readyEvt);
      expect(reopenedWin.postMessage).not.toHaveBeenCalledWith(expect.stringContaining('"seekTo"'), expect.anything());

      reader.destroy();
    });
  });

  it('preserves overlapping highlights, note drafts on CAS failure, pending scroll on destroy, and playback sync', async () => {
    await withDom(async (root, win) => {
      const anns: AnnotationView[] = [
        {
          id: 'hl-1',
          materialId: 'a'.repeat(64),
          bodyVersion: 'b'.repeat(64),
          color: 'key',
          anchor: { exact: 'alpha beta', prefix: '', suffix: ' gamma', offset: 0 },
          note: 'First note',
          createdAt: '2026-12-04T07:00:00.000Z',
          updatedAt: '2026-12-04T07:00:00.000Z',
        },
        {
          id: 'hl-2',
          materialId: 'a'.repeat(64),
          bodyVersion: 'b'.repeat(64),
          color: 'insight',
          anchor: { exact: 'beta gamma', prefix: 'alpha ', suffix: '', offset: 6 },
          note: 'Overlapping note',
          createdAt: '2026-12-04T07:01:00.000Z',
          updatedAt: '2026-12-04T07:01:00.000Z',
        },
      ];
      const updateAnnotation = vi.fn(async () => {
        throw new Error('CAS conflict: file changed');
      });
      const updateProgress = vi.fn(async () => {});

      const host: ImmersiveReaderHost = {
        guideConfigured: true,
        extractYoutubeId: () => null,
        formatTimestamp: ms => `00:${String(Math.floor(ms / 1000)).padStart(2, '0')}`,
        groupTranscript: cues => cues.map(c => ({ startMs: c.startMs, endMs: c.endMs, text: c.text, cues: [c] })),
        buildAnchor: (plain, start, end) => ({ exact: plain.slice(start, end), prefix: '', suffix: '', offset: start }),
        resolveAnnotations: (plain, list) =>
          list.map(annotation => {
            const idx = plain.indexOf(annotation.anchor.exact);
            return idx >= 0
              ? { annotation, status: 'exact', start: idx, end: idx + annotation.anchor.exact.length }
              : { annotation, status: 'orphaned' };
          }),
        listAnnotations: async () => anns,
        addAnnotation: async input => ({ ...input, id: 'new', note: input.note ?? '', createdAt: '', updatedAt: '' }),
        updateAnnotation,
        removeAnnotation: async () => true,
        readTranscript: async () => null,
        fetchYoutubeTranscriptDirect: async () => ({ ok: false }),
        importSubtitleFile: async () => ({ ok: false }),
        askAssistant: async () => ({ answer: 'ok' }),
        copyContextToClipboard: async () => {},
        updateProgress,
        openOriginal: vi.fn(),
        trashItem: async () => {},
        openSettings: vi.fn(),
        onNavigate: vi.fn(),
        onClose: vi.fn(),
        onFullscreenChange: vi.fn(),
      };

      const reader = new ImmersiveReader(root, makeItem(), 'alpha beta gamma', host);
      await new Promise(r => setTimeout(r, 20));

      // P1-1: Overlapping highlights produce 3 atomic segments covering BOTH hl-1 and hl-2
      const marks = [...root.querySelectorAll<HTMLElement>('mark.gl-hl')];
      expect(marks.map(m => m.textContent)).toEqual(['alpha ', 'beta', ' gamma']);
      expect(marks[1]?.dataset.annotationIds).toBe('hl-1,hl-2');
      expect(marks[1]?.classList.contains('is-overlap')).toBe(true);

      // P0-3: Note draft survives re-render & CAS failure with visible error banner
      const notesBtn = [...root.querySelectorAll<HTMLButtonElement>('button')].find(b => b.textContent?.includes('批注'))!;
      notesBtn.click();
      const firstEditor = root.querySelector<HTMLTextAreaElement>('textarea[data-gl-note-id="hl-1"]')!;
      firstEditor.value = 'Unsaved draft text';
      firstEditor.dispatchEvent(new (win as unknown as { Event: typeof Event }).Event('input'));
      // Re-render before saving must keep draft
      reader.render();
      expect(root.querySelector<HTMLTextAreaElement>('textarea[data-gl-note-id="hl-1"]')?.value).toBe('Unsaved draft text');

      // Click Save Note -> CAS fails -> draft STILL preserved + error banner shown
      const saveBtn = [...root.querySelectorAll<HTMLButtonElement>('.gl-note-card button')].find(b => b.textContent?.includes('保存边注'))!;
      saveBtn.click();
      await new Promise(r => setTimeout(r, 20));
      expect(updateAnnotation).toHaveBeenCalledTimes(1);
      expect(root.querySelector('.gl-banner.is-error')?.textContent).toContain('CAS conflict');
      expect(root.querySelector<HTMLTextAreaElement>('textarea[data-gl-note-id="hl-1"]')?.value).toBe('Unsaved draft text');

      // Export session state preserves draft across parent workbench refresh
      const exported = reader.exportSessionState();
      expect(exported.noteDrafts).toContainEqual(['hl-1', 'Unsaved draft text']);

      // P1-3: Flush pending scroll progress on destroy()
      const scrollEl = root.querySelector<HTMLElement>('.gl-immersive-scroll')!;
      Object.defineProperty(scrollEl, 'scrollHeight', { value: 1200, configurable: true });
      Object.defineProperty(scrollEl, 'clientHeight', { value: 200, configurable: true });
      Object.defineProperty(scrollEl, 'scrollTop', { value: 500, configurable: true });
      scrollEl.dispatchEvent(new (win as unknown as { Event: typeof Event }).Event('scroll'));
      reader.destroy();
      expect(updateProgress).toHaveBeenCalledWith(expect.objectContaining({ position: 'scroll:50%' }), 'reading', 'scroll:50%');
    });
  });

  it('binds reader progress and trash writes strictly to the library captured at creation (P0-1)', async () => {
    const { createWorkbenchV2Host } = await import('../src/plugin/v2-host');
    const libA = {
      root: 'pool-a',
      listSummaries: vi.fn(async () => []),
      listTrashSummaries: vi.fn(async () => []),
      readBody: vi.fn(async () => 'Body A'),
      updateProgress: vi.fn(async () => {}),
      updateManyProgress: vi.fn(async () => 0),
      trashItems: vi.fn(async () => 1),
      restoreItems: vi.fn(async () => 0),
    };
    const libB = {
      root: 'pool-b',
      listSummaries: vi.fn(async () => []),
      listTrashSummaries: vi.fn(async () => []),
      readBody: vi.fn(async () => 'Body B'),
      updateProgress: vi.fn(async () => {}),
      updateManyProgress: vi.fn(async () => 0),
      trashItems: vi.fn(async () => 1),
      restoreItems: vi.fn(async () => 0),
    };
    let currentLibrary: unknown = libA;
    const filesA = { read: vi.fn(async () => null), write: vi.fn(async () => {}), readBinary: vi.fn(), writeBinary: vi.fn() };
    const bridge = {
      app: {} as never,
      settings: { directSources: [], onboardingCompleted: true, usePluginPool: true, archiveDirectory: '', initializedDirectories: [], companionEnabled: false, serviceToken: '', guideUrl: '', guideModel: '', guideKey: '' } as never,
      get library() { return currentLibrary as never; },
      configurationIssue: '',
      guideConfigured: false,
      claudianReason: '',
      subscriptionSummary: '',
      libraryDisplayPath: 'pool-a',
      saveSettings: vi.fn(async () => {}),
      applySettings: vi.fn(async () => {}),
      filesFor: vi.fn(() => filesA),
      openOriginal: vi.fn(),
      openFile: vi.fn(async () => {}),
      configure: vi.fn(),
      pickFile: vi.fn(async () => null),
      downloadTextFile: vi.fn(),
      readHistoryHighlights: vi.fn(async () => ({ schema: 1, days: [] }) as never),
      readExploration: vi.fn(async () => []),
      exploreNow: vi.fn(async () => ''),
      collectExploration: vi.fn(async () => ''),
      dismissExploration: vi.fn(async () => {}),
      readProjectReport: vi.fn(async () => undefined),
      generateProject: vi.fn(async () => ''),
      syncCompanion: vi.fn(async () => ''),
      handoffKnowledge: vi.fn(async () => ''),
    };

    const host = createWorkbenchV2Host(bridge);
    const onProgressUpdated = vi.fn(async () => {});
    const onTrash = vi.fn(async () => {});
    const immersiveHost = host.createImmersiveHost!({
      onNavigate: vi.fn(),
      onClose: vi.fn(),
      onFullscreenChange: vi.fn(),
      onProgressUpdated,
      onTrash,
    });

    // Switch active library to libB BEFORE old reader fires progress & trash writes
    currentLibrary = libB;
    const item = makeItem();
    await immersiveHost.updateProgress(item, 'done', 'scroll:80%');
    await immersiveHost.trashItem(item);

    expect(libA.updateProgress).toHaveBeenCalledWith(item.id, item.version, 'done', 'scroll:80%');
    expect(libA.trashItems).toHaveBeenCalledWith([item.id]);
    expect(libB.updateProgress).not.toHaveBeenCalled();
    expect(libB.trashItems).not.toHaveBeenCalled();
    // Stale UI callbacks for the old library must NOT run against the newly active library
    expect(onProgressUpdated).not.toHaveBeenCalled();
    expect(onTrash).not.toHaveBeenCalled();
  });

  it('preserves live YouTube iframe and in-flight AI reply across WorkbenchV2.refresh() and binds loading fallback writes to captured library (P0-1, P0-2, P0-3)', async () => {
    const { WorkbenchV2 } = await import('../src/ui/workbench-v2');
    const { createWorkbenchV2Host } = await import('../src/plugin/v2-host');
    await withDom(async root => {
      const ytSummary = {
        ...makeItem({
          title: 'Live Video Lecture',
          url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
        }),
        identity: 'youtube:dQw4w9WgXcQ',
        topic: 'ai-learning' as const,
        kind: 'webpage' as const,
        capturedAt: '2026-12-04T06:00:00.000Z',
        guide: 'summary',
        guideKind: 'excerpt' as const,
        excerpt: 'summary',
      };

      let resolveBodyA!: (v: string) => void;
      const bodyAPromise = new Promise<string>(r => { resolveBodyA = r; });

      const libA = {
        root: 'pool-a',
        listSummaries: vi.fn(async () => [ytSummary]),
        listTrashSummaries: vi.fn(async () => []),
        readBody: vi.fn(() => bodyAPromise),
        updateProgress: vi.fn(async () => {}),
        updateManyProgress: vi.fn(async () => 0),
        trashItems: vi.fn(async () => 1),
        restoreItems: vi.fn(async () => 0),
      };
      const libB = {
        root: 'pool-b',
        listSummaries: vi.fn(async () => [ytSummary]),
        listTrashSummaries: vi.fn(async () => []),
        readBody: vi.fn(async () => 'Body B'),
        updateProgress: vi.fn(async () => {}),
        updateManyProgress: vi.fn(async () => 0),
        trashItems: vi.fn(async () => 1),
        restoreItems: vi.fn(async () => 0),
      };
      let activeLib: unknown = libA;
      const filesMap = new Map<string, string>();
      const memFiles = {
        read: vi.fn(async (p: string) => filesMap.get(p) ?? null),
        write: vi.fn(async (p: string, c: string) => { filesMap.set(p, c); }),
        readBinary: vi.fn(),
        writeBinary: vi.fn(),
      };
      const bridge = {
        app: {} as never,
        settings: { directSources: [], onboardingCompleted: true, usePluginPool: true, archiveDirectory: '', initializedDirectories: [], companionEnabled: false, serviceToken: '', guideUrl: 'https://api.example.com/v1', guideModel: 'm', guideKey: 'k' } as never,
        get library() { return activeLib as never; },
        configurationIssue: '',
        guideConfigured: true,
        claudianReason: '',
        subscriptionSummary: '',
        get libraryDisplayPath() { return (activeLib as { root: string }).root; },
        saveSettings: vi.fn(async () => {}),
        applySettings: vi.fn(async () => {}),
        filesFor: vi.fn(() => memFiles),
        openOriginal: vi.fn(),
        openFile: vi.fn(async () => {}),
        configure: vi.fn(),
        pickFile: vi.fn(async () => null),
        downloadTextFile: vi.fn(),
        readHistoryHighlights: vi.fn(async () => ({ schema: 1, days: [] }) as never),
        readExploration: vi.fn(async () => []),
        exploreNow: vi.fn(async () => ''),
        collectExploration: vi.fn(async () => ''),
        dismissExploration: vi.fn(async () => {}),
        readProjectReport: vi.fn(async () => undefined),
        generateProject: vi.fn(async () => ''),
        syncCompanion: vi.fn(async () => ''),
        handoffKnowledge: vi.fn(async () => ''),
      };

      const v2Host = createWorkbenchV2Host(bridge);
      const wb = new WorkbenchV2(root, v2Host);
      await new Promise(r => setTimeout(r, 20));

      // Click item while libA body is still loading -> fallback reader pane renders
      const titleBtn = root.querySelector<HTMLButtonElement>('.gl-item-title')!;
      titleBtn.click();
      await new Promise(r => setTimeout(r, 10));
      expect(root.textContent).toContain('正在加载正文');

      // Switch active library to libB BEFORE body resolves, then click Done and Trash on fallback pane!
      activeLib = libB;
      const doneBtn = [...root.querySelectorAll<HTMLButtonElement>('.gl-reader-pane button')].find(b => b.textContent === '已读')!;
      const trashBtn = [...root.querySelectorAll<HTMLButtonElement>('.gl-reader-pane button')].find(b => b.textContent === '删除')!;
      doneBtn.click();
      trashBtn.click();
      await new Promise(r => setTimeout(r, 20));

      // P0-1: Both writes from the loading fallback pane MUST land on libA and NEVER on libB!
      expect(libA.updateProgress).toHaveBeenCalledTimes(1);
      expect(libA.trashItems).toHaveBeenCalledTimes(1);
      expect(libB.updateProgress).not.toHaveBeenCalled();
      expect(libB.trashItems).not.toHaveBeenCalled();

      // Now refresh onto libB, open the video (body loads immediately), opt into inline player, and verify P0-2 iframe preservation across refresh()!
      resolveBodyA('Body A');
      await wb.refresh();
      root.querySelector<HTMLButtonElement>('.gl-item-title')!.click();
      await new Promise(r => setTimeout(r, 30));

      const inlineBtnB = [...root.querySelectorAll<HTMLButtonElement>('.gl-yt-poster button')].find(b => b.textContent?.includes('页内播放'))!;
      inlineBtnB.click();
      const iframeBefore = root.querySelector('iframe.gl-yt-iframe');
      expect(iframeBefore).not.toBeNull();
      // Trigger a background workbench refresh (same as autoSync start/end)
      await wb.refresh();
      const iframeAfter = root.querySelector('iframe.gl-yt-iframe');
      expect(iframeAfter).toBe(iframeBefore);

      wb.destroy();
    });
  });

  it('retries scroll save on destroy after a transient scroll write failure (P1-5)', async () => {
    await withDom(async (root, win) => {
      const updateProgress = vi.fn()
        .mockRejectedValueOnce(new Error('transient disk error'))
        .mockResolvedValueOnce(undefined);
      const host: ImmersiveReaderHost = {
        guideConfigured: false,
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
        updateProgress,
        openOriginal: vi.fn(),
        trashItem: async () => {},
        openSettings: vi.fn(),
        onNavigate: vi.fn(),
        onClose: vi.fn(),
        onFullscreenChange: vi.fn(),
      };

      const reader = new ImmersiveReader(root, makeItem(), 'Long content for scrolling', host);
      await new Promise(r => setTimeout(r, 10));
      const scrollEl = root.querySelector<HTMLElement>('.gl-immersive-scroll')!;
      Object.defineProperty(scrollEl, 'scrollHeight', { value: 1200, configurable: true });
      Object.defineProperty(scrollEl, 'clientHeight', { value: 200, configurable: true });
      Object.defineProperty(scrollEl, 'scrollTop', { value: 400, configurable: true });
      scrollEl.dispatchEvent(new (win as unknown as { Event: typeof Event }).Event('scroll'));
      // Wait for debounce timer -> first write fails -> pendingScrollPct must be restored!
      await new Promise(r => setTimeout(r, 420));
      expect(updateProgress).toHaveBeenCalledTimes(1);
      // Closing reader retries the failed scroll write cleanly
      reader.destroy();
      await new Promise(r => setTimeout(r, 20));
      expect(updateProgress).toHaveBeenCalledTimes(2);
    });
  });

  it('closes Round 3 blockers: old-list click after switch, empty filter keeping iframe, distinct archive namespace, queued source mutations, timestamp exclusion, and non-reverting scroll retry', async () => {
    const { WorkbenchV2 } = await import('../src/ui/workbench-v2');
    const { createWorkbenchV2Host } = await import('../src/plugin/v2-host');
    const { resolveAnnotationAnchors } = await import('../src/core/annotations');
    await withDom(async (root, win) => {
      const ytSummary = {
        ...makeItem({
          title: 'Shared Video Item',
          url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
          progress: 'unread' as const,
        }),
        identity: 'youtube:dQw4w9WgXcQ',
        topic: 'ai-learning' as const,
        kind: 'webpage' as const,
        capturedAt: '2026-12-04T06:00:00.000Z',
        guide: 'summary',
        guideKind: 'excerpt' as const,
        excerpt: 'summary',
      };
      let progressA: 'unread' | 'reading' | 'done' | 'later' = 'unread';
      const libA = {
        root: 'ArchiveNotes',
        listSummaries: vi.fn(async () => [{ ...ytSummary, progress: progressA }]),
        listTrashSummaries: vi.fn(async () => []),
        readBody: vi.fn(async () => 'Body A'),
        updateProgress: vi.fn(async (_id, _v, p) => { progressA = p; }),
        updateManyProgress: vi.fn(async () => 0),
        trashItems: vi.fn(async () => 1),
        restoreItems: vi.fn(async () => 0),
      };
      const libB = {
        root: 'ArchiveNotes',
        listSummaries: vi.fn(async () => [{ ...ytSummary, progress: 'unread' as const }]),
        listTrashSummaries: vi.fn(async () => []),
        readBody: vi.fn(async () => 'Body B'),
        updateProgress: vi.fn(async () => {}),
        updateManyProgress: vi.fn(async () => 0),
        trashItems: vi.fn(async () => 1),
        restoreItems: vi.fn(async () => 0),
      };

      let activeLib: unknown = libA;
      let guideConfigured = false;
      const filesMap = new Map<string, string>();
      const memFiles = {
        read: vi.fn(async (p: string) => filesMap.get(p) ?? null),
        write: vi.fn(async (p: string, c: string) => { filesMap.set(p, c); }),
        readBinary: vi.fn(),
        writeBinary: vi.fn(),
      };
      let settingsState = {
        directSources: [{ id: 'src-1', name: 'Feed 1', url: 'https://a.example/rss', kind: 'rss' as const, category: 'Tech', topic: 'headlines' as const, enabled: true }],
        onboardingCompleted: true,
        usePluginPool: false,
        archiveDirectory: 'D:/A/Corpus',
        initializedDirectories: [],
        companionEnabled: false,
        serviceToken: '',
        guideUrl: 'https://api.example.com/v1',
        guideModel: 'm',
        guideKey: 'k',
      };
      let saveChain = Promise.resolve();
      const bridge = {
        app: {} as never,
        get settings() { return settingsState as never; },
        set settings(v) { settingsState = v as never; },
        get library() { return activeLib as never; },
        configurationIssue: '',
        get guideConfigured() { return guideConfigured; },
        claudianReason: '',
        subscriptionSummary: '',
        // P0-3: BOTH archives report identical display path "Corpus / ArchiveNotes", but distinct libraryKey!
        libraryDisplayPath: 'Corpus / ArchiveNotes',
        libraryKey: (lib: unknown) => (lib === libA ? 'D:/A/Corpus/ArchiveNotes' : 'E:/B/Corpus/ArchiveNotes'),
        saveSettings: vi.fn(async () => {}),
        updateSettings: vi.fn(async (updater: (cur: never) => unknown) => {
          const p = saveChain.then(async () => {
            await new Promise(r => setTimeout(r, 5));
            const next = updater(settingsState as never);
            if (next) settingsState = next as typeof settingsState;
          });
          saveChain = p.catch(() => {});
          await p;
        }) as never,
        applySettings: vi.fn(async () => {}),
        filesFor: vi.fn(() => memFiles),
        openOriginal: vi.fn(),
        openFile: vi.fn(async () => {}),
        configure: vi.fn(),
        pickFile: vi.fn(async () => null),
        downloadTextFile: vi.fn(),
        readHistoryHighlights: vi.fn(async () => ({ schema: 1, days: [] }) as never),
        readExploration: vi.fn(async () => []),
        exploreNow: vi.fn(async () => ''),
        collectExploration: vi.fn(async () => ''),
        dismissExploration: vi.fn(async () => {}),
        readProjectReport: vi.fn(async () => undefined),
        generateProject: vi.fn(async () => ''),
        syncCompanion: vi.fn(async () => ''),
        handoffKnowledge: vi.fn(async () => ''),
      };

      const v2Host = createWorkbenchV2Host(bridge);

      // P0-5: Queued toggleDirectSource(false) followed immediately by addDirectSource preserves enabled:false!
      await Promise.all([
        v2Host.toggleDirectSource('src-1', false),
        v2Host.addDirectSource({ url: 'https://b.example/rss', name: 'Feed 2' }),
      ]);
      expect(settingsState.directSources.find(s => s.id === 'src-1')?.enabled).toBe(false);
      expect(settingsState.directSources.some(s => s.url === 'https://b.example/rss')).toBe(true);

      const wb = new WorkbenchV2(root, v2Host);
      await new Promise(r => setTimeout(r, 25));

      // P0-1: Switch to libB BEFORE B's list refreshes, then click item from still-visible A list & mark Done!
      activeLib = libB;
      root.querySelector<HTMLButtonElement>('.gl-item-title')!.click();
      await new Promise(r => setTimeout(r, 25));
      const doneBtn = [...root.querySelectorAll<HTMLButtonElement>('.gl-reader-topbar button')].find(b => b.textContent?.includes('已读'))!;
      doneBtn.click();
      await new Promise(r => setTimeout(r, 25));
      expect(libA.updateProgress).toHaveBeenCalledTimes(1);
      expect(libB.updateProgress).not.toHaveBeenCalled();

      // Switch back to libA, select "未读" filter, open video, mark reading -> filter becomes empty -> iframe MUST stay alive (P0-2)!
      activeLib = libA;
      progressA = 'unread';
      await wb.refresh();
      const unreadChip = [...root.querySelectorAll<HTMLButtonElement>('.gl-filter-bar .gl-chip-btn')].find(b => b.textContent === '未读')!;
      unreadChip.click();
      root.querySelector<HTMLButtonElement>('.gl-item-title')!.click();
      await new Promise(r => setTimeout(r, 25));
      const inlineBtnEmpty = [...root.querySelectorAll<HTMLButtonElement>('.gl-yt-poster button')].find(b => b.textContent?.includes('页内播放'))!;
      inlineBtnEmpty.click();
      const iframeBeforeEmpty = root.querySelector('iframe.gl-yt-iframe');
      expect(iframeBeforeEmpty).not.toBeNull();
      progressA = 'reading';
      await wb.refresh();
      expect(root.querySelector('iframe.gl-yt-iframe')).toBe(iframeBeforeEmpty);

      // P1-4: Open AI drawer while unconfigured -> configure key + refresh -> chat input appears immediately!
      const aiBtn = [...root.querySelectorAll<HTMLButtonElement>('.gl-reader-topbar button')].find(b => b.textContent?.includes('问 AI'))!;
      aiBtn.click();
      expect(root.querySelector('.gl-chat-form')).toBeNull();
      guideConfigured = true;
      await wb.refresh();
      expect(root.querySelector('.gl-chat-form')).not.toBeNull();

      // P0-3: Type chat input in A, close reader, switch to libB (same display name!) -> B must NOT restore A's chat input!
      const chatInputA = root.querySelector<HTMLInputElement>('.gl-chat-form input')!;
      chatInputA.value = 'Secret question from archive A';
      chatInputA.dispatchEvent(new (win as unknown as { Event: typeof Event }).Event('input'));
      const closeBtn = [...root.querySelectorAll<HTMLButtonElement>('.gl-reader-topbar button')].find(b => b.textContent?.includes('收起'))!;
      closeBtn.click();
      activeLib = libB;
      await wb.refresh();
      root.querySelector<HTMLButtonElement>('.gl-item-title')!.click();
      await new Promise(r => setTimeout(r, 25));
      expect(root.textContent).not.toContain('Secret question from archive A');
      wb.destroy();

      // P1-1: Transcript timestamp chip "00:02" must NOT pollute anchor plain text or cause false reanchor across track switch!
      const trHost: ImmersiveReaderHost = {
        guideConfigured: false,
        extractYoutubeId: () => 'dQw4w9WgXcQ',
        formatTimestamp: () => '00:02',
        groupTranscript: cues => cues.map(c => ({ startMs: c.startMs, endMs: c.endMs, text: c.text, cues: [c] })),
        buildAnchor: (plain, start, end) => ({
          exact: plain.slice(start, end),
          prefix: plain.slice(Math.max(0, start - 32), start),
          suffix: plain.slice(end, end + 32),
          offset: start,
        }),
        resolveAnnotations: (plain, list, version) => resolveAnnotationAnchors(plain, list, version),
        listAnnotations: async () => [{
          id: 'old-tr-ann',
          materialId: 'a'.repeat(64),
          bodyVersion: 'old-transcript-version',
          color: 'key',
          anchor: { exact: 'shared phrase', prefix: 'Alpha context before ', suffix: ' alpha ending.', offset: 21 },
          note: 'From old track',
          createdAt: '2026-12-04T00:00:00.000Z',
          updatedAt: '2026-12-04T00:00:00.000Z',
        }],
        addAnnotation: async input => ({ ...input, id: '1', note: '', createdAt: '', updatedAt: '' }),
        updateAnnotation: async () => { throw new Error('unused'); },
        removeAnnotation: async () => true,
        readTranscript: async () => ({
          videoId: 'dQw4w9WgXcQ',
          language: 'en',
          source: 'manual-upload',
          isAutoGenerated: false,
          fetchedAt: '2026-12-04T09:00:00.000Z',
          cues: [{ startMs: 2_000, endMs: 5_000, text: 'Completely unrelated shared phrase elsewhere.' }],
        }),
        fetchYoutubeTranscriptDirect: async () => ({ ok: false }),
        importSubtitleFile: async () => ({ ok: false }),
        askAssistant: async () => ({ answer: '' }),
        copyContextToClipboard: async () => {},
        updateProgress: async () => {},
        openOriginal: vi.fn(),
        trashItem: async () => {},
        openSettings: vi.fn(),
        onNavigate: vi.fn(),
        onClose: vi.fn(),
        onFullscreenChange: vi.fn(),
      };
      const trRoot = root.ownerDocument!.createElement('div');
      root.append(trRoot);
      const trReader = new ImmersiveReader(trRoot, makeItem({ url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ' }), '', trHost);
      await new Promise(r => setTimeout(r, 25));
      // Timestamp "00:02" is excluded -> unrelated sentence must NOT be highlighted (status is ambiguous, not reanchored)
      expect(trRoot.querySelectorAll('mark.gl-hl')).toHaveLength(0);
      trReader.destroy();

      // P1-2: Failed 20% scroll + succeeded 80% scroll must NOT revert to 20% on destroy()!
      const positions: string[] = [];
      let reject20!: (e: Error) => void;
      const scrollHost: ImmersiveReaderHost = {
        ...trHost,
        extractYoutubeId: () => null,
        listAnnotations: async () => [],
        readTranscript: async () => null,
        updateProgress: vi.fn((_item, _p, pos) => {
          positions.push(pos);
          if (pos === 'scroll:20%') {
            return new Promise<void>((_res, rej) => { reject20 = rej; });
          }
          return Promise.resolve();
        }),
      };
      const scRoot = root.ownerDocument!.createElement('div');
      root.append(scRoot);
      const scReader = new ImmersiveReader(scRoot, makeItem(), 'Scroll test body', scrollHost);
      await new Promise(r => setTimeout(r, 10));
      const scEl = scRoot.querySelector<HTMLElement>('.gl-immersive-scroll')!;
      Object.defineProperty(scEl, 'scrollHeight', { value: 1200, configurable: true });
      Object.defineProperty(scEl, 'clientHeight', { value: 200, configurable: true });
      Object.defineProperty(scEl, 'scrollTop', { value: 200, configurable: true });
      scEl.dispatchEvent(new (win as unknown as { Event: typeof Event }).Event('scroll'));
      await new Promise(r => setTimeout(r, 400));
      // Now scroll to 80% and let it succeed BEFORE the 20% write rejects!
      Object.defineProperty(scEl, 'scrollTop', { value: 800, configurable: true });
      scEl.dispatchEvent(new (win as unknown as { Event: typeof Event }).Event('scroll'));
      await new Promise(r => setTimeout(r, 400));
      reject20(new Error('late 20% failure'));
      await new Promise(r => setTimeout(r, 20));
      scReader.destroy();
      await new Promise(r => setTimeout(r, 20));
      expect(positions).toEqual(['scroll:20%', 'scroll:80%']);

      // Round 4 P0-3 + P1-1 + P1-3 probes:
      // 1) Passive refresh must NOT rebase an active note draft onto Window B's edit; saving still sends original base & rejects!
      let storedNote = 'Initial note';
      let storedUpdatedAt = '2026-12-04T08:00:00.000Z';
      const receivedBases: Array<{ expectedUpdatedAt?: string; expectedNote?: string }> = [];
      const onBackgroundError = vi.fn();
      const conflictHost: ImmersiveReaderHost = {
        ...trHost,
        extractYoutubeId: () => null,
        listAnnotations: async () => [{
          id: 'note-c1',
          materialId: 'a'.repeat(64),
          bodyVersion: 'b'.repeat(64),
          color: 'key',
          anchor: { exact: 'Conflict target', prefix: '', suffix: '', offset: 0 },
          note: storedNote,
          createdAt: '2026-12-04T08:00:00.000Z',
          updatedAt: storedUpdatedAt,
        }],
        updateAnnotation: async (_m, _id, _patch, opts) => {
          receivedBases.push({ expectedUpdatedAt: opts?.expectedUpdatedAt, expectedNote: opts?.expectedNote });
          if (opts?.expectedUpdatedAt !== storedUpdatedAt || opts?.expectedNote !== storedNote) {
            throw new Error('批注已被其他窗口或会话修改');
          }
          storedNote = _patch.note ?? storedNote;
          storedUpdatedAt = '2026-12-04T08:10:00.000Z';
          return {
            id: 'note-c1', materialId: 'a'.repeat(64), bodyVersion: 'b'.repeat(64), color: 'key',
            anchor: { exact: 'Conflict target', prefix: '', suffix: '', offset: 0 },
            note: storedNote, createdAt: '2026-12-04T08:00:00.000Z', updatedAt: storedUpdatedAt,
          };
        },
        updateProgress: vi.fn(async () => { throw new Error('disk full on close'); }),
        onBackgroundError,
      };
      const cRoot = root.ownerDocument!.createElement('div');
      root.append(cRoot);
      const cReader = new ImmersiveReader(cRoot, makeItem(), 'Conflict target text', conflictHost);
      await new Promise(r => setTimeout(r, 20));
      [...cRoot.querySelectorAll<HTMLButtonElement>('.gl-reader-topbar button')].find(b => b.textContent?.includes('批注'))!.click();
      const ed = cRoot.querySelector<HTMLTextAreaElement>('textarea[data-gl-note-id="note-c1"]')!;
      ed.value = 'Window A unsaved draft';
      ed.dispatchEvent(new (win as unknown as { Event: typeof Event }).Event('input'));

      // Window B saves a newer edit on disk, then passive workbench refresh calls updateItem()!
      storedNote = 'Window B committed edit';
      storedUpdatedAt = '2026-12-04T08:05:00.000Z';
      cReader.updateItem(makeItem());
      await new Promise(r => setTimeout(r, 20));

      // Saving Window A's draft MUST still compare against Window A's original base (08:00 / Initial note), NOT Window B!
      [...cRoot.querySelectorAll<HTMLButtonElement>('.gl-note-card button')].find(b => b.textContent?.includes('保存边注'))!.click();
      await new Promise(r => setTimeout(r, 20));
      expect(receivedBases[0]).toEqual({ expectedUpdatedAt: '2026-12-04T08:00:00.000Z', expectedNote: 'Initial note' });
      expect(storedNote).toBe('Window B committed edit');
      expect(cRoot.textContent).toContain('Window B committed edit');
      // Round 5 P2-1: Clicking 「采用最新」 clears the stale conflict error banner too
      const useLatestBtn = [...cRoot.querySelectorAll<HTMLButtonElement>('.gl-note-card button')].find(b => b.textContent?.includes('采用最新'))!;
      useLatestBtn.click();
      expect(cRoot.querySelector('.gl-slot-banner .gl-banner')).toBeNull();

      // P1-3: Scroll save failure after destroy() invokes onBackgroundError so workbench surfaces it!
      const cScroll = cRoot.querySelector<HTMLElement>('.gl-immersive-scroll')!;
      Object.defineProperty(cScroll, 'scrollHeight', { value: 1200, configurable: true });
      Object.defineProperty(cScroll, 'clientHeight', { value: 200, configurable: true });
      Object.defineProperty(cScroll, 'scrollTop', { value: 950, configurable: true });
      cScroll.dispatchEvent(new (win as unknown as { Event: typeof Event }).Event('scroll'));
      cReader.destroy();
      await new Promise(r => setTimeout(r, 20));
      expect(onBackgroundError).toHaveBeenCalledWith(expect.stringContaining('disk full on close'));

      // P1-1: Restoring a session with a stale pendingSelection on an updated transcript discards it cleanly!
      const staleRoot = root.ownerDocument!.createElement('div');
      root.append(staleRoot);
      const staleReader = new ImmersiveReader(
        staleRoot,
        makeItem({ url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ' }),
        '',
        trHost,
        {
          fullscreen: false,
          fontSize: 'md',
          sidePanel: 'none',
          activeAnnotationId: null,
          noteDrafts: [],
          pendingSelection: { start: 0, end: 9, text: 'Unrelated' },
          pendingSelectionVersion: 'old-transcript-v1',
          showNoteBox: true,
          pendingNoteDraft: 'old draft',
          chatHistory: [],
          chatInput: '',
          activeCueStartMs: null,
        },
      );
      await new Promise(r => setTimeout(r, 25));
      expect(staleRoot.querySelector('.gl-hl-toolbar')).toBeNull();
      staleReader.destroy();

      // Round 5 P1-2: Legacy pre-Round-3 transcript highlight restores ONLY on exact matching transcript
      // and stays ambiguous (0 marks) on a swapped transcript that reuses the same sentence!
      const legacyItem = makeItem({ url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ' });
      const legacyAnn: AnnotationView = {
        id: 'legacy-1',
        materialId: legacyItem.id,
        bodyVersion: legacyItem.version, // bare item.version = legacy pre-Round-3 highlight
        color: 'key',
        anchor: {
          exact: 'Same sentence repeated.',
          prefix: '00:02',
          suffix: '00:05Next original line.',
          offset: 5,
        },
        note: 'Legacy note',
        createdAt: '2026-12-04T00:00:00.000Z',
        updatedAt: '2026-12-04T00:00:00.000Z',
      };
      const sameLegacyRoot = root.ownerDocument!.createElement('div');
      root.append(sameLegacyRoot);
      const sameLegacyReader = new ImmersiveReader(sameLegacyRoot, legacyItem, '', {
        ...trHost,
        formatTimestamp: ms => (ms === 2_000 ? '00:02' : '00:05'),
        listAnnotations: async () => [legacyAnn],
        readTranscript: async () => ({
          videoId: 'dQw4w9WgXcQ',
          language: 'en',
          source: 'manual-upload',
          isAutoGenerated: false,
          fetchedAt: '2026-12-04T09:00:00.000Z',
          cues: [
            { startMs: 2_000, endMs: 4_000, text: 'Same sentence repeated.' },
            { startMs: 5_000, endMs: 8_000, text: 'Next original line.' },
          ],
        }),
      });
      await new Promise(r => setTimeout(r, 25));
      expect(sameLegacyRoot.querySelectorAll('mark.gl-hl')).toHaveLength(1);
      sameLegacyReader.destroy();

      const swappedLegacyRoot = root.ownerDocument!.createElement('div');
      root.append(swappedLegacyRoot);
      const swappedLegacyReader = new ImmersiveReader(swappedLegacyRoot, legacyItem, '', {
        ...trHost,
        formatTimestamp: ms => (ms === 2_000 ? '00:02' : '00:05'),
        listAnnotations: async () => [legacyAnn],
        readTranscript: async () => ({
          videoId: 'dQw4w9WgXcQ',
          language: 'en',
          source: 'manual-upload',
          isAutoGenerated: false,
          fetchedAt: '2026-12-04T09:00:00.000Z',
          cues: [
            { startMs: 2_000, endMs: 4_000, text: 'Same sentence repeated.' },
            { startMs: 5_000, endMs: 8_000, text: 'Brand new unrelated follow-up.' },
          ],
        }),
      });
      await new Promise(r => setTimeout(r, 25));
      expect(swappedLegacyRoot.querySelectorAll('mark.gl-hl')).toHaveLength(0);
      swappedLegacyReader.destroy();

      // Round 5 P1-1: Frozen-clock reopen where ONLY surrounding words changed (same phrase, same source/fetchedAt/count)
      // MUST still discard stale pendingSelection because activeAnnotationVersion uses full-cue transcriptFingerprint!
      const { transcriptFingerprint } = await import('../src/core/youtube-subtitles');
      const oldTr = {
        videoId: 'dQw4w9WgXcQ', language: 'en', source: 'manual-upload' as const, isAutoGenerated: false,
        fetchedAt: '2026-12-04T09:00:00.000Z',
        cues: [{ startMs: 0, endMs: 5_000, text: 'Alpha target beta.' }],
      };
      const newTrSameClock = {
        ...oldTr,
        cues: [{ startMs: 0, endMs: 5_000, text: 'Gamma target delta.' }],
      };
      const frozenReopenRoot = root.ownerDocument!.createElement('div');
      root.append(frozenReopenRoot);
      const frozenReopenReader = new ImmersiveReader(
        frozenReopenRoot,
        legacyItem,
        '',
        { ...trHost, listAnnotations: async () => [], readTranscript: async () => newTrSameClock },
        {
          fullscreen: false, fontSize: 'md', sidePanel: 'none', activeAnnotationId: null, noteDrafts: [],
          pendingSelection: { start: 6, end: 12, text: 'target' },
          pendingSelectionVersion: `${legacyItem.version}:transcript:${transcriptFingerprint(oldTr)}`,
          showNoteBox: true, pendingNoteDraft: 'stale note', chatHistory: [], chatInput: '', activeCueStartMs: null,
        },
      );
      await new Promise(r => setTimeout(r, 25));
      expect(frozenReopenRoot.querySelector('.gl-hl-toolbar')).toBeNull();
      frozenReopenReader.destroy();

      // Round 6 P1-2 (1): aec7683 5-segment legacy transcript bodyVersion restores on original transcript
      const aecFetchedAt = '2026-12-04T09:00:00.000Z';
      const aecLegacyAnn: AnnotationView = {
        id: 'legacy-aec-1',
        materialId: legacyItem.id,
        bodyVersion: `${legacyItem.version}:transcript:manual-upload:${aecFetchedAt}:1`,
        color: 'insight',
        anchor: { exact: 'Only first cue.', prefix: '00:02', suffix: '', offset: 5 },
        note: 'From aec7683',
        createdAt: aecFetchedAt,
        updatedAt: aecFetchedAt,
      };
      const aecRoot = root.ownerDocument!.createElement('div');
      root.append(aecRoot);
      const aecReader = new ImmersiveReader(aecRoot, legacyItem, '', {
        ...trHost,
        formatTimestamp: () => '00:02',
        listAnnotations: async () => [aecLegacyAnn],
        readTranscript: async () => ({
          videoId: 'dQw4w9WgXcQ',
          language: 'en',
          source: 'manual-upload',
          isAutoGenerated: false,
          fetchedAt: aecFetchedAt,
          cues: [{ startMs: 2_000, endMs: 4_000, text: 'Only first cue.' }],
        }),
      });
      await new Promise(r => setTimeout(r, 25));
      expect(aecRoot.querySelectorAll('mark.gl-hl')).toHaveLength(1);
      aecReader.destroy();

      // Round 6 P1-2 (2): bare item.version 1-cue legacy highlight (suffix: '') MUST stay ambiguous (0 marks)
      // when swapped to a 2-cue transcript that preserves the first cue and appends new text!
      const bareOneCueAnn: AnnotationView = {
        ...aecLegacyAnn,
        id: 'legacy-bare-1cue',
        bodyVersion: legacyItem.version,
      };
      const appendedRoot = root.ownerDocument!.createElement('div');
      root.append(appendedRoot);
      const appendedReader = new ImmersiveReader(appendedRoot, legacyItem, '', {
        ...trHost,
        formatTimestamp: ms => (ms === 2_000 ? '00:02' : '00:05'),
        listAnnotations: async () => [bareOneCueAnn],
        readTranscript: async () => ({
          videoId: 'dQw4w9WgXcQ',
          language: 'en',
          source: 'manual-upload',
          isAutoGenerated: false,
          fetchedAt: aecFetchedAt,
          cues: [
            { startMs: 2_000, endMs: 4_000, text: 'Only first cue.' },
            { startMs: 5_000, endMs: 8_000, text: 'Appended second cue.' },
          ],
        }),
      });
      await new Promise(r => setTimeout(r, 25));
      expect(appendedRoot.querySelectorAll('mark.gl-hl')).toHaveLength(0);
      appendedReader.destroy();

      // Round 6 P2-1: Clicking 「采用最新」 must NOT clear an unrelated progress-write error banner!
      let p2Note = 'Init';
      let p2UpdatedAt = '2026-12-04T08:00:00.000Z';
      const p2Root = root.ownerDocument!.createElement('div');
      root.append(p2Root);
      const p2Reader = new ImmersiveReader(p2Root, makeItem(), 'Banner isolation target', {
        ...trHost,
        extractYoutubeId: () => null,
        listAnnotations: async () => [{
          id: 'note-p2',
          materialId: 'a'.repeat(64),
          bodyVersion: 'b'.repeat(64),
          color: 'key',
          anchor: { exact: 'Banner isolation', prefix: '', suffix: ' target', offset: 0 },
          note: p2Note,
          createdAt: '2026-12-04T08:00:00.000Z',
          updatedAt: p2UpdatedAt,
        }],
        updateAnnotation: async () => { throw new Error('批注冲突'); },
        updateProgress: async () => { throw new Error('进度写入失败'); },
      });
      await new Promise(r => setTimeout(r, 20));
      [...p2Root.querySelectorAll<HTMLButtonElement>('.gl-reader-topbar button')].find(b => b.textContent?.includes('批注'))!.click();
      const p2Ed = p2Root.querySelector<HTMLTextAreaElement>('textarea[data-gl-note-id="note-p2"]')!;
      p2Ed.value = 'My draft';
      p2Ed.dispatchEvent(new (win as unknown as { Event: typeof Event }).Event('input'));
      p2Note = 'Other window';
      p2UpdatedAt = '2026-12-04T08:05:00.000Z';
      p2Reader.updateItem(makeItem());
      await new Promise(r => setTimeout(r, 20));
      // Trigger note conflict banner first, then trigger unrelated progress-write error banner
      [...p2Root.querySelectorAll<HTMLButtonElement>('.gl-note-card button')].find(b => b.textContent?.includes('保存边注'))!.click();
      await new Promise(r => setTimeout(r, 20));
      [...p2Root.querySelectorAll<HTMLButtonElement>('.gl-reader-topbar button')].find(b => b.textContent?.includes('已读'))!.click();
      await new Promise(r => setTimeout(r, 20));
      expect(p2Root.querySelector('.gl-slot-banner .gl-banner')?.textContent).toContain('进度写入失败');
      // Now click 「采用最新」 -> unrelated progress-write error banner MUST remain visible!
      const p2UseLatest = [...p2Root.querySelectorAll<HTMLButtonElement>('.gl-note-card button')].find(b => b.textContent?.includes('采用最新'))!;
      p2UseLatest.click();
      expect(p2Root.querySelector('.gl-slot-banner .gl-banner')?.textContent).toContain('进度写入失败');
      p2Reader.destroy();

      // Round 7 P1-1: Cross-cue legacy highlight from aec7683 (whose `exact` contains intermediate timestamp "00:05")
      // MUST restore across both cues on the original transcript, and stay orphaned (0 marks) on a swapped transcript!
      const crossCueAnn: AnnotationView = {
        id: 'legacy-cross-cue-1',
        materialId: legacyItem.id,
        bodyVersion: `${legacyItem.version}:transcript:manual-upload:${aecFetchedAt}:2`,
        color: 'key',
        anchor: {
          exact: 'First cue sentence.00:05Second cue sentence.',
          prefix: '00:02',
          suffix: '',
          offset: 5,
        },
        note: 'Cross-cue note from aec7683',
        createdAt: aecFetchedAt,
        updatedAt: aecFetchedAt,
      };
      const crossCueRoot = root.ownerDocument!.createElement('div');
      root.append(crossCueRoot);
      const crossCueReader = new ImmersiveReader(crossCueRoot, legacyItem, '', {
        ...trHost,
        formatTimestamp: ms => (ms === 2_000 ? '00:02' : '00:05'),
        listAnnotations: async () => [crossCueAnn],
        readTranscript: async () => ({
          videoId: 'dQw4w9WgXcQ',
          language: 'en',
          source: 'manual-upload',
          isAutoGenerated: false,
          fetchedAt: aecFetchedAt,
          cues: [
            { startMs: 2_000, endMs: 4_000, text: 'First cue sentence.' },
            { startMs: 5_000, endMs: 8_000, text: 'Second cue sentence.' },
          ],
        }),
      });
      await new Promise(r => setTimeout(r, 25));
      const crossMarks = [...crossCueRoot.querySelectorAll('mark.gl-hl')];
      expect(crossMarks.length).toBeGreaterThanOrEqual(2);
      expect(crossMarks.map(m => m.textContent).join('')).toBe('First cue sentence.Second cue sentence.');
      crossCueReader.destroy();

      const crossCueSwappedRoot = root.ownerDocument!.createElement('div');
      root.append(crossCueSwappedRoot);
      const crossCueSwappedReader = new ImmersiveReader(crossCueSwappedRoot, legacyItem, '', {
        ...trHost,
        formatTimestamp: ms => (ms === 2_000 ? '00:02' : '00:05'),
        listAnnotations: async () => [crossCueAnn],
        readTranscript: async () => ({
          videoId: 'dQw4w9WgXcQ',
          language: 'en',
          source: 'manual-upload',
          isAutoGenerated: false,
          fetchedAt: aecFetchedAt,
          cues: [
            { startMs: 2_000, endMs: 4_000, text: 'First cue sentence.' },
            { startMs: 5_000, endMs: 8_000, text: 'Different second cue.' },
          ],
        }),
      });
      await new Promise(r => setTimeout(r, 25));
      expect(crossCueSwappedRoot.querySelectorAll('mark.gl-hl')).toHaveLength(0);
      crossCueSwappedReader.destroy();
    });
  });

  it('Tidepool v1.0 UX P0 fixes: preserves selection DOM node on mouseup, exposes copy button, full-text upgrade bar, CSS font classes, and open handoff section', async () => {
    await withDom(async (root, win) => {
      const upgraded = {
        ...makeItem({ version: 'c'.repeat(64), coverage: 'full', bodyLength: 4200 }),
        identity: 'https://www.bbc.co.uk/news/articles/sample',
        topic: 'ai-news' as const,
        kind: 'article' as const,
        purpose: 'reading' as const,
        capturedAt: '2026-12-04T06:00:00.000Z',
        gaps: [],
        guide: '',
        guideKind: 'none' as const,
        path: 'pool/sample.md',
        savedAt: '2026-12-04T06:00:00.000Z',
        excerpt: 'Full article body upgraded.',
      };
      const upgradeFullText = vi.fn(async () => ({ status: 'updated' as const, item: upgraded }));
      const onFullTextUpdated = vi.fn(async () => {});
      const copyContextToClipboard = vi.fn(async () => {});

      const host: ImmersiveReaderHost = {
        guideConfigured: false,
        claudianAvailable: false,
        extractYoutubeId: () => null,
        formatTimestamp: () => '00:00',
        groupTranscript: () => [],
        buildAnchor: (plain, start, end) => ({
          exact: plain.slice(start, end),
          prefix: plain.slice(Math.max(0, start - 20), start),
          suffix: plain.slice(end, end + 20),
          offset: start,
        }),
        resolveAnnotations: () => [],
        listAnnotations: async () => [],
        addAnnotation: async input => ({ ...input, id: 'ann-1', note: '', createdAt: '', updatedAt: '' }),
        updateAnnotation: async () => { throw new Error('unused'); },
        removeAnnotation: async () => true,
        readTranscript: async () => null,
        fetchYoutubeTranscriptDirect: async () => ({ ok: false }),
        importSubtitleFile: async () => ({ ok: false }),
        askAssistant: async () => ({ answer: '' }),
        generateReadingCard: vi.fn(),
        copyContextToClipboard,
        upgradeFullText,
        onFullTextUpdated,
        updateProgress: async () => {},
        openOriginal: vi.fn(),
        trashItem: async () => {},
        openSettings: vi.fn(),
        onNavigate: vi.fn(),
        onClose: vi.fn(),
        onFullscreenChange: vi.fn(),
      };

      const item = makeItem({ coverage: 'partial', url: 'https://www.bbc.co.uk/news/articles/sample' });
      const reader = new ImmersiveReader(root, item, 'Alpha paragraph with important technical signal.', host);
      await new Promise(r => setTimeout(r, 15));

      // 1. Summary-only bar renders with Fetch Full Text button and triggers upgradeFullText + onFullTextUpdated
      const fetchFullBtn = [...root.querySelectorAll<HTMLButtonElement>('.gl-summary-bar button')].find(b => b.textContent?.includes('抓取全文'));
      expect(fetchFullBtn).toBeTruthy();
      fetchFullBtn!.click();
      await new Promise(r => setTimeout(r, 15));
      expect(upgradeFullText).toHaveBeenCalledTimes(1);
      expect(onFullTextUpdated).toHaveBeenCalledWith(upgraded);

      // 2. P0-1: mouseup selection MUST NOT rebuild .gl-reader-body DOM nodes (preserves native selection & Ctrl+C)
      const bodyEl = root.querySelector<HTMLElement>('.gl-reader-body')!;
      const pEl = bodyEl.querySelector('p')!;
      const textNodeBefore = pEl.firstChild!;
      const fakeRange = {
        startContainer: textNodeBefore,
        startOffset: 6,
        endContainer: textNodeBefore,
        endOffset: 15,
        commonAncestorContainer: pEl,
        toString: () => 'paragraph',
      };
      (win as unknown as { getSelection: () => unknown }).getSelection = () => ({
        isCollapsed: false,
        rangeCount: 1,
        toString: () => 'paragraph',
        getRangeAt: () => fakeRange,
        removeAllRanges: vi.fn(),
      });
      bodyEl.dispatchEvent(new (win as unknown as { Event: typeof Event }).Event('mouseup', { bubbles: true }));
      expect(pEl.firstChild).toBe(textNodeBefore);
      const toolbarBtns = [...root.querySelectorAll<HTMLButtonElement>('.gl-hl-toolbar button')].map(b => b.textContent ?? '');
      expect(toolbarBtns).toContain('复制');
      expect(toolbarBtns).toContain('重点');

      // 3. P0-3: font-size toggle uses CSS class instead of inline style.fontSize
      const fontBtn = [...root.querySelectorAll<HTMLButtonElement>('.gl-reader-topbar button')].find(b => b.textContent?.trim() === 'A');
      expect(fontBtn).toBeTruthy();
      fontBtn!.click();
      expect(root.querySelector('.gl-immersive-article')?.classList.contains('gl-font-lg')).toBe(true);
      expect(root.querySelector<HTMLElement>('.gl-immersive-article')?.getAttribute('style')).toBeNull();

      // 4. P0-5: Distill drawer renders Open Handoff section (Copy Context + Claudian install hint)
      const distillBtn = [...root.querySelectorAll<HTMLButtonElement>('.gl-reader-topbar button')].find(b => b.textContent?.includes('整理入库'))!;
      distillBtn.click();
      expect(root.textContent).toContain('开放协作');
      expect(root.textContent).toContain('Claudian（未安装）');
      reader.destroy();
    });
  });
});
