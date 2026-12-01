import { candidateSchema, searchResultSchema, type ExplorationCandidate } from '../core/exploration';
import { discoveryLinkKey, discoveryLookbackDays } from '../core/daily-discovery';
import { maxDiscoveryCandidates, type DiscoveryTopic } from '../core/discovery-topics';
import { hash } from '../core/model';
import { candidateUrl } from './exploration-search';
import { fetchFeed } from './feed-fetch';
import { parseRss } from './rss';

const publications: { name: string; url: string; topic?: DiscoveryTopic; podcast?: boolean }[] = [
  { name: 'BBC Technology', url: 'https://feeds.bbci.co.uk/news/technology/rss.xml', topic: 'industry' },
  { name: 'BBC Business', url: 'https://feeds.bbci.co.uk/news/business/rss.xml', topic: 'business' },
  { name: 'BBC Education', url: 'https://feeds.bbci.co.uk/news/education/rss.xml' },
  { name: 'MIT News · Artificial intelligence', url: 'https://news.mit.edu/rss/topic/artificial-intelligence2', topic: 'ai' },
  { name: 'MIT News · Brain and cognitive sciences', url: 'https://news.mit.edu/rss/topic/brain-cognitive', topic: 'cognition' },
  { name: 'IEEE Spectrum', url: 'https://spectrum.ieee.org/feeds/feed.rss', topic: 'applied-tech' },
  { name: 'MIT Technology Review', url: 'https://www.technologyreview.com/feed/' },
  { name: 'Class Central', url: 'https://www.classcentral.com/report/feed/', topic: 'youth' },
  { name: 'Edutopia', url: 'https://www.edutopia.org/rss.xml' },
  { name: 'NPR Life Kit', url: 'https://feeds.npr.org/510338/podcast.xml', podcast: true },
  { name: 'The Verge', url: 'https://www.theverge.com/rss/index.xml', topic: 'industry' },
  { name: 'Quanta Magazine', url: 'https://www.quantamagazine.org/feed/' },
  { name: '少数派', url: 'https://sspai.com/feed' },
  { name: '量子位', url: 'https://www.qbitai.com/feed', topic: 'ai' },
  { name: '阮一峰的网络日志', url: 'https://www.ruanyifeng.com/blog/atom.xml', topic: 'applied-tech' },
  { name: 'Fast Company', url: 'https://www.fastcompany.com/latest/rss' },
];

export async function searchPublicReading(readFeed = fetchFeed, now = new Date(), page = 1) {
  const after = now.getTime() - discoveryLookbackDays * 86_400_000;
  const settled = await Promise.allSettled(publications.map(async source => {
    const response = await readFeed(source.url, { signal: AbortSignal.timeout(9_000) });
    if (response.status !== 200) throw new Error('没有新的页面响应');
    const items = parseRss(response.body, response.url, false, { platform: 'rss', kind: source.podcast ? 'podcast' : undefined });
    const matching = items.filter(item => item.publishedAt && Date.parse(item.publishedAt) >= after && Date.parse(item.publishedAt) <= now.getTime());
    const candidates: ExplorationCandidate[] = [];
    for (const item of matching.sort((a, b) => b.publishedAt!.localeCompare(a.publishedAt!)).slice(0, 45)) {
      const url = candidateUrl(item.url);
      const excerpt = item.summary.slice(0, 800);
      if (!url || excerpt.length < 40 || excerpt.toLowerCase() === item.title.toLowerCase() || /^(?:sponsored\b|advertorial\b|广告[ ：:]|推广[ ：:])/i.test(item.title)) continue;
      candidates.push(candidateSchema.parse({ id: await hash(url), url, title: item.title, source: source.name, topicHint: source.topic, date: item.publishedAt, dateKind: 'published', coverage: 'search-excerpt', excerpt, evidence: [excerpt], query: 'public publication feed' }));
    }
    return candidates;
  }));
  const groups: ExplorationCandidate[][] = [];
  const warnings: string[] = [];
  const snapshots = [];
  for (const [index, result] of settled.entries()) {
    const source = publications[index]!;
    if (result.status === 'rejected') {
      warnings.push(`${source.name} 公开更新未读取`);
      continue;
    }
    groups.push(result.value);
    snapshots.push({ source: source.name, query: 'public publication feed', json: JSON.stringify({ feed: source.url, candidates: result.value.map(({ url, title, excerpt, date }) => ({ url, title, excerpt, date })) }) });
  }
  const candidates: ExplorationCandidate[] = [];
  const seen = new Set<string>();
  const skip=(page-1)*maxDiscoveryCandidates;
  while (groups.some(group => group.length) && candidates.length < maxDiscoveryCandidates) {
    for (const group of groups) {
      const candidate = group.shift();
      if (!candidate) continue;
      const key = discoveryLinkKey(candidate.url);
      if (seen.has(key)) continue;
      seen.add(key);
      if(seen.size<=skip)continue;
      candidates.push(candidate);
      if (candidates.length === maxDiscoveryCandidates) break;
    }
  }
  return searchResultSchema.parse({ candidates, warnings: warnings.slice(0, 8), snapshots, credits: 0 });
}
