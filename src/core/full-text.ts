import { clipUrl, fullTextArticleIdentity, fullTextArticleUrl, type ClipResult } from './direct-clipper';
import { DirectFetchError, type HttpTransport } from './direct-fetch';
import type { ReadingLibrary } from './library';
import type { FullTextResult, MaterialKey, MaterialSummaryRef } from './phase35-contract';

type Guard = () => boolean;

interface FullTextOptions {
  allowLocalhost?: boolean;
  canApply?: Guard;
}

export interface AutomaticFullTextCandidate {
  item: MaterialSummaryRef;
  canApply?: Guard;
}

interface UpgradeOutcome {
  result: FullTextResult;
  denied?: boolean;
}

interface Attempt {
  promise: Promise<UpgradeOutcome>;
  guards: Set<Guard>;
}

const stale = { status: 'stale', message: '材料已变化，请重新打开后再试。' } as const;
const storageError = { status: 'error', message: '全文无法保存，请检查阅读库后重试。' } as const;
const unavailable = { status: 'unavailable', message: '这篇材料没有可抓取的原文。' } as const;
const coolingDown = { status: 'error', message: '原文网站限制了访问频率，请稍后再试。' } as const;
const always = () => true;

export async function applyFullText(library: ReadingLibrary, target: MaterialKey, clip: ClipResult, canApply?: Guard): Promise<FullTextResult> {
  try { return await library.applyFullText(target, clip, canApply); }
  catch { return storageError; }
}

class FullTextCoordinator {
  private attempts = new Map<string, Attempt>();
  private domainQueue = new Map<string, Promise<unknown>>();
  private cooldowns = new Map<string, { until: number; failures: number }>();
  private autoQueue: Promise<void> = Promise.resolve();

  constructor(private readonly library: ReadingLibrary) {}

  private inCooldown(domain: string): boolean {
    return (this.cooldowns.get(domain)?.until ?? 0) > Date.now();
  }

  private serializeDomain(domain: string, work: () => Promise<UpgradeOutcome>): Promise<UpgradeOutcome> {
    const task = (this.domainQueue.get(domain) ?? Promise.resolve()).then(work);
    const tail = task.catch(() => {});
    this.domainQueue.set(domain, tail);
    void tail.then(() => {
      if (this.domainQueue.get(domain) === tail) this.domainQueue.delete(domain);
    });
    return task;
  }

  private async readAndUpgrade(target: MaterialKey, transport: HttpTransport, options: FullTextOptions, canApply: Guard): Promise<UpgradeOutcome> {
    if (!canApply()) return { result: stale };
    const item = await this.library.readFullTextTarget(target);
    if (!item || !canApply()) return { result: stale };
    if (item.coverage === 'full') return { result: { status: 'already-full', item } };
    const url = fullTextArticleUrl(item, options.allowLocalhost);
    if (!url) return { result: unavailable };
    const domain = new URL(url).hostname;
    return this.serializeDomain(domain, async () => {
      if (!canApply()) return { result: stale };
      if (this.inCooldown(domain)) return { result: coolingDown };
      const requestedIdentity = fullTextArticleIdentity(url);
      const changedUrl = new DirectFetchError('unsafe_url', url, '原文链接已跳转至另一页面，已保留现有正文。');
      try {
        const clip = await clipUrl(url, request => {
          // Stop as soon as a redirect changes the identity. A different page cannot upgrade this item.
          if (fullTextArticleIdentity(request.url) !== requestedIdentity) throw changedUrl;
          return transport(request);
        }, { allowLocalhost: options.allowLocalhost, failOnAuth: true });
        this.cooldowns.delete(domain);
        return { result: await applyFullText(this.library, target, clip, canApply) };
      } catch (error) {
        if (!(error instanceof DirectFetchError)) return { result: { status: 'error', message: '抓取全文失败，请稍后重试。' } };
        if (error === changedUrl) return { result: { status: 'incomplete', message: error.userMessage } };
        if (error.code === 'rate_limit') {
          const failures = Math.min((this.cooldowns.get(domain)?.failures ?? 0) + 1, 7);
          const delay = error.retryAfterSeconds ?? Math.min(30 * 2 ** (failures - 1), 1800);
          this.cooldowns.set(domain, { until: Date.now() + delay * 1000, failures });
        }
        const denied = error.status === 401 || error.status === 403;
        return { denied, result: { status: denied ? 'unavailable' : 'error', message: error.userMessage } };
      }
    });
  }

  upgrade(target: MaterialKey, transport: HttpTransport, options: FullTextOptions): Promise<UpgradeOutcome> {
    const guard = options.canApply ?? always;
    if (!guard()) return Promise.resolve({ result: stale });
    const key = `${target.id}:${target.version}`;
    const existing = this.attempts.get(key);
    if (existing) {
      existing.guards.add(guard);
      return existing.promise;
    }
    const guards = new Set([guard]);
    const promise = this.readAndUpgrade(target, transport, options, () => [...guards].some(valid => valid()))
      .catch((): UpgradeOutcome => ({ result: storageError }))
      .finally(() => this.attempts.delete(key));
    this.attempts.set(key, { promise, guards });
    return promise;
  }

  runAutomatic(candidates: readonly AutomaticFullTextCandidate[], transport: HttpTransport, allowLocalhost?: boolean): Promise<FullTextResult[]> {
    const work = this.autoQueue.then(async () => {
      const pending = candidates.flatMap(candidate => {
        const url = fullTextArticleUrl(candidate.item, allowLocalhost);
        return url && candidate.item.coverage !== 'full' ? [{ ...candidate, domain: new URL(url).hostname }] : [];
      });
      const started = new Set<string>();
      const running = new Map<string, Promise<void>>();
      const results: FullTextResult[] = [];
      let denied = false;
      while (pending.length || running.size) {
        const index = !denied && started.size < 12 && running.size < 2
          ? pending.findIndex(entry => !running.has(entry.domain)) : -1;
        if (index < 0) {
          if (!running.size) break;
          await Promise.race(running.values());
          continue;
        }
        const [candidate] = pending.splice(index, 1);
        const { item, domain, canApply } = candidate!;
        const key = `${item.id}:${item.version}`;
        if (started.has(key)) continue;
        if (canApply && !canApply()) { results.push(stale); continue; }
        if (this.inCooldown(domain)) { results.push(coolingDown); continue; }
        started.add(key);
        const task = this.upgrade(item, transport, { allowLocalhost, canApply }).then(outcome => {
          denied ||= Boolean(outcome.denied);
          results.push(outcome.result);
        }).finally(() => running.delete(domain));
        running.set(domain, task);
      }
      return results;
    });
    // An optional article upgrade must leave the feed's import receipt and validators intact.
    const handled = work.catch(() => [storageError]);
    this.autoQueue = handled.then(() => {});
    return handled;
  }
}

const coordinators = new WeakMap<ReadingLibrary, FullTextCoordinator>();

function coordinatorFor(library: ReadingLibrary): FullTextCoordinator {
  let coordinator = coordinators.get(library);
  if (!coordinator) {
    coordinator = new FullTextCoordinator(library);
    coordinators.set(library, coordinator);
  }
  return coordinator;
}

export async function upgradeFullText(library: ReadingLibrary, target: MaterialKey, mode: 'manual' | 'auto', transport: HttpTransport, options: FullTextOptions = {}): Promise<FullTextResult> {
  const coordinator = coordinatorFor(library);
  if (mode === 'auto') {
    try {
      const item = await library.readFullTextTarget(target);
      if (!item || (options.canApply && !options.canApply())) return stale;
      if (item.coverage === 'full') return { status: 'already-full', item };
      if (!fullTextArticleUrl(item, options.allowLocalhost)) return unavailable;
      const [result] = await coordinator.runAutomatic([{ item, canApply: options.canApply }], transport, options.allowLocalhost);
      return result ?? stale;
    } catch { return storageError; }
  }
  const outcome = await coordinator.upgrade(target, transport, options);
  return options.canApply && !options.canApply() ? stale : outcome.result;
}

export async function upgradeAutomaticFullText(library: ReadingLibrary, candidates: readonly AutomaticFullTextCandidate[], transport: HttpTransport, allowLocalhost?: boolean): Promise<void> {
  if (candidates.length) await coordinatorFor(library).runAutomatic(candidates, transport, allowLocalhost);
}
