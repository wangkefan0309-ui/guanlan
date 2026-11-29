import { promises as fs } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { KnowledgePipeline } from '../src/core/knowledge';
import { ReadingLibrary } from '../src/core/library';
import { hash } from '../src/core/model';
import { outputPaths } from '../src/core/wiki-delivery';
import { DiskArchive } from '../src/plugin/disk-archive';
import { DirectoryStore } from '../src/server/store';

const prefix = 'guanlan-archive-test-';
const run = 'RUN-20261012-120000-abcdef';
const heading = 'Calibration measurements';
const quote = 'The second reading was 17 millimetres.';
const body = '# ' + heading + '\n\n' + quote + '\n\n' + 'Synthetic sample row.\n'.repeat(8192);
let sandbox: string, vaultPath: string, archivePath: string;

beforeEach(async () => {
  sandbox = await fs.mkdtemp(path.join(path.resolve(tmpdir()), prefix));
  vaultPath = path.join(sandbox, 'Vault');
  archivePath = path.join(sandbox, 'Corpus');
  await fs.mkdir(vaultPath);
});

afterEach(async () => {
  vi.restoreAllMocks();
  const target = path.resolve(sandbox);
  if (path.dirname(target) !== path.resolve(tmpdir()) || !path.basename(target).startsWith(prefix)) {
    throw new Error('Unexpected test cleanup path');
  }
  await fs.rm(target, { recursive: true, force: true });
});

async function sizeOfFiles(directory: string): Promise<{ bytes: number; files: number }> {
  let bytes = 0, files = 0;
  for (const entry of await fs.readdir(directory, { withFileTypes: true })) {
    const child = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      const nested = await sizeOfFiles(child);
      bytes += nested.bytes;
      files += nested.files;
    } else if (entry.isFile()) {
      bytes += (await fs.stat(child)).size;
      files++;
    }
  }
  return { bytes, files };
}

async function selectedMaterial() {
  const archive = new DiskArchive(vaultPath, archivePath, 'Library');
  await archive.connect(true);
  const vault = new DirectoryStore(vaultPath);
  const library = new ReadingLibrary(archive, archive.root);
  const item = await library.import({
    title: 'Laboratory notes', identity: 'fixture:calibration', source: 'Fixture', topic: 'ai-learning',
    kind: 'markdown', capturedAt: '2026-10-12T12:00:00Z', coverage: 'full', body,
    original: { extension: 'md', base64: Buffer.from(body).toString('base64') },
  });
  const pipeline = new KnowledgePipeline(archive, archive.root, undefined, {
    archivePath: logical => archive.location(logical), taskFiles: vault, language: () => 'en',
  });
  const receipt = await pipeline.prepare(item);
  return { archive, vault, item, pipeline, receipt };
}

async function completedDelivery() {
  const selected = await selectedMaterial();
  const { vault, archive, receipt } = selected;
  const { reader, agent } = outputPaths(receipt);
  const record = '08_LLM Wiki/sources/' + receipt.sourceId + '.md';
  const topic = '08_LLM Wiki/wiki/Calibration.md';
  const note = '# Reading the measurement\n\n' + quote + '\n\n[[' + topic + ']]';
  const evidence = { anchor: heading, quote, claim: 'The second observation is reported numerically.' };
  const dossier = {
    schema: 1, sourceId: receipt.sourceId, runId: run, id: receipt.id, version: receipt.version,
    sourceHash: receipt.originalHash, readerPath: reader, readerHash: await hash(note),
    evidence: [evidence], topics: [{ path: topic, change: 'Added the second observation.' }],
    coverage: 'full', unresolved: [],
  };
  await vault.writeBinary(receipt.rawPath, (await archive.readBinary(receipt.referencePath!))!);
  await vault.write(record, receipt.id + '\n' + receipt.version);
  await vault.write(reader, note);
  await vault.write(agent, JSON.stringify(dossier));
  await vault.write(topic, 'Measurement source [[' + record + ']], reader [[' + reader + ']].');
  const registration = {
    source_id: receipt.sourceId, event: 'registered', sha256: receipt.referenceHash,
    raw_path: receipt.rawPath, record_path: record, run_id: run,
  };
  await vault.write('08_LLM Wiki/state/source-events.jsonl', [registration, {
    source_id: receipt.sourceId, run_id: run, event: 'finalized',
  }].map(event => JSON.stringify(event)).join('\n'));
  const events = ['preflight', 'register', 'extract', 'compile', 'integrate', 'verify', 'promote', 'discussion', 'finalize'].map(phase => ({
    source_id: receipt.sourceId, run_id: run, phase,
    status: phase === 'promote' || phase === 'discussion' ? 'skipped' : 'completed',
    outputs: phase === 'integrate' ? [topic] : phase === 'finalize' ? [reader, agent] : [record],
  }));
  await vault.write('08_LLM Wiki/state/run-events.jsonl', events.map(event => JSON.stringify(event)).join('\n'));
  const status = () => selected.pipeline.status(selected.item, vault);
  return { ...selected, status, record, topic, reader, agent, dossier, events };
}

describe('External corpus on disk', () => {
  it('stores corpus bytes outside the vault and restores the selected material on restart', async () => {
    const { archive, receipt, item, vault } = await selectedMaterial();
    const inside = await sizeOfFiles(vaultPath), outside = await sizeOfFiles(archivePath);
    expect(inside.files).toBe(1);
    expect(inside.bytes).toBe(Buffer.byteLength((await vault.read(receipt.taskPath))!));
    expect(inside.bytes).toBeLessThan(Buffer.byteLength(body) / 5);
    expect(outside.bytes).toBeGreaterThanOrEqual(Buffer.byteLength(body) * 3);
    expect(await archive.read(receipt.originalPath)).toBe(body);
    expect(await vault.read(receipt.textPath)).toBeNull();
    const reopened = new DiskArchive(vaultPath, archivePath, 'Library');
    await reopened.connect(false);
    expect((await new ReadingLibrary(reopened, reopened.root).list()).map(i => i.id)).toEqual([item.id]);
  });

  it('refuses an occupied folder, another owner, an absent disk and existing library junctions', async () => {
    const folder = path.join(sandbox, 'Unrelated');
    await fs.mkdir(folder);
    await fs.writeFile(path.join(folder, 'keep.txt'), 'untouched');
    await expect(new DiskArchive(vaultPath, folder, 'Library').connect(true)).rejects.toThrow();
    const { archive } = await selectedMaterial();
    const foreign = path.join(sandbox, 'OtherVault');
    await fs.mkdir(foreign);
    await expect(new DiskArchive(foreign, archivePath, 'Library').connect(false)).rejects.toThrow();
    const folderLink = archive.location(archive.root + '/shared/stage.txt');
    await fs.symlink(folder, path.dirname(folderLink), process.platform === 'win32' ? 'junction' : 'dir');
    await expect(archive.write(archive.root + '/shared/stage.txt', 'changed', null)).rejects.toThrow();
    expect(await fs.readdir(folder)).toEqual(['keep.txt']);
    await fs.rename(archivePath, path.join(sandbox, 'DisconnectedCorpus'));
    await expect(archive.write(archive.root + '/recreate.txt', 'wrong', null)).rejects.toThrow();
    await expect(fs.stat(archivePath)).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('does not recreate an initialized library that was moved inside an otherwise connected archive', async () => {
    const { archive } = await selectedMaterial();
    const libraryDirectory = path.dirname(archive.location(archive.root + '/test.txt'));
    await fs.rename(libraryDirectory, path.join(archivePath, 'MovedLibrary'));
    await expect(archive.write(archive.root + '/new.txt', 'wrong library', null)).rejects.toThrow();
    await expect(fs.stat(libraryDirectory)).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('keeps a live library bound to its original archive if two corpus folders are swapped', async () => {
    const { archive } = await selectedMaterial();
    const otherPath = path.join(sandbox, 'SecondCorpus');
    const other = new DiskArchive(vaultPath, otherPath, 'Library');
    await other.connect(true);
    await other.write(other.root + '/owner-note.md', 'second corpus', null);
    await fs.rename(archivePath, path.join(sandbox, 'FirstCorpus'));
    await fs.rename(otherPath, archivePath);
    await expect(archive.write(archive.root + '/owner-note.md', 'first corpus', 'second corpus')).rejects.toThrow();
    expect(await fs.readFile(path.join(archivePath, 'Library', 'owner-note.md'), 'utf8')).toBe('second corpus');
  });

  it('refuses to nest a new logical library inside an existing one', async () => {
    await selectedMaterial();
    const nested = new DiskArchive(vaultPath, archivePath, 'Library/Nested');
    await expect(nested.connect(true)).rejects.toThrow();
    await expect(fs.stat(path.join(archivePath, 'Library', 'Nested'))).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('preserves a concurrent editor save when replacing text with an expected previous value', async () => {
    const { archive } = await selectedMaterial();
    const logical = archive.root + '/reading-note.md', physical = archive.location(logical);
    await archive.write(logical, 'version one', null);
    await archive.write(logical, 'version two', 'version one');
    await expect(archive.write(logical, 'wrong', null)).rejects.toThrow();
    const read = archive.read.bind(archive);
    let editorSaved = false;
    // Complete a real editor write immediately after the adapter reads the expected bytes.
    vi.spyOn(archive, 'read').mockImplementation(async name => {
      const previous = await read(name);
      if (name === logical && !editorSaved) {
        editorSaved = true;
        await fs.writeFile(physical, 'manual annotation');
      }
      return previous;
    });
    const result = await Promise.allSettled([archive.write(logical, 'automatic revision', 'version two')]);
    if (editorSaved) {
      expect(result[0].status).toBe('rejected');
    } else {
      // An implementation using a single OS-level operation has no separate public read.
      await fs.writeFile(physical, 'manual annotation');
      await expect(archive.write(logical, 'automatic revision', 'version two')).rejects.toThrow();
    }
    expect(await fs.readFile(physical, 'utf8')).toBe('manual annotation');
  });
});

describe('Current Wiki delivery on disk', () => {
  it('requires two real files from the same run and the selected version', async () => {
    const { status, vault, reader, agent, dossier } = await completedDelivery();
    expect((await status()).label).toBe('Wiki 已归纳');
    await vault.write(agent, JSON.stringify({ ...dossier, runId: 'RUN-20261012-120001-abcdef' }));
    expect((await status()).label).toBe('接续需检查');
    await vault.write(agent, JSON.stringify(dossier));
    await fs.unlink(path.join(vaultPath, reader));
    expect((await status()).label).toBe('接续需检查');
  });

  it('requires a real source location for a dossier claim, with a verbatim quote from the material', async () => {
    const { status, vault, agent, dossier } = await completedDelivery();
    for (const evidence of [
      { ...dossier.evidence[0]!, anchor: 'Nonexistent chapter on railways' },
      { ...dossier.evidence[0]!, quote: 'Never written by the author' },
      { ...dossier.evidence[0]!, quote: '覆盖 full' },
    ]) {
      await vault.write(agent, JSON.stringify({ ...dossier, evidence: [evidence] }));
      expect((await status()).label).toBe('接续需检查');
    }
  });

  it('checks structured coverage and an annotated citation against its heading, paragraph and line', async () => {
    const { status, vault, agent, dossier } = await completedDelivery();
    const citation = { ...dossier.evidence[0]!, anchor: heading + ' / paragraph opening: The second reading / original line 3' };
    const record = { ...dossier, evidence: [citation], coverage: { status: 'full' }, unresolved: undefined, unresolvedQuestions: [{ question: 'How repeatable is the reading?' }] };
    await vault.write(agent, JSON.stringify(record));
    expect((await status()).label).toBe('Wiki 已归纳');
    for (const invalid of [
      { ...record, coverage: { status: 'partial' } },
      { ...record, unresolvedQuestions: [{ question: '' }] },
      ...[
        citation.anchor.replace(heading, 'Elsewhere'),
        citation.anchor.replace('The second reading', 'Some other text'),
        citation.anchor.replace('line 3', 'line 5'),
      ].map(anchor => ({ ...record, evidence: [{ ...citation, anchor }] })),
    ]) {
      await vault.write(agent, JSON.stringify(invalid));
      expect((await status()).label).toBe('接续需检查');
    }
  });

  it('requires each integrated topic to link to both its source record and reader edition', async () => {
    const { status, vault, topic, record, reader, receipt } = await completedDelivery();
    for (const text of [
      'Mentioned only as plain text: ' + receipt.sourceId,
      'A source link only: [[' + record + ']]',
      'A reader link only: [[' + reader + ']]',
    ]) {
      await vault.write(topic, text);
      expect((await status()).label).toBe('接续需检查');
    }
  });
});
