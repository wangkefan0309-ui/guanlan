import { describe, expect, it, vi } from 'vitest';
import {
  AnnotationStore, buildTextQuoteAnchor, resolveAnnotationAnchors, type MaterialAnnotation,
} from '../src/core/annotations';
import type { FileStore } from '../src/core/model';

const materialId = 'a'.repeat(64);
const otherId = 'b'.repeat(64);
const date = '2026-12-04T08:00:00.000Z';
const root = 'Guanlan/Reader';
const path = root + '/_工作台/annotations/' + materialId + '.json';

function annotation(text: string, start: number, end: number): MaterialAnnotation {
  return {
    id: 'note', materialId, bodyVersion: 'v1', color: 'key', anchor: buildTextQuoteAnchor(text, start, end),
    note: 'My note', createdAt: date, updatedAt: date,
  };
}

function fileStore() {
  const data = new Map<string, string>();
  const files = {
    read: vi.fn(async (path: string) => data.get(path) ?? null),
    write: vi.fn(async (path: string, contents: string, expected?: string | null) => {
      if ((data.get(path) ?? null) !== expected) throw new Error('concurrent edit');
      data.set(path, contents);
    }),
    readBinary: vi.fn(),
    writeBinary: vi.fn(),
  } satisfies FileStore;
  return { files, data };
}

describe('text quote anchors', () => {
  it('captures the exact selection with at most 32 UTF-16 units of surrounding text', () => {
    const quote = '观澜🌊';
    const plainText = '甲'.repeat(40) + quote + '乙'.repeat(40);
    expect(buildTextQuoteAnchor(plainText, 40, 40 + quote.length)).toEqual({
      exact: quote, prefix: '甲'.repeat(32), suffix: '乙'.repeat(32), offset: 40,
    });
    expect(buildTextQuoteAnchor(quote, 0, quote.length)).toEqual({ exact: quote, prefix: '', suffix: '', offset: 0 });
  });

  it('rejects invalid ranges and accepts the maximum quote length', () => {
    const text = 'w'.repeat(2001);
    for (const [start, end] of [[-1, 2], [1, 1], [2.3, 3], [2, 2002], [0, 2001], [NaN, 2]] as const) {
      expect(() => buildTextQuoteAnchor(text, start, end)).toThrow(RangeError);
    }
    expect(buildTextQuoteAnchor(text, 1, 2001).exact).toHaveLength(2000);
  });

  it('resolves a previously pinned occurrence in the same body version', () => {
    const note = annotation('quote quote', 6, 11);
    expect(resolveAnnotationAnchors('quote quote', [note], 'v1')).toEqual([
      { annotation: note, status: 'exact', start: 6, end: 11 },
    ]);
  });

  it('checks the full context after a version change even if the old offset still matches', () => {
    const note = annotation('the quote ends here.', 4, 9);
    const body = 'new quote first. the quote ends here.';
    const start = body.lastIndexOf('quote');
    expect(resolveAnnotationAnchors(body, [note], 'v2')).toEqual([
      { annotation: note, status: 'reanchored', start, end: start + 5 },
    ]);
  });

  it('uses partial adjacent context before distance and distance breaks equal scores', () => {
    const note = annotation('Heading | sample | Closing', 10, 16);
    const body = 'Start xx sample !   | sample | Change  | sample !';
    const [resolved] = resolveAnnotationAnchors(body, [note], 'v2');
    expect(resolved).toMatchObject({ status: 'reanchored', start: body.indexOf('sample', 16) });
    const distance = { ...note, anchor: { exact: 'sample', prefix: '', suffix: '', offset: 11 } };
    expect(resolveAnnotationAnchors('sample xx sample xx sample', [distance], 'v2')[0])
      .toMatchObject({ status: 'reanchored', start: 10 });
  });

  it('preserves ambiguous and orphaned annotations in order and considers overlapping matches', () => {
    const ambiguous = { ...annotation('aa', 0, 2), anchor: { exact: 'aa', prefix: '', suffix: '', offset: 1 } };
    const orphaned = annotation('lost', 0, 4);
    const overlapping = { ...ambiguous, anchor: { exact: 'aa', prefix: '', suffix: 'c', offset: 0 } };
    const body = 'aa ac';
    expect(resolveAnnotationAnchors('aaaac', [orphaned, overlapping], 'v2')).toEqual([
      { annotation: orphaned, status: 'orphaned' },
      { annotation: overlapping, status: 'reanchored', start: 2, end: 4 },
    ]);
    expect(resolveAnnotationAnchors(body, [{ ...ambiguous, anchor: { ...ambiguous.anchor, exact: 'a' } }], 'v2')[0])
      .toMatchObject({ status: 'reanchored', start: 1 });
    const equallyClose = { ...ambiguous, anchor: { ...ambiguous.anchor, offset: 2 } };
    expect(resolveAnnotationAnchors('aa  aa', [equallyClose], 'v2')).toEqual([
      { annotation: equallyClose, status: 'ambiguous' },
    ]);
  });

  it('marks context-bearing anchors as ambiguous when surrounding context disappears completely', () => {
    const note = annotation('Original paragraph mentions target phrase right here.', 28, 41);
    const unrelatedBody = 'Completely different document also containing target phrase elsewhere.';
    expect(resolveAnnotationAnchors(unrelatedBody, [note], 'v2')).toEqual([
      { annotation: note, status: 'ambiguous' },
    ]);
  });

  it('does not strip timestamp-like strings such as 12:34 in ordinary articles when context disappears (P1-2)', () => {
    const timedArticle = annotation('Meeting at 12:34 discussed target phrase in detail.', 27, 40);
    const differentArticle = 'Unrelated memo mentions target phrase somewhere else.';
    expect(resolveAnnotationAnchors(differentArticle, [timedArticle], 'v2')).toEqual([
      { annotation: timedArticle, status: 'ambiguous' },
    ]);
  });
});

describe('AnnotationStore', () => {
  const input = { materialId, bodyVersion: 'v1', color: 'key' as const, anchor: buildTextQuoteAnchor('quote', 0, 5) };

  it('persists edits per material and uses compare-and-swap for each write', async () => {
    const { files, data } = fileStore();
    const later = '2026-12-04T08:30:00.000Z';
    const store = new AnnotationStore(files, root, vi.fn().mockReturnValueOnce(date).mockReturnValue(later));
    expect(await store.list(materialId)).toEqual([]);
    const first = await store.add(input);
    expect(first).toMatchObject({ createdAt: date, updatedAt: date, note: '', ...input });
    expect(files.write).toHaveBeenLastCalledWith(path, data.get(path), null);
    const before = data.get(path);
    const updated = await store.update(materialId, first.id, { note: '边注', color: 'insight' });
    expect(updated).toEqual({ ...first, note: '边注', color: 'insight', updatedAt: later });
    expect(files.write).toHaveBeenLastCalledWith(path, data.get(path), before);
    expect(await new AnnotationStore(files, root).list(materialId)).toEqual([updated]);
    expect(await store.list(otherId)).toEqual([]);
    expect(await store.remove(materialId, first.id)).toBe(true);
    expect(await store.remove(materialId, first.id)).toBe(false);
    expect(await store.list(materialId)).toEqual([]);
    expect(files.write).toHaveBeenCalledTimes(3);
  });

  it('serializes concurrent adds on the same store and recovers after a rejected edit', async () => {
    const { files } = fileStore();
    const store = new AnnotationStore(files, root);
    const missing = store.update(materialId, 'missing', { note: 'ignored' });
    const first = store.add(input);
    const second = store.add({ ...input, note: 'second' });
    await expect(missing).rejects.toThrow();
    const added = await Promise.all([first, second]);
    expect(added[0].id).not.toBe(added[1].id);
    expect(await store.list(materialId)).toEqual(added);
  });

  it('does not overwrite corrupt, mismatched, or concurrently changed shards', async () => {
    const { files, data } = fileStore();
    const store = new AnnotationStore(files, root);
    for (const bad of ['[', JSON.stringify({ schema: 1, annotations: [{ ...annotation('x', 0, 1), materialId: otherId }] })]) {
      data.set(path, bad);
      await expect(store.add(input)).rejects.toThrow();
      expect(data.get(path)).toBe(bad);
    }
    expect(files.write).not.toHaveBeenCalled();
    data.delete(path);
    const write = files.write.getMockImplementation()!;
    files.write.mockImplementationOnce((name, value, expected) => {
      data.set(name, '{"schema":1,"annotations":[]}');
      return write(name, value, expected);
    });
    await expect(store.add(input)).rejects.toThrow('concurrent edit');
    expect(data.get(path)).toBe('{"schema":1,"annotations":[]}');
  });

  it('rejects stale update or remove when expectedUpdatedAt does not match latest version (P0-3)', async () => {
    const { files } = fileStore();
    const t1 = '2026-12-04T08:00:00.000Z';
    const t2 = '2026-12-04T08:05:00.000Z';
    const clock = vi.fn().mockReturnValueOnce(t1).mockReturnValueOnce(t2).mockReturnValue('2026-12-04T08:10:00.000Z');
    const store = new AnnotationStore(files, root, clock);
    const created = await store.add(input);
    const editedByWindowA = await store.update(materialId, created.id, { note: 'Window A edit' }, { expectedUpdatedAt: t1 });
    expect(editedByWindowA.updatedAt).toBe(t2);
    // Window B still holds stale t1 -> must NOT silently overwrite or delete Window A's edit
    await expect(
      store.update(materialId, created.id, { note: 'Stale Window B edit' }, { expectedUpdatedAt: t1 }),
    ).rejects.toThrow(/修改/);
    await expect(
      store.remove(materialId, created.id, { expectedUpdatedAt: t1 }),
    ).rejects.toThrow(/修改/);
    expect((await store.list(materialId))[0]?.note).toBe('Window A edit');
  });

  it('rejects stale overwrite/delete even under a frozen clock when expectedNote/Color differ (P2-1)', async () => {
    const { files } = fileStore();
    const frozenStore = new AnnotationStore(files, root, () => date);
    const created = await frozenStore.add(input);
    await frozenStore.update(materialId, created.id, { note: 'Edited A' }, {
      expectedUpdatedAt: date, expectedNote: '', expectedColor: 'key',
    });
    await expect(
      frozenStore.update(materialId, created.id, { note: 'Stale B' }, {
        expectedUpdatedAt: date, expectedNote: '', expectedColor: 'key',
      }),
    ).rejects.toThrow(/修改/);
    await expect(
      frozenStore.remove(materialId, created.id, {
        expectedUpdatedAt: date, expectedNote: '', expectedColor: 'key',
      }),
    ).rejects.toThrow(/修改/);
    expect((await frozenStore.list(materialId))[0]?.note).toBe('Edited A');
  });

  it('rejects traversal and malformed IDs before file access', async () => {
    const { files } = fileStore();
    const store = new AnnotationStore(files, root);
    for (const id of ['../' + materialId, materialId + '\n', 'g'.repeat(64), 'a'.repeat(63)]) {
      await expect(store.list(id)).rejects.toThrow();
      await expect(store.add({ ...input, materialId: id })).rejects.toThrow();
    }
    expect(() => new AnnotationStore(files, root + '/..')).toThrow();
    expect(() => new AnnotationStore(files, 'E:\\outside')).toThrow();
    expect(files.read).not.toHaveBeenCalled();
    expect(files.write).not.toHaveBeenCalled();
  });
});
