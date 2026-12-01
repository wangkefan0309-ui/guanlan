import { z } from 'zod';
import { projectCandidate, projectSearchRequest, projectSearchResult, repositoryName } from '../core/project-report';
import { searchTransport, type SearchTransport } from './exploration-search';

const githubRepository = z.object({
  full_name: repositoryName, description: z.string().nullable(),
  stargazers_count: z.number().int().nonnegative(), created_at: z.iso.datetime(), pushed_at: z.iso.datetime(),
  archived: z.boolean(), fork: z.boolean(), private: z.boolean(),
});
const searchPage = z.object({ items: z.array(z.unknown()).max(50) });
const readmeResponse = z.object({ content: z.string().max(1_800_000), encoding: z.literal('base64') });
type Repository = z.infer<typeof githubRepository>;
const dayMs = 86_400_000;
const interestTopics = [
  [/学生|教育|学习|study|learning|education/i,'education'],
  [/人工智能|大模型|机器学习|\bai\b|\bllm\b/i,'artificial-intelligence'],
  [/生产力|习惯|效率|productivity|workflow/i,'productivity'],
  [/游戏|gaming|game development/i,'game-development'],
  [/商业|创业|business|finance/i,'finance'],
  [/写作|笔记|知识库|note taking|writing/i,'note-taking'],
] as const;

function readableReadme(markdown: string) {
  return markdown.slice(0, 48_000).replace(/<!--[\s\S]*?-->/g, '').replace(/\[?!\[[^\]]*\]\([^\n]*?\)(?:\]\([^\n]*?\))?/g, '')
    .replace(/<[^>\n]{1,500}>/g, ' ').replace(/\[([^\]]+)\]\([^\n]*?\)/g, '$1').replace(/\n{3,}/g, '\n\n').trim().slice(0, 5200);
}

export async function searchProjects(input: unknown, transport: SearchTransport = searchTransport, now = new Date()) {
  const request = projectSearchRequest.parse(input);
  const observations = new Map(request.x.filter(lead => {
    const age = now.getTime() - Date.parse(lead.date);
    return age >= 0 && age <= 14 * dayMs && (lead.likes >= 10 || lead.reposts >= 3);
  }).map(lead => [lead.repository.toLowerCase(), lead]));
  const excluded = new Set(request.exclude.map(value => value.toLowerCase()));
  const created = new Date(now.getTime() - 45 * dayMs).toISOString().slice(0, 10);
  const pushed = new Date(now.getTime() - 21 * dayMs).toISOString().slice(0, 10);
  const prefix = `is:public fork:false archived:false stars:>=30 created:>=${created} pushed:>=${pushed}`;
  const interests=interestTopics.filter(([pattern])=>pattern.test(request.interest)).map(([,topic])=>topic);
  const topics=[...new Set([...interests,'productivity','education'])].slice(0,2);
  const queries = [...topics.map(topic=>prefix+' topic:'+topic), prefix];
  const github = async (path: string) => JSON.parse(await transport(new URL(path, 'https://api.github.com'))) as unknown;
  const jobs = [
    ...[...observations.values()].filter(lead => !excluded.has(lead.repository.toLowerCase())).slice(0, 3)
      .map(async lead => [githubRepository.parse(await github('/repos/' + lead.repository))]),
    ...queries.map(async q => {
      const path = '/search/repositories?' + new URLSearchParams({ q, sort: 'stars', order: 'desc', per_page: '18' });
      return searchPage.parse(await github(path)).items.flatMap(item => {
        const parsed = githubRepository.safeParse(item);
        return parsed.success ? [parsed.data] : [];
      });
    }),
  ];
  const results = await Promise.allSettled(jobs), warnings: string[] = [];
  if (results.some(result => result.status === 'rejected')) warnings.push('有些 GitHub 热度线索没有读到。');
  const groups = results.flatMap(result => result.status === 'fulfilled' ? [result.value] : []);
  const pool: Repository[] = [];
  const seen = new Set(excluded);
  for (let row = 0; row < Math.max(0, ...groups.map(group => group.length)) && pool.length < 9; row++) {
    for (const group of groups) {
      const item = group[row];
      if (!item || item.private || item.fork || item.archived || !item.description) continue;
      const key = item.full_name.toLowerCase(), age = now.getTime() - Date.parse(item.created_at), idle = now.getTime() - Date.parse(item.pushed_at);
      if (seen.has(key) || age < 0 || idle < 0) continue;
      if (observations.has(key) ? idle > 90 * dayMs : age > 46 * dayMs || idle > 22 * dayMs || item.stargazers_count < 30) continue;
      seen.add(key);
      pool.push(item);
      if (pool.length === 9) break;
    }
  }
  const checked = await Promise.allSettled(pool.map(async item => {
    const response = readmeResponse.parse(await github(`/repos/${item.full_name}/readme`));
    const readme = readableReadme(Buffer.from(response.content, 'base64').toString('utf8'));
    return projectCandidate.parse({ repository: item.full_name, description: item.description?.slice(0, 400) ?? '', stars: item.stargazers_count,
      createdAt: item.created_at, pushedAt: item.pushed_at, observedAt: now.toISOString(), readme, x: observations.get(item.full_name.toLowerCase()) });
  }));
  if (checked.some(result => result.status === 'rejected')) warnings.push('有些项目的说明没有读到，已跳过。');
  return projectSearchResult.parse({ candidates: checked.flatMap(result => result.status === 'fulfilled' ? [result.value] : []).slice(0, 6), warnings });
}
