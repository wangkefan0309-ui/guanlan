import { z } from 'zod';
import { checkReadingPath, itemSchema, readingRoot, type FileStore } from './model';

export type HighlightColor = 'key' | 'insight' | 'question';

export interface TextQuoteAnchor {
  exact: string;
  prefix: string;
  suffix: string;
  offset: number;
}

export interface MaterialAnnotation {
  id: string;
  materialId: string;
  bodyVersion: string;
  color: HighlightColor;
  anchor: TextQuoteAnchor;
  note: string;
  createdAt: string;
  updatedAt: string;
}

export interface ResolvedAnnotation {
  annotation: MaterialAnnotation;
  status: 'exact' | 'reanchored' | 'ambiguous' | 'orphaned';
  start?: number;
  end?: number;
}

const contextLength = 32;
const maxQuoteLength = 2_000;
const anchorSchema = z.object({
  exact: z.string().min(1).max(maxQuoteLength),
  prefix: z.string().max(contextLength),
  suffix: z.string().max(contextLength),
  offset: z.number().int().nonnegative(),
});
const patchSchema = z.object({
  color: z.enum(['key', 'insight', 'question']).optional(),
  note: z.string().optional(),
});
const annotationSchema = z.object({
  id: z.string().min(1),
  materialId: itemSchema.shape.id,
  bodyVersion: z.string().min(1),
  color: patchSchema.shape.color.unwrap(),
  anchor: anchorSchema,
  note: z.string(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
const shardSchema = z.object({ schema: z.literal(1), annotations: z.array(annotationSchema) });

/** Use UTF-16 offsets to match DOM Range and JavaScript string indexing. */
export function buildTextQuoteAnchor(plainText: string, start: number, end: number): TextQuoteAnchor {
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0
    || end > plainText.length || end <= start || end - start > maxQuoteLength) {
    throw new RangeError('划线选区无效，须为 1 至 2000 个字符');
  }
  return {
    exact: plainText.slice(start, end),
    prefix: plainText.slice(Math.max(0, start - contextLength), start),
    suffix: plainText.slice(end, end + contextLength),
    offset: start,
  };
}

function contextScore(text: string, start: number, anchor: TextQuoteAnchor): { total: number; nonWs: number } {
  let prefix = 0;
  let nonWs = 0;
  for (let i = anchor.prefix.length - 1; i >= 0 && anchor.prefix[i] === text[start - prefix - 1]; i--) {
    if (!/\s/.test(anchor.prefix[i]!)) nonWs++;
    prefix++;
  }
  const end = start + anchor.exact.length;
  let suffix = 0;
  while (suffix < anchor.suffix.length && anchor.suffix[suffix] === text[end + suffix]) {
    if (!/\s/.test(anchor.suffix[suffix]!)) nonWs++;
    suffix++;
  }
  return { total: prefix + suffix, nonWs };
}

export function resolveAnnotationAnchors(
  plainText: string, annotations: readonly MaterialAnnotation[], currentBodyVersion: string,
): ResolvedAnnotation[] {
  return annotations.map(annotation => {
    const { anchor, bodyVersion } = annotation;
    const { exact, offset } = anchor;
    if (!exact) return { annotation, status: 'orphaned' };
    if (bodyVersion === currentBodyVersion && plainText.startsWith(exact, offset)) {
      return { annotation, status: 'exact', start: offset, end: offset + exact.length };
    }

    // A full context match outranks partial matches. For equal context scores,
    // prefer the occurrence closest to the saved offset.
    let bestStart = -1;
    let bestScore = -1;
    let bestNonWs = 0;
    let bestDistance = Infinity;
    let tied = false;
    for (let start = plainText.indexOf(exact); start !== -1; start = plainText.indexOf(exact, start + 1)) {
      const { total: score, nonWs } = contextScore(plainText, start, anchor);
      const distance = Math.abs(start - offset);
      if (score > bestScore || score === bestScore && distance < bestDistance) {
        bestStart = start;
        bestScore = score;
        bestNonWs = nonWs;
        bestDistance = distance;
        tied = false;
        if (score === anchor.prefix.length + anchor.suffix.length && distance === 0) break;
      } else if (score === bestScore && distance === bestDistance) {
        tied = true;
      }
    }
    if (bestStart < 0) return { annotation, status: 'orphaned' };
    if (tied) return { annotation, status: 'ambiguous' };
    // Reject silent reanchoring when meaningful surrounding context existed but no non-whitespace context matched.
    if ((anchor.prefix.trim().length >= 4 || anchor.suffix.trim().length >= 4) && bestNonWs === 0) {
      return { annotation, status: 'ambiguous' };
    }
    return { annotation, status: 'reanchored', start: bestStart, end: bestStart + exact.length };
  });
}

export class AnnotationStore {
  private readonly root: string;
  private readonly pending = new Map<string, Promise<unknown>>();

  constructor(private readonly files: FileStore, root: string, private readonly now = () => new Date().toISOString()) {
    this.root = readingRoot(root);
  }

  private path(materialId: string): string {
    itemSchema.shape.id.parse(materialId);
    const path = `${this.root}/_工作台/annotations/${materialId}.json`;
    checkReadingPath(this.root, path);
    return path;
  }

  private parse(raw: string | null, materialId: string): MaterialAnnotation[] {
    if (raw === null) return [];
    const { annotations } = shardSchema.parse(JSON.parse(raw));
    if (annotations.some(annotation => annotation.materialId !== materialId)
      || new Set(annotations.map(annotation => annotation.id)).size !== annotations.length) {
      throw new Error('批注文件的材料编号或批注编号无效');
    }
    return annotations;
  }

  async list(materialId: string): Promise<MaterialAnnotation[]> {
    const path = this.path(materialId);
    return this.parse(await this.files.read(path), materialId);
  }

  private async mutate<T>(materialId: string, change: (annotations: MaterialAnnotation[]) => {
    result: T; changed: boolean;
  }): Promise<T> {
    const path = this.path(materialId);
    const previous = this.pending.get(path);
    const write = (previous ?? Promise.resolve()).catch(() => undefined).then(async () => {
      const expected = await this.files.read(path);
      const annotations = this.parse(expected, materialId);
      const { result, changed } = change(annotations);
      if (changed) await this.files.write(path, JSON.stringify({ schema: 1, annotations }), expected);
      return result;
    });
    this.pending.set(path, write);
    try {
      return await write;
    } finally {
      if (this.pending.get(path) === write) this.pending.delete(path);
    }
  }

  async add(input: {
    materialId: string; bodyVersion: string; color: HighlightColor; anchor: TextQuoteAnchor; note?: string;
  }): Promise<MaterialAnnotation> {
    const timestamp = this.now();
    const annotation = annotationSchema.parse({
      ...input, id: crypto.randomUUID(), note: input.note ?? '', createdAt: timestamp, updatedAt: timestamp,
    });
    return this.mutate(annotation.materialId, annotations => {
      annotations.push(annotation);
      return { result: annotation, changed: true };
    });
  }

  async update(
    materialId: string,
    annotationId: string,
    patch: { color?: HighlightColor; note?: string },
    options?: { expectedUpdatedAt?: string; expectedNote?: string; expectedColor?: HighlightColor },
  ): Promise<MaterialAnnotation> {
    const { color, note } = patchSchema.parse(patch);
    return this.mutate(materialId, annotations => {
      const index = annotations.findIndex(annotation => annotation.id === annotationId);
      const previous = annotations[index];
      if (!previous) throw new Error('找不到指定批注');
      if (
        (options?.expectedUpdatedAt !== undefined && previous.updatedAt !== options.expectedUpdatedAt)
        || (options?.expectedNote !== undefined && previous.note !== options.expectedNote)
        || (options?.expectedColor !== undefined && previous.color !== options.expectedColor)
      ) {
        throw new Error('批注已被其他窗口或会话修改，已阻止覆盖，请刷新后重试');
      }
      const nextColor = color ?? previous.color;
      const nextNote = note ?? previous.note;
      if (nextColor === previous.color && nextNote === previous.note) return { result: previous, changed: false };
      const updated = { ...previous, color: nextColor, note: nextNote, updatedAt: this.now() };
      annotations[index] = updated;
      return { result: updated, changed: true };
    });
  }

  async remove(
    materialId: string,
    annotationId: string,
    options?: { expectedUpdatedAt?: string; expectedNote?: string; expectedColor?: HighlightColor },
  ): Promise<boolean> {
    return this.mutate(materialId, annotations => {
      const index = annotations.findIndex(annotation => annotation.id === annotationId);
      if (index < 0) return { result: false, changed: false };
      const previous = annotations[index]!;
      if (
        (options?.expectedUpdatedAt !== undefined && previous.updatedAt !== options.expectedUpdatedAt)
        || (options?.expectedNote !== undefined && previous.note !== options.expectedNote)
        || (options?.expectedColor !== undefined && previous.color !== options.expectedColor)
      ) {
        throw new Error('批注已被其他窗口或会话修改，已阻止删除，请刷新后重试');
      }
      annotations.splice(index, 1);
      return { result: true, changed: true };
    });
  }
}
