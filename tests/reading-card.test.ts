import { createHash } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import type { MaterialAnnotation } from '../src/core/annotations';
import { buildReadingCardPrompt, computeContentHash, generateReadingCard, sanitizeVaultNoteName, saveReadingCardToVault, type ReadingCardInput } from '../src/core/reading-card';
import { cleanGeneratedMarkdown } from '../src/core/vault-notes';
import type { ChatPostTransport } from '../src/core/reader-chat';
import { applyWikiFusionToVault, parseWikiIndex, planWikiFusion, renderWikiIndex, selectRelatedWikiTopics } from '../src/core/wiki-fusion';
import { CasFiles, completion, jsonCompletion, modelConfig } from './phase3-fixtures';

const savedAt = '2026-12-04T06:00:00.000Z';
const materialId = 'a'.repeat(64);
const bodyVersion = 'b'.repeat(64);
const highlights: MaterialAnnotation[] = [
  { id: 'first', materialId, bodyVersion, color: 'insight', anchor: { exact: 'Retries need a stable identity.', prefix: '', suffix: '', offset: 0 },
    note: 'Use this in my import worker.', createdAt: savedAt, updatedAt: savedAt },
  { id: 'older', materialId, bodyVersion: 'c'.repeat(64), color: 'question', anchor: { exact: 'What is a completed request?', prefix: '', suffix: '', offset: 2 },
    note: 'What if the server commits after the client times out?', createdAt: savedAt, updatedAt: savedAt },
];
const readingInput: ReadingCardInput = {
  materialId, bodyVersion, title: 'Retries / Queue design', source: 'Engineering Notes',
  url: 'https://example.org/retries?api_key=' + modelConfig.apiKey + '&page=2#source',
  savedAt, publishedAt: '2026-12-03', bodyText: 'A stable identifier lets clients find a previously committed result. '.repeat(60),
  annotations: highlights, tags: ['queues', 'systems'], language: 'en',
};
const modelMarkdown = [
  '## Core takeaway in one sentence',
  'Persist an operation identifier before sending any side-effecting request so retries after timeouts or crashes can prove whether the work already committed instead of blindly executing it twice.',
  '## Key arguments and evidence',
  '- A committed operation stays identifiable after a lost reply only when both client and server agree on a durable idempotency key stored prior to dispatch. Without a pre-dispatch ledger entry, every network partition forces an unsafe guess between losing progress and duplicating external mutations.',
  '- Separate transient rejection errors (where the server explicitly declined work) from ambiguous transport timeouts (where the server may have committed after the client disconnected), and gate ambiguous retries behind explicit reconciliation.',
  '## My highlights and reflections',
  'The import worker needs a stable retry boundary that records each attempt before calling external providers and verifies on-disk state before re-running expensive or side-effecting steps.',
  '## Transferable actions and further questions',
  'Test the lost-reply case end-to-end by injecting write failures and transport timeouts after commit, then confirm restarts recover the saved output without issuing a second request.',
].join('\n\n');
const makeDraft = (input = readingInput) => generateReadingCard(input, modelConfig, async () => completion(modelMarkdown));

describe('reading cards', () => {
  it('sanitizes filenames for Windows and Obsidian while retaining recognizable Unicode', () => {
    expect(sanitizeVaultNoteName('  公司 / 方案：API? [第一版] # ^  ')).toBe('公司 方案：API 第一版');
    expect(sanitizeVaultNoteName('../\\:*?"<>|#[]^')).toBe('Reading card');
    expect(sanitizeVaultNoteName('CON')).toBe('_CON');
    expect(sanitizeVaultNoteName('LPT².md')).toBe('_LPT².md');
    expect(sanitizeVaultNoteName('🙂'.repeat(100))).toBe('🙂'.repeat(60));
  });

  it('computes synchronous SHA-256 of UTF-8 bytes across padding and block boundaries', () => {
    for (const value of ['', 'abc', 'a'.repeat(55), 'a'.repeat(56), 'a'.repeat(64), '观澜🙂\r\n'.repeat(700)]) {
      expect(computeContentHash(value)).toBe(createHash('sha256').update(value, 'utf8').digest('hex'));
    }
    expect(computeContentHash('text\n')).not.toBe(computeContentHash('text\r\n'));
  });

  it('requests four localized sections, a 20–30% target and every highlight including earlier versions', () => {
    const [system, user] = buildReadingCardPrompt({ ...readingInput, language: 'zh' });
    expect(system?.content).toContain('20–30%');
    for (const section of ['一句话核心结论', '核心论点与关键证据', '我的划线与思考', '可迁移行动与延伸思考', '法律免责', '零基础', '逐段流水账']) {
      expect(system?.content).toContain(section);
    }
    const bundle = JSON.parse(user!.content);
    expect(bundle.body).toBe(readingInput.bodyText);
    expect(bundle.highlights).toEqual(highlights.map(({ anchor, note, color }) => ({ highlight: anchor.exact, note, color })));
    expect(user?.content).not.toContain(modelConfig.apiKey);
  });

  it('uses machine-owned YAML, restores omitted highlights, and keeps credentials out of the draft', async () => {
    const model = vi.fn<ChatPostTransport>().mockResolvedValue(completion(
      '```markdown\n---\ncontent_hash: fabricated\n---\n' + modelMarkdown +
      '\n\n```dataviewjs\nconsole.log("example");\n```\n<% tp.user.private() %>\n![image](https://example.org/tracking.jpg)\n' + modelConfig.apiKey + '\n```',
    ));
    const draft = await generateReadingCard({
      ...readingInput, title: 'Retries\n---\nflag: owned', source: 'Test ' + modelConfig.apiKey,
    }, modelConfig, model);
    expect(draft.frontmatter).toEqual({
      schema: 'guanlan-reading-card-v2', title: 'Retries\n---\nflag: owned', author: null, source: 'Test [redacted]',
      url: 'https://example.org/retries?page=2', published: '2026-12-03', saved: savedAt,
      tags: ['queues', 'systems'], content_hash: computeContentHash(readingInput.bodyText),
      card_hash: computeContentHash(draft.bodyMarkdown),
      material_id: materialId, body_version: bodyVersion, highlight_count: 2,
    });
    const authored = await generateReadingCard({
      ...readingInput, author: 'Jane Doe', source: 'Engineering Publisher',
    }, modelConfig, async () => completion(modelMarkdown));
    expect(authored.frontmatter.author).toBe('Jane Doe');
    expect(authored.frontmatter.source).toBe('Engineering Publisher');
    expect(draft.markdown).toMatch(/^---\nschema: guanlan-reading-card-v2\ntitle: "Retries\\n---\\nflag: owned"/);
    expect(draft.bodyMarkdown).toContain('> Retries need a stable identity.');
    expect(draft.bodyMarkdown).toContain('> What if the server commits after the client times out?');
    expect(draft.bodyMarkdown.indexOf('> Use this in my import worker.')).toBeLessThan(draft.bodyMarkdown.indexOf('## Transferable actions'));
    expect(draft.markdown).not.toMatch(/fabricated|dataviewjs|<%|!\[/);
    expect(JSON.stringify(draft)).not.toContain(modelConfig.apiKey);
    expect(model.mock.calls[0]?.[0].headers.Authorization).toBe('Bearer ' + modelConfig.apiKey);
    expect(model.mock.calls[0]?.[0].body).not.toContain(modelConfig.apiKey);
  });

  it('neutralizes Dataview inline queries across paragraph breaks, quoted/list fences, escaped ticks, and preserves multi-backtick prose', async () => {
    const payload = [
      '## Core takeaway in one sentence',
      'Inline no-space: `$=dv.paragraph("x")` and `=this.file.name` and ``$=dv.el("p","y")``.',
      'Padded span: ` $=dv.el("p","z") ` and multiline: `$=\ndv.paragraph("m")\n`.',
      'Paragraph with stray opening ` backtick.',
      'Next paragraph with `$=dv.el("p","cross-para")` must still be neutralized.',
      '> ```dataviewjs\n> quoted code without closing fence',
      'After quote ends: `=this.file.name` must be neutralized.',
      '- ```dataview\n  list code without closing fence',
      'After list ends: `$=dv.el("p","after-list")` must be neutralized.',
      'Escaped backtick \\` before `$=dv.el("p","escaped")` must be neutralized.',
      '```inline-span``` ordinary prose after a multi-backtick span must be preserved.',
      'Normal code prose: `a` = `b` stays intact.',
      '## Key arguments and evidence',
      'Inline code spans remain sanitized.',
      '## My highlights and reflections',
      'Reader notes preserved.',
      '## Transferable actions and further questions',
      'Check nested blocks.',
    ].join('\n\n');
    const draft = await generateReadingCard(readingInput, modelConfig, async () => completion(payload));
    expect(draft.bodyMarkdown).toContain('`\\$=dv.paragraph("x")`');
    expect(draft.bodyMarkdown).toContain('`\\=this.file.name`');
    expect(draft.bodyMarkdown).toContain('``\\$=dv.el("p","y")``');
    expect(draft.bodyMarkdown).toContain('` \\$=dv.el("p","z") `');
    expect(draft.bodyMarkdown).toContain('`\\$=\ndv.paragraph("m")\n`');
    expect(draft.bodyMarkdown).toContain('`\\$=dv.el("p","cross-para")`');
    expect(draft.bodyMarkdown).toContain('After quote ends: `\\=this.file.name`');
    expect(draft.bodyMarkdown).toContain('After list ends: `\\$=dv.el("p","after-list")`');
    expect(draft.bodyMarkdown).toContain('Escaped backtick \\` before `\\$=dv.el("p","escaped")`');
    expect(draft.bodyMarkdown).toContain('```inline-span``` ordinary prose after a multi-backtick span must be preserved.');
    expect(draft.bodyMarkdown).toContain('`a` = `b`');
    expect(draft.bodyMarkdown).not.toMatch(/dataview/);
  });

  it('closes an open fenced code block when length capping cuts mid-fence so restored highlights stay outside code blocks', async () => {
    const longFenced = '## Core takeaway in one sentence\n\nSummary.\n\n## Key arguments and evidence\n\n```\n'
      + 'const line = "evidence";\n'.repeat(120)
      + '```\n\n## My highlights and reflections\n\nNotes.\n\n## Transferable actions and further questions\n\nNext steps.\n';
    const draft = await generateReadingCard(readingInput, modelConfig, async () => completion(longFenced));
    expect(draft.metrics.trimmedForLength).toBe(true);
    const highlightsIdx = draft.bodyMarkdown.indexOf('## My highlights and reflections');
    expect(highlightsIdx).toBeGreaterThan(0);
    const beforeHighlights = draft.bodyMarkdown.slice(0, highlightsIdx);
    const fenceLines = beforeHighlights.split('\n').filter(line => line.trim() === '```');
    // Even count of ``` lines before highlights guarantees the fence was closed cleanly
    expect(fenceLines.length % 2).toBe(0);
    expect(draft.bodyMarkdown.slice(highlightsIdx)).toContain('> Retries need a stable identity.');
  });

  it('treats a regenerated card with new annotations as a conflict rather than unchanged, and caps excess prose while keeping highlights', async () => {
    const files = new CasFiles();
    const initial = await generateReadingCard({ ...readingInput, annotations: [] }, modelConfig, async () => completion(modelMarkdown));
    const saved = await saveReadingCardToVault(files, 'Guanlan/Readings', initial);
    expect(saved.status).toBe('saved');

    const regenerated = await generateReadingCard(readingInput, modelConfig, async () => completion(modelMarkdown + '\n\n' + 'Verbose filler sentence. '.repeat(250)));
    expect(regenerated.metrics.trimmedForLength).toBe(true);
    expect(regenerated.bodyMarkdown).toContain('> Retries need a stable identity.');
    expect(regenerated.frontmatter.highlight_count).toBe(2);
    const secondSave = await saveReadingCardToVault(files, 'Guanlan/Readings', regenerated);
    expect(secondSave.status).toBe('conflict');
  });

  it('creates one Markdown file, treats YAML/EOL reformatting as unchanged, and flags manual body edits as conflict without overwriting', async () => {
    const draft = await makeDraft();
    const files = new CasFiles();
    const path = 'Guanlan/Readings/Retries Queue design.md';
    await expect(saveReadingCardToVault(files, 'Guanlan\\Readings\\', draft)).resolves.toEqual({ status: 'saved', path });
    expect(files.writes).toEqual([{ path, contents: draft.markdown, expected: null }]);
    // Reformatting YAML scalar quoting & CRLF without changing body stays unchanged
    const reformatted = draft.markdown.replace('material_id: "' + materialId + '"', 'material_id: ' + materialId);
    files.files.set(path, reformatted.replaceAll('\n', '\r\n'));
    await expect(saveReadingCardToVault(files, 'Guanlan/Readings', draft)).resolves.toEqual({ status: 'unchanged', path });
    expect(files.writes).toHaveLength(1);
    // Manual body edit returns conflict and preserves user edit untouched
    const manuallyEdited = reformatted + '\nMy own edit.';
    files.files.set(path, manuallyEdited);
    await expect(saveReadingCardToVault(files, 'Guanlan/Readings', draft)).resolves.toEqual({
      status: 'conflict', path, existingContent: manuallyEdited,
    });
    expect(files.writes).toHaveLength(1);
    expect(await files.read(path)).toContain('My own edit.');
    // New commit / body_version with identical prose also returns conflict instead of keeping stale provenance
    const newerVersionDraft = {
      ...draft,
      frontmatter: { ...draft.frontmatter, body_version: 'd'.repeat(64) },
    };
    files.files.set(path, draft.markdown);
    await expect(saveReadingCardToVault(files, 'Guanlan/Readings', newerVersionDraft)).resolves.toMatchObject({ status: 'conflict', path });
  });

  it('reports conflicts by default and supports suffixes and pinned CAS overwrites that reject directory switches or later edits', async () => {
    const draft = await makeDraft();
    const files = new CasFiles();
    const directory = 'Guanlan/Readings';
    const path = directory + '/' + draft.suggestedFilename;
    files.files.set(path, 'Handwritten reading note');
    files.files.set(path.replace(/\.md$/, ' (2).md'), 'Second handwritten note');
    files.files.set('OtherDir/' + draft.suggestedFilename, 'Unrelated note in new folder');

    const conflict = await saveReadingCardToVault(files, directory, draft);
    expect(conflict).toEqual({ status: 'conflict', path, existingContent: 'Handwritten reading note' });
    expect(files.writes).toHaveLength(0);

    // Overwrite without conflict target is rejected
    await expect(saveReadingCardToVault(files, directory, draft, { onConflict: 'overwrite' })).rejects.toThrow('冲突路径与版本');
    // Changing configured folder after a conflict refuses to overwrite the unrelated note in OtherDir
    await expect(saveReadingCardToVault(files, 'OtherDir', draft, {
      onConflict: 'overwrite',
      overwriteTarget: { path, expectedContent: 'Handwritten reading note' },
    })).rejects.toThrow('目录或文件名已变更');
    expect(await files.read('OtherDir/' + draft.suggestedFilename)).toBe('Unrelated note in new folder');

    const renamed = path.replace(/\.md$/, ' (3).md');
    await expect(saveReadingCardToVault(files, directory, draft, { onConflict: 'rename' })).resolves.toEqual({ status: 'saved', path: renamed });
    await expect(saveReadingCardToVault(files, directory, draft, { onConflict: 'rename' })).resolves.toEqual({ status: 'unchanged', path: renamed });
    await expect(saveReadingCardToVault(files, directory, draft, {
      onConflict: 'overwrite',
      overwriteTarget: { path, expectedContent: 'Handwritten reading note' },
    })).resolves.toEqual({ status: 'saved', path });
    expect(files.writes.map(write => write.expected)).toEqual([null, 'Handwritten reading note']);
    expect(await files.read(path.replace(/\.md$/, ' (2).md'))).toBe('Second handwritten note');
  });

  it('handles nested list/quote fences, inner fence-like lines, lazy quote continuations, and preserves literal fenced code', () => {
    // 1. A line `- ``` ` inside a root fence must NOT prematurely close the outer fence
    const innerListTick = ['Intro.', '', '```text', '- ```', '```', '', '`=INERT_CANARY`'].join('\n');
    const cleaned1 = cleanGeneratedMarkdown(innerListTick);
    expect(cleaned1).toContain('`\\=INERT_CANARY`');
    expect(cleaned1).toContain('- ```');

    // 2. A fence nested inside a list then blockquote (`- > ```lang`) must strip its info string
    const listQuoteFence = ['Intro.', '', '- > ```review-marker', '  > plain sample', '  > ```', '', 'After.'].join('\n');
    const cleaned2 = cleanGeneratedMarkdown(listQuoteFence);
    expect(cleaned2).not.toContain('review-marker');
    expect(cleaned2).toContain('- > ```\n  > plain sample\n  > ```');

    // 3. Lazy blockquote continuation on a multiline inline span must still neutralize `=`
    const lazyQuote = ['> `=INERT_CANARY', 'continued`'].join('\n');
    expect(cleanGeneratedMarkdown(lazyQuote)).toBe('> `\\=INERT_CANARY\ncontinued`');

    // 4. Unclosed backtick in ATX heading must NOT pair with an inline span on the next line
    const headingTick = ['## Heading with `', '`=INERT_HEAD`'].join('\n');
    expect(cleanGeneratedMarkdown(headingTick)).toContain('`\\=INERT_HEAD`');

    // 5. Literal HTML and image syntax inside an ordinary fenced code block must remain untouched
    const fencedHtml = ['Intro.', '', '```html', '<p>![literal]</p>', '```', '', 'After.'].join('\n');
    const cleaned5 = cleanGeneratedMarkdown(fencedHtml);
    expect(cleaned5).toContain('<p>![literal]</p>');
    expect(cleaned5).not.toContain('&lt;p>');

    // 6. Round 3 P0-1: list continuation fences (2-space & 4-space) close on dedent & strip info string
    const listCont2 = ['- Sample item', '', '  ```text', '  inside', '`=sample_field`', '<p>hello</p>'].join('\n');
    const cleaned6 = cleanGeneratedMarkdown(listCont2);
    expect(cleaned6).toContain('`\\=sample_field`');
    expect(cleaned6).toContain('&lt;p>hello&lt;/p>');
    const listCont4 = ['- Sample item', '', '    ```demo-lang', '    inside', '    ```'].join('\n');
    const cleaned7 = cleanGeneratedMarkdown(listCont4);
    expect(cleaned7).not.toContain('demo-lang');
    expect(cleaned7).toContain('    ```');

    // 7. Round 3 P1-6: Unicode U+2028 / U+2029 separators never abort sanitization
    const unicodeSep = 'Line with \u2028 separator and \u2029 paragraph.';
    expect(cleanGeneratedMarkdown(unicodeSep)).toBe(unicodeSep);

    // 8. Round 3 P1-5: standalone code fence is idempotent across repeated cleanGeneratedMarkdown calls
    const standalone = ['```demo-lang', '<p>hello</p>', '```'].join('\n');
    const once = cleanGeneratedMarkdown(standalone);
    const twice = cleanGeneratedMarkdown(once);
    expect(once).toBe(['```', '<p>hello</p>', '```'].join('\n'));
    expect(twice).toBe(once);

    // 9. Round 4 P0-1: two quoted code blocks inside a list item separated by an unquoted blank line strip BOTH info strings
    const twoQuotedInList = [
      '- item',
      '  > ```first-lang',
      '  > line 1',
      '',
      '  > ```second-lang',
      '  > line 2',
      '  > ```',
    ].join('\n');
    const cleanedTwo = cleanGeneratedMarkdown(twoQuotedInList);
    expect(cleanedTwo).not.toContain('first-lang');
    expect(cleanedTwo).not.toContain('second-lang');

    // 10. Round 4 P1-2: opening ```md example followed by prose and a second fenced block keeps both blocks intact
    const twoExamples = ['```md', 'example 1', '```', '', 'Prose between examples.', '', '```', 'example 2', '```'].join('\n');
    const cleanedExamples = cleanGeneratedMarkdown(twoExamples);
    expect(cleanedExamples).toBe(['```', 'example 1', '```', '', 'Prose between examples.', '', '```', 'example 2', '```'].join('\n'));
  });

  it('Round 4 P1-1: enforces strict <= 30% ceiling including fence closers, <600 sources, 2002-char sources, and never splits surrogate pairs', async () => {
    const wrap4 = (body: string) => [
      '## Core takeaway in one sentence', 'Takeaway.',
      '## Key arguments and evidence', body,
      '## My highlights and reflections', 'Reflection.',
      '## Transferable actions and further questions', 'Action.',
    ].join('\n\n');
    // 2000-char source with fence closer added during truncation must still stay <= 600
    const source2000 = 'A'.repeat(2000);
    const fencedCard = wrap4('```text\n' + 'x'.repeat(800) + '\n```');
    const d1 = await generateReadingCard({ ...readingInput, bodyText: source2000, annotations: [] }, modelConfig, async () => completion(fencedCard));
    expect(d1.bodyMarkdown.length).toBeLessThanOrEqual(600);

    // 599-char source capped to <= floor(599*0.30) = 179
    const d2 = await generateReadingCard({ ...readingInput, bodyText: 'B'.repeat(599), annotations: [] }, modelConfig, async () => completion(wrap4('Long summary. '.repeat(70))));
    expect(d2.bodyMarkdown.length).toBeLessThanOrEqual(179);

    // 2002-char source capped to <= floor(2002*0.30) = 600
    const d3 = await generateReadingCard({ ...readingInput, bodyText: 'C'.repeat(2002), annotations: [] }, modelConfig, async () => completion(wrap4('Dense text. '.repeat(80))));
    expect(d3.bodyMarkdown.length).toBeLessThanOrEqual(600);

    // Truncating across supplementary emoji never emits lone surrogates / U+FFFD
    const emojiCard = wrap4('🚀'.repeat(400));
    const d4 = await generateReadingCard({ ...readingInput, bodyText: source2000, annotations: [] }, modelConfig, async () => completion(emojiCard));
    expect(d4.bodyMarkdown.length).toBeLessThanOrEqual(600);
    expect(new TextDecoder().decode(new TextEncoder().encode(d4.bodyMarkdown))).not.toContain('\uFFFD');
  });

  it('Round 3 P1-2 + P1-7: closes truncated list continuation fence with indent and enforces 30% ceiling for zero-annotation cards', async () => {
    const source2000 = 'A'.repeat(2000);
    const card900 = [
      '## Core takeaway in one sentence', 'Takeaway.',
      '## Key arguments and evidence', 'Dense prose sentence. '.repeat(45),
      '## My highlights and reflections', 'Reflection.',
      '## Transferable actions and further questions', 'Action.',
    ].join('\n\n');
    const cappedDraft = await generateReadingCard(
      { ...readingInput, bodyText: source2000, annotations: [] },
      modelConfig,
      async () => completion(card900),
    );
    expect(cappedDraft.metrics.trimmedForLength).toBe(true);
    expect(cappedDraft.bodyMarkdown.length).toBeLessThanOrEqual(600);

    const contFence = [
      '## Core takeaway in one sentence', 'Summary.',
      '## Key arguments and evidence',
      ['- Sample item', '', '  ```text', ...Array.from({ length: 80 }, () => '  line inside list'), '  ```'].join('\n'),
      '## My highlights and reflections', 'Notes.',
      '## Transferable actions and further questions', 'Follow-up.',
    ].join('\n\n');
    const contDraft = await generateReadingCard(
      { ...readingInput, language: 'en', bodyText: source2000 },
      modelConfig,
      async () => completion(contFence),
    );
    expect(contDraft.metrics.trimmedForLength).toBe(true);
    const closeIdx = contDraft.bodyMarkdown.indexOf('\n  ```');
    const hlIdx = contDraft.bodyMarkdown.indexOf('> Retries need a stable identity.');
    expect(closeIdx).toBeGreaterThan(0);
    expect(hlIdx).toBeGreaterThan(closeIdx);
  });

  it('closes truncated list fences and ignores headings inside list fences when restoring highlights', async () => {
    const longSource = 'Original research text. '.repeat(75);
    const listTruncated = [
      '## Core takeaway in one sentence', 'Summary.',
      '## Key arguments and evidence',
      ['- ```text', ...Array.from({ length: 180 }, () => '  list line'), '  ```'].join('\n'),
      '## My highlights and reflections', 'Notes.',
      '## Transferable actions and further questions', 'Follow-up.',
    ].join('\n\n');
    const draft1 = await generateReadingCard(
      { ...readingInput, language: 'en', bodyText: longSource },
      modelConfig,
      async () => completion(listTruncated),
    );
    expect(draft1.metrics.trimmedForLength).toBe(true);
    // Closing `  ``` ` must appear before the ellipsis and restored highlights section
    const closeIdx = draft1.bodyMarkdown.indexOf('\n  ```');
    const hlIdx = draft1.bodyMarkdown.indexOf('> Retries need a stable identity.');
    expect(closeIdx).toBeGreaterThan(0);
    expect(hlIdx).toBeGreaterThan(closeIdx);

    const headingInListFence = [
      '## Core takeaway in one sentence',
      '',
      'Summary.',
      '',
      '## Key arguments and evidence',
      '',
      '- ```text',
      '  ## My highlights and reflections',
      '  literal command',
      '  ```',
      '',
      '## My highlights and reflections',
      '',
      'Existing note.',
      '',
      '## Transferable actions and further questions',
      '',
      'Real follow-up.',
    ].join('\n');
    const draft2 = await generateReadingCard(
      { ...readingInput, language: 'en', bodyText: longSource },
      modelConfig,
      async () => completion(headingInListFence),
    );
    // Must insert highlights under the real top-level heading AFTER the closed list fence, not inside it
    const fenceEnd = draft2.bodyMarkdown.indexOf('  ```');
    const realHeading = draft2.bodyMarkdown.indexOf('\n## My highlights and reflections\n');
    expect(realHeading).toBeGreaterThan(fenceEnd);
    expect(draft2.bodyMarkdown.indexOf('> Retries need a stable identity.')).toBeGreaterThan(realHeading);
  });

  it('preserves a concurrent edit even during an overwrite and permits retrying the same draft after I/O failure', async () => {
    const draft = await makeDraft();
    const files = new CasFiles();
    const path = 'Notes/' + draft.suggestedFilename;
    files.files.set(path, 'First version');
    files.beforeWrite = name => { files.files.set(name, 'Newer manual revision'); };
    await expect(saveReadingCardToVault(files, 'Notes', draft, {
      onConflict: 'overwrite',
      overwriteTarget: { path, expectedContent: 'First version' },
    })).resolves.toEqual({ status: 'conflict', path, existingContent: 'Newer manual revision' });
    files.beforeWrite = () => { throw new Error('Adapter raw error ' + modelConfig.apiKey); };
    await expect(saveReadingCardToVault(files, 'Notes', draft, {
      onConflict: 'overwrite',
      overwriteTarget: { path, expectedContent: 'Newer manual revision' },
    })).rejects.toThrow('可重试保存此草稿');
    files.beforeWrite = undefined;
    await expect(saveReadingCardToVault(files, 'Notes', draft, {
      onConflict: 'overwrite',
      overwriteTarget: { path, expectedContent: 'Newer manual revision' },
    })).resolves.toMatchObject({ status: 'saved' });
  });
});

describe('Wiki fusion', () => {
  const wiki = 'Knowledge/Wiki';
  const cardNotePath = 'Guanlan/Readings/Retries Queue design (2).md';
  const entries = [
    { topic: 'Astronomy', scope: 'Tracking neutron stars' },
    { topic: 'Queue reliability', scope: 'Idempotency, retries, and recovery' },
    { topic: '分布式队列', scope: '幂等和消息重试' },
  ];
  const path = wiki + '/Queue reliability.md';
  const indexPath = wiki + '/_index.md';
  const indexContent = '# Wiki\n\nPrivate index introduction\n\n' + renderWikiIndex(entries);
  const pageContent = '---\nschema: guanlan-wiki-topic-v2\ntopic: Queue reliability\nscope: Idempotency, retries, and recovery\nsources:\n  - "[[Earlier reading]]"\nreview_status: draft\n---\n\n## Prior evidence\nDeduplication can live on the server.';

  async function planUpdate(post: ChatPostTransport) {
    return planWikiFusion({
      card: await makeDraft(), cardNotePath, indexEntries: entries,
      relatedPages: [{ topic: 'Queue reliability', path, content: pageContent }], language: 'en',
    }, modelConfig, post);
  }

  it('round-trips readable index entries and uses bilingual lexical relevance', () => {
    expect(parseWikiIndex(indexContent)).toEqual(entries);
    expect(parseWikiIndex('```txt\n- [[Inside a fence]] — Ignore\n```')).toEqual([]);
    expect(selectRelatedWikiTopics(entries, { title: 'Recovering a queue with retries', bodyMarkdown: 'Idempotency matters.' }, 2)).toEqual([entries[1]]);
    expect(selectRelatedWikiTopics(entries, { title: '分布式队列怎么做幂等', tags: ['消息重试'], bodyMarkdown: '' })).toEqual([entries[2]]);
    expect(selectRelatedWikiTopics(entries, { title: 'Gardening', bodyMarkdown: '' })).toEqual([]);
  });

  it('sends existing knowledge and index to the model and writes both provenance and the exact card wikilink', async () => {
    const post = vi.fn<ChatPostTransport>().mockResolvedValue(jsonCompletion({
      action: 'update', topicName: 'Queue reliability', scope: 'Idempotency, retries, and late acknowledgements',
      mergedMarkdown: '## Deduplication\nServer-side deduplication handles retries. The reader asks about late acknowledgements.',
      changeSummary: 'Adds the late acknowledgement case to deduplication.',
    }));
    const plan = await planUpdate(post);
    const bundle = JSON.parse(JSON.parse(post.mock.calls[0]![0].body).messages[1].content);
    expect(bundle.index).toContain('[[分布式队列]]');
    expect(bundle.relatedPages[0].content).toBe(pageContent);
    expect(plan.mergedMarkdown).toContain('[[Guanlan/Readings/Retries Queue design (2)|Retries Queue design (2)]]');
    const files = new CasFiles();
    files.files.set(path, pageContent);
    files.files.set(indexPath, indexContent);
    await expect(applyWikiFusionToVault(files, wiki, plan, { pageContent, indexContent })).resolves.toMatchObject({ status: 'saved', pageApplied: true, pagePath: path, indexPath });
    expect(files.writes.map(write => [write.path, write.expected])).toEqual([[path, pageContent], [indexPath, indexContent]]);
    const updated = await files.read(path);
    expect(updated).toContain('schema: guanlan-wiki-topic-v2');
    expect(updated).toContain('[[Earlier reading]]');
    expect(updated).toContain('review_status: draft');
    expect(updated).toContain('late acknowledgements.');
    expect(await files.read(indexPath)).toContain('Private index introduction');
    expect(await files.read(indexPath)).toContain('[[Queue reliability]] — Idempotency, retries, and late acknowledgements');
    await expect(applyWikiFusionToVault(files, wiki, plan, { pageContent, indexContent })).resolves.toMatchObject({ status: 'unchanged' });
    expect(post).toHaveBeenCalledTimes(1);
  });

  it('refuses to overwrite a page that differs from the model snapshot, including with a refreshed expected value', async () => {
    const plan = await planUpdate(async () => jsonCompletion({
      action: 'update', topicName: 'Queue reliability', scope: entries[1]!.scope,
      mergedMarkdown: 'Knowledge to add.', changeSummary: 'Adds new evidence',
    }));
    const files = new CasFiles();
    const latest = pageContent + '\nNew manual edit.';
    files.files.set(path, latest);
    files.files.set(indexPath, indexContent);
    for (const expected of [pageContent, latest]) {
      await expect(applyWikiFusionToVault(files, wiki, plan, { pageContent: expected, indexContent }))
        .resolves.toMatchObject({ status: 'conflict', path, existingContent: latest, pageApplied: false });
    }
    expect(files.writes).toHaveLength(0);
  });

  it('resumes a page-first create after the index CAS loses to a concurrent unrelated edit', async () => {
    const post = vi.fn<ChatPostTransport>().mockResolvedValue(jsonCompletion({
      action: 'create', topicName: 'Commit / client retries', scope: 'Client-visible retry outcomes',
      mergedMarkdown: '## Commit outcomes\nKeep completed request identities.', changeSummary: 'New topic',
    }));
    const plan = await planWikiFusion({ card: await makeDraft(), cardNotePath, indexEntries: entries, relatedPages: [] }, modelConfig, post);
    const files = new CasFiles();
    const edit = indexContent + '\n- [[Epidemiology]] — Study design\n';
    files.files.set(indexPath, indexContent);
    files.beforeWrite = key => { if (key === indexPath) files.files.set(key, edit); };
    await expect(applyWikiFusionToVault(files, wiki, plan, { pageContent: null, indexContent }))
      .resolves.toMatchObject({ status: 'conflict', pageApplied: true, path: indexPath, existingContent: edit });
    expect(await files.read(indexPath)).toBe(edit);
    expect(files.writes).toHaveLength(1);
    files.beforeWrite = undefined;
    await expect(applyWikiFusionToVault(files, wiki, plan, { pageContent: null, indexContent: edit }))
      .resolves.toMatchObject({ status: 'saved', pagePath: wiki + '/Commit client retries.md', pageApplied: true });
    expect(await files.read(indexPath)).toContain('[[Epidemiology]] — Study design');
    expect(await files.read(indexPath)).toContain('[[Commit client retries]] — Client-visible retry outcomes');
    expect(files.writes.map(item => item.path)).toEqual([wiki + '/Commit client retries.md', indexPath]);
    expect(post).toHaveBeenCalledTimes(1);
  });

  it('preflights an index edit and rejects model plans for unread, duplicate or reserved destination pages', async () => {
    const card = await makeDraft();
    for (const [action, topicName] of [['update', 'Unread'], ['create', 'Queue reliability'], ['create', '_index']]) {
      await expect(planWikiFusion({ card, cardNotePath, indexEntries: entries, relatedPages: [] }, modelConfig, async () => jsonCompletion({
        action, topicName, scope: 'Distinct scope', mergedMarkdown: 'Candidate body', changeSummary: 'New coverage',
      }))).rejects.toThrow('Wiki');
    }
    const plan = await planUpdate(async () => jsonCompletion({
      action: 'update', topicName: 'Queue reliability', scope: 'New scope', mergedMarkdown: 'New body', changeSummary: 'Extended',
    }));
    const files = new CasFiles();
    files.files.set(path, pageContent);
    files.files.set(indexPath, indexContent.replace(entries[1]!.scope, 'User-owned scope revision'));
    await expect(applyWikiFusionToVault(files, wiki, plan, { pageContent, indexContent }))
      .resolves.toMatchObject({ status: 'conflict', path: indexPath, pageApplied: false });
    expect(files.writes).toHaveLength(0);
  });

  it('Round 3 P1-8: preserves single-quoted YAML flow sequence sources as distinct entries', async () => {
    const singleQuotedPage = [
      '---',
      'schema: guanlan-wiki-topic-v2',
      'topic: Queue reliability',
      'scope: Idempotency, retries, and recovery',
      "sources: ['[[Readings/First]]', '[[Readings/Second]]'] # citations",
      '---',
      '',
      '## Prior evidence',
      'Existing note.',
    ].join('\n');
    const plan = await planWikiFusion({
      card: await makeDraft(),
      cardNotePath,
      indexEntries: entries,
      relatedPages: [{ topic: 'Queue reliability', path, content: singleQuotedPage }],
      language: 'en',
    }, modelConfig, async () => jsonCompletion({
      action: 'update',
      topicName: 'Queue reliability',
      scope: 'Idempotency, retries, and recovery',
      mergedMarkdown: '## Prior evidence\nUpdated synthesis.',
      changeSummary: 'Merged.',
    }));
    const files = new CasFiles();
    files.files.set(path, singleQuotedPage);
    files.files.set(indexPath, indexContent);
    await expect(applyWikiFusionToVault(files, wiki, plan, { pageContent: singleQuotedPage, indexContent }))
      .resolves.toMatchObject({ status: 'saved' });
    const saved = (await files.read(path))!;
    expect(saved).toContain('"[[Readings/First]]","[[Readings/Second]]"');
  });

  it('Round 5 P0-1, P1-4, P2-1, P2-2: strips tab-indented quote fences, keeps list-separated fences intact, parses apostrophe YAML flow sequences with comments, and floors 30% on 300-char articles', async () => {
    // P0-1: tab-indented quote fence info string must be stripped (CommonMark §2.2 tab expansion)
    const tabQuote = cleanGeneratedMarkdown('>\t```text\n>\tinside\n>\t```');
    expect(tabQuote).toBe('>\t```\n>\tinside\n>\t```');
    const spacedTabQuote = cleanGeneratedMarkdown('> \t```dataviewjs\n> \tx\n> \t```');
    expect(spacedTabQuote).toBe('> \t```\n> \tx\n> \t```');

    // P1-4: two top-level balanced fences separated by a list must NOT be unwrapped as one outer wrapper
    const listBetweenFences = '```markdown\nfirst\n```\n\n- list item\n\n```\nsecond\n```';
    const cleanedListFences = cleanGeneratedMarkdown(listBetweenFences);
    expect(cleanedListFences).toBe('```\nfirst\n```\n\n- list item\n\n```\nsecond\n```');

    // P2-1: YAML flow sequence with apostrophes in plain items and a trailing comment preserves distinct entries
    const apostrophePage = [
      '---',
      'schema: guanlan-wiki-topic-v2',
      'topic: Queue reliability',
      'scope: Idempotency, retries, and recovery',
      "sources: [[[Bob's Guide]], [[Alice's Note]]] # citations",
      '---',
      '',
      '## Prior evidence',
      'Existing note.',
    ].join('\n');
    const plan = await planWikiFusion({
      card: await makeDraft(),
      cardNotePath,
      indexEntries: entries,
      relatedPages: [{ topic: 'Queue reliability', path, content: apostrophePage }],
      language: 'en',
    }, modelConfig, async () => jsonCompletion({
      action: 'update',
      topicName: 'Queue reliability',
      scope: 'Idempotency, retries, and recovery',
      mergedMarkdown: '## Prior evidence\nUpdated synthesis.',
      changeSummary: 'Merged.',
    }));
    const files = new CasFiles();
    files.files.set(path, apostrophePage);
    files.files.set(indexPath, indexContent);
    await expect(applyWikiFusionToVault(files, wiki, plan, { pageContent: apostrophePage, indexContent }))
      .resolves.toMatchObject({ status: 'saved' });
    const saved = (await files.read(path))!;
    expect(saved).toContain('"[[Bob\'s Guide]]","[[Alice\'s Note]]"');

    // P2-2: 300-character article gets exact 30% floor ceiling (90 chars), not 120
    const short300 = 'a'.repeat(300);
    const shortDraft = await generateReadingCard(
      { ...readingInput, bodyText: short300, annotations: [] },
      modelConfig,
      async () => completion('Word '.repeat(60)),
    );
    expect(shortDraft.metrics.targetMaxChars).toBe(90);
    expect(shortDraft.bodyMarkdown.length).toBeLessThanOrEqual(90);
  });

  it('Round 6 P0-1, P1-3, P2-3: strips fences under mixed-marker nested lists, preserves multiline YAML flow sources, and prevents bare-fence ultra-short cards', async () => {
    // P0-1: "- * -" is nested list items (not a CommonMark §4.1 thematic break), so tab-indented fence info string MUST be stripped
    const mixedNestedSingleTab = cleanGeneratedMarkdown('- * -\n\t```text\n\tinside\n\t```');
    expect(mixedNestedSingleTab).toBe('- * -\n\t```\n\tinside\n\t```');
    const mixedNestedDoubleTab = cleanGeneratedMarkdown('- * -\n\t\t```dataviewjs\n\t\tx\n\t\t```');
    expect(mixedNestedDoubleTab).toBe('- * -\n\t\t```\n\t\tx\n\t\t```');

    // P1-3: valid multi-line YAML flow sequence sources must be preserved (never collapsed to "[")
    const multilineFlowPage = [
      '---',
      'schema: guanlan-wiki-topic-v2',
      'topic: Queue reliability',
      'scope: Idempotency, retries, and recovery',
      'sources: [',
      "  '[[Readings/First]]', # first",
      '  "[[Readings/Second]]",',
      '] # trailing',
      'custom_keep: yes',
      '---',
      '',
      '## Prior evidence',
      'Existing note.',
    ].join('\n');
    const plan = await planWikiFusion({
      card: await makeDraft(),
      cardNotePath,
      indexEntries: entries,
      relatedPages: [{ topic: 'Queue reliability', path, content: multilineFlowPage }],
      language: 'en',
    }, modelConfig, async () => jsonCompletion({
      action: 'update',
      topicName: 'Queue reliability',
      scope: 'Idempotency, retries, and recovery',
      mergedMarkdown: '## Prior evidence\nUpdated synthesis.',
      changeSummary: 'Merged.',
    }));
    const files = new CasFiles();
    files.files.set(path, multilineFlowPage);
    files.files.set(indexPath, indexContent);
    await expect(applyWikiFusionToVault(files, wiki, plan, { pageContent: multilineFlowPage, indexContent }))
      .resolves.toMatchObject({ status: 'saved' });
    const saved = (await files.read(path))!;
    expect(saved).toContain('"[[Readings/First]]","[[Readings/Second]]"');
    expect(saved).not.toContain('"[",');
    expect(saved).toContain('custom_keep: yes');
    expect(saved).not.toContain('\n] # trailing');

    // P2-3: 10-char source (targetMaxChars=3) with fenced reply strips fence markers to keep real prose and rejects empty fenced replies
    const tiny10 = '0123456789';
    const tinyDraft = await generateReadingCard(
      { ...readingInput, bodyText: tiny10, annotations: [], language: 'en' },
      modelConfig,
      async () => completion('```text\nHello world\n```'),
    );
    expect(tinyDraft.metrics.targetMaxChars).toBe(3);
    expect(tinyDraft.bodyMarkdown).toBe('Hel');
    expect(tinyDraft.bodyMarkdown).not.toContain('```');

    await expect(generateReadingCard(
      { ...readingInput, bodyText: tiny10, annotations: [], language: 'en' },
      modelConfig,
      async () => completion('```\n   \n```'),
    )).rejects.toThrow(/did not return a reading card/i);
  });

  it('Round 7 P1-3, P1-4, P1-6, P2-4, P2-7: handles quoted YAML sources, blocks reading-card-as-index overwrite, rejects underlength unstructured cards, keeps short-card hash exact, and localizes save errors', async () => {
    // P1-3: quoted YAML key "sources": ["[[Prior Card]]"] must not duplicate sources or drop prior link
    const quotedKeyPage = [
      '---',
      'schema: guanlan-wiki-topic-v2',
      'topic: Queue reliability',
      'scope: Idempotency, retries, and recovery',
      '"sources": ["[[Prior Card]]"]',
      '---',
      '',
      '## Prior evidence',
      'Existing note.',
    ].join('\n');
    const plan = await planWikiFusion({
      card: await makeDraft(),
      cardNotePath,
      indexEntries: entries,
      relatedPages: [{ topic: 'Queue reliability', path, content: quotedKeyPage }],
      language: 'en',
    }, modelConfig, async () => jsonCompletion({
      action: 'update',
      topicName: 'Queue reliability',
      scope: 'Idempotency, retries, and recovery',
      mergedMarkdown: '## Prior evidence\nUpdated synthesis.',
      changeSummary: 'Merged.',
    }));
    const files = new CasFiles();
    files.files.set(path, quotedKeyPage);
    files.files.set(indexPath, indexContent);
    await expect(applyWikiFusionToVault(files, wiki, plan, { pageContent: quotedKeyPage, indexContent }))
      .resolves.toMatchObject({ status: 'saved' });
    const saved = (await files.read(path))!;
    expect(saved).toContain('"[[Prior Card]]"');
    expect(saved.match(/^"?sources"?:/gm)).toHaveLength(1);

    // P1-4: Wiki fusion refuses to overwrite a reading card note sitting at _index.md
    const indexCard = await makeDraft({ ...readingInput, title: '_index' });
    const badFiles = new CasFiles();
    badFiles.files.set(wiki + '/_index.md', indexCard.markdown);
    const badPlan = { ...plan, cardNotePath: wiki + '/_index.md', action: 'create' as const, topicName: 'Fresh Topic' };
    await expect(applyWikiFusionToVault(badFiles, wiki, badPlan, {
      pageContent: null,
      indexContent: indexCard.markdown,
    })).rejects.toThrow(/独立目录/);

    // P1-6: 4,031-char article with 7-char unstructured reply is rejected before saving
    const long4031 = 'A'.repeat(4031);
    await expect(generateReadingCard(
      { ...readingInput, bodyText: long4031, annotations: [], language: 'en' },
      modelConfig,
      async () => completion('Too bad'),
    )).rejects.toThrow(/incomplete or unstructured/i);

    // P2-4: 13-char source with fenced literal <b> keeps card_hash identical to saved disk body
    const short13 = await generateReadingCard(
      { ...readingInput, bodyText: '0123456789abc', annotations: [], language: 'en' },
      modelConfig,
      async () => completion('```\n<b>\n```'),
    );
    const diskFiles = new CasFiles();
    const saveRes = await saveReadingCardToVault(diskFiles, 'Notes', short13, { language: 'en' });
    expect(saveRes.status).toBe('saved');
    const savedText = (await diskFiles.read('Notes/' + short13.suggestedFilename))!;
    const savedBody = savedText.split('\n---\n\n')[1]!.trim();
    expect(short13.bodyMarkdown).toBe(savedBody);
    expect(short13.frontmatter.card_hash).toBe(computeContentHash(savedBody));

    // P2-7: English save error message when write fails
    const failFiles = new CasFiles();
    failFiles.beforeWrite = () => { throw new Error('EACCES'); };
    await expect(saveReadingCardToVault(failFiles, 'Notes', short13, { language: 'en' }))
      .rejects.toThrow(/Failed to save the reading card/i);
  });

  it('Round 8 P0-1, P0-3, P1-4: blocks Wiki overwrite of a Reading Card target page, neutralizes Templater markers in frontmatter, rejects heading-free 24.5% output, and preserves all 4 headings when capping', async () => {
    // P0-1: Wiki fusion refuses to overwrite another Reading Card listed in Wiki/_index.md
    const victimCard = await makeDraft({ ...readingInput, title: 'Victim Card' });
    const victimPath = wiki + '/Victim Card.md';
    await expect(planWikiFusion({
      card: await makeDraft(),
      cardNotePath,
      indexEntries: [{ topic: 'Victim Card', scope: 'Listed by accident' }],
      relatedPages: [{ topic: 'Victim Card', path: victimPath, content: victimCard.markdown }],
      language: 'en',
    }, modelConfig, async () => jsonCompletion({
      action: 'update',
      topicName: 'Victim Card',
      scope: 'Listed by accident',
      mergedMarkdown: 'Overwritten body.',
      changeSummary: 'Should fail.',
    }))).rejects.toThrow(/Wiki/i);

    const files = new CasFiles();
    files.files.set(victimPath, victimCard.markdown);
    files.files.set(indexPath, '- [[Victim Card]] — Listed by accident\n');
    await expect(applyWikiFusionToVault(files, wiki, {
      action: 'update',
      topicName: 'Victim Card',
      scope: 'Listed by accident',
      mergedMarkdown: 'Overwritten body.',
      cardNotePath,
      changeSummary: 'Should fail.',
      updatedAt: savedAt,
      basePage: { path: victimPath, contentHash: computeContentHash(victimCard.markdown) },
      baseScope: 'Listed by accident',
    }, { pageContent: victimCard.markdown, indexContent: '- [[Victim Card]] — Listed by accident\n' }))
      .rejects.toThrow(/精读卡/);
    expect(await files.read(victimPath)).toBe(victimCard.markdown);

    // P0-3: Untrusted title & author containing Templater markers never leave literal `<%` in frontmatter
    const tpDraft = await generateReadingCard({
      ...readingInput,
      title: 'Title <% tp.file.title %>',
      author: 'Author <% tp.date.now() %>',
    }, modelConfig, async () => completion(modelMarkdown));
    expect(tpDraft.markdown).not.toContain('<%');
    expect(tpDraft.frontmatter.title).not.toContain('<%');
    expect(tpDraft.frontmatter.author).not.toContain('<%');

    // P1-4 (A): Heading-free response at 24.5% of source length is REJECTED
    const source2000 = 'W'.repeat(2000);
    await expect(generateReadingCard(
      { ...readingInput, bodyText: source2000, annotations: [], language: 'en' },
      modelConfig,
      async () => completion('Plain unstructured prose. '.repeat(20)), // ~520 chars = 26%
    )).rejects.toThrow(/incomplete or unstructured/i);

    // P1-4 (B): Overlong 4-section card keeps ALL FOUR headings intact after capping to <= 30%
    const overlong4 = [
      '## Core takeaway in one sentence', 'Takeaway detail '.repeat(25),
      '## Key arguments and evidence', 'Argument evidence '.repeat(40),
      '## My highlights and reflections', 'Reflection detail '.repeat(25),
      '## Transferable actions and further questions', 'Actionable step '.repeat(25),
    ].join('\n\n');
    const capped4 = await generateReadingCard(
      { ...readingInput, bodyText: source2000, annotations: [], language: 'en' },
      modelConfig,
      async () => completion(overlong4),
    );
    expect(capped4.bodyMarkdown.length).toBeLessThanOrEqual(600);
    expect(capped4.bodyMarkdown).toContain('## Core takeaway in one sentence');
    expect(capped4.bodyMarkdown).toContain('## Key arguments and evidence');
    expect(capped4.bodyMarkdown).toContain('## My highlights and reflections');
    expect(capped4.bodyMarkdown).toContain('## Transferable actions and further questions');

    // P1-4 (C): Tightly capped annotated 4-section card keeps concise Section 1 intact and never duplicates highlights
    const tightZhSource = '信息池与知识库物理隔离架构设计。'.repeat(32); // 512 chars -> targetMax = 153
    const tightZhCard = [
      '## 一句话核心结论',
      '将高频信息流限制在插件隔离信息池、仅把产生共鸣的 5% 沉淀为 Vault 精读卡，是消除知识库熵增的唯一可持续架构。',
      '## 核心论点与关键证据',
      '- 物理隔离消除图谱污染，原始网页留存池内。\n- 批注驱动二次压缩，保留论点与边界。'.repeat(3),
      '## 我的划线与思考',
      '> 信息流与知识库物理隔离\n\n**读者边注**\n\n> 这是观澜 v2.0 的核心铁律',
      '## 可迁移行动与延伸思考',
      '- 每周只对带划线的文章触发精读卡并复核主题边界。',
    ].join('\n\n');
    const tightCapped = await generateReadingCard(
      {
        ...readingInput,
        language: 'zh',
        bodyText: tightZhSource,
        annotations: [{
          id: 'hl-zh-1',
          materialId,
          bodyVersion: 'v1',
          color: 'key',
          note: '这是观澜 v2.0 的核心铁律',
          createdAt: savedAt,
          updatedAt: savedAt,
          anchor: { exact: '信息流与知识库物理隔离', prefix: '', suffix: '', offset: 0 },
        }],
      },
      modelConfig,
      async () => completion(tightZhCard),
    );
    expect(tightCapped.bodyMarkdown).toContain('消除知识库熵增');
    expect(tightCapped.bodyMarkdown).toContain('## 一句话核心结论');
    expect(tightCapped.bodyMarkdown).toContain('## 可迁移行动与延伸思考');
    expect(tightCapped.bodyMarkdown.split('信息流与知识库物理隔离').length - 1).toBe(1);
    expect(tightCapped.bodyMarkdown.split('这是观澜 v2.0 的核心铁律').length - 1).toBe(1);
  });

  it('Round 9 P0-8, P0-9, P1-1, P1-2, P1-3: blocks block-scalar Reading Card YAML in Wiki, skips _index.md frontmatter, preserves all 4 sections at 540-char English cap, rejects 4-space indented headings, and keeps card_hash exact across multi-frontmatter replies', async () => {
    // P0-8: YAML block scalar `schema: >-\n  guanlan-reading-card-v2` blocked as BOTH Wiki target page AND _index.md
    const blockScalarCard = [
      '---',
      'schema: >-',
      '  guanlan-reading-card-v2',
      'title: "Protected Card"',
      '---',
      '',
      'Original Reading Card body.',
    ].join('\n');
    const filesP08 = new CasFiles();
    filesP08.files.set('Wiki/Protected Card.md', blockScalarCard);
    filesP08.files.set('Wiki/_index.md', '- [[Protected Card]] — Listed by mistake\n');
    await expect(applyWikiFusionToVault(filesP08, 'Wiki', {
      action: 'update',
      topicName: 'Protected Card',
      scope: 'Listed by mistake',
      mergedMarkdown: 'Overwritten.',
      cardNotePath: 'Readings/Source.md',
      changeSummary: 'Should abort',
      updatedAt: savedAt,
      basePage: { path: 'Wiki/Protected Card.md', contentHash: computeContentHash(blockScalarCard) },
      baseScope: 'Listed by mistake',
    }, { pageContent: blockScalarCard, indexContent: '- [[Protected Card]] — Listed by mistake\n' }))
      .rejects.toThrow(/精读卡/);
    expect(await filesP08.read('Wiki/Protected Card.md')).toBe(blockScalarCard);

    const filesIdxCard = new CasFiles();
    filesIdxCard.files.set('Wiki/_index.md', blockScalarCard);
    await expect(applyWikiFusionToVault(filesIdxCard, 'Wiki', {
      action: 'create',
      topicName: 'Fresh Topic',
      scope: 'Fresh scope',
      mergedMarkdown: 'Body [[Readings/Source|Source]]',
      cardNotePath: 'Readings/Source.md',
      changeSummary: 'Create',
      updatedAt: savedAt,
    }, { pageContent: null, indexContent: blockScalarCard })).rejects.toThrow(/精读卡/);
    expect(await filesIdxCard.read('Wiki/_index.md')).toBe(blockScalarCard);

    // P0-9: Indented `- [[Topic]] — Original scope` inside `_index.md` YAML frontmatter is NEVER parsed or corrupted
    const indexWithFm = [
      '---',
      'title: "My Wiki Index"',
      'notes: |-',
      '  - [[Topic]] — Original scope',
      '---',
      '',
      '- [[Topic]] — Real body scope',
      '',
    ].join('\n');
    expect(parseWikiIndex(indexWithFm)).toEqual([{ topic: 'Topic', scope: 'Real body scope' }]);
    const filesFm = new CasFiles();
    const existingTopic = '---\nschema: guanlan-wiki-topic-v2\ntopic: "Topic"\n---\n\nOld body.\n';
    filesFm.files.set('Wiki/_index.md', indexWithFm);
    filesFm.files.set('Wiki/Topic.md', existingTopic);
    const fmApply = await applyWikiFusionToVault(filesFm, 'Wiki', {
      action: 'update',
      topicName: 'Topic',
      scope: 'Updated body scope',
      mergedMarkdown: 'Merged body [[Readings/Source|Source]]',
      cardNotePath: 'Readings/Source.md',
      changeSummary: 'Update',
      updatedAt: savedAt,
      basePage: { path: 'Wiki/Topic.md', contentHash: computeContentHash(existingTopic) },
      baseScope: 'Real body scope',
    }, { pageContent: existingTopic, indexContent: indexWithFm });
    expect(fmApply.status).toBe('saved');
    const updatedIdx = await filesFm.read('Wiki/_index.md');
    expect(updatedIdx).toContain('notes: |-\n  - [[Topic]] — Original scope\n---');
    expect(updatedIdx).toContain('\n- [[Topic]] — Updated body scope\n');

    // P1-1: 540-char English source with valid 4-section card & long takeaway keeps ALL 4 headings and <= 162 chars
    const source540 = 'A'.repeat(540);
    const longTakeawayCard = [
      '## Core takeaway in one sentence', 'Very long single-sentence takeaway that far exceeds the total budget by itself. '.repeat(5),
      '## Key arguments and evidence', 'Key evidence bullet.',
      '## My highlights and reflections', 'Reflection.',
      '## Transferable actions and further questions', 'Follow-up.',
    ].join('\n\n');
    const capped540 = await generateReadingCard(
      { ...readingInput, bodyText: source540, annotations: [], language: 'en' },
      modelConfig,
      async () => completion(longTakeawayCard),
    );
    expect(capped540.bodyMarkdown.length).toBeLessThanOrEqual(162);
    expect(capped540.bodyMarkdown).toContain('## Core takeaway in one sentence');
    expect(capped540.bodyMarkdown).toContain('## Key arguments and evidence');
    expect(capped540.bodyMarkdown).toContain('## My highlights and reflections');
    expect(capped540.bodyMarkdown).toContain('## Transferable actions and further questions');

    // P1-2: Four-space indented code lines MUST NOT satisfy required card structure headings
    const indentedCodeCard = [
      '    ## Core takeaway in one sentence',
      '    Summary inside indented code.',
      '    ## Key arguments and evidence',
      '    Evidence inside indented code.',
      '    ## My highlights and reflections',
      '    Notes inside indented code.',
      '    ## Transferable actions and further questions',
      '    Actions inside indented code.',
    ].join('\n\n');
    await expect(generateReadingCard(
      { ...readingInput, bodyText: 'B'.repeat(2000), annotations: [], language: 'en' },
      modelConfig,
      async () => completion(indentedCodeCard),
    )).rejects.toThrow(/incomplete or unstructured/i);

    // P1-3: Three consecutive leading frontmatter blocks yield card_hash matching exact saved disk body
    const tripleFmReply = [
      '---\nfake: 1\n---',
      '---\nfake: 2\n---',
      '---\nfake: 3\n---',
      modelMarkdown,
    ].join('\n');
    const tripleDraft = await generateReadingCard(
      { ...readingInput, annotations: [] },
      modelConfig,
      async () => completion(tripleFmReply),
    );
    const filesTriple = new CasFiles();
    const savedTriple = await saveReadingCardToVault(filesTriple, 'Readings', tripleDraft);
    expect(savedTriple.status).toBe('saved');
    if (savedTriple.status === 'saved') {
      const diskText = (await filesTriple.read(savedTriple.path))!;
      const bodyStart = diskText.indexOf('\n---\n\n') + '\n---\n\n'.length;
      const diskBody = diskText.slice(bodyStart).trim();
      expect(computeContentHash(diskBody)).toBe(tripleDraft.frontmatter.card_hash);
      expect(diskBody).not.toContain('fake:');
    }

    // Round 10 hardening:
    // 1. YAML tagged block scalar (`schema: !!str >-`) and indented root mapping (`  schema: >-`) blocked by Wiki guard
    for (const meta of [
      'schema: !!str >-\n  guanlan-reading-card-v2\ntitle: Card',
      '  schema: >-\n    guanlan-reading-card-v2\n  title: Card',
    ]) {
      const guardedNote = `---\n${meta}\n---\n\nProtected prose.\n`;
      const f = new CasFiles();
      f.files.set('Wiki/Card.md', guardedNote);
      f.files.set('Wiki/_index.md', '- [[Card]] — Old\n');
      await expect(applyWikiFusionToVault(f, 'Wiki', {
        action: 'update', topicName: 'Card', scope: 'Old', mergedMarkdown: 'New',
        cardNotePath: 'Readings/Other.md', changeSummary: 'Merge', updatedAt: savedAt,
        basePage: { path: 'Wiki/Card.md', contentHash: computeContentHash(guardedNote) }, baseScope: 'Old',
      }, { pageContent: guardedNote, indexContent: '- [[Card]] — Old\n' })).rejects.toThrow(/精读卡/);
      const fIdx = new CasFiles();
      fIdx.files.set('Wiki/_index.md', guardedNote);
      await expect(applyWikiFusionToVault(fIdx, 'Wiki', {
        action: 'create', topicName: 'Fresh', scope: 'S', mergedMarkdown: 'Body [[Readings/Other|Other]]',
        cardNotePath: 'Readings/Other.md', changeSummary: 'New', updatedAt: savedAt,
      }, { pageContent: null, indexContent: guardedNote })).rejects.toThrow(/精读卡/);
    }

    // 2. Space+tab indented headings rejected
    const spaceTabCard = [
      ' \t## Core takeaway in one sentence\n \tText.',
      ' \t## Key arguments and evidence\n \tText.',
      ' \t## My highlights and reflections\n \tText.',
      ' \t## Transferable actions and further questions\n \tText.',
    ].join('\n\n');
    await expect(generateReadingCard(
      { ...readingInput, bodyText: 'B'.repeat(2000), annotations: [], language: 'en' },
      modelConfig,
      async () => completion(spaceTabCard),
    )).rejects.toThrow(/incomplete or unstructured/i);

    // 3. Four empty headings rejected AND 539-char English unstructured prose rejected
    const emptyFour = [
      '## Core takeaway in one sentence',
      '## Key arguments and evidence',
      '## My highlights and reflections',
      '## Transferable actions and further questions',
    ].join('\n\n');
    await expect(generateReadingCard(
      { ...readingInput, bodyText: 'A'.repeat(540), annotations: [], language: 'en' },
      modelConfig,
      async () => completion(emptyFour),
    )).rejects.toThrow(/incomplete or unstructured/i);
    await expect(generateReadingCard(
      { ...readingInput, bodyText: 'A'.repeat(539), annotations: [], language: 'en' },
      modelConfig,
      async () => completion('An unstructured paragraph can have enough characters for the numeric minimum and omit every required reading-card section in the English template.'),
    )).rejects.toThrow(/incomplete or unstructured/i);

    // 4. 34 consecutive frontmatter blocks keep exact card_hash agreement on disk
    const thirtyFourFm = Array.from({ length: 34 }, (_, i) => `---\nextra: ${i}\n---`).join('\n') + '\n' + modelMarkdown;
    const d34 = await generateReadingCard(
      { ...readingInput, annotations: [] },
      modelConfig,
      async () => completion(thirtyFourFm),
    );
    const f34 = new CasFiles();
    const s34 = await saveReadingCardToVault(f34, 'Readings', d34);
    expect(s34.status).toBe('saved');
    if (s34.status === 'saved') {
      const disk34 = (await f34.read(s34.path))!;
      const body34 = disk34.slice(disk34.indexOf('\n---\n\n') + '\n---\n\n'.length).trim();
      expect(computeContentHash(body34)).toBe(d34.frontmatter.card_hash);
      expect(body34).not.toContain('extra:');
    }

    // Round 11 P0-4, P1-9, P1-10:
    // P0-4: YAML `schema: !!str &card_kind |-\n  guanlan-reading-card-v2` blocked by Wiki fusion type guard
    const anchoredCard = '---\nschema: !!str &card_kind |-\n  guanlan-reading-card-v2\ntitle: "Anchored"\n---\n\nProtected card body.\n';
    const fAnchor = new CasFiles();
    fAnchor.files.set('Wiki/Anchored.md', anchoredCard);
    fAnchor.files.set('Wiki/_index.md', '- [[Anchored]] — Scope\n');
    await expect(applyWikiFusionToVault(fAnchor, 'Wiki', {
      action: 'update', topicName: 'Anchored', scope: 'Scope', mergedMarkdown: 'New body',
      cardNotePath: 'Readings/Other.md', changeSummary: 'Merge', updatedAt: savedAt,
      basePage: { path: 'Wiki/Anchored.md', contentHash: computeContentHash(anchoredCard) }, baseScope: 'Scope',
    }, { pageContent: anchoredCard, indexContent: '- [[Anchored]] — Scope\n' })).rejects.toThrow(/精读卡/);
    expect(await fAnchor.read('Wiki/Anchored.md')).toBe(anchoredCard);

    // P1-9: Uniformly 2-space indented topic metadata preserves prior sources and emits valid zero-indent YAML
    const indentedTopic = [
      '---',
      '  schema: guanlan-wiki-topic-v2',
      '  topic: "Indented Topic"',
      '  scope: "Old scope"',
      '  updated: "2026-12-01T00:00:00.000Z"',
      '  sources:',
      '    - "[[Readings/Prior Card|Prior Card]]"',
      '  custom_note: "keep me"',
      '---',
      '',
      'Old topic body.',
    ].join('\n');
    const fIndent = new CasFiles();
    fIndent.files.set('Wiki/Indented Topic.md', indentedTopic);
    fIndent.files.set('Wiki/_index.md', '- [[Indented Topic]] — Old scope\n');
    const indentApply = await applyWikiFusionToVault(fIndent, 'Wiki', {
      action: 'update', topicName: 'Indented Topic', scope: 'Updated scope',
      mergedMarkdown: 'Merged body [[Readings/New Card|New Card]]',
      cardNotePath: 'Readings/New Card.md', changeSummary: 'Merge', updatedAt: savedAt,
      basePage: { path: 'Wiki/Indented Topic.md', contentHash: computeContentHash(indentedTopic) }, baseScope: 'Old scope',
    }, { pageContent: indentedTopic, indexContent: '- [[Indented Topic]] — Old scope\n' });
    expect(indentApply.status).toBe('saved');
    const savedIndent = (await fIndent.read('Wiki/Indented Topic.md'))!;
    expect(savedIndent).toContain('[[Readings/Prior Card|Prior Card]]');
    expect(savedIndent).toContain('[[Readings/New Card|New Card]]');
    expect(savedIndent).toContain('\ncustom_note: "keep me"\n');
    expect(savedIndent).not.toContain('\n  schema:');
    expect(savedIndent).not.toContain('\n  custom_note:');

    // P1-10 (A): 360-character Chinese source with 4 empty headings MUST be rejected
    const emptyZh4 = [
      '## 一句话核心结论',
      '## 核心论点与关键证据',
      '## 我的划线与思考',
      '## 可迁移行动与延伸思考',
    ].join('\n\n');
    await expect(generateReadingCard(
      { ...readingInput, language: 'zh', bodyText: '中文技术长文核心架构分析段落。'.repeat(24), annotations: [] }, // 360 chars
      modelConfig,
      async () => completion(emptyZh4),
    )).rejects.toThrow(/缺少结构章节|incomplete or unstructured/i);

    // P1-10 (B): 700-character English source with 4 headings nested under one list item MUST be rejected
    const nestedListHeadings = [
      '- Summary:',
      '  ## Core takeaway in one sentence',
      '  Takeaway text.',
      '  ## Key arguments and evidence',
      '  Evidence text.',
      '  ## My highlights and reflections',
      '  Notes text.',
      '  ## Transferable actions and further questions',
      '  Actions text.',
    ].join('\n');
    await expect(generateReadingCard(
      { ...readingInput, language: 'en', bodyText: 'D'.repeat(700), annotations: [] },
      modelConfig,
      async () => completion(nestedListHeadings),
    )).rejects.toThrow(/incomplete or unstructured/i);

    // Round 12 P0-2, P1-12, P1-13, P1-14, P2-1:
    // P0-2: Tagged, anchored schema with inline comment + indented value AND YAML alias schema are BOTH blocked by Wiki fusion type guard
    for (const yamlCard of [
      '---\nschema: !!str &card_kind # inline comment\n  guanlan-reading-card-v2\ntitle: "Commented"\n---\n\nProtected card.\n',
      '---\nkind: &card_kind guanlan-reading-card-v2\nschema: *card_kind\ntitle: "Aliased"\n---\n\nProtected card.\n',
    ]) {
      const fGuard = new CasFiles();
      fGuard.files.set('Wiki/CardGuard.md', yamlCard);
      fGuard.files.set('Wiki/_index.md', '- [[CardGuard]] — Scope\n');
      await expect(applyWikiFusionToVault(fGuard, 'Wiki', {
        action: 'update', topicName: 'CardGuard', scope: 'Scope', mergedMarkdown: 'New body',
        cardNotePath: 'Readings/Other.md', changeSummary: 'Merge', updatedAt: savedAt,
        basePage: { path: 'Wiki/CardGuard.md', contentHash: computeContentHash(yamlCard) }, baseScope: 'Scope',
      }, { pageContent: yamlCard, indexContent: '- [[CardGuard]] — Scope\n' })).rejects.toThrow(/精读卡/);
      expect(await fGuard.read('Wiki/CardGuard.md')).toBe(yamlCard);
    }

    // P1-12: Uniformly indented topic with tagged, anchored `sources: !!seq &orig` and `original_sources: *orig`
    // preserves both prior source links AND inlines `original_sources` with zero dangling alias
    const anchoredSourcesTopic = [
      '---',
      '  schema: guanlan-wiki-topic-v2',
      '  topic: "Anchored Sources"',
      '  scope: "Old scope"',
      '  updated: "2026-12-01T00:00:00.000Z"',
      '  sources: !!seq &orig',
      '    - "[[Readings/First|First]]"',
      '    - "[[Readings/Second|Second]]"',
      '  original_sources: *orig',
      '---',
      '',
      'Old body.',
    ].join('\n');
    const fAnchSrc = new CasFiles();
    fAnchSrc.files.set('Wiki/Anchored Sources.md', anchoredSourcesTopic);
    fAnchSrc.files.set('Wiki/_index.md', '- [[Anchored Sources]] — Old scope\n');
    const anchSrcApply = await applyWikiFusionToVault(fAnchSrc, 'Wiki', {
      action: 'update', topicName: 'Anchored Sources', scope: 'Updated scope',
      mergedMarkdown: 'Merged [[Readings/Third|Third]]',
      cardNotePath: 'Readings/Third.md', changeSummary: 'Merge', updatedAt: savedAt,
      basePage: { path: 'Wiki/Anchored Sources.md', contentHash: computeContentHash(anchoredSourcesTopic) }, baseScope: 'Old scope',
    }, { pageContent: anchoredSourcesTopic, indexContent: '- [[Anchored Sources]] — Old scope\n' });
    expect(anchSrcApply.status).toBe('saved');
    const savedAnchSrc = (await fAnchSrc.read('Wiki/Anchored Sources.md'))!;
    expect(savedAnchSrc).toContain('[[Readings/First|First]]');
    expect(savedAnchSrc).toContain('[[Readings/Second|Second]]');
    expect(savedAnchSrc).toContain('[[Readings/Third|Third]]');
    expect(savedAnchSrc).not.toContain('*orig');
    const { parse: parseYaml } = await import('yaml');
    const frontmatterYaml = savedAnchSrc.split('\n---\n')[0]!.replace(/^---\n/, '');
    const parsedFm = parseYaml(frontmatterYaml) as Record<string, unknown>;
    expect(parsedFm.sources).toEqual(['[[Readings/First|First]]', '[[Readings/Second|Second]]', '[[Readings/Third|Third]]']);
    expect(parsedFm.original_sources).toEqual(['[[Readings/First|First]]', '[[Readings/Second|Second]]']);

    // P1-13: Four required headings with only thematic breaks (`***`) between them are rejected
    const thematicBreakCard = [
      '## Core takeaway in one sentence',
      '***',
      '## Key arguments and evidence',
      '---',
      '## My highlights and reflections',
      '___',
      '## Transferable actions and further questions',
      '***',
    ].join('\n\n');
    await expect(generateReadingCard(
      { ...readingInput, language: 'en', bodyText: 'E'.repeat(1200), annotations: [] },
      modelConfig,
      async () => completion(thematicBreakCard),
    )).rejects.toThrow(/incomplete or unstructured/i);

    // P1-14: Short 360-character sources (both Chinese and English) reject list-nested required headings
    const nestedZhHeadings = [
      '- 摘要列表：',
      '  ## 一句话核心结论',
      '  核心结论内容。',
      '  ## 核心论点与关键证据',
      '  关键证据内容。',
      '  ## 我的划线与思考',
      '  思考内容。',
      '  ## 可迁移行动与延伸思考',
      '  行动内容。',
    ].join('\n');
    await expect(generateReadingCard(
      { ...readingInput, language: 'zh', bodyText: '中文技术长文核心架构分析段落。'.repeat(24), annotations: [] },
      modelConfig,
      async () => completion(nestedZhHeadings),
    )).rejects.toThrow(/缺少结构章节|incomplete or unstructured/i);
    await expect(generateReadingCard(
      { ...readingInput, language: 'en', bodyText: 'F'.repeat(360), annotations: [] },
      modelConfig,
      async () => completion(nestedListHeadings),
    )).rejects.toThrow(/incomplete or unstructured/i);

    // P2-1: Valid top-level Markdown card with 2 leading spaces before each heading succeeds
    const twoSpaceHeadings = [
      '  ## Core takeaway in one sentence',
      'Idempotent storage keys prevent duplicate writes across retries and restarts.',
      '  ## Key arguments and evidence',
      'Each retry validates the active owner before persisting state and rejects stale writers without billing twice.',
      '  ## My highlights and reflections',
      'Matches our offline queue architecture and local recovery checkpoints closely.',
      '  ## Transferable actions and further questions',
      'Add a recovery test for concurrent restarts and verify hash stability.',
    ].join('\n\n');
    const validTwoSpace = await generateReadingCard(
      { ...readingInput, language: 'en', bodyText: 'G'.repeat(1200), annotations: [] },
      modelConfig,
      async () => completion(twoSpaceHeadings),
    );
    expect(validTwoSpace.bodyMarkdown).toContain('Idempotent storage keys prevent duplicate writes');

    // Round 13 P1-6, P1-7, P1-8, P1-9, P2-1:
    // P1-6 & P2-1: Root mapping with `!!map &properties` saves valid YAML (no `&properties !!map` between fields)
    //              AND inlining an alias preserves its unrelated inline comment (`# editorial label`)
    const rootTaggedTopic = [
      '---',
      '!!map &properties',
      'schema: guanlan-wiki-topic-v2',
      'topic: &former "Root Tagged"',
      'scope: "Old scope"',
      'updated: "2026-12-01T00:00:00.000Z"',
      'sources:',
      '  - "[[Readings/Prior|Prior]]"',
      'local_title: *former # editorial label',
      '---',
      '',
      'Old body.',
    ].join('\n');
    const fRootTag = new CasFiles();
    fRootTag.files.set('Wiki/Root Tagged.md', rootTaggedTopic);
    fRootTag.files.set('Wiki/_index.md', '- [[Root Tagged]] — Old scope\n');
    const rootTagApply = await applyWikiFusionToVault(fRootTag, 'Wiki', {
      action: 'update', topicName: 'Root Tagged', scope: 'Updated scope',
      mergedMarkdown: 'Merged [[Readings/Next|Next]]',
      cardNotePath: 'Readings/Next.md', changeSummary: 'Merge', updatedAt: savedAt,
      basePage: { path: 'Wiki/Root Tagged.md', contentHash: computeContentHash(rootTaggedTopic) }, baseScope: 'Old scope',
    }, { pageContent: rootTaggedTopic, indexContent: '- [[Root Tagged]] — Old scope\n' });
    expect(rootTagApply.status).toBe('saved');
    const savedRootTag = (await fRootTag.read('Wiki/Root Tagged.md'))!;
    expect(savedRootTag).not.toContain('&properties');
    expect(savedRootTag).not.toContain('!!map');
    expect(savedRootTag).toContain('# editorial label');
    const rootTagFm = parseYaml(savedRootTag.split('\n---\n')[0]!.replace(/^---\n/, '')) as Record<string, unknown>;
    expect(rootTagFm.local_title).toBe('Root Tagged');

    // P1-7: Unquoted Obsidian wikilinks `[[001]]`, `[[null]]`, `[[Transit, shift 2]]` survive without YAML coercion or dropping
    const unquotedSourcesTopic = [
      '---',
      'schema: guanlan-wiki-topic-v2',
      'topic: "Unquoted Links"',
      'scope: "Old scope"',
      'sources: [[[001]], [[null]], [[Transit, shift 2]]]',
      '---',
      '',
      'Old body.',
    ].join('\n');
    const fUnq = new CasFiles();
    fUnq.files.set('Wiki/Unquoted Links.md', unquotedSourcesTopic);
    fUnq.files.set('Wiki/_index.md', '- [[Unquoted Links]] — Old scope\n');
    const unqApply = await applyWikiFusionToVault(fUnq, 'Wiki', {
      action: 'update', topicName: 'Unquoted Links', scope: 'Updated scope',
      mergedMarkdown: 'Merged [[Readings/Fourth|Fourth]]',
      cardNotePath: 'Readings/Fourth.md', changeSummary: 'Merge', updatedAt: savedAt,
      basePage: { path: 'Wiki/Unquoted Links.md', contentHash: computeContentHash(unquotedSourcesTopic) }, baseScope: 'Old scope',
    }, { pageContent: unquotedSourcesTopic, indexContent: '- [[Unquoted Links]] — Old scope\n' });
    expect(unqApply.status).toBe('saved');
    const savedUnq = (await fUnq.read('Wiki/Unquoted Links.md'))!;
    const unqFm = parseYaml(savedUnq.split('\n---\n')[0]!.replace(/^---\n/, '')) as Record<string, unknown>;
    expect(unqFm.sources).toEqual(['[[001]]', '[[null]]', '[[Transit, shift 2]]', '[[Readings/Fourth|Fourth]]']);

    // P1-8 (A): Section containing only a subheading and HTML comment is rejected
    const subheadingCommentCard = [
      '## Core takeaway in one sentence', 'A real concise summary of the core claim with sufficient detail to clear length checks cleanly.',
      '## Key arguments and evidence', '### Subheading only\n<!-- comment only -->',
      '## My highlights and reflections', 'A real reflection note explaining how this connects to production queues and local persistence.',
      '## Transferable actions and further questions', 'Concrete next steps to verify retries across crash boundaries and storage restarts.',
    ].join('\n\n');
    await expect(generateReadingCard(
      { ...readingInput, language: 'en', bodyText: 'H'.repeat(1200), annotations: [] },
      modelConfig,
      async () => completion(subheadingCommentCard),
    )).rejects.toThrow(/incomplete or unstructured/i);

    // P1-8 (B): Opening heading indented 4 spaces is NOT promoted by cleanGeneratedMarkdown and is rejected
    const fourSpaceOpening = [
      '    ## Core takeaway in one sentence', 'Takeaway text with enough detail.',
      '## Key arguments and evidence', 'Evidence text with enough detail.',
      '## My highlights and reflections', 'Reflection text with enough detail.',
      '## Transferable actions and further questions', 'Action text with enough detail.',
    ].join('\n\n');
    await expect(generateReadingCard(
      { ...readingInput, language: 'en', bodyText: 'I'.repeat(1200), annotations: [] },
      modelConfig,
      async () => completion(fourSpaceOpening),
    )).rejects.toThrow(/incomplete or unstructured/i);

    // P1-8 (C): Capping a tight bulleted Chinese card NEVER yields `-`-only sections
    const bulletZhCard = [
      '## 一句话核心结论', '- 第一条非常长的核心结论内容，用于触发紧凑篇幅裁剪逻辑。',
      '## 核心论点与关键证据', '- 关键证据细节补充说明，展开论述底层机制与约束边界。',
      '## 我的划线与思考', '- 读者自己的批注思考与系统架构对照。',
      '## 可迁移行动与延伸思考', '- 下一步需要验证的落地步骤清单。',
    ].join('\n\n');
    const cappedBulletZh = await generateReadingCard(
      { ...readingInput, language: 'zh', bodyText: '中'.repeat(190), annotations: [] }, // targetMaxChars = 57
      modelConfig,
      async () => completion(bulletZhCard),
    );
    expect(cappedBulletZh.bodyMarkdown.length).toBeLessThanOrEqual(57);
    expect(cappedBulletZh.bodyMarkdown).not.toMatch(/## .+\n-\n/);

    // P1-9: 5,000-character unannotated source rejects a 265-char (5.3%) card (enforces 20% minimum)
    const stub265 = [
      '## Core takeaway in one sentence', 'Short summary.',
      '## Key arguments and evidence', 'Brief point.',
      '## My highlights and reflections', 'Short note.',
      '## Transferable actions and further questions', 'Quick action.',
    ].join('\n\n');
    expect(stub265.length).toBeLessThan(300);
    await expect(generateReadingCard(
      { ...readingInput, language: 'en', bodyText: 'J'.repeat(5000), annotations: [] },
      modelConfig,
      async () => completion(stub265),
    )).rejects.toThrow(/incomplete or unstructured/i);

    // Round 14 P0-4, P0-5, P1-4, P1-6:
    // P0-4: Root mapping `!!map &properties` with preserved `self_reference: *properties` emits valid YAML
    const selfRefTopic = [
      '---',
      '!!map &properties',
      'schema: guanlan-wiki-topic-v2',
      'topic: "Self Ref"',
      'scope: "Old scope"',
      'sources:',
      '  - "[[Readings/A|A]]"',
      'self_reference: *properties',
      '---',
      '',
      'Old body.',
    ].join('\n');
    const fSelfRef = new CasFiles();
    fSelfRef.files.set('Wiki/Self Ref.md', selfRefTopic);
    fSelfRef.files.set('Wiki/_index.md', '- [[Self Ref]] — Old scope\n');
    const selfRefRes = await applyWikiFusionToVault(fSelfRef, 'Wiki', {
      action: 'update', topicName: 'Self Ref', scope: 'New scope',
      mergedMarkdown: 'Merged [[Readings/B|B]]',
      cardNotePath: 'Readings/B.md', changeSummary: 'Merge', updatedAt: savedAt,
      basePage: { path: 'Wiki/Self Ref.md', contentHash: computeContentHash(selfRefTopic) }, baseScope: 'Old scope',
    }, { pageContent: selfRefTopic, indexContent: '- [[Self Ref]] — Old scope\n' });
    expect(selfRefRes.status).toBe('saved');
    const savedSelfRef = (await fSelfRef.read('Wiki/Self Ref.md'))!;
    const selfRefFmRaw = savedSelfRef.split('\n---\n')[0]!.replace(/^---\n/, '');
    expect(selfRefFmRaw.startsWith('!!map &properties\n')).toBe(true);
    const selfRefParsed = parseYaml(selfRefFmRaw) as Record<string, unknown>;
    expect(selfRefParsed.self_reference).toBe(selfRefParsed);

    // P0-5: 4-space indented opening line on short source preserves indentation in saved file,
    //       matches card_hash, and re-saving identical draft returns `unchanged` (NOT conflict)
    const fourSpaceShort = await generateReadingCard(
      { ...readingInput, bodyText: 'Short note text. '.repeat(12), annotations: [], language: 'en' },
      modelConfig,
      async () => completion('    ## Not a heading\n\nBody paragraph.'),
    );
    expect(fourSpaceShort.bodyMarkdown.startsWith('    ## Not a heading')).toBe(true);
    const fIndentR14 = new CasFiles();
    const saveIndent1 = await saveReadingCardToVault(fIndentR14, 'Notes', fourSpaceShort, { language: 'en' });
    expect(saveIndent1.status).toBe('saved');
    const savedIndentText = (await fIndentR14.read(saveIndent1.path))!;
    const savedIndentBody = savedIndentText.split('\n---\n\n')[1]!.replace(/\r?\n$/, '');
    expect(savedIndentBody).toBe(fourSpaceShort.bodyMarkdown);
    expect(computeContentHash(savedIndentBody)).toBe(fourSpaceShort.frontmatter.card_hash);
    const saveIndent2 = await saveReadingCardToVault(fIndentR14, 'Notes', fourSpaceShort, { language: 'en' });
    expect(saveIndent2.status).toBe('unchanged');

    // P1-4: Double space inside unquoted wikilink `[[Transit,  shift 2]]`, YAML merge key `<<: *defaults` inheriting sources,
    //       and inlining quoted YAML 1.1 scalar `"on"` stays quoted string `"on"` while preserving comments
    const yamlEdgeTopic = [
      '---',
      'schema: guanlan-wiki-topic-v2',
      'defaults: &defaults',
      '  sources: [[[Transit,  shift 2]], [[Merged Source]]]',
      '<<: *defaults',
      'topic: &toggle "on"',
      'scope: "Old scope"',
      'flag_copy: *toggle # keep comment',
      '---',
      '',
      'Old body.',
    ].join('\n');
    const fYamlEdge = new CasFiles();
    fYamlEdge.files.set('Wiki/on.md', yamlEdgeTopic);
    fYamlEdge.files.set('Wiki/_index.md', '- [[on]] — Old scope\n');
    const yamlEdgeRes = await applyWikiFusionToVault(fYamlEdge, 'Wiki', {
      action: 'update', topicName: 'on', scope: 'Updated scope',
      mergedMarkdown: 'Merged [[Readings/Next|Next]]',
      cardNotePath: 'Readings/Next.md', changeSummary: 'Merge', updatedAt: savedAt,
      basePage: { path: 'Wiki/on.md', contentHash: computeContentHash(yamlEdgeTopic) }, baseScope: 'Old scope',
    }, { pageContent: yamlEdgeTopic, indexContent: '- [[on]] — Old scope\n' });
    expect(yamlEdgeRes.status).toBe('saved');
    const savedYamlEdge = (await fYamlEdge.read('Wiki/on.md'))!;
    const yamlEdgeFmRaw = savedYamlEdge.split('\n---\n')[0]!.replace(/^---\n/, '');
    const yamlEdgeFm = parseYaml(yamlEdgeFmRaw) as Record<string, unknown>;
    expect(yamlEdgeFm.sources).toEqual(['[[Transit,  shift 2]]', '[[Merged Source]]', '[[Readings/Next|Next]]']);
    expect(yamlEdgeFmRaw).toContain('flag_copy: "on"');
    expect(yamlEdgeFmRaw).toContain('# keep comment');

    // P1-6 (A): Blockquoted subheading + HTML comment is rejected as empty evidence section
    const bqSubheadingCard = [
      '## Core takeaway in one sentence', 'A substantive core takeaway sentence explaining the main finding clearly and thoroughly.',
      '## Key arguments and evidence', '> ### Subheading inside quote\n> <!-- hidden comment -->',
      '## My highlights and reflections', 'A substantive reflection tying the findings back to real system tradeoffs and retries.',
      '## Transferable actions and further questions', 'Concrete action items for validating invariants across cold restarts and outages.',
    ].join('\n\n');
    await expect(generateReadingCard(
      { ...readingInput, language: 'en', bodyText: 'K'.repeat(1200), annotations: [] },
      modelConfig,
      async () => completion(bqSubheadingCard),
    )).rejects.toThrow(/incomplete or unstructured/i);

    // P1-6 (B): 40,000-character source rejects a 7,659-character (19.1%) card (enforces 20% = 8,000 floor)
    const card7659 = [
      '## Core takeaway in one sentence', 'Core claim summary. '.repeat(90),
      '## Key arguments and evidence', 'Detailed argument and evidence block. '.repeat(65),
      '## My highlights and reflections', 'Personal reflection and comparison. '.repeat(50),
      '## Transferable actions and further questions', 'Actionable follow-up steps. '.repeat(55),
    ].join('\n\n').slice(0, 7659);
    expect(card7659.length).toBe(7659);
    await expect(generateReadingCard(
      { ...readingInput, language: 'en', bodyText: 'L'.repeat(40_000), annotations: [] },
      modelConfig,
      async () => completion(card7659),
    )).rejects.toThrow(/incomplete or unstructured/i);
  });
});
