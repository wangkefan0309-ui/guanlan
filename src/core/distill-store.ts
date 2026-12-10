import { z } from 'zod';
import type { FileStore } from './model';
import { computeContentHash, type ReadingCardDraft } from './reading-card';
import type { WikiFusionPlan } from './wiki-fusion';
import { WorkbenchState } from './workbench-state';

const readingCardDraftSchema = z.object({
  frontmatter: z.object({
    schema: z.literal('guanlan-reading-card-v2'),
    title: z.string(),
    author: z.string().nullable(),
    source: z.string(),
    url: z.string().nullable(),
    published: z.string().nullable(),
    saved: z.string(),
    tags: z.array(z.string()),
    content_hash: z.string(),
    card_hash: z.string(),
    material_id: z.string(),
    body_version: z.string(),
    highlight_count: z.number().int().nonnegative(),
  }).strict(),
  bodyMarkdown: z.string(),
  markdown: z.string(),
  suggestedFilename: z.string(),
  metrics: z.object({
    sourceChars: z.number().int().nonnegative(),
    cardChars: z.number().int().nonnegative(),
    ratio: z.number().nonnegative(),
    targetMinChars: z.number().int().nonnegative(),
    targetMaxChars: z.number().int().nonnegative(),
    withinTarget: z.boolean(),
    trimmedForLength: z.boolean(),
  }).strict(),
}).strict();

const wikiFusionPlanSchema = z.object({
  action: z.enum(['create', 'update']),
  topicName: z.string().min(1),
  scope: z.string().min(1),
  mergedMarkdown: z.string().min(1),
  cardNotePath: z.string().min(1),
  changeSummary: z.string(),
  updatedAt: z.string(),
  basePage: z.object({
    path: z.string(),
    contentHash: z.string(),
  }).strict().optional(),
  baseScope: z.string().optional(),
}).strict();

const persistedCardSchema = z.object({
  key: z.string().min(1),
  attemptId: z.string().optional(),
  draft: readingCardDraftSchema,
  savedPath: z.string().nullable().default(null),
  savedHash: z.string().nullable().default(null),
  savedDraftHash: z.string().nullable().default(null),
  updatedAt: z.string(),
}).strict();

const persistedWikiPlanSchema = z.object({
  key: z.string().min(1),
  attemptId: z.string().optional(),
  plan: wikiFusionPlanSchema,
  expectedIndex: z.string().nullable(),
  expectedPage: z.string().nullable(),
  wikiDir: z.string().min(1),
  cardHash: z.string().optional(),
  cardDraftHash: z.string().optional(),
  pageApplied: z.boolean().default(false),
  applied: z.boolean().optional(),
  updatedAt: z.string(),
}).strict();

const distillAttemptSchema = z.object({
  key: z.string().min(1),
  kind: z.enum(['card', 'wiki']),
  id: z.uuid(),
  status: z.enum(['started', 'failed', 'unknown']),
  expiresAt: z.iso.datetime(),
}).strict();

const distillStateSchema = z.object({
  schema: z.literal(1),
  cards: z.array(persistedCardSchema).default([]),
  wikiPlans: z.array(persistedWikiPlanSchema).default([]),
  attempts: z.array(distillAttemptSchema).default([]),
}).strict();

export type DistillState = z.infer<typeof distillStateSchema>;
export type DistillAttempt = z.infer<typeof distillAttemptSchema>;

export interface PersistedWikiPlanRecord {
  attemptId?: string;
  plan: WikiFusionPlan;
  expectedIndex: string | null;
  expectedPage: string | null;
  wikiDir: string;
  cardHash?: string;
  cardDraftHash?: string;
  pageApplied?: boolean;
}

export interface WikiPlanMatch {
  attemptId?: string;
  updatedAt?: string;
  topicName?: string;
}

export interface PersistedDistillItemState {
  cardDraft: ReadingCardDraft | null;
  savedCardPath: string | null;
  savedCardHash: string | null;
  savedCardDraftHash: string | null;
  wikiPlan: PersistedWikiPlanRecord | null;
  cardAttempt: DistillAttempt | null;
  wikiAttempt: DistillAttempt | null;
  stateReadable?: boolean;
}

const fallbackCardSchema = z.object({
  schema: z.literal(1),
  entry: persistedCardSchema.nullable().optional(),
  entries: z.array(persistedCardSchema).optional(),
}).strict();

const wikiTombstoneSchema = z.object({
  key: z.string().min(1),
  attemptId: z.string().optional(),
  updatedAt: z.string().optional(),
  topicName: z.string().optional(),
  clearedAt: z.string(),
}).strict();
type WikiTombstone = z.infer<typeof wikiTombstoneSchema>;

const fallbackWikiSchema = z.object({
  schema: z.literal(1),
  entry: persistedWikiPlanSchema.nullable().optional(),
  entries: z.array(persistedWikiPlanSchema).optional(),
  tombstones: z.array(wikiTombstoneSchema).optional(),
}).strict();

function matchesWikiTombstone(
  stored: z.infer<typeof persistedWikiPlanSchema>,
  tombstone: WikiTombstone,
): boolean {
  if (tombstone.key !== stored.key) return false;
  if (!tombstone.attemptId && !tombstone.updatedAt && !tombstone.topicName) {
    return stored.updatedAt <= tombstone.clearedAt;
  }
  return matchesWikiPlan(stored, {
    ...(tombstone.attemptId ? { attemptId: tombstone.attemptId } : {}),
    ...(tombstone.updatedAt ? { updatedAt: tombstone.updatedAt } : {}),
    ...(tombstone.topicName ? { topicName: tombstone.topicName } : {}),
  });
}

const MAX_SAVED_CARDS = 200;

function trimPersistedCards(
  cards: z.infer<typeof persistedCardSchema>[],
  protectedKeys?: ReadonlySet<string>,
): z.infer<typeof persistedCardSchema>[] {
  // Never evict paid drafts awaiting save (`savedPath === null`) or saved cards referenced by a pending Wiki plan.
  const keep = cards.filter(c => c.savedPath === null || Boolean(protectedKeys?.has(c.key)));
  const evictable = cards.filter(c => c.savedPath !== null && !protectedKeys?.has(c.key));
  if (evictable.length <= MAX_SAVED_CARDS) return cards;
  return [...keep, ...evictable.slice(-MAX_SAVED_CARDS)];
}

function matchesWikiPlan(
  stored: z.infer<typeof persistedWikiPlanSchema>,
  match?: WikiPlanMatch,
): boolean {
  if (!match) return true;
  if (match.attemptId && stored.attemptId) {
    return stored.attemptId === match.attemptId;
  }
  if (match.updatedAt && match.topicName) {
    return stored.plan.updatedAt === match.updatedAt && stored.plan.topicName === match.topicName;
  }
  return false;
}

function isOwnedCandidate<T extends { attemptId?: string }>(
  candidate: T,
  fromState: T | null,
  activeAttempt: DistillAttempt | null,
  sameDraft?: (a: T, b: T) => boolean,
): boolean {
  if (activeAttempt && candidate.attemptId && candidate.attemptId === activeAttempt.id) {
    return true;
  }
  if (fromState && candidate.attemptId && fromState.attemptId && candidate.attemptId === fromState.attemptId) {
    return true;
  }
  if (!candidate.attemptId && fromState && sameDraft?.(candidate, fromState)) {
    return true;
  }
  if (!candidate.attemptId && !fromState && !activeAttempt) {
    return true;
  }
  return false;
}

function isBetterCandidate<T extends { attemptId?: string; updatedAt: string }>(
  cand: T,
  best: T,
  progressRank?: (item: T) => number,
): boolean {
  if (progressRank && cand.attemptId && best.attemptId && cand.attemptId === best.attemptId) {
    const candRank = progressRank(cand);
    const bestRank = progressRank(best);
    if (candRank !== bestRank) return candRank > bestRank;
  }
  if (cand.updatedAt !== best.updatedAt) return cand.updatedAt > best.updatedAt;
  if (progressRank) {
    const candRank = progressRank(cand);
    const bestRank = progressRank(best);
    if (candRank !== bestRank) return candRank > bestRank;
  }
  return true;
}

function pickWinningCandidate<T extends { attemptId?: string; updatedAt: string }>(
  fromState: T | null,
  extraCandidates: readonly T[],
  activeAttempt: DistillAttempt | null,
  progressRank?: (item: T) => number,
): T | null {
  // When an active attempt already produced a completed fallback/in-memory result whose state.json commit failed,
  // that active attempt's result supersedes any older committed entry from an earlier attempt.
  if (activeAttempt) {
    const activeMatches = extraCandidates.filter(c => c.attemptId === activeAttempt.id);
    if (activeMatches.length > 0) {
      let best = activeMatches[0]!;
      for (const c of activeMatches.slice(1)) {
        if (isBetterCandidate(c, best, progressRank)) best = c;
      }
      return best;
    }
  }
  let best: T | null = fromState;
  for (const cand of extraCandidates) {
    if (!best || isBetterCandidate(cand, best, progressRank)) best = cand;
  }
  return best;
}

const cardProgressRank = (c: z.infer<typeof persistedCardSchema>): number => (c.savedPath !== null ? 1 : 0);
const wikiProgressRank = (w: z.infer<typeof persistedWikiPlanSchema>): number => (w.applied ? 2 : w.pageApplied ? 1 : 0);

/**
 * Durable persistence for Phase 3 Distill workflows (Reading Cards & Topic Wiki fusion).
 * Stores generated drafts, cached Wiki plans (including page-first partial progress),
 * and model attempt locks in `_工作台/distill-v2/state.json` so restarts never lose paid results
 * or auto-resend unknown-outcome requests.
 */
export class DistillStore {
  private readonly state: WorkbenchState<DistillState>;
  private readonly root: string;
  private readonly memCards = new Map<string, z.infer<typeof persistedCardSchema>>();
  private readonly memWikiPlans = new Map<string, z.infer<typeof persistedWikiPlanSchema>>();
  private readonly memWikiTombstones = new Map<string, WikiTombstone[]>();

  constructor(private readonly files: FileStore, root: string, private readonly now = () => new Date()) {
    this.root = root.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
    this.state = new WorkbenchState(files, root, 'distill-v2', distillStateSchema, () => ({
      schema: 1, cards: [], wikiPlans: [], attempts: [],
    }));
  }

  private fallbackPath(kind: 'card' | 'wiki', key: string): string {
    return `${this.root}/_工作台/distill-v2/pending-${kind}-${computeContentHash(key).slice(0, 16)}.json`;
  }

  private protectedCardKeys(state: DistillState, wikiPlans: readonly z.infer<typeof persistedWikiPlanSchema>[] = state.wikiPlans): Set<string> {
    const keys = new Set<string>();
    for (const w of wikiPlans) keys.add(w.key);
    for (const a of state.attempts) {
      if (a.kind === 'wiki') keys.add(a.key);
    }
    for (const k of this.memWikiPlans.keys()) keys.add(k);
    return keys;
  }

  private extractCardEntries(raw: string, key: string): z.infer<typeof persistedCardSchema>[] {
    try {
      const parsed = fallbackCardSchema.safeParse(JSON.parse(raw));
      if (!parsed.success) return [];
      const list = parsed.data.entries ?? (parsed.data.entry ? [parsed.data.entry] : []);
      return list.filter(e => e.key === key);
    } catch {
      return [];
    }
  }

  private extractWikiFallback(raw: string, key: string): {
    entries: z.infer<typeof persistedWikiPlanSchema>[];
    tombstones: WikiTombstone[];
  } {
    try {
      const parsed = fallbackWikiSchema.safeParse(JSON.parse(raw));
      if (!parsed.success) return { entries: [], tombstones: [] };
      const list = parsed.data.entries ?? (parsed.data.entry ? [parsed.data.entry] : []);
      const tombstones = (parsed.data.tombstones ?? []).filter(t => t.key === key);
      return {
        entries: list.filter(e => e.key === key),
        tombstones,
      };
    } catch {
      return { entries: [], tombstones: [] };
    }
  }

  private async readFallbackCards(key: string): Promise<z.infer<typeof persistedCardSchema>[]> {
    try {
      const raw = await this.files.read(this.fallbackPath('card', key));
      return raw ? this.extractCardEntries(raw, key) : [];
    } catch {
      return [];
    }
  }

  private async upsertFallbackCard(key: string, entry: z.infer<typeof persistedCardSchema>): Promise<void> {
    const path = this.fallbackPath('card', key);
    let lastError: unknown;
    for (let attempt = 0; attempt < 4; attempt++) {
      try {
        const existing = await this.files.read(path).catch(() => null);
        const current = existing ? this.extractCardEntries(existing, key) : [];
        const prevSame = current.find(e => (e.attemptId ?? '') === (entry.attemptId ?? ''));
        // Monotonic guard: never let an unsaved draft overwrite a concurrent savedPath record for the same attempt.
        if (prevSame && prevSame.savedPath !== null && entry.savedPath === null && prevSame.draft.frontmatter.card_hash === entry.draft.frontmatter.card_hash) {
          return;
        }
        const merged = [
          ...current.filter(e => (e.attemptId ?? '') !== (entry.attemptId ?? '')),
          entry,
        ];
        const next = JSON.stringify({ schema: 1, entries: merged });
        if (existing === next) return;
        await this.files.write(path, next, existing);
        return;
      } catch (error) {
        lastError = error;
        // Retry once on CAS mismatch if another attempt concurrently updated the fallback file.
        if (attempt < 3 && error instanceof Error && /conflict|cas|modified|changed|已被修改/i.test(error.message)) {
          continue;
        }
        break;
      }
    }
    throw lastError ?? new Error('Unable to write fallback card checkpoint.');
  }

  private async removeFallbackCards(
    key: string,
    predicate: (entry: z.infer<typeof persistedCardSchema>) => boolean,
  ): Promise<void> {
    const path = this.fallbackPath('card', key);
    try {
      const existing = await this.files.read(path).catch(() => null);
      if (existing === null) return;
      const current = this.extractCardEntries(existing, key);
      const remaining = current.filter(e => !predicate(e));
      if (remaining.length === current.length) return;
      const next = JSON.stringify({ schema: 1, entries: remaining });
      if (existing === next) return;
      await this.files.write(path, next, existing);
    } catch {
      // Best-effort cleanup.
    }
  }

  private async readFallbackWikiState(key: string): Promise<{
    entries: z.infer<typeof persistedWikiPlanSchema>[];
    tombstones: WikiTombstone[];
  }> {
    try {
      const raw = await this.files.read(this.fallbackPath('wiki', key));
      return raw ? this.extractWikiFallback(raw, key) : { entries: [], tombstones: [] };
    } catch {
      return { entries: [], tombstones: [] };
    }
  }

  private async readFallbackWikis(key: string): Promise<z.infer<typeof persistedWikiPlanSchema>[]> {
    return (await this.readFallbackWikiState(key)).entries;
  }

  private async upsertFallbackWiki(key: string, entry: z.infer<typeof persistedWikiPlanSchema>): Promise<boolean> {
    const path = this.fallbackPath('wiki', key);
    let lastError: unknown;
    for (let attempt = 0; attempt < 4; attempt++) {
      try {
        const existing = await this.files.read(path).catch(() => null);
        const { entries: current, tombstones } = existing ? this.extractWikiFallback(existing, key) : { entries: [], tombstones: [] };
        const sameKey = (w: z.infer<typeof persistedWikiPlanSchema>) =>
          (entry.attemptId && w.attemptId === entry.attemptId)
          || (!entry.attemptId && !w.attemptId && w.plan.updatedAt === entry.plan.updatedAt && w.plan.topicName === entry.plan.topicName);
        if (!entry.applied) {
          // Monotonic guard inside CAS loop: a delayed partial update MUST NEVER replace an applied tombstone!
          if (current.some(w => sameKey(w) && Boolean(w.applied)) || tombstones.some(t => matchesWikiTombstone(entry, t))) {
            return false;
          }
        }
        const prevSame = current.find(sameKey);
        const effectiveEntry: z.infer<typeof persistedWikiPlanSchema> = prevSame && prevSame.pageApplied && !entry.pageApplied
          ? { ...entry, pageApplied: true }
          : entry;
        const merged = [
          ...current.filter(w => !sameKey(w)),
          effectiveEntry,
        ];
        const next = JSON.stringify({
          schema: 1,
          entries: merged,
          ...(tombstones.length ? { tombstones } : {}),
        });
        if (existing === next) return true;
        await this.files.write(path, next, existing);
        return true;
      } catch (error) {
        lastError = error;
        // Retry once on CAS mismatch if another attempt concurrently updated the fallback file.
        if (attempt < 3 && error instanceof Error && /conflict|cas|modified|changed|已被修改/i.test(error.message)) {
          continue;
        }
        break;
      }
    }
    throw lastError ?? new Error('Unable to write fallback Wiki plan checkpoint.');
  }

  private async upsertFallbackWikiTombstone(key: string, tombstone: WikiTombstone): Promise<void> {
    const path = this.fallbackPath('wiki', key);
    let lastError: unknown;
    for (let attempt = 0; attempt < 4; attempt++) {
      try {
        const existing = await this.files.read(path).catch(() => null);
        const { entries: current, tombstones } = existing ? this.extractWikiFallback(existing, key) : { entries: [], tombstones: [] };
        const updatedEntries = current.map(w => (
          matchesWikiTombstone(w, tombstone)
            ? { ...w, pageApplied: true, applied: true, updatedAt: tombstone.clearedAt }
            : w
        ));
        const dedupedTombstones = [
          ...tombstones.filter(t => !(
            (tombstone.attemptId && t.attemptId === tombstone.attemptId)
            || (tombstone.updatedAt && tombstone.topicName && t.updatedAt === tombstone.updatedAt && t.topicName === tombstone.topicName)
          )),
          tombstone,
        ].slice(-20);
        const next = JSON.stringify({
          schema: 1,
          entries: updatedEntries,
          tombstones: dedupedTombstones,
        });
        if (existing === next) return;
        await this.files.write(path, next, existing);
        return;
      } catch (error) {
        lastError = error;
        if (attempt < 3 && error instanceof Error && /conflict|cas|modified|changed|已被修改/i.test(error.message)) {
          continue;
        }
        break;
      }
    }
    throw lastError ?? new Error('Unable to write fallback Wiki tombstone.');
  }

  private async removeFallbackWikis(
    key: string,
    predicate: (entry: z.infer<typeof persistedWikiPlanSchema>) => boolean,
    tombstonePredicate?: (tombstone: WikiTombstone) => boolean,
  ): Promise<void> {
    const path = this.fallbackPath('wiki', key);
    try {
      const existing = await this.files.read(path).catch(() => null);
      if (existing === null) return;
      const { entries: current, tombstones } = this.extractWikiFallback(existing, key);
      const remaining = current.filter(e => !predicate(e));
      const remainingTombstones = tombstonePredicate ? tombstones.filter(t => !tombstonePredicate(t)) : tombstones;
      if (remaining.length === current.length && remainingTombstones.length === tombstones.length) return;
      const next = JSON.stringify({
        schema: 1,
        entries: remaining,
        ...(remainingTombstones.length ? { tombstones: remainingTombstones } : {}),
      });
      if (existing === next) return;
      await this.files.write(path, next, existing);
    } catch {
      // Best-effort cleanup.
    }
  }

  async loadItem(key: string): Promise<PersistedDistillItemState> {
    const memCardBeforeRead = this.memCards.get(key) ?? null;
    const memWikiBeforeRead = this.memWikiPlans.get(key) ?? null;
    let state: DistillState | null = null;
    try {
      state = await this.state.read();
    } catch {
      state = null;
    }
    const rawCardAttempt = state?.attempts.find(a => a.key === key && a.kind === 'card') ?? null;
    const rawWikiAttempt = state?.attempts.find(a => a.key === key && a.kind === 'wiki') ?? null;

    const cardFromState = state?.cards.find(c => c.key === key) ?? null;
    const rawCardFallbacks = await this.readFallbackCards(key);
    const rawMemCard = this.memCards.get(key) ?? null;
    let ownedCardFallbacks = rawCardFallbacks;
    let memCard = rawMemCard;
    const sameCardDraft = (a: z.infer<typeof persistedCardSchema>, b: z.infer<typeof persistedCardSchema>) =>
      a.draft.frontmatter.card_hash === b.draft.frontmatter.card_hash;
    if (state !== null) {
      // Read-only load NEVER deletes fallback files on disk because another attempt may have written
      // a newer fallback while this load paused after reading state.json.
      ownedCardFallbacks = rawCardFallbacks.filter(c => isOwnedCandidate(c, cardFromState, rawCardAttempt, sameCardDraft));
      if (memCard && memCard === memCardBeforeRead && !isOwnedCandidate(memCard, cardFromState, rawCardAttempt, sameCardDraft)) {
        this.memCards.delete(key);
        memCard = null;
      }
    }
    const cardExtra = [...ownedCardFallbacks, ...(memCard ? [memCard] : [])];
    const card = pickWinningCandidate(cardFromState, cardExtra, rawCardAttempt, cardProgressRank);
    if (state !== null && memCard && card === memCard && memCard.attemptId) {
      try {
        const flushed = await this.state.update(s => {
          const active = s.attempts.find(a => a.key === key && a.kind === 'card');
          const cur = s.cards.find(c => c.key === key);
          if (active && active.id === memCard!.attemptId) {
            const remainingPlans = s.wikiPlans.filter(w => w.key !== key);
            s.cards = trimPersistedCards([...s.cards.filter(c => c.key !== key), memCard!], this.protectedCardKeys(s, remainingPlans));
            s.wikiPlans = remainingPlans;
            s.attempts = s.attempts.filter(a => !(a.key === key && a.kind === 'card' && a.id === memCard!.attemptId));
            return true;
          }
          if (cur && cur.attemptId === memCard!.attemptId && isBetterCandidate(memCard!, cur, cardProgressRank)) {
            s.cards = trimPersistedCards([...s.cards.filter(c => c.key !== key), memCard!], this.protectedCardKeys(s));
            return true;
          }
          return false;
        });
        if (flushed) {
          if (this.memCards.get(key) === memCard) this.memCards.delete(key);
          // Never erase a concurrent savedPath fallback written after this unsaved draft flush.
          await this.removeFallbackCards(
            key,
            e => e.attemptId === memCard!.attemptId
              && e.updatedAt <= memCard!.updatedAt
              && (e.savedPath === null
                || (memCard!.savedPath !== null && e.savedPath === memCard!.savedPath && e.savedHash === memCard!.savedHash)),
          );
        }
      } catch { /* keep in-memory copy until storage recovers */ }
    }

    const wikiFromState = state?.wikiPlans.find(w => w.key === key) ?? null;
    const { entries: rawWikiFallbacks, tombstones: diskTombstones } = await this.readFallbackWikiState(key);
    const allTombstones = [...diskTombstones, ...(this.memWikiTombstones.get(key) ?? [])];
    const rawMemWiki = this.memWikiPlans.get(key) ?? null;
    let ownedWikiFallbacks = rawWikiFallbacks;
    let memWiki = rawMemWiki;
    const sameWikiPlan = (a: z.infer<typeof persistedWikiPlanSchema>, b: z.infer<typeof persistedWikiPlanSchema>) =>
      a.plan.updatedAt === b.plan.updatedAt && a.plan.topicName === b.plan.topicName;
    if (state !== null) {
      // Read-only load NEVER deletes fallback files on disk (prevents TOCTOU erasure of concurrent fallback writes).
      ownedWikiFallbacks = rawWikiFallbacks.filter(w => isOwnedCandidate(w, wikiFromState, rawWikiAttempt, sameWikiPlan));
      if (memWiki && memWiki === memWikiBeforeRead && !isOwnedCandidate(memWiki, wikiFromState, rawWikiAttempt, sameWikiPlan)) {
        this.memWikiPlans.delete(key);
        memWiki = null;
      }
    }
    const wikiExtra = [...ownedWikiFallbacks, ...(memWiki ? [memWiki] : [])];
    const rawWinningWiki = pickWinningCandidate(wikiFromState, wikiExtra, rawWikiAttempt, wikiProgressRank);
    const matchedTombstone = rawWinningWiki
      ? allTombstones.find(t => matchesWikiTombstone(rawWinningWiki, t))
      : undefined;
    const winningAttemptTombstoned = Boolean(
      rawWikiAttempt && allTombstones.some(t => t.attemptId && t.attemptId === rawWikiAttempt.id),
    );
    let wiki = rawWinningWiki;
    if (rawWinningWiki?.applied || matchedTombstone) {
      const targetAttemptId = rawWinningWiki?.attemptId ?? matchedTombstone?.attemptId;
      // Applied tombstone: clear stale state.wikiPlans and retire the completed attempt when storage is reachable.
      if (state !== null) {
        try {
          const cleared = await this.state.update(s => {
            const active = s.attempts.find(a => a.key === key && a.kind === 'wiki');
            const cur = s.wikiPlans.find(w => w.key === key);
            const matchesActive = Boolean(active && targetAttemptId && active.id === targetAttemptId);
            const matchesCur = Boolean(
              cur && (
                (rawWinningWiki && matchesWikiPlan(cur, {
                  ...(rawWinningWiki.attemptId ? { attemptId: rawWinningWiki.attemptId } : {}),
                  updatedAt: rawWinningWiki.plan.updatedAt,
                  topicName: rawWinningWiki.plan.topicName,
                }))
                || (matchedTombstone && matchesWikiTombstone(cur, matchedTombstone))
              ),
            );
            if (!matchesActive && !matchesCur) return false;
            s.wikiPlans = s.wikiPlans.filter(w => w.key !== key);
            if (targetAttemptId) {
              s.attempts = s.attempts.filter(a => !(a.key === key && a.kind === 'wiki' && a.id === targetAttemptId));
            }
            return true;
          });
          if (cleared) {
            if (this.memWikiPlans.get(key) === rawWinningWiki) this.memWikiPlans.delete(key);
            if (matchedTombstone) {
              const remainingMem = (this.memWikiTombstones.get(key) ?? []).filter(t => t !== matchedTombstone);
              if (remainingMem.length) this.memWikiTombstones.set(key, remainingMem);
              else this.memWikiTombstones.delete(key);
            }
            await this.removeFallbackWikis(
              key,
              w => Boolean(w.applied)
                && ((targetAttemptId && w.attemptId === targetAttemptId)
                  || (rawWinningWiki ? sameWikiPlan(w, rawWinningWiki) : false)),
              t => Boolean(
                (targetAttemptId && t.attemptId === targetAttemptId)
                || (rawWinningWiki && matchesWikiTombstone(rawWinningWiki, t)),
              ),
            );
          }
        } catch { /* keep tombstone until state.json is writable */ }
      }
      wiki = null;
    } else if (state !== null && memWiki && wiki === memWiki && memWiki.attemptId) {
      try {
        const flushed = await this.state.update(s => {
          const active = s.attempts.find(a => a.key === key && a.kind === 'wiki');
          const cur = s.wikiPlans.find(w => w.key === key);
          if (active && active.id === memWiki!.attemptId) {
            s.wikiPlans = [...s.wikiPlans.filter(w => w.key !== key), memWiki!];
            s.attempts = s.attempts.filter(a => !(a.key === key && a.kind === 'wiki' && a.id === memWiki!.attemptId));
            return true;
          }
          if (cur && cur.attemptId === memWiki!.attemptId && isBetterCandidate(memWiki!, cur, wikiProgressRank)) {
            s.wikiPlans = [...s.wikiPlans.filter(w => w.key !== key), memWiki!];
            return true;
          }
          return false;
        });
        if (flushed) {
          if (this.memWikiPlans.get(key) === memWiki) this.memWikiPlans.delete(key);
          await this.removeFallbackWikis(
            key,
            w => w.attemptId === memWiki!.attemptId
              && w.updatedAt <= memWiki!.updatedAt
              && !w.applied
              && (!w.pageApplied || Boolean(memWiki!.pageApplied)),
          );
        }
      } catch { /* keep in-memory copy until storage recovers */ }
    }

    let cardAttempt = rawCardAttempt;
    let wikiAttempt = rawWikiAttempt;
    // If the paid result (or its applied tombstone) was durably or in-memory recovered for the same attemptId,
    // the attempt already succeeded and must not surface a stale started/unknown lock.
    if (cardAttempt && card && card.attemptId && card.attemptId === cardAttempt.id) {
      cardAttempt = null;
    }
    if (
      wikiAttempt
      && (winningAttemptTombstoned
        || (rawWinningWiki && rawWinningWiki.attemptId && rawWinningWiki.attemptId === wikiAttempt.id))
    ) {
      wikiAttempt = null;
    }

    return {
      cardDraft: card ? structuredClone(card.draft) : null,
      savedCardPath: card?.savedPath ?? null,
      savedCardHash: card?.savedHash ?? null,
      savedCardDraftHash: card?.savedDraftHash ?? null,
      wikiPlan: wiki
        ? {
            ...(wiki.attemptId ? { attemptId: wiki.attemptId } : {}),
            plan: structuredClone(wiki.plan),
            expectedIndex: wiki.expectedIndex,
            expectedPage: wiki.expectedPage,
            wikiDir: wiki.wikiDir,
            ...(wiki.cardHash ? { cardHash: wiki.cardHash } : {}),
            ...(wiki.cardDraftHash ? { cardDraftHash: wiki.cardDraftHash } : {}),
            ...(wiki.pageApplied ? { pageApplied: true } : {}),
          }
        : null,
      cardAttempt,
      wikiAttempt,
      stateReadable: state !== null,
    };
  }

  async claimAttempt(
    key: string,
    kind: 'card' | 'wiki',
    options: { timeoutMs?: number; retryUnknown?: boolean; language?: 'zh' | 'en' } = {},
  ): Promise<string> {
    const english = options.language === 'en';
    const now = this.now();
    const nowIso = now.toISOString();
    const attemptId = crypto.randomUUID();
    const modelTimeout = Math.min(2_147_483_647, Math.max(0, options.timeoutMs ?? 90_000) || 0);
    const expiresAt = new Date(now.getTime() + 180_000 + modelTimeout).toISOString();
    const fallbackWikiState = kind === 'wiki' ? await this.readFallbackWikiState(key) : null;
    const fallbackEntries = kind === 'card'
      ? await this.readFallbackCards(key)
      : fallbackWikiState!.entries;
    const fallbackTombstones = kind === 'wiki'
      ? [...fallbackWikiState!.tombstones, ...(this.memWikiTombstones.get(key) ?? [])]
      : [];
    const memEntry = kind === 'card' ? this.memCards.get(key) : this.memWikiPlans.get(key);

    await this.state.update(state => {
      const previous = state.attempts.find(a => a.key === key && a.kind === kind);
      const completedViaFallback = Boolean(
        previous && (
          fallbackEntries.some(e => e.attemptId && e.attemptId === previous.id)
          || fallbackTombstones.some(t => t.attemptId && t.attemptId === previous.id)
          || (memEntry?.attemptId && memEntry.attemptId === previous.id)
        ),
      );
      if (previous && previous.id !== attemptId && !completedViaFallback) {
        if (previous.status === 'started' && previous.expiresAt > nowIso) {
          throw new Error(english
            ? (kind === 'card'
                ? 'A reading card model request is already in progress. Wait for it to finish.'
                : 'A Wiki fusion planning request is already in progress. Wait for it to finish.')
            : (kind === 'card'
                ? '该材料的精读卡模型请求正在进行，请等待完成。'
                : '该材料的主题 Wiki 规划请求正在进行，请等待完成。'));
        }
        if ((previous.status === 'unknown' || previous.status === 'started') && !options.retryUnknown) {
          throw new Error(english
            ? (kind === 'card'
                ? 'The previous reading card request timed out with an unknown outcome. Confirm before resending.'
                : 'The previous Wiki fusion planning request timed out with an unknown outcome. Confirm before resending.')
            : (kind === 'card'
                ? '上次精读卡模型请求结果未知（可能已计费），已暂停自动重发，请确认后再手动重发。'
                : '上次主题 Wiki 规划请求结果未知（可能已计费），已暂停自动重发，请确认后再手动重发。'));
        }
      }
      state.attempts = [
        ...state.attempts.filter(a => !(a.key === key && a.kind === kind)),
        { key, kind, id: attemptId, status: 'started', expiresAt },
      ];
    });
    return attemptId;
  }

  async recordAttemptFailure(
    key: string,
    kind: 'card' | 'wiki',
    attemptId: string,
    status: 'failed' | 'unknown',
  ): Promise<void> {
    try {
      await this.state.update(state => {
        const attempt = state.attempts.find(a => a.key === key && a.kind === kind && a.id === attemptId);
        if (attempt) attempt.status = status;
      });
    } catch {
      // Durable started marker remains in state.json to block blind auto-resend.
    }
  }

  async saveCardDraft(key: string, attemptId: string, draft: ReadingCardDraft): Promise<boolean> {
    const entry: z.infer<typeof persistedCardSchema> = {
      key,
      attemptId,
      draft: structuredClone(draft),
      savedPath: null,
      savedHash: null,
      savedDraftHash: null,
      updatedAt: this.now().toISOString(),
    };
    try {
      const removedWikiAttemptIds = new Set<string>();
      const committed = await this.state.update(state => {
        const active = state.attempts.find(a => a.key === key && a.kind === 'card');
        if (!active || active.id !== attemptId) {
          return false;
        }
        removedWikiAttemptIds.clear();
        for (const w of state.wikiPlans) {
          if (w.key === key && w.attemptId) removedWikiAttemptIds.add(w.attemptId);
        }
        const remainingPlans = state.wikiPlans.filter(w => w.key !== key);
        state.cards = trimPersistedCards(
          [...state.cards.filter(c => c.key !== key), entry],
          this.protectedCardKeys(state, remainingPlans),
        );
        state.wikiPlans = remainingPlans;
        state.attempts = state.attempts.filter(a => !(a.key === key && a.kind === 'card' && a.id === attemptId));
        return true;
      });
      if (committed) {
        if (this.memCards.get(key)?.attemptId === attemptId && this.memCards.get(key)?.savedPath === null) {
          this.memCards.delete(key);
        }
        const memWiki = this.memWikiPlans.get(key);
        if (memWiki?.attemptId && removedWikiAttemptIds.has(memWiki.attemptId)) this.memWikiPlans.delete(key);
        // Clean up ONLY the committed unsaved draft for this attemptId (never a concurrent savedPath record or newer fallback).
        await this.removeFallbackCards(key, e => e.attemptId === attemptId && e.updatedAt <= entry.updatedAt && e.savedPath === null);
        if (removedWikiAttemptIds.size > 0) {
          await this.removeFallbackWikis(key, w => Boolean(w.attemptId && removedWikiAttemptIds.has(w.attemptId)));
        }
      }
      return committed;
    } catch {
      // Preserve paid draft in memory and per-attempt fallback without overwriting another active attempt's entry.
      this.memCards.set(key, entry);
      await this.upsertFallbackCard(key, entry);
      return true;
    }
  }

  async recordCardSaved(
    key: string,
    draft: ReadingCardDraft,
    savedPath: string,
    savedHash: string,
    savedDraftHash: string,
  ): Promise<boolean> {
    const updatedAt = this.now().toISOString();
    const fallbackCards = await this.readFallbackCards(key);
    const matchingFallbacks = fallbackCards.filter(
      c => c.draft.frontmatter.card_hash === draft.frontmatter.card_hash || c.draft.frontmatter.card_hash === savedDraftHash,
    );
    const memCard = this.memCards.get(key) ?? null;
    const matchingMem = memCard && (
      memCard.draft.frontmatter.card_hash === draft.frontmatter.card_hash || memCard.draft.frontmatter.card_hash === savedDraftHash
    ) ? memCard : null;
    let existingAttemptId = matchingMem?.attemptId ?? matchingFallbacks[matchingFallbacks.length - 1]?.attemptId;
    const candidateAttemptIds = new Set<string>([
      ...(matchingMem?.attemptId ? [matchingMem.attemptId] : []),
      ...matchingFallbacks.map(c => c.attemptId).filter((id): id is string => Boolean(id)),
    ]);
    const makeFallbackEntry = (attemptId?: string): z.infer<typeof persistedCardSchema> => ({
      key,
      ...(attemptId ? { attemptId } : {}),
      draft: structuredClone(draft),
      savedPath,
      savedHash,
      savedDraftHash,
      updatedAt,
    });
    try {
      const recorded = await this.state.update(state => {
        const existing = state.cards.find(c => c.key === key);
        const activeAttempt = state.attempts.find(a => a.key === key && a.kind === 'card');
        const matchesActiveRecovered = Boolean(activeAttempt && candidateAttemptIds.has(activeAttempt.id));
        const matchesExisting = Boolean(
          existing
          && (existing.draft.frontmatter.card_hash === draft.frontmatter.card_hash
            || existing.draft.frontmatter.card_hash === savedDraftHash),
        );
        if (existing && !matchesExisting && !matchesActiveRecovered) {
          // A newer draft has already been committed for this item; never overwrite or relabel it with an older draft.
          return false;
        }
        const owningAttemptId = matchesActiveRecovered
          ? activeAttempt!.id
          : (existing?.attemptId ?? existingAttemptId);
        existingAttemptId = owningAttemptId;
        const nextCard: z.infer<typeof persistedCardSchema> = matchesExisting && existing
          ? { ...existing, draft: structuredClone(draft), savedPath, savedHash, savedDraftHash, updatedAt }
          : makeFallbackEntry(owningAttemptId);
        const remainingPlans = state.wikiPlans.filter(w => {
          if (w.key !== key) return true;
          return w.plan.cardNotePath === savedPath && (!w.cardHash || w.cardHash === savedHash);
        });
        state.cards = trimPersistedCards(
          [...state.cards.filter(c => c.key !== key), nextCard],
          this.protectedCardKeys(state, remainingPlans),
        );
        if (owningAttemptId) {
          state.attempts = state.attempts.filter(a => !(a.key === key && a.kind === 'card' && a.id === owningAttemptId));
        }
        state.wikiPlans = remainingPlans;
        return true;
      });
      if (recorded) {
        if (matchingMem) this.memCards.delete(key);
        if (existingAttemptId) {
          await this.removeFallbackCards(key, e => e.attemptId === existingAttemptId);
        } else {
          await this.removeFallbackCards(key, e => e.draft.frontmatter.card_hash === draft.frontmatter.card_hash);
        }
      }
      return recorded;
    } catch {
      const fallbackEntry = makeFallbackEntry(existingAttemptId);
      const currentMem = this.memCards.get(key);
      if (!currentMem || currentMem.draft.frontmatter.card_hash === draft.frontmatter.card_hash) {
        this.memCards.set(key, fallbackEntry);
      }
      await this.upsertFallbackCard(key, fallbackEntry);
      // Commit against authoritative state.json could not be verified during the storage outage.
      return false;
    }
  }

  async saveWikiPlan(key: string, attemptId: string, cached: PersistedWikiPlanRecord): Promise<boolean> {
    const entry: z.infer<typeof persistedWikiPlanSchema> = {
      key,
      attemptId,
      plan: structuredClone(cached.plan),
      expectedIndex: cached.expectedIndex,
      expectedPage: cached.expectedPage,
      wikiDir: cached.wikiDir,
      ...(cached.cardHash ? { cardHash: cached.cardHash } : {}),
      ...(cached.cardDraftHash ? { cardDraftHash: cached.cardDraftHash } : {}),
      pageApplied: Boolean(cached.pageApplied),
      updatedAt: this.now().toISOString(),
    };
    try {
      const committed = await this.state.update(state => {
        const active = state.attempts.find(a => a.key === key && a.kind === 'wiki');
        if (!active || active.id !== attemptId) {
          return false;
        }
        state.wikiPlans = [...state.wikiPlans.filter(w => w.key !== key), entry];
        // Update stored cardSavedHash if disk card was edited before Wiki planning.
        const card = state.cards.find(c => c.key === key);
        if (card && cached.cardHash && card.savedPath === cached.plan.cardNotePath) {
          card.savedHash = cached.cardHash;
        }
        state.attempts = state.attempts.filter(a => !(a.key === key && a.kind === 'wiki' && a.id === attemptId));
        return true;
      });
      if (committed) {
        if (this.memWikiPlans.get(key)?.attemptId === attemptId && !this.memWikiPlans.get(key)?.applied && !this.memWikiPlans.get(key)?.pageApplied) {
          this.memWikiPlans.delete(key);
        }
        // Clean up ONLY the committed unapplied plan for this attemptId, never a concurrent progress/applied update or newer fallback.
        await this.removeFallbackWikis(
          key,
          w => w.attemptId === attemptId
            && w.updatedAt <= entry.updatedAt
            && !w.applied
            && (!w.pageApplied || Boolean(entry.pageApplied)),
        );
      }
      return committed;
    } catch {
      // Preserve paid Wiki plan in memory and per-attempt fallback without overwriting another active attempt's entry.
      this.memWikiPlans.set(key, entry);
      await this.upsertFallbackWiki(key, entry);
      return true;
    }
  }

  async updateWikiPlan(
    key: string,
    cached: PersistedWikiPlanRecord,
  ): Promise<boolean> {
    const { entries: fallbackWikis, tombstones: fallbackTombstones } = await this.readFallbackWikiState(key);
    const memWiki = this.memWikiPlans.get(key) ?? null;
    const match: WikiPlanMatch = {
      ...(cached.attemptId ? { attemptId: cached.attemptId } : {}),
      updatedAt: cached.plan.updatedAt,
      topicName: cached.plan.topicName,
    };
    const matchedFallbacks = fallbackWikis.filter(w => matchesWikiPlan(w, match));
    const matchedMem = memWiki && matchesWikiPlan(memWiki, match) ? memWiki : null;
    let owningAttemptId = cached.attemptId ?? matchedMem?.attemptId ?? matchedFallbacks[matchedFallbacks.length - 1]?.attemptId;
    const candidateAttemptIds = new Set<string>([
      ...(cached.attemptId ? [cached.attemptId] : []),
      ...(matchedMem?.attemptId ? [matchedMem.attemptId] : []),
      ...matchedFallbacks.map(w => w.attemptId).filter((id): id is string => Boolean(id)),
    ]);
    const entryUpdatedAt = this.now().toISOString();
    const makeEntry = (attemptId?: string): z.infer<typeof persistedWikiPlanSchema> => ({
      key,
      ...(attemptId ? { attemptId } : {}),
      plan: structuredClone(cached.plan),
      expectedIndex: cached.expectedIndex,
      expectedPage: cached.expectedPage,
      wikiDir: cached.wikiDir,
      ...(cached.cardHash ? { cardHash: cached.cardHash } : {}),
      ...(cached.cardDraftHash ? { cardDraftHash: cached.cardDraftHash } : {}),
      pageApplied: Boolean(cached.pageApplied),
      updatedAt: entryUpdatedAt,
    });
    const probeEntry = makeEntry(owningAttemptId);
    const isAlreadyTombstoned = (
      entries: readonly z.infer<typeof persistedWikiPlanSchema>[],
      tombstones: readonly WikiTombstone[],
    ): boolean => {
      const curMem = this.memWikiPlans.get(key);
      const memT = this.memWikiTombstones.get(key) ?? [];
      return Boolean(
        (curMem && matchesWikiPlan(curMem, match) && curMem.applied)
        || entries.some(w => matchesWikiPlan(w, match) && Boolean(w.applied))
        || tombstones.some(t => matchesWikiTombstone(probeEntry, t))
        || memT.some(t => matchesWikiTombstone(probeEntry, t)),
      );
    };
    if (isAlreadyTombstoned(fallbackWikis, fallbackTombstones)) {
      return false;
    }
    try {
      const updated = await this.state.update(state => {
        const existing = state.wikiPlans.find(w => w.key === key);
        const active = state.attempts.find(a => a.key === key && a.kind === 'wiki');
        const matchesExisting = Boolean(existing && matchesWikiPlan(existing, match));
        const matchesActiveRecovered = Boolean(active && candidateAttemptIds.has(active.id));
        if (!matchesExisting && !matchesActiveRecovered) {
          // Plan was already cleared/applied or superseded; never resurrect it.
          return false;
        }
        owningAttemptId = matchesActiveRecovered
          ? active!.id
          : (existing?.attemptId ?? owningAttemptId);
        state.wikiPlans = [...state.wikiPlans.filter(w => w.key !== key), makeEntry(owningAttemptId)];
        if (owningAttemptId) {
          state.attempts = state.attempts.filter(a => !(a.key === key && a.kind === 'wiki' && a.id === owningAttemptId));
        }
        return true;
      });
      if (updated) {
        // Re-check fallback tombstones AFTER primary write: if a tombstone was persisted while this
        // delayed update was in flight, immediately flush-clear the stale plan from state.json and return false.
        const postFb = await this.readFallbackWikiState(key);
        if (isAlreadyTombstoned(postFb.entries, postFb.tombstones)) {
          await this.state.update(state => {
            const cur = state.wikiPlans.find(w => w.key === key);
            if (cur && matchesWikiPlan(cur, match)) {
              state.wikiPlans = state.wikiPlans.filter(w => w.key !== key);
            }
            if (owningAttemptId) {
              state.attempts = state.attempts.filter(a => !(a.key === key && a.kind === 'wiki' && a.id === owningAttemptId));
            }
          }).catch(() => {});
          return false;
        }
        const curMem = this.memWikiPlans.get(key);
        if (curMem && matchesWikiPlan(curMem, match) && !curMem.applied) {
          this.memWikiPlans.delete(key);
        }
        // Remove ONLY the matching unapplied fallback entry; never delete a newer active attempt or applied tombstone.
        await this.removeFallbackWikis(
          key,
          w => (matchesWikiPlan(w, match) || Boolean(owningAttemptId && w.attemptId === owningAttemptId))
            && w.updatedAt <= entryUpdatedAt
            && !w.applied
            && (!w.pageApplied || Boolean(cached.pageApplied)),
        );
      }
      return updated;
    } catch {
      const entry = makeEntry(owningAttemptId);
      const currentMem = this.memWikiPlans.get(key);
      const currentMemTombstones = this.memWikiTombstones.get(key) ?? [];
      if (
        (currentMem && matchesWikiPlan(currentMem, match) && currentMem.applied)
        || currentMemTombstones.some(t => matchesWikiTombstone(entry, t))
      ) {
        return false;
      }
      const staged = await this.upsertFallbackWiki(key, entry);
      if (!staged) {
        return false;
      }
      const latestMem = this.memWikiPlans.get(key);
      if (!latestMem || (matchesWikiPlan(latestMem, match) && !latestMem.applied)) {
        this.memWikiPlans.set(key, entry);
      }
      return true;
    }
  }

  async clearWikiPlan(key: string, match?: WikiPlanMatch): Promise<void> {
    const fallbackWikis = await this.readFallbackWikis(key);
    const memWiki = this.memWikiPlans.get(key) ?? null;
    const matchedFallbacks = fallbackWikis.filter(w => matchesWikiPlan(w, match));
    const matchedMem = memWiki && matchesWikiPlan(memWiki, match) ? memWiki : null;
    const candidateAttemptIds = new Set<string>([
      ...(match?.attemptId ? [match.attemptId] : []),
      ...(matchedMem?.attemptId ? [matchedMem.attemptId] : []),
      ...matchedFallbacks.map(w => w.attemptId).filter((id): id is string => Boolean(id)),
    ]);
    let capturedExisting: z.infer<typeof persistedWikiPlanSchema> | null = null;
    let stateCleared = false;
    let stateError: unknown;
    try {
      await this.state.update(state => {
        const existing = state.wikiPlans.find(w => w.key === key);
        const active = state.attempts.find(a => a.key === key && a.kind === 'wiki');
        const matchesActiveRecovered = Boolean(active && candidateAttemptIds.has(active.id));
        if (existing && !matchesWikiPlan(existing, match) && !matchesActiveRecovered) {
          return;
        }
        if (existing && matchesWikiPlan(existing, match)) {
          capturedExisting = structuredClone(existing);
        }
        state.wikiPlans = state.wikiPlans.filter(w => w.key !== key);
        const attemptIdToClear = matchesActiveRecovered
          ? active!.id
          : (existing?.attemptId
              ?? matchedMem?.attemptId
              ?? matchedFallbacks[matchedFallbacks.length - 1]?.attemptId
              ?? match?.attemptId);
        if (attemptIdToClear) {
          state.attempts = state.attempts.filter(a => !(a.key === key && a.kind === 'wiki' && a.id === attemptIdToClear));
        }
      });
      stateCleared = true;
    } catch (error) {
      stateError = error;
      stateCleared = false;
    }
    if (stateCleared) {
      const curMem = this.memWikiPlans.get(key);
      if (curMem && (!match || matchesWikiPlan(curMem, match))) {
        this.memWikiPlans.delete(key);
      }
      if (!match) {
        this.memWikiTombstones.delete(key);
      } else {
        const remainingMem = (this.memWikiTombstones.get(key) ?? []).filter(t => !(
          (match.attemptId && t.attemptId === match.attemptId)
          || (match.updatedAt && match.topicName && t.updatedAt === match.updatedAt && t.topicName === match.topicName)
        ));
        if (remainingMem.length) this.memWikiTombstones.set(key, remainingMem);
        else this.memWikiTombstones.delete(key);
      }
      await this.removeFallbackWikis(
        key,
        w => matchesWikiPlan(w, match),
        t => !match
          || Boolean(match.attemptId && t.attemptId === match.attemptId)
          || Boolean(match.updatedAt && match.topicName && t.updatedAt === match.updatedAt && t.topicName === match.topicName),
      );
      return;
    }
    // State read or write failed: NEVER delete the fallback while state.json may still hold the plan or active lock,
    // and NEVER overwrite a newer plan in `this.memWikiPlans`!
    // Stage a durable tombstone; if BOTH primary and fallback writes fail, throw so callers know persistence failed.
    const clearedAt = this.now().toISOString();
    const sourceEntry = matchedMem ?? matchedFallbacks[matchedFallbacks.length - 1] ?? capturedExisting;
    const tombstone: WikiTombstone = {
      key,
      ...(sourceEntry?.attemptId ?? match?.attemptId ? { attemptId: sourceEntry?.attemptId ?? match?.attemptId } : {}),
      ...(sourceEntry?.plan.updatedAt ?? match?.updatedAt ? { updatedAt: sourceEntry?.plan.updatedAt ?? match?.updatedAt } : {}),
      ...(sourceEntry?.plan.topicName ?? match?.topicName ? { topicName: sourceEntry?.plan.topicName ?? match?.topicName } : {}),
      clearedAt,
    };
    const prevMemTombstones = this.memWikiTombstones.get(key) ?? [];
    this.memWikiTombstones.set(key, [...prevMemTombstones, tombstone].slice(-20));
    let fallbackPersisted = false;
    let fallbackError: unknown;
    if (sourceEntry) {
      const appliedEntry: z.infer<typeof persistedWikiPlanSchema> = {
        ...sourceEntry,
        pageApplied: true,
        applied: true,
        updatedAt: clearedAt,
      };
      const curMem = this.memWikiPlans.get(key);
      if (!curMem || matchesWikiPlan(curMem, match)) {
        this.memWikiPlans.set(key, appliedEntry);
      }
      try {
        await this.upsertFallbackWiki(key, appliedEntry);
        fallbackPersisted = true;
      } catch (err) {
        fallbackError = err;
      }
    }
    try {
      await this.upsertFallbackWikiTombstone(key, tombstone);
      fallbackPersisted = true;
    } catch (err) {
      fallbackError = err;
    }
    if (!fallbackPersisted) {
      throw fallbackError ?? stateError ?? new Error('Unable to persist Wiki plan clear state.');
    }
  }
}
