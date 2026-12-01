import { searchResultSchema, type ExplorationSearchResult, type ExplorationCandidate } from './exploration';
import { maxDiscoveryCandidates } from './discovery-topics';
import { discoveryLinkKey } from './daily-discovery';

/** Preserve raw receipts and separate provider billing. Round-robin candidates
 * so an abundant X result cannot crowd out other discovery channels. */
export function mergeExplorationSearch(web: ExplorationSearchResult, x: ExplorationSearchResult): ExplorationSearchResult {
  const groups = [web.candidates.slice(), x.candidates.slice()], candidates: ExplorationCandidate[] = [], seen = new Set<string>();
  while (candidates.length < 24) {
    let remaining = false;
    for (const group of groups) {
      const candidate = group.shift(); if (!candidate) continue; remaining = true;
      if (seen.has(candidate.id)) continue; seen.add(candidate.id); candidates.push(candidate);
      if (candidates.length === 24) break;
    }
    if (!remaining) break;
  }
  return searchResultSchema.parse({ candidates, warnings: [...x.warnings, ...web.warnings].slice(0,8), snapshots: [...web.snapshots,...x.snapshots].slice(0,14), credits: web.credits, modelUsage: web.modelUsage, xUsage: x.xUsage, freeXUsage: x.freeXUsage });
}

export function mergeDailySearch(web: ExplorationSearchResult, x: ExplorationSearchResult, publications: ExplorationSearchResult): ExplorationSearchResult {
  const candidates: ExplorationCandidate[] = [];
  const seen = new Set<string>();
  const groups = [web.candidates, x.candidates, publications.candidates];
  for (let row = 0; row < Math.max(...groups.map(group => group.length)) && candidates.length < maxDiscoveryCandidates; row++) {
    for (const group of groups) {
      const item = group[row];
      if (!item) continue;
      const key = discoveryLinkKey(item.url);
      if (seen.has(key)) continue;
      seen.add(key);
      candidates.push(item);
      if (candidates.length === maxDiscoveryCandidates) break;
    }
  }
  return searchResultSchema.parse({ candidates, warnings: [...web.warnings, ...x.warnings, ...publications.warnings].slice(0, 8),
    snapshots: [...publications.snapshots, ...web.snapshots, ...x.snapshots].slice(0, 32), credits: web.credits,
    modelUsage: web.modelUsage, xUsage: x.xUsage, freeXUsage: x.freeXUsage });
}
