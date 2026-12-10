import { describe, expect, it, vi } from 'vitest';
import { DirectFetchError, safeFetch, type DirectFetchRequest, type HttpTransport } from '../src/core/direct-fetch';
import { collectRepoSourceEvidence, fetchGithubCandidates, GithubTeardownStore, teardownGithubRepo, type GithubCandidate } from '../src/core/github-teardown';
import type { ChatPostTransport } from '../src/core/reader-chat';
import { CasFiles, httpReply, jsonCompletion, modelConfig } from './phase3-fixtures';

const token = 'github_pat_UnitTestNeverPersist';
const now = new Date('2026-12-04T08:00:00.000Z');
const pinnedSha = 'a'.repeat(40);
const treeSha = 'b'.repeat(40);
const statePath = 'Guanlan/_工作台/github-v2/state.json';
const project: GithubCandidate = {
  repoFullName: 'studio/queue-lab', url: 'https://github.com/studio/queue-lab', description: 'A retryable job queue',
  sources: ['github-search'], stars: 50, language: 'TypeScript',
};

const sourceFile = (text: string) => ({ encoding: 'base64', content: Buffer.from(text).toString('base64') });
const githubSearchRow = (repository: string, description = 'A project with an implementation') => ({
  full_name: repository, description, stargazers_count: 50, language: 'TypeScript',
  pushed_at: '2026-12-03T08:00:00.000Z', archived: false, fork: false, private: false,
});
const modelTeardown = {
  painPoint: 'Lost acknowledgements cause unsafe retries.',
  architecture: 'README Architecture describes a worker queue. src/runner.ts is its observed entry point.',
  gettingStarted: 'The README tells readers to run npm test.',
  designLessons: ['Give a retry an identifier.'],
  markdown: '## Architecture\nThe runner in src/runner.ts handles the queue.',
};

function evidenceTransport(
  overrides?: (request: DirectFetchRequest) => ReturnType<typeof httpReply> | undefined,
): HttpTransport {
  return async request => {
    const overridden = overrides?.(request);
    if (overridden) return overridden;
    const { url } = request;
    const parsed = new URL(url);
    const repo = '/repos/studio/queue-lab';
    if (parsed.pathname === repo) return httpReply(url, { default_branch: 'release/next', private: false, visibility: 'public' });
    if (parsed.pathname === repo + '/commits/release%2Fnext') return httpReply(url, { sha: pinnedSha, commit: { tree: { sha: treeSha } } });
    if (parsed.pathname === repo + '/git/trees/' + treeSha) return httpReply(url, {
      tree: [
        { path: 'src', type: 'tree' }, { path: 'src/runner.ts', type: 'blob' },
        { path: 'src/internal/hidden.ts', type: 'blob' }, { path: 'package.json', type: 'blob' },
        { path: 'go.mod', type: 'blob' }, { path: '../requirements.txt', type: 'blob' },
      ],
      truncated: false,
    });
    if (parsed.pathname === repo + '/readme') {
      return httpReply(url, sourceFile('# Queue Lab\n' + 'Introductory history about the queue. '.repeat(300)
        + '\n## Architecture\nUse a worker queue. ' + token + '\n## Quick start\nRun npm test.'));
    }
    if (parsed.pathname === repo + '/contents/package.json') return httpReply(url, sourceFile('{"name":"queue-lab","dependencies":{"retry":"1.0.0"}}'));
    if (parsed.pathname === repo + '/releases/latest') return httpReply(url, {
      tag_name: 'v1.2.0', name: 'Retry fixes', body: 'Fixed retry acknowledgements. ' + token, published_at: '2026-12-01T00:00:00Z',
    });
    throw new Error('Unexpected request');
  };
}

describe('GitHub candidate board', () => {
  it('combines Show HN, Search and Trending, deduplicates repos, and rejects lists and dismissed repos', async () => {
    const transport = vi.fn<HttpTransport>(async ({ url }) => {
      const parsed = new URL(url);
      if (parsed.hostname === 'hn.algolia.com') {
        expect(parsed.searchParams.get('tags')).toBe('show_hn');
        return httpReply(url, { hits: [
          { title: 'Show HN: Queue design', url: 'https://github.com/Studio/Queue-Lab', points: 15, created_at: '2026-12-01T00:00:00Z' },
          { title: 'Show HN: New database', story_text: '<a href="https://github.com/labs/sqlite-project">github</a>', points: 12 },
          { title: 'Show HN: Shared bookmarks', url: 'https://github.com/team/awesome-bookmarks' },
        ] });
      }
      if (parsed.hostname === 'api.github.com') return httpReply(url, { items: [
        githubSearchRow(project.repoFullName, 'Queue retries ' + token), githubSearchRow('TEAM/dismissed'),
        githubSearchRow('team/knowledge-links', 'A curated list of programming links'),
        { ...githubSearchRow('team/internal'), private: true },
        ...Array.from({ length: 8 }, (_, i) => githubSearchRow('team/new-project-' + i)),
      ] });
      return httpReply(url, '<article class="Box-row"><h2><a href="/horizon/measurement">Repo</a></h2>'
        + '<p>Queue measurement</p><span itemprop="programmingLanguage">Go</span>'
        + '<a href="/horizon/measurement/stargazers">1,200</a></article>');
    });
    const board = await fetchGithubCandidates(transport, { githubToken: ' ' + token + ' ', interests: 'queue', excludeRepos: ['team/DISMISSED'], limit: 8, now });
    expect(board.candidates).toHaveLength(8);
    expect(board.candidates[0]).toMatchObject({ repoFullName: 'studio/queue-lab', language: 'TypeScript', stars: 50, sources: ['show-hn', 'github-search'] });
    expect(board.candidates).toContainEqual(expect.objectContaining({ repoFullName: 'horizon/measurement', language: 'Go', stars: 1_200 }));
    expect(new Set(board.candidates.map(candidate => candidate.repoFullName.toLowerCase())).size).toBe(8);
    expect(board.candidates.some(candidate => /awesome|dismissed|knowledge-links|internal/i.test(candidate.repoFullName))).toBe(false);
    expect(board.sourceDiagnostics).toEqual([
      { source: 'show-hn', status: 'ok', count: 2 },
      { source: 'github-search', status: 'ok', count: 10 },
      { source: 'github-trending', status: 'ok', count: 1 },
    ]);
    expect(JSON.stringify(board)).not.toContain(token);
    for (const [request] of transport.mock.calls) {
      expect(request.headers?.authorization).toBe(new URL(request.url).origin === 'https://api.github.com' ? 'Bearer ' + token : undefined);
    }
  });

  it('keeps Show HN usable when anonymous GitHub Search returns 403 and gives an optional PAT hint', async () => {
    const transport = vi.fn<HttpTransport>(async ({ url }) => url.includes('algolia')
      ? httpReply(url, { hits: [{ title: 'Show HN: A small queue', url: project.url }] })
      : httpReply(url, { message: 'Rate limit exceeded' }, { status: 403 }));
    const board = await fetchGithubCandidates(transport, { includeTrending: false, now });
    expect(board.candidates).toMatchObject([{ repoFullName: project.repoFullName, sources: ['show-hn'] }]);
    expect(board.sourceDiagnostics[1]).toMatchObject({ source: 'github-search', status: 'error', message: expect.stringContaining('personal access token') });
    expect(transport).toHaveBeenCalledTimes(2);
  });

  it('drops Github authorization on redirects, non-GitHub origins and invalid header values', async () => {
    const redirect = vi.fn<HttpTransport>(async ({ url }) => url === 'https://api.github.com/first'
      ? httpReply(url, '', { status: 302, headers: { location: 'https://publisher.example.org/next' } })
      : httpReply(url, 'result'));
    await safeFetch('https://api.github.com/first', redirect, { githubToken: token });
    await safeFetch('https://api.github.com.evil.example.org/first', redirect, { githubToken: token });
    await safeFetch('https://api.github.com/next', redirect, { githubToken: token + '\r\nX-Fake: injected', headers: { Authorization: 'Bearer ' + token } });
    expect(redirect.mock.calls.map(([request]) => request.headers?.authorization)).toEqual(['Bearer ' + token, undefined, undefined, undefined]);
  });
});

describe('pinned source evidence and teardown', () => {
  it('pins the README and highest-priority manifest to default-branch HEAD and caps the two-level tree', async () => {
    const transport = vi.fn<HttpTransport>(evidenceTransport());
    const evidence = await collectRepoSourceEvidence(project.repoFullName, transport, { githubToken: token });
    expect(evidence).toMatchObject({
      repoFullName: project.repoFullName, commitSha: pinnedSha, defaultBranch: 'release/next',
      tree: [{ path: 'src', type: 'tree' }, { path: 'src/runner.ts', type: 'blob' }, { path: 'package.json', type: 'blob' }, { path: 'go.mod', type: 'blob' }],
      treeTruncated: false, manifest: { path: 'package.json', content: expect.stringContaining('dependencies') },
      release: { tagName: 'v1.2.0', notes: expect.stringContaining('Fixed retry acknowledgements') }, unavailable: [],
    });
    expect(evidence.readme).toContain('## Architecture');
    expect(evidence.readme).toContain('## Quick start');
    expect(evidence.readme!.length).toBeLessThanOrEqual(8_000);
    expect(JSON.stringify(evidence)).not.toContain(token);
    const urls = transport.mock.calls.map(([request]) => request.url);
    expect(urls).toContain('https://api.github.com/repos/studio/queue-lab/git/trees/' + treeSha + '?recursive=1');
    expect(urls).toContain('https://api.github.com/repos/studio/queue-lab/readme?ref=' + pinnedSha);
    expect(urls).toContain('https://api.github.com/repos/studio/queue-lab/contents/package.json?ref=' + pinnedSha);
    expect(urls.some(url => url.includes('/contents/go.mod'))).toBe(false);
    expect(transport.mock.calls.every(([request]) => request.headers?.authorization === 'Bearer ' + token)).toBe(true);
  });

  it('recovers a truncated recursive tree with shallow trees and treats missing releases as optional', async () => {
    const childSha = 'c'.repeat(40);
    const transport = vi.fn<HttpTransport>(evidenceTransport(({ url }) => {
      if (url.endsWith('?recursive=1')) return httpReply(url, { tree: [], truncated: true });
      if (url.endsWith('/git/trees/' + treeSha)) return httpReply(url, { tree: [{ path: 'lib', type: 'tree', sha: childSha }] });
      if (url.endsWith('/git/trees/' + childSha)) return httpReply(url, { tree: [{ path: 'logic.ts', type: 'blob' }] });
      if (url.endsWith('/releases/latest')) return httpReply(url, '{}', { status: 404 });
    }));
    await expect(collectRepoSourceEvidence(project.repoFullName, transport)).resolves.toMatchObject({
      tree: [{ path: 'lib', type: 'tree' }, { path: 'lib/logic.ts', type: 'blob' }],
      treeTruncated: true, release: null, manifest: null, unavailable: [],
    });
  });

  it('rejects private repositories, invalid commits and redirects on authenticated evidence routes', async () => {
    const privateRepo = vi.fn<HttpTransport>(async ({ url }) => httpReply(url, { default_branch: 'main', private: true }));
    await expect(collectRepoSourceEvidence(project.repoFullName, privateRepo, { githubToken: token })).rejects.toThrow('公开 GitHub 仓库');
    expect(privateRepo).toHaveBeenCalledTimes(1);
    const noHead = vi.fn<HttpTransport>(evidenceTransport(({ url }) =>
      url.includes('/commits/') ? httpReply(url, { sha: 'main', commit: { tree: { sha: treeSha } } }) : undefined));
    await expect(collectRepoSourceEvidence(project.repoFullName, noHead)).rejects.toThrow('提交和目录树指纹');
    expect(noHead).toHaveBeenCalledTimes(2);
    const redirect = vi.fn<HttpTransport>(async ({ url }) => httpReply(url, '', { status: 302, headers: { location: 'https://attacker.example.org/?token=' + token } }));
    await expect(collectRepoSourceEvidence(project.repoFullName, redirect, { githubToken: token })).rejects.toMatchObject({ code: 'unsafe_url' });
    expect(redirect).toHaveBeenCalledTimes(1);
    const failing: HttpTransport = async ({ url }) => { throw new DirectFetchError('auth', url, token, { status: 403 }); };
    await expect(collectRepoSourceEvidence(project.repoFullName, failing, { githubToken: token })).rejects.not.toThrow(token);
  });

  it('uses pinned evidence in a model call and owns commit provenance in code', async () => {
    const evidence = await collectRepoSourceEvidence(project.repoFullName, evidenceTransport(), { githubToken: token });
    const post = vi.fn<ChatPostTransport>().mockResolvedValue(jsonCompletion({
      ...modelTeardown, markdown: modelTeardown.markdown + '\nModel echo ' + modelConfig.apiKey,
    }));
    const result = await teardownGithubRepo(project, evidence, modelConfig, post, { language: 'en' });
    expect(result).toMatchObject({ ...modelTeardown, markdown: expect.stringContaining('[redacted]'), commitSha: pinnedSha, repoFullName: project.repoFullName });
    const body = JSON.parse(post.mock.calls[0]![0].body);
    expect(JSON.parse(body.messages[1].content).evidence.commitSha).toBe(pinnedSha);
    expect(body.messages[0].content).toContain('Never invent files');
    expect(JSON.stringify(result)).not.toContain(modelConfig.apiKey);
    expect(post.mock.calls[0]![0].body).not.toContain(token);
    await expect(teardownGithubRepo({ ...project, repoFullName: 'other/queue' }, evidence, modelConfig, post)).rejects.toThrow('不匹配');
    expect(post).toHaveBeenCalledTimes(1);
  });
});

describe('GitHub teardown persistence', () => {
  it('keeps daily boards and dismissed repos across store instances', async () => {
    const files = new CasFiles();
    const first = new GithubTeardownStore(files, 'Guanlan', () => now);
    const transport = vi.fn<HttpTransport>(async ({ url }) => url.includes('algolia')
      ? httpReply(url, { hits: [] })
      : httpReply(url, { items: [githubSearchRow(project.repoFullName), githubSearchRow('studio/other-repo')] }));
    const board = await first.refreshCandidates(transport, { includeTrending: false, githubToken: token });
    expect(board.candidates).toHaveLength(2);
    expect(board.date).toBe('2026-12-04');
    await first.dismissRepo('STUDIO/Queue-Lab');
    const second = new GithubTeardownStore(files, 'Guanlan', () => now);
    expect((await second.getBoard())?.candidates.map(item => item.repoFullName)).toEqual(['studio/other-repo']);
    await expect(second.refreshCandidates(transport, { includeTrending: false })).resolves.toMatchObject({ candidates: [{ repoFullName: 'studio/other-repo' }] });
    expect(transport).toHaveBeenCalledTimes(2);
    expect(await files.read(statePath)).not.toContain(token);
  });

  it('retries saving a generated teardown without another evidence fetch or paid call', async () => {
    const files = new CasFiles();
    const store = new GithubTeardownStore(files, 'Guanlan', () => now);
    const transport = vi.fn<HttpTransport>(evidenceTransport());
    const post = vi.fn<ChatPostTransport>().mockResolvedValue(jsonCompletion({ ...modelTeardown, markdown: modelTeardown.markdown + '\n' + token }));
    files.beforeWrite = (_path, contents) => {
      if (JSON.parse(contents).teardowns.length) throw new Error('Storager raw diagnostic ' + token);
    };
    await expect(store.runTeardown(project, transport, modelConfig, post, { githubToken: token })).rejects.toThrow('保存失败');
    expect(store.pendingTeardowns).toHaveLength(1);
    expect(JSON.stringify(store.pendingTeardowns)).not.toContain(token);
    const calls = transport.mock.calls.length;
    files.beforeWrite = undefined;
    const saved = await store.retryPendingSave(project.repoFullName.toUpperCase());
    expect(saved).toMatchObject({ commitSha: pinnedSha });
    expect(store.pendingTeardowns).toHaveLength(0);
    expect((await store.load()).teardowns).toEqual([saved]);
    expect(post).toHaveBeenCalledTimes(1);
    expect(transport).toHaveBeenCalledTimes(calls);
    expect(await files.read(statePath)).not.toContain(token);
  });

  it('rejects credentials supplied as a repository name before saving an attempt', async () => {
    const files = new CasFiles();
    const store = new GithubTeardownStore(files, 'Guanlan', () => now);
    const http = vi.fn<HttpTransport>();
    const model = vi.fn<ChatPostTransport>();
    await expect(store.runTeardown({ ...project, repoFullName: 'studio/' + token }, http, modelConfig, model, { githubToken: token }))
      .rejects.toThrow('仓库名称无效');
    expect(await files.read(statePath)).toBeNull();
    expect(http).not.toHaveBeenCalled();
    expect(model).not.toHaveBeenCalled();
  });

  it('releases a failed repo immediately for explicit retry, while a different repo remains independent', async () => {
    const files = new CasFiles();
    const store = new GithubTeardownStore(files, 'Guanlan', () => now);
    const post = vi.fn<ChatPostTransport>()
      .mockResolvedValueOnce({ status: 429, text: token })
      .mockResolvedValueOnce(jsonCompletion(modelTeardown));
    const transport: HttpTransport = async request => {
      if (request.url.endsWith('/other/repo')) return httpReply(request.url, '', { status: 404 });
      return evidenceTransport()(request);
    };
    await expect(store.runTeardown(project, transport, modelConfig, post)).rejects.toThrow('请求过多');
    expect((await store.load()).failures).toMatchObject([{ repoFullName: project.repoFullName, stage: 'model', status: 'failed', code: 'rate_limit' }]);
    await expect(store.runTeardown({ ...project, repoFullName: 'other/repo' }, transport, modelConfig, post)).rejects.toMatchObject({ code: 'not_found' });
    await expect(store.runTeardown(project, transport, modelConfig, post)).resolves.toMatchObject({ repoFullName: project.repoFullName });
    expect(post).toHaveBeenCalledTimes(2);
    expect((await store.load()).failures).toMatchObject([{ repoFullName: 'other/repo', stage: 'evidence' }]);
  });

  it('records a model timeout as unknown and does not resend until the user invokes another teardown', async () => {
    const store = new GithubTeardownStore(new CasFiles(), 'Guanlan', () => now);
    const post = vi.fn<ChatPostTransport>()
      .mockImplementationOnce(() => new Promise(() => {}))
      .mockResolvedValueOnce(jsonCompletion(modelTeardown));
    await expect(store.runTeardown(project, evidenceTransport(), { ...modelConfig, timeoutMs: 10 }, post, { language: 'en' }))
      .rejects.toThrow('response is unknown');
    expect((await store.load()).failures).toMatchObject([{ status: 'unknown', code: 'timeout', stage: 'model' }]);
    expect(post).toHaveBeenCalledTimes(1);
    await expect(store.runTeardown(project, evidenceTransport(), modelConfig, post)).rejects.toThrow(/结果未知/);
    expect(post).toHaveBeenCalledTimes(1);
    await expect(store.runTeardown(project, evidenceTransport(), modelConfig, post, { retryUnknown: true })).resolves.toMatchObject({ commitSha: pinnedSha });
    expect(post).toHaveBeenCalledTimes(2);
    expect((await store.load()).failures).toEqual([]);
  });

  it('serializes a paid repo claim across store instances', async () => {
    const files = new CasFiles();
    const first = new GithubTeardownStore(files, 'Guanlan', () => now);
    const second = new GithubTeardownStore(files, 'Guanlan', () => now);
    let release!: (result: ReturnType<typeof jsonCompletion>) => void;
    let started!: () => void;
    const contactedModel = new Promise<void>(resolve => { started = resolve; });
    const post = vi.fn<ChatPostTransport>(() => new Promise(resolve => { release = resolve; started(); }));
    const work = first.runTeardown(project, evidenceTransport(), modelConfig, post);
    await contactedModel;
    await expect(second.runTeardown(project, evidenceTransport(), modelConfig, post)).rejects.toThrow('正在拆解');
    release(jsonCompletion(modelTeardown));
    await expect(work).resolves.toMatchObject({ commitSha: pinnedSha });
    expect(post).toHaveBeenCalledTimes(1);
  });

  it('Round 3 P1-11 + P1-12 + P2-4: falls back to weekly trending, reads pom.xml, blocks all-429 evidence, and recovers pending teardown across restart', async () => {
    // P2-4: weekly trending fallback when daily fails
    const trendTransport = vi.fn<HttpTransport>(async ({ url }) => {
      if (url.includes('algolia')) return httpReply(url, { hits: [] });
      if (url.includes('api.github.com')) return httpReply(url, { items: [] });
      if (url.includes('since=daily')) return httpReply(url, 'unavailable', { status: 503 });
      return httpReply(url, '<article class="Box-row"><h2><a href="/maven/weekly-app">Repo</a></h2><p>Weekly Java tool</p></article>');
    });
    const board = await fetchGithubCandidates(trendTransport, { now });
    expect(board.candidates.map(c => c.repoFullName)).toContain('maven/weekly-app');

    // P2-4: pom.xml manifest discovery
    const mavenEvidence = await collectRepoSourceEvidence(project.repoFullName, evidenceTransport(({ url }) => {
      if (url.includes('/git/trees/')) return httpReply(url, { tree: [{ path: 'pom.xml', type: 'blob' }], truncated: false });
      if (url.includes('/contents/pom.xml')) return httpReply(url, sourceFile('<project><artifactId>demo</artifactId></project>'));
      return undefined;
    }));
    expect(mavenEvidence.manifest).toMatchObject({ path: 'pom.xml', content: expect.stringContaining('artifactId') });

    // P1-11: README + manifest + release all 429 -> throws rate_limit before billing model
    const all429 = evidenceTransport(({ url }) =>
      (url.includes('/readme') || url.includes('/contents/') || url.includes('/releases/'))
        ? httpReply(url, { message: 'rate limited' }, { status: 429 })
        : undefined,
    );
    await expect(collectRepoSourceEvidence(project.repoFullName, all429)).rejects.toMatchObject({ code: 'rate_limit' });

    // Round 4 P1-9: README 404 + release 404 + Maven pom.xml 429 -> also throws rate_limit before billing model
    const maven429 = evidenceTransport(({ url }) => {
      if (url.includes('/git/trees/')) return httpReply(url, { tree: [{ path: 'pom.xml', type: 'blob' }], truncated: false });
      if (url.includes('/readme') || url.includes('/releases/')) return httpReply(url, '{}', { status: 404 });
      if (url.includes('/contents/pom.xml')) return httpReply(url, { message: 'rate limited' }, { status: 429 });
      return undefined;
    });
    await expect(collectRepoSourceEvidence(project.repoFullName, maven429)).rejects.toMatchObject({ code: 'rate_limit' });

    // Round 4 P2-3: daily trending containing ONLY a dismissed repo still falls back to weekly trending
    const dismissedDailyTransport = vi.fn<HttpTransport>(async ({ url }) => {
      if (url.includes('algolia')) return httpReply(url, { hits: [] });
      if (url.includes('api.github.com')) return httpReply(url, { items: [] });
      if (url.includes('since=daily')) {
        return httpReply(url, '<article class="Box-row"><h2><a href="/team/dismissed">Repo</a></h2><p>Old</p></article>');
      }
      return httpReply(url, '<article class="Box-row"><h2><a href="/team/weekly-pick">Repo</a></h2><p>Fresh weekly</p></article>');
    });
    const weeklyFallbackBoard = await fetchGithubCandidates(dismissedDailyTransport, { excludeRepos: ['team/dismissed'], now });
    expect(weeklyFallbackBoard.candidates.map(c => c.repoFullName)).toContain('team/weekly-pick');

    // P1-12: durable pending teardown survives store restart and commits after lease expiry with 0 extra model POSTs
    const files = new CasFiles();
    let clock = now;
    const first = new GithubTeardownStore(files, 'Guanlan', () => clock);
    const post = vi.fn<ChatPostTransport>().mockResolvedValue(jsonCompletion(modelTeardown));
    files.beforeWrite = (p, contents) => {
      if (p === statePath && JSON.parse(contents).teardowns.length) throw new Error('disk busy');
    };
    await expect(first.runTeardown(project, evidenceTransport(), modelConfig, post)).rejects.toThrow('保存失败');
    expect(post).toHaveBeenCalledTimes(1);

    // Restart store & advance past lease expiry
    files.beforeWrite = undefined;
    clock = new Date(now.getTime() + 3_600_000);
    const restarted = new GithubTeardownStore(files, 'Guanlan', () => clock);
    expect(await restarted.loadPendingTeardowns()).toHaveLength(1);
    const recovered = await restarted.runTeardown(project, evidenceTransport(), modelConfig, post);
    expect(recovered.commitSha).toBe(pinnedSha);
    expect(post).toHaveBeenCalledTimes(1);
  });

  it('Round 5 P1-7: blocks paid teardown when README returns 429 and manifest is whitespace-only', async () => {
    const post = vi.fn<ChatPostTransport>().mockResolvedValue(jsonCompletion(modelTeardown));
    const blankManifestTransport: HttpTransport = async ({ url }) => {
      if (url.endsWith('/repos/acme/blank-manifest')) {
        return httpReply(url, JSON.stringify({ full_name: 'acme/blank-manifest', private: false, visibility: 'public', default_branch: 'main' }));
      }
      if (url.endsWith('/commits/main')) {
        return httpReply(url, JSON.stringify({ sha: 'c'.repeat(40), commit: { tree: { sha: 'd'.repeat(40) } } }));
      }
      if (url.includes('/git/trees/')) {
        return httpReply(url, JSON.stringify({ truncated: false, tree: [{ path: 'requirements.txt', type: 'blob' }] }));
      }
      if (url.includes('/readme')) return httpReply(url, 'rate limited', { status: 429 });
      if (url.includes('/contents/requirements.txt')) {
        return httpReply(url, JSON.stringify({ encoding: 'base64', content: Buffer.from('   \n\t  ').toString('base64') }));
      }
      return httpReply(url, 'not found', { status: 404 });
    };
    const store = new GithubTeardownStore(new CasFiles(), 'Guanlan', () => now);
    await expect(store.runTeardown(
      { ...project, repoFullName: 'acme/blank-manifest', url: 'https://github.com/acme/blank-manifest' },
      blankManifestTransport,
      modelConfig,
      post,
    )).rejects.toThrow();
    expect(post).toHaveBeenCalledTimes(0);
  });

  it('Round 6 P2-1 & P2-2: classifies HTTP 403 zero-quota responses as rate_limit and blocks zero-evidence empty repos before billing', async () => {
    // P2-1: HTTP 403 with x-ratelimit-remaining: 0 is rate_limit, not auth
    const zeroQuota403Transport: HttpTransport = async ({ url }) => {
      if (url.endsWith('/repos/acme/rate-403')) {
        return httpReply(url, JSON.stringify({ message: 'API rate limit exceeded' }), {
          status: 403,
          headers: { 'x-ratelimit-limit': '5000', 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(Math.floor(Date.now() / 1000) + 60) },
        });
      }
      return httpReply(url, 'not found', { status: 404 });
    };
    const store403 = new GithubTeardownStore(new CasFiles(), 'Guanlan', () => now);
    const post403 = vi.fn<ChatPostTransport>().mockResolvedValue(jsonCompletion(modelTeardown));
    await expect(store403.runTeardown(
      { ...project, repoFullName: 'acme/rate-403', url: 'https://github.com/acme/rate-403' },
      zeroQuota403Transport,
      modelConfig,
      post403,
    )).rejects.toMatchObject({ code: 'rate_limit' });
    expect((await store403.load()).failures[0]?.code).toBe('rate_limit');
    expect(post403).toHaveBeenCalledTimes(0);

    // P2-2: Empty tree + missing README/manifest/release rejects before billing with zero model POSTs
    const zeroEvidenceTransport: HttpTransport = async ({ url }) => {
      if (url.endsWith('/repos/acme/empty-repo')) {
        return httpReply(url, JSON.stringify({ full_name: 'acme/empty-repo', private: false, visibility: 'public', default_branch: 'main' }));
      }
      if (url.endsWith('/commits/main')) {
        return httpReply(url, JSON.stringify({ sha: 'e'.repeat(40), commit: { tree: { sha: 'f'.repeat(40) } } }));
      }
      if (url.includes('/git/trees/')) {
        return httpReply(url, JSON.stringify({ truncated: false, tree: [] }));
      }
      return httpReply(url, 'not found', { status: 404 });
    };
    const storeEmpty = new GithubTeardownStore(new CasFiles(), 'Guanlan', () => now);
    const postEmpty = vi.fn<ChatPostTransport>().mockResolvedValue(jsonCompletion(modelTeardown));
    await expect(storeEmpty.runTeardown(
      { ...project, repoFullName: 'acme/empty-repo', url: 'https://github.com/acme/empty-repo' },
      zeroEvidenceTransport,
      modelConfig,
      postEmpty,
      { language: 'en' },
    )).rejects.toThrow(/no readable directory tree/i);
    expect(postEmpty).toHaveBeenCalledTimes(0);
    expect((await storeEmpty.load()).teardowns).toHaveLength(0);
  });

  it('Round 7 P1-1 & P1-9: blocks ordinary retry after HTTP 504 unknown outcome until explicit retryUnknown, and preserves cached board during total 503 outage', async () => {
    // P1-1: HTTP 504 persists unknown failure -> reopening & ordinary retry without retryUnknown is rejected with 0 extra model calls
    const files504 = new CasFiles();
    const store1 = new GithubTeardownStore(files504, 'Guanlan', () => now);
    const post504 = vi.fn<ChatPostTransport>()
      .mockResolvedValueOnce({ status: 504, text: 'gateway timeout' })
      .mockResolvedValueOnce(jsonCompletion(modelTeardown));
    await expect(store1.runTeardown(project, evidenceTransport(), modelConfig, post504, { language: 'en' })).rejects.toThrow();
    expect((await store1.load()).failures[0]?.status).toBe('unknown');
    expect(post504).toHaveBeenCalledTimes(1);

    const store2 = new GithubTeardownStore(files504, 'Guanlan', () => now);
    await expect(store2.runTeardown(project, evidenceTransport(), modelConfig, post504, { language: 'en' }))
      .rejects.toThrow(/unknown/i);
    expect(post504).toHaveBeenCalledTimes(1);

    const forced = await store2.runTeardown(project, evidenceTransport(), modelConfig, post504, { language: 'en', retryUnknown: true });
    expect(forced.commitSha).toBe(pinnedSha);
    expect(post504).toHaveBeenCalledTimes(2);

    // P1-9: Forced refresh during total HTTP 503 outage preserves previously persisted usable board
    const filesBoard = new CasFiles();
    const boardStore = new GithubTeardownStore(filesBoard, 'Guanlan', () => now);
    const healthyTransport: HttpTransport = async ({ url }) => {
      if (url.includes('algolia.com')) {
        return httpReply(url, {
          hits: [{ title: 'Show HN: Fast Queue', url: 'https://github.com/acme/fast-queue', points: 120, created_at_i: Math.floor(now.getTime() / 1000) }],
        });
      }
      return httpReply(url, 'unavailable', { status: 503 });
    };
    const firstBoard = await boardStore.refreshCandidates(healthyTransport, { date: '2026-12-06' });
    expect(firstBoard.candidates).toHaveLength(1);

    const outageTransport: HttpTransport = async ({ url }) => httpReply(url, 'down', { status: 503 });
    const afterOutage = await boardStore.refreshCandidates(outageTransport, { date: '2026-12-06', refresh: true });
    expect(afterOutage.candidates).toHaveLength(1);
    expect(afterOutage.candidates[0]?.repoFullName).toBe('acme/fast-queue');
    expect(afterOutage.sourceDiagnostics.every(d => d.status === 'error')).toBe(true);
    const persistedBoard = await boardStore.getBoard('2026-12-06');
    expect(persistedBoard?.candidates).toHaveLength(1);

    // Round 8 P1-7: With yesterday's board cached and today hitting total 503 outage,
    // default getBoard() retains yesterday's candidate AND surfaces today's outage diagnostics!
    const filesYesterday = new CasFiles();
    let clock = new Date('2026-12-05T10:00:00.000Z');
    const yStore = new GithubTeardownStore(filesYesterday, 'Guanlan', () => clock);
    await yStore.refreshCandidates(healthyTransport, { date: '2026-12-05' });
    clock = new Date('2026-12-06T10:00:00.000Z');
    const outageNextDay = await yStore.refreshCandidates(outageTransport, { date: '2026-12-06', refresh: true });
    expect(outageNextDay.candidates).toHaveLength(1);
    const reloadedBoard = await yStore.getBoard();
    expect(reloadedBoard?.candidates).toHaveLength(1);
    expect(reloadedBoard?.candidates[0]?.repoFullName).toBe('acme/fast-queue');
    expect(reloadedBoard?.sourceDiagnostics.every(d => d.status === 'error')).toBe(true);
  });

  it('Round 9 P0-4, P1-8, P1-9: stops superseded teardown before billing or poisoning pending, keeps valid empty daily board, and refuses older-release-only evidence', async () => {
    // P0-4: Attempt A paused during evidence collection -> B takes over & saves -> A stops before LLM call & leaves zero stale pending
    const filesSup = new CasFiles();
    let supClock = new Date('2026-12-04T06:00:00.000Z');
    const storeA = new GithubTeardownStore(filesSup, 'Guanlan', () => supClock);
    const storeB = new GithubTeardownStore(filesSup, 'Guanlan', () => supClock);
    let releaseEvA!: () => void;
    const evGateA = new Promise<void>(r => { releaseEvA = r; });
    let enteredEvA!: () => void;
    const evEnteredA = new Promise<void>(r => { enteredEvA = r; });
    const baseTransport = evidenceTransport();
    const pausedTransport: HttpTransport = async req => {
      enteredEvA();
      await evGateA;
      return baseTransport(req);
    };
    const postA = vi.fn<ChatPostTransport>().mockResolvedValue(jsonCompletion(modelTeardown));
    const runA = storeA.runTeardown(project, pausedTransport, modelConfig, postA, { language: 'en' });
    await evEnteredA;
    supClock = new Date('2026-12-04T08:00:00.000Z'); // past A's lease
    const postB = vi.fn<ChatPostTransport>().mockResolvedValue(jsonCompletion(modelTeardown));
    const resB = await storeB.runTeardown(project, baseTransport, modelConfig, postB, { language: 'en', retryUnknown: true });
    expect(resB.commitSha).toBe(pinnedSha);
    releaseEvA();
    await expect(runA).rejects.toThrow(/superseded|取代/i);
    expect(postA).toHaveBeenCalledTimes(0); // Superseded A NEVER billed the model!
    // Restart refresh succeeds cleanly with zero stale pending-file interference
    const storeC = new GithubTeardownStore(filesSup, 'Guanlan', () => supClock);
    const postC = vi.fn<ChatPostTransport>().mockResolvedValue(jsonCompletion(modelTeardown));
    const resC = await storeC.runTeardown(project, baseTransport, modelConfig, postC, { language: 'en', refresh: true });
    expect(resC.commitSha).toBe(pinnedSha);
    expect(postC).toHaveBeenCalledTimes(1);

    // P1-8: Yesterday has cards, today has 1 ok-empty source + 2 503s -> getBoard() returns today's valid empty board (NOT yesterday's cards!)
    const filesEmptyToday = new CasFiles();
    let dayClock = new Date('2026-12-05T10:00:00.000Z');
    const dayStore = new GithubTeardownStore(filesEmptyToday, 'Guanlan', () => dayClock);
    const okWithCard: HttpTransport = async ({ url }) => url.includes('algolia.com')
      ? httpReply(url, { hits: [{ title: 'Show HN: Queue', url: 'https://github.com/acme/queue-old', points: 100, created_at_i: Math.floor(dayClock.getTime() / 1000) }] })
      : httpReply(url, 'unavailable', { status: 503 });
    await dayStore.refreshCandidates(okWithCard, { date: '2026-12-05' });
    dayClock = new Date('2026-12-06T10:00:00.000Z');
    const oneOkEmptyTwoDown: HttpTransport = async ({ url }) => url.includes('algolia.com')
      ? httpReply(url, { hits: [] })
      : httpReply(url, 'unavailable', { status: 503 });
    const todayEmpty = await dayStore.refreshCandidates(oneOkEmptyTwoDown, { date: '2026-12-06', refresh: true });
    expect(todayEmpty.date).toBe('2026-12-06');
    expect(todayEmpty.candidates).toHaveLength(0);
    const readDefault = await dayStore.getBoard();
    expect(readDefault?.date).toBe('2026-12-06');
    expect(readDefault?.candidates).toHaveLength(0);

    // P1-9: Empty tree + README 404 + older /releases/latest MUST NOT trigger a billable pinned-commit teardown
    const releaseOnlyTransport: HttpTransport = async ({ url }) => {
      if (url.endsWith('/repos/acme/release-only')) {
        return httpReply(url, { full_name: 'acme/release-only', private: false, visibility: 'public', default_branch: 'main' });
      }
      if (url.endsWith('/repos/acme/release-only/commits/main')) {
        return httpReply(url, { sha: pinnedSha, commit: { tree: { sha: 'f'.repeat(40) } } });
      }
      if (url.includes('/git/trees/')) {
        return httpReply(url, { tree: [], truncated: false });
      }
      if (url.endsWith('/releases/latest')) {
        return httpReply(url, { tag_name: 'v0.1.0', name: 'Old Release', body: 'Released a year ago.' });
      }
      return httpReply(url, 'not found', { status: 404 });
    };
    const storeRel = new GithubTeardownStore(new CasFiles(), 'Guanlan', () => now);
    const postRel = vi.fn<ChatPostTransport>().mockResolvedValue(jsonCompletion(modelTeardown));
    await expect(storeRel.runTeardown(
      { ...project, repoFullName: 'acme/release-only', url: 'https://github.com/acme/release-only' },
      releaseOnlyTransport,
      modelConfig,
      postRel,
      { language: 'en' },
    )).rejects.toThrow(/no readable directory tree/i);
    expect(postRel).toHaveBeenCalledTimes(0);

    // Round 10 hardening:
    // 1. Stale in-memory pending cleanup in Store A MUST NOT tombstone Store B's newer durable pending file on disk
    const filesPend = new CasFiles();
    let pClock = new Date('2026-12-06T06:00:00.000Z');
    let allowFb = false;
    filesPend.beforeWrite = (p, data) => {
      if (p.endsWith('github-v2/state.json') && JSON.parse(data).teardowns.length > 0) throw new Error('report write outage');
      if (p.includes('pending-') && !allowFb) throw new Error('fallback write outage');
    };
    const stA = new GithubTeardownStore(filesPend, 'Guanlan', () => pClock);
    const stB = new GithubTeardownStore(filesPend, 'Guanlan', () => pClock);
    await expect(stA.runTeardown(project, baseTransport, modelConfig, vi.fn<ChatPostTransport>().mockResolvedValue(jsonCompletion({ ...modelTeardown, painPoint: 'Pain A' })), { language: 'en' })).rejects.toThrow();
    pClock = new Date(pClock.getTime() + 3600_000);
    allowFb = true;
    await expect(stB.runTeardown(project, baseTransport, modelConfig, vi.fn<ChatPostTransport>().mockResolvedValue(jsonCompletion({ ...modelTeardown, painPoint: 'Pain B' })), { language: 'en', retryUnknown: true })).rejects.toThrow();
    // Store A cleaning stale memory MUST load Store B's durable pending instead of wiping disk!
    const fromA = await stA.loadPendingTeardowns();
    expect(fromA).toHaveLength(1);
    expect(fromA[0]?.painPoint).toBe('Pain B');
    filesPend.beforeWrite = undefined;
    const savedB = await new GithubTeardownStore(filesPend, 'Guanlan', () => pClock).retryPendingSave(project.repoFullName);
    expect(savedB?.painPoint).toBe('Pain B');

    // 2. Total outage refresh AFTER today's authoritative empty board retains today's empty board (does NOT delete it or revert to yesterday)
    dayClock = new Date('2026-12-06T11:00:00.000Z');
    const downAll: HttpTransport = async ({ url }) => httpReply(url, 'down', { status: 503 });
    const afterLaterOutage = await dayStore.refreshCandidates(downAll, { date: '2026-12-06', refresh: true });
    expect(afterLaterOutage.date).toBe('2026-12-06');
    expect(afterLaterOutage.candidates).toHaveLength(0);
    expect((await dayStore.getBoard('2026-12-06'))?.date).toBe('2026-12-06');

    // 3. Daily Trending with only awesome-* lists + weekly fallback 503 reports status='error' with outage diagnostic,
    //    while both daily & weekly returning only awesome-* lists stays status='ok', count: 0
    const trendStore = new GithubTeardownStore(new CasFiles(), 'Guanlan', () => now);
    const trendBoard = await trendStore.refreshCandidates(async ({ url }) => url.includes('since=daily')
      ? httpReply(url, '<html><body><article class="Box-row"><h2><a href="/acme/awesome-catalog">List</a></h2></article></body></html>')
      : httpReply(url, 'outage', { status: 503 }));
    expect(trendBoard.sourceDiagnostics.find(d => d.source === 'github-trending')).toMatchObject({ status: 'error', count: 0 });
    const bothAwesomeStore = new GithubTeardownStore(new CasFiles(), 'Guanlan', () => now);
    const bothAwesomeBoard = await bothAwesomeStore.refreshCandidates(async ({ url }) => url.includes('trending')
      ? httpReply(url, '<html><body><article class="Box-row"><h2><a href="/acme/awesome-catalog">List</a></h2></article></body></html>')
      : httpReply(url, 'outage', { status: 503 }));
    expect(bothAwesomeBoard.sourceDiagnostics.find(d => d.source === 'github-trending')).toMatchObject({ status: 'ok', count: 0 });

    // Round 11 P0-2, P1-4, P1-5:
    // P0-2: Paused pending lookup with stale state snapshot AND delayed save failure from attempt A NEVER delete or overwrite B's pending result
    const filesP02 = new CasFiles();
    let p02Clock = new Date('2026-12-06T06:00:00.000Z');
    const stP02A = new GithubTeardownStore(filesP02, 'Guanlan', () => p02Clock);
    const stP02B = new GithubTeardownStore(filesP02, 'Guanlan', () => p02Clock);
    let releaseModelA!: () => void;
    const modelGateA = new Promise<void>(r => { releaseModelA = r; });
    let enteredModelA!: () => void;
    const modelEnteredA = new Promise<void>(r => { enteredModelA = r; });
    const postP02A = vi.fn<ChatPostTransport>().mockImplementationOnce(async () => {
      enteredModelA();
      await modelGateA;
      return jsonCompletion({ ...modelTeardown, painPoint: 'Stale A' });
    });
    const runP02A = stP02A.runTeardown(project, baseTransport, modelConfig, postP02A, { language: 'en' });
    await modelEnteredA;
    p02Clock = new Date(p02Clock.getTime() + 3600_000);
    // Block state.json teardown commit so B stages to durable pending file
    filesP02.beforeWrite = (p, data) => {
      if (p.endsWith('github-v2/state.json') && JSON.parse(data).teardowns.length > 0) throw new Error('state save outage');
    };
    await expect(stP02B.runTeardown(project, baseTransport, modelConfig, vi.fn<ChatPostTransport>().mockResolvedValue(jsonCompletion({ ...modelTeardown, painPoint: 'Fresh B' })), { language: 'en', retryUnknown: true })).rejects.toThrow();
    // Now block state.json reads briefly while A finishes model & hits save failure -> upserts A without overwriting B!
    const origReadP02 = filesP02.read.bind(filesP02);
    filesP02.read = async p => {
      if (p.endsWith('github-v2/state.json')) throw new Error('state read outage');
      return origReadP02(p);
    };
    releaseModelA();
    await expect(runP02A).rejects.toThrow();
    filesP02.read = origReadP02;
    filesP02.beforeWrite = undefined;
    // Fresh store after restart MUST recover B via save-only retry!
    const recoveredP02 = await new GithubTeardownStore(filesP02, 'Guanlan', () => p02Clock).retryPendingSave(project.repoFullName);
    expect(recoveredP02?.painPoint).toBe('Fresh B');

    // P1-4 (A): 1 daily repo + 7 weekly repos merges to 7 cards when Show HN and Search are unavailable
    const trendingHtml = (repos: string[]) => `<html><body>${repos.map(r => `<article class="Box-row"><h2><a href="/${r}">${r}</a></h2><p>Desc</p></article>`).join('')}</body></html>`;
    const fillStore = new GithubTeardownStore(new CasFiles(), 'Guanlan', () => now);
    const filled = await fillStore.refreshCandidates(async ({ url }) => {
      if (url.includes('since=daily')) return httpReply(url, trendingHtml(['acme/daily-1']));
      if (url.includes('since=weekly')) return httpReply(url, trendingHtml(['acme/daily-1', 'acme/w2', 'acme/w3', 'acme/w4', 'acme/w5', 'acme/w6', 'acme/w7']));
      return httpReply(url, 'down', { status: 503 });
    });
    expect(filled.candidates).toHaveLength(7);

    // P1-4 (B): Only daily repo is excluded and weekly returns 429 -> surfaces error diagnostic (NOT ok count 1)
    const exclStore = new GithubTeardownStore(new CasFiles(), 'Guanlan', () => now);
    await exclStore.dismissRepo('acme/only-daily');
    const exclBoard = await exclStore.refreshCandidates(async ({ url }) => {
      if (url.includes('since=daily')) return httpReply(url, trendingHtml(['acme/only-daily']));
      if (url.includes('since=weekly')) return httpReply(url, 'rate limited', { status: 429 });
      return httpReply(url, 'down', { status: 503 });
    });
    expect(exclBoard.candidates).toHaveLength(0);
    expect(exclBoard.sourceDiagnostics.find(d => d.source === 'github-trending')).toMatchObject({ status: 'error' });

    // P1-5: Unreadable Trending markup (h3 instead of h2) + weekly/Show HN/Search 503 preserves cached board!
    const markupStore = new GithubTeardownStore(new CasFiles(), 'Guanlan', () => now);
    const seeded = await markupStore.refreshCandidates(async ({ url }) => url.includes('since=daily')
      ? httpReply(url, trendingHtml(['acme/cached-1', 'acme/cached-2', 'acme/cached-3', 'acme/cached-4', 'acme/cached-5']))
      : httpReply(url, 'down', { status: 503 }));
    expect(seeded.candidates).toHaveLength(5);
    const afterBrokenMarkup = await markupStore.refreshCandidates(async ({ url }) => url.includes('since=daily')
      ? httpReply(url, '<html><body><article class="Box-row"><h3><a href="/acme/moved-heading">Moved</a></h3></article></body></html>')
      : httpReply(url, 'down', { status: 503 }), { refresh: true });
    expect(afterBrokenMarkup.candidates).toHaveLength(5);
    expect(afterBrokenMarkup.sourceDiagnostics.every(d => d.status === 'error')).toBe(true);

    // Round 12 P1-5 & P1-6:
    // P1-5: Partial Trending board (1 usable daily repo after exclusions + weekly 429) surfaces rate-limit message
    const partialStore = new GithubTeardownStore(new CasFiles(), 'Guanlan', () => now);
    await partialStore.dismissRepo('acme/dismissed-daily');
    const partialBoard = await partialStore.refreshCandidates(async ({ url }) => {
      if (url.includes('since=daily')) return httpReply(url, trendingHtml(['acme/dismissed-daily', 'acme/remaining-1']));
      if (url.includes('since=weekly')) return httpReply(url, 'rate limited', { status: 429 });
      return httpReply(url, 'down', { status: 503 });
    });
    expect(partialBoard.candidates.map(c => c.repoFullName)).toEqual(['acme/remaining-1']);
    const trendDiag = partialBoard.sourceDiagnostics.find(d => d.source === 'github-trending');
    expect(trendDiag).toMatchObject({ status: 'ok', count: 1 });
    expect(trendDiag?.message).toMatch(/refused access or limited requests/i);

    // P1-6: Unreadable daily+weekly Trending markup + Search 503 + empty Show HN 200 retains existing 5-card cached board
    const partialOutageStore = new GithubTeardownStore(new CasFiles(), 'Guanlan', () => now);
    const seeded5 = await partialOutageStore.refreshCandidates(async ({ url }) => url.includes('since=daily')
      ? httpReply(url, trendingHtml(['acme/c1', 'acme/c2', 'acme/c3', 'acme/c4', 'acme/c5']))
      : httpReply(url, 'down', { status: 503 }));
    expect(seeded5.candidates).toHaveLength(5);
    const afterMixedOutage = await partialOutageStore.refreshCandidates(async ({ url }) => {
      if (url.includes('algolia.com')) return httpReply(url, { hits: [] });
      if (url.includes('trending')) return httpReply(url, '<html><body><article class="Box-row"><h3><a href="/acme/bad">Bad</a></h3></article></body></html>');
      return httpReply(url, 'down', { status: 503 });
    }, { refresh: true });
    expect(afterMixedOutage.candidates).toHaveLength(5);
    expect(afterMixedOutage.sourceDiagnostics.find(d => d.source === 'show-hn')?.status).toBe('ok');
    expect(afterMixedOutage.sourceDiagnostics.find(d => d.source === 'github-trending')?.status).toBe('error');
    expect((await partialOutageStore.getBoard())?.candidates).toHaveLength(5);

    // Round 13 P0-4 & P1-3:
    // P0-4: Delayed loadPendingTeardowns capturing state BEFORE attempt claim MUST NOT delete an in-memory-only teardown saved during the delay
    const filesP04 = new CasFiles();
    const storeP04 = new GithubTeardownStore(filesP04, 'Guanlan', () => now);
    let releaseP04Read!: () => void;
    const p04ReadGate = new Promise<void>(r => { releaseP04Read = r; });
    let enteredP04Read!: () => void;
    const p04ReadEntered = new Promise<void>(r => { enteredP04Read = r; });
    const origP04Read = filesP04.read.bind(filesP04);
    let armedP04 = true;
    filesP04.read = async p => {
      const res = await origP04Read(p);
      if (armedP04 && p.endsWith('github-v2/state.json')) {
        armedP04 = false;
        enteredP04Read();
        await p04ReadGate;
      }
      return res;
    };
    const delayedList = storeP04.loadPendingTeardowns();
    await p04ReadEntered;
    filesP04.read = origP04Read;
    // Now run teardown while BOTH state.json result write AND pending-*.json fallback write fail!
    filesP04.beforeWrite = (p, data) => {
      if (p.endsWith('github-v2/state.json') && JSON.parse(data).teardowns.length > 0) throw new Error('state write outage');
      if (p.includes('pending-')) throw new Error('fallback write outage');
    };
    await expect(storeP04.runTeardown(project, baseTransport, modelConfig, vi.fn<ChatPostTransport>().mockResolvedValue(jsonCompletion({ ...modelTeardown, painPoint: 'In-Memory Only' })), { language: 'en' })).rejects.toThrow();
    // Resume delayed list read -> MUST NOT delete the newer in-memory teardown!
    releaseP04Read();
    const listAfterDelay = await delayedList;
    expect(listAfterDelay.map(t => t.painPoint)).toContain('In-Memory Only');
    filesP04.beforeWrite = undefined;
    const retriedP04 = await storeP04.retryPendingSave(project.repoFullName);
    expect(retriedP04?.painPoint).toBe('In-Memory Only');

    // P1-3: Daily Trending containing only awesome-* lists + weekly Trending 503 + empty Show HN/Search
    // retains a 5-card same-day cached board AND records Trending as status='error' with diagnostic message
    const awesomeOutageStore = new GithubTeardownStore(new CasFiles(), 'Guanlan', () => now);
    const seededA = await awesomeOutageStore.refreshCandidates(async ({ url }) => url.includes('since=daily')
      ? httpReply(url, trendingHtml(['acme/a1', 'acme/a2', 'acme/a3', 'acme/a4', 'acme/a5']))
      : httpReply(url, 'down', { status: 503 }));
    expect(seededA.candidates).toHaveLength(5);
    const afterAwesome503 = await awesomeOutageStore.refreshCandidates(async ({ url }) => {
      if (url.includes('algolia.com')) return httpReply(url, { hits: [] });
      if (url.includes('api.github.com')) return httpReply(url, { items: [] });
      if (url.includes('since=daily')) return httpReply(url, trendingHtml(['acme/awesome-lists']));
      return httpReply(url, 'down', { status: 503 });
    }, { refresh: true });
    expect(afterAwesome503.candidates).toHaveLength(5);
    expect(afterAwesome503.sourceDiagnostics.find(d => d.source === 'github-trending')).toMatchObject({ status: 'error', count: 0 });
    expect((await awesomeOutageStore.getBoard())?.candidates).toHaveLength(5);

    // Round 14 P0-2: Delayed fallback read during loadPendingTeardowns and resolveActivePending
    // MUST NEVER replace a newer memory-only report B with an older disk snapshot A
    const filesR14 = new CasFiles();
    let r14Clock = new Date('2026-12-06T06:00:00.000Z');
    const storeR14 = new GithubTeardownStore(filesR14, 'Guanlan', () => r14Clock);
    // Step 1: Report A succeeds model call in a prior store while state.json commit fails, staging A to pending-*.json on disk
    filesR14.beforeWrite = (p, data) => {
      if (p.endsWith('github-v2/state.json') && JSON.parse(data).teardowns.length > 0) throw new Error('state write outage');
    };
    await expect(new GithubTeardownStore(filesR14, 'Guanlan', () => r14Clock).runTeardown(project, baseTransport, modelConfig, vi.fn<ChatPostTransport>().mockResolvedValue(jsonCompletion({ ...modelTeardown, painPoint: 'Disk Report A' })), { language: 'en' })).rejects.toThrow();
    // Step 2: Start loadPendingTeardowns on a fresh cold store (empty memory) and pause its fallback file read
    let releaseR14Read!: () => void;
    const r14ReadGate = new Promise<void>(r => { releaseR14Read = r; });
    let enteredR14Read!: () => void;
    const r14ReadEntered = new Promise<void>(r => { enteredR14Read = r; });
    const origR14Read = filesR14.read.bind(filesR14);
    let armedR14 = true;
    filesR14.read = async p => {
      const res = await origR14Read(p);
      if (armedR14 && p.includes('pending-')) {
        armedR14 = false;
        enteredR14Read();
        await r14ReadGate;
      }
      return res;
    };
    const delayedPendingList = storeR14.loadPendingTeardowns();
    await r14ReadEntered;
    filesR14.read = origR14Read;
    // Step 3: Advance clock & run report B while pending-* is transiently unreadable and both writes fail -> B lives ONLY in memory
    r14Clock = new Date(r14Clock.getTime() + 3600_000);
    filesR14.read = async p => (p.includes('pending-') ? null : origR14Read(p));
    filesR14.beforeWrite = (p, data) => {
      if (p.endsWith('github-v2/state.json') && JSON.parse(data).teardowns.length > 0) throw new Error('state write outage');
      if (p.includes('pending-')) throw new Error('fallback write outage');
    };
    await expect(storeR14.runTeardown(project, baseTransport, modelConfig, vi.fn<ChatPostTransport>().mockResolvedValue(jsonCompletion({ ...modelTeardown, painPoint: 'Memory Report B' })), { language: 'en', retryUnknown: true })).rejects.toThrow();
    filesR14.read = origR14Read;
    // Step 4: Resume delayed loadPendingTeardowns -> MUST keep Memory Report B (NOT replace with Disk Report A)
    releaseR14Read();
    const listR14 = await delayedPendingList;
    expect(listR14.map(t => t.painPoint)).toEqual(['Memory Report B']);
    // Step 5: Storage recovers -> retryPendingSave MUST commit Memory Report B!
    filesR14.beforeWrite = undefined;
    const savedR14 = await storeR14.retryPendingSave(project.repoFullName);
    expect(savedR14?.painPoint).toBe('Memory Report B');
  });
});
