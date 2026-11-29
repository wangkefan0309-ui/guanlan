import { describe, expect, it } from 'vitest';
import { type ExplorationCandidate, type ExplorationEntry, selectExploration } from '../src/core/exploration';
import { type FileStore } from '../src/core/model';
import { defaultXProfile, parseXProfile, type XGroup } from '../src/core/x-profile';
import { freeXRequestSchema } from '../src/core/free-x-contract';
import { socialDataRequestSchema } from '../src/core/socialdata-contract';
import { FreeXDiscovery } from '../src/server/free-x';
import { SocialDataDiscovery } from '../src/server/socialdata';

const today = new Date('2026-11-29T01:00:00Z');
const testKey = 'fixture-key-only';
const singleGroup: XGroup = { name: 'Tools', section: 'technology', terms: ['compiler'], limit: 4 };

class Files implements FileStore {
  readonly values = new Map<string, string>();
  async read(name: string) { return this.values.get(name) ?? null; }
  async write(name: string, value: string, expected?: string | null) {
    if (expected !== undefined && expected !== await this.read(name)) throw new Error('Concurrent change');
    this.values.set(name, value);
  }
  async readBinary() { return null; }
  async writeBinary() { throw new Error('Unused by provider'); }
}

function posts(group: number) {
  return Array.from({ length: 20 }, (_, n) => ({
    id_str: String(10000 + group * 100 + n), tweet_created_at: today.toISOString(),
    full_text: 'This observed source describes a test of the method and explains its measured result. Example ' + n,
    user: { screen_name: 'author' + group + '_' + n }, favorite_count: 250 - n, retweet_count: 3, reply_count: 1,
  }));
}

function harness(provider: 'free' | 'paid') {
  const files = new Files(), calls: string[] = [];
  const search = async (query: string) => {
    const group = calls.length;
    calls.push(query);
    return JSON.stringify({ ok: true, tweets: posts(group), raw: { fixture: true } });
  };
  const api = provider === 'free'
    ? new FreeXDiscovery(files, { ready: async () => ({ configured: true, reason: '' }), search, login: async () => {} }, () => today)
    : new SocialDataDiscovery(files, async query => ({ status: 200, text: await search(query) }), () => today);
  return {
    files, calls,
    search: (groups: XGroup[]) => api.search({
      groups, topics: [...new Set(groups.map(group => group.section))], ...(provider === 'paid' ? { key: testKey } : {}),
    }),
  };
}

function pick(candidates: ExplorationCandidate[], groups: XGroup[], fill = false) {
  const entries: ExplorationEntry[] = candidates.map(candidate => {
    const section = groups[Number(candidate.source.match(/author(\d+)/)?.[1] ?? 0)]?.section ?? groups[0]!.section;
    return { id: candidate.id, score: 84, section, label: 'PASS', kind: 'learning', event: '',
      reason: 'Fixture with source evidence', uncertainty: '', quoteIndex: 0 };
  });
  return selectExploration(entries, candidates, new Set(), '2026-11-29',
    groups.reduce((sum, group) => sum + group.limit, 0), [...new Set(groups.map(group => group.section))], groups, fill);
}

describe.each(['free', 'paid'] as const)('%s X source with a personal profile', provider => {
  it.each([parseXProfile(defaultXProfile), parseXProfile('Core | 8 | technology | compiler\nMind | 2 | growth | cognition\nHome | 2 | life | art')].map(groups => [groups]))(
    'can satisfy each configured quota from real candidates without exceeding three source requests', async groups => {
      const source = harness(provider), result = await source.search(groups);
      const chosen = new Set(pick(result.candidates, groups));
      const counts = groups.map((_, index) => result.candidates.filter(c => chosen.has(c.id) && c.source.startsWith('X · @author' + index + '_')).length);
      expect(counts).toEqual(groups.map(group => group.limit));
      const cached = await source.search(groups);
      expect(pick(cached.candidates, groups)).toEqual([...chosen]);
      expect(source.calls).toHaveLength(groups.length);
    });

  it('keeps source group identity when the accepted search expression exceeds the candidate query display limit', async () => {
    const terms = Array.from({ length: 6 }, (_, i) => 'term' + String.fromCharCode(97 + i).repeat(40));
    const groups = [{ ...singleGroup, limit: 1, terms }];
    const source = harness(provider), result = await source.search(groups);
    expect(source.calls[0]!.length).toBeGreaterThan(240);
    expect(pick(result.candidates, groups)).toHaveLength(1);
  });

  it('does not spend the day’s batch on a locally invalid author expression', async () => {
    const source = harness(provider);
    await expect(source.search([{ ...singleGroup, terms: ['@bad handle'] }])).rejects.toThrow();
    expect(source.calls).toHaveLength(0);
    const result = await source.search([singleGroup]);
    expect(source.calls).toHaveLength(1);
    expect(pick(result.candidates, [singleGroup])).toHaveLength(4);
  });
});

it('applies name, total count and author validation equally at both HTTP contracts', () => {
  for (const groups of [
    [{ ...singleGroup, limit: 12 }, { ...singleGroup, name: 'Spare', limit: 12 }],
    [singleGroup, { ...singleGroup, name: singleGroup.name.toUpperCase() }],
    [{ ...singleGroup, terms: ['@bad handle'] }],
  ]) {
    expect(freeXRequestSchema.safeParse({ groups, topics: ['technology'] }).success).toBe(false);
    expect(socialDataRequestSchema.safeParse({ groups, topics: ['technology'], key: testKey }).success).toBe(false);
  }
});

it('keeps the paid daily cache while preventing unmatched old queries from filling a replacement profile', async () => {
  const source = harness('paid');
  const first = await source.search([singleGroup]);
  const replacement = [{ ...singleGroup, name: 'Space', terms: ['orbital astronomy'] }];
  const cached = await source.search(replacement);
  expect(source.calls).toHaveLength(1);
  expect(cached.xUsage?.cached).toBe(true);
  expect(cached.xUsage?.monthlyAccountedUsd).toBe(first.xUsage?.monthlyAccountedUsd);
  expect(pick(cached.candidates, replacement, true)).toEqual([]);
});

it('retains paid cost reservations for a timeout across restarts and interest changes', async () => {
  const files = new Files();
  let calls = 0, now = today;
  const transport = async () => { calls++; throw new Error('Response timed out'); };
  const api = new SocialDataDiscovery(files, transport, () => now);
  await api.search({ key: testKey, topics: ['technology'], groups: [singleGroup] });
  const restored = new SocialDataDiscovery(files, transport, () => now);
  now = new Date('2026-11-30T01:00:00Z');
  await restored.search({ key: testKey, topics: ['technology'], groups: [{ ...singleGroup, terms: ['another interest'] }] });
  expect(calls).toBe(1);
  expect(await restored.status()).toMatchObject({ paused: true, reservedUsd: 0.1, spentUsd: 0 });
});

it('retains the paid reservation if an upstream gateway times out before confirming billing', async () => {
  const files = new Files();
  let calls = 0, now = today;
  const api = new SocialDataDiscovery(files, async () => { calls++; return { status: 504, text: '' }; }, () => now);
  await api.search({ key: testKey, topics: ['technology'], groups: [singleGroup] });
  now = new Date('2026-11-30T01:00:00Z');
  await api.search({ key: testKey, topics: ['technology'], groups: [singleGroup] });
  expect(calls).toBe(1);
  expect(await api.status()).toMatchObject({ reservedUsd: 0.1, paused: true });
});
