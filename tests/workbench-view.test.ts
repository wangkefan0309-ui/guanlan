import { parseHTML } from 'linkedom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { beijingDate, makeDailyPlan } from '../src/core/daily';
import type { ExplorationCandidate, ExplorationEntry, ExplorationRun } from '../src/core/exploration';
import { ReadingLibrary } from '../src/core/library';
import { Workbench, type WorkbenchHost } from '../src/ui/workbench';

const now = '2026-11-29T04:00:00.000Z';
const yesterday = '2026-11-28T04:00:00.000Z';
let root: HTMLElement;
let dispose: (() => void) | undefined;
let restoreSelect: () => void;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(now));
  const { document, window } = parseHTML('<html><body><main></main></body></html>');
  vi.stubGlobal('document', document);
  vi.stubGlobal('window', window);
  vi.stubGlobal('HTMLInputElement', window.HTMLInputElement);
  vi.stubGlobal('getComputedStyle', () => ({ display: 'block' }));
  // Linkedom exposes select.value as a getter. Real Obsidian controls can also set it.
  const prototype = window.HTMLSelectElement.prototype;
  const descriptor = Object.getOwnPropertyDescriptor(prototype, 'value')!;
  Object.defineProperty(prototype, 'value', { ...descriptor, set(this: HTMLSelectElement, value: string) {
    for (const option of this.options) option.selected = option.value === value;
  } });
  restoreSelect = () => { Object.defineProperty(prototype, 'value', descriptor); };
  root = document.querySelector('main')!;
});

afterEach(() => {
  dispose?.();
  dispose = undefined;
  restoreSelect();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

function library(root: string) {
  const files = new Map<string, Uint8Array>();
  return new ReadingLibrary({
    read: async path => files.has(path) ? new TextDecoder().decode(files.get(path)) : null,
    write: async (path, text) => { files.set(path, new TextEncoder().encode(text)); },
    readBinary: async path => files.get(path) ?? null,
    writeBinary: async (path, bytes) => { files.set(path, bytes); },
  }, root);
}

function article(title: string, publishedAt = now, body = 'A short article.') {
  return { title, identity: 'https://example.org/' + title, source: 'Author', sourceId: 'RSS-001',
    topic: 'ai-learning', kind: 'article', coverage: 'full', body, capturedAt: now, publishedAt };
}

function mount(library: ReadingLibrary, overrides: Partial<WorkbenchHost> = {}) {
  const host: WorkbenchHost = {
    library, sources: [{ registry_id: 'RSS-001', display_name: 'Author', platform: 'rss', verification_status: 'subscription' }],
    collectionStartedAt: yesterday, importUrl: vi.fn(), importFile: vi.fn(), sync: vi.fn(),
    openFile: vi.fn(), openOriginal: vi.fn(), configure: vi.fn(), ...overrides,
  };
  const workbench = new Workbench(root, host);
  dispose = () => workbench.dispose();
  return { workbench, host };
}

function button(selector: string) {
  const node = root.querySelector<HTMLButtonElement>(selector);
  if (!node) throw new Error('Expected button ' + selector);
  return node;
}

describe('workbench refresh', () => {
  it('leaves daily bodies, model responses and provider originals out of tab comparisons while tracking visible changes', async () => {
    const reading = library('A');
    const bodyMarker = 'FULL_DAILY_BODY';
    const articleVersion = await reading.import(article('Shared', now, bodyMarker + ' '.repeat(64_000)));
    const candidates = Array.from({ length: 11 }, (_, index): ExplorationCandidate => ({
      id: index.toString(16).padStart(64, '0'), title: 'Post ' + index, url: 'https://example.org/posts/' + index,
      source: 'Source', excerpt: 'Post excerpt', evidence: ['evidence'], query: 'query', dateKind: 'unknown', coverage: 'search-excerpt',
    }));
    const entries = candidates.map(({ id }, index): ExplorationEntry => ({
      id, score: 80, label: 'PASS', kind: 'news', reason: 'Original reason', uncertainty: '', quoteIndex: 0,
      event: index === 0 || index === 10 ? 'shared event' : '',
    }));
    const run: ExplorationRun = { id: 'f'.repeat(64), date: beijingDate(), createdAt: now, model: 'model', endpoint: '',
      goals: '', provider: 'public', queries: [], promptVersion: 'exploration-8', status: 'completed', maxItems: 10,
      entries, selected: candidates.slice(0, 10).map(item => item.id), rawModel: 'ORIGINAL_MODEL_RESPONSE',
      search: { candidates, warnings: [], snapshots: [{ source: 'provider', query: 'query', json: 'PROVIDER_ORIGINAL' + 'x'.repeat(100_000) }], credits: 0 } };
    const { workbench } = mount(reading, { readExplorationArchive: async () => ({
      recommendations: run.selected.map((_, index) => ({ run, entry: entries[index]!, candidate: candidates[index]! })),
      days: [{ date: run.date, status: 'completed', count: 10, warnings: [] }],
    }) });

    const stringify = vi.spyOn(JSON, 'stringify');
    await workbench.refresh();
    button('[data-focus-key="nav:explore"]').click();
    expect(root.querySelectorAll('.sw-exploration-card')).toHaveLength(10);
    expect(stringify.mock.results.some(result => typeof result.value === 'string' &&
      [bodyMarker, 'ORIGINAL_MODEL_RESPONSE', 'PROVIDER_ORIGINAL'].some(marker => result.value.includes(marker)))).toBe(false);
    stringify.mockRestore();

    entries[0]!.reason = 'Updated reason';
    await workbench.refresh();
    expect(root.querySelector('.sw-exploration-reason')?.textContent).toBe('Updated reason');
    candidates[10]!.title = 'Renamed related link';
    await workbench.refresh();
    expect(root.querySelector('.sw-exploration-card')?.textContent).toContain('Renamed related link');
    button('[data-focus-key="nav:library"]').click();
    await reading.updateProgress(articleVersion.id, articleVersion.version, 'reading', 'Section 2');
    await workbench.refresh();
    button('.sw-card-title').click();
    expect(root.querySelector('.sw-last-position')?.textContent).toContain('Section 2');
  });

  it('removes the old editor immediately on a root change and builds the first plan using the new display date', async () => {
    const first = library('A'), second = library('B');
    const shared = await first.import(article('Shared'));
    await second.import(article('Shared'));
    await first.import(article('YesterdayA', yesterday));
    await second.import(article('YesterdayB', yesterday));
    await second.updateProgress(shared.id, shared.version, 'reading', 'Existing position in B');
    const buildDailyPlan = vi.fn<NonNullable<WorkbenchHost['buildDailyPlan']>>(async items => makeDailyPlan(items));
    const { host, workbench } = mount(first, { buildDailyPlan });
    await workbench.refresh();
    button('.sw-calendar-trigger').click();
    button('[data-calendar-day="2026-11-28"]').click();
    await workbench.refresh();
    expect(buildDailyPlan.mock.lastCall![0].map(item => item.title)).toEqual(['YesterdayA']);
    button('[data-focus-key="nav:library"]').click();
    button('.sw-card-title[aria-label="Shared"]').click();
    const oldSave = button('.sw-detail-section button[data-sw-operation]');
    const oldNavigation = button('[data-focus-key="nav:library"]');
    const input = root.querySelector<HTMLInputElement>('.sw-detail-section input')!;
    input.value = 'Draft from A';
    input.dispatchEvent(new window.Event('input'));

    let release!: () => void;
    const pending = new Promise<void>(resolve => { release = resolve; });
    const list = second.list.bind(second);
    vi.spyOn(second, 'list').mockImplementationOnce(async () => { await pending; return list(); });
    host.library = second;
    const switching = workbench.refresh();
    try {
      oldNavigation.click();
      oldSave.click();
      expect(root.querySelector('.sw-loading')).not.toBeNull();
      expect(root.querySelector('.sw-card')).toBeNull();
    } finally {
      release();
      await switching;
    }
    expect(root.dataset.libraryRoot).toBe('B');
    expect(buildDailyPlan.mock.lastCall![0].map(item => item.title)).toEqual(['Shared']);
    expect((await second.list()).find(item => item.id === shared.id)?.position).toBe('Existing position in B');
    expect((await first.list()).find(item => item.id === shared.id)?.position).toBe('');
    button('.sw-card-title[aria-label="Shared"]').click();
    expect(root.querySelector<HTMLInputElement>('.sw-detail-section input')?.value).toBe('Existing position in B');
    host.library = first;
    await workbench.refresh();
    button('.sw-card-title[aria-label="Shared"]').click();
    expect(root.querySelector<HTMLInputElement>('.sw-detail-section input')?.value).toBe('Draft from A');
  });
});
