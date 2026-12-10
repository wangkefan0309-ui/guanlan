import { assertSafeUrl } from './direct-fetch';
import { canonicalIdentity } from './model';

export function trimText(text: string, limit: number): string {
  return text.trim().slice(0, limit).replace(/[\uD800-\uDBFF]$/, '').trimEnd();
}

export function oneLine(text: string, limit: number): string {
  return trimText(text.replace(/\s+/g, ' '), limit);
}

/** Public note and candidate URLs must not carry authentication parameters. */
export function sourceUrl(raw: string, allowLocalhost = false, secret = ''): string | undefined {
  try {
    const url = assertSafeUrl(raw, allowLocalhost);
    for (const key of [...url.searchParams.keys()]) {
      if (/^(?:api[-_]?key|key|(?:access[-_]?|auth[-_]?|github[-_]?)token|pat|authorization|password|signature|sig|x-amz-.+)$/i.test(key)) {
        url.searchParams.delete(key);
      }
    }
    const clean = canonicalIdentity(url.href);
    const decoded = secret ? decodeURIComponent(clean) : clean;
    return !secret || !clean.includes(secret) && !decoded.includes(secret) ? clean : undefined;
  } catch {
    return undefined;
  }
}

const commonTerms = new Set(['an', 'as', 'at', 'be', 'by', 'for', 'from', 'in', 'is', 'it', 'of', 'on', 'or', 'that', 'the', 'to', 'with', '一个', '以及', '我们', '这个', '这些']);

/** English words and overlapping Chinese bigrams for deterministic matching. */
export function lexicalTerms(value: string): Set<string> {
  const pieces = value.normalize('NFKC').toLowerCase().replace(/\p{Script=Han}+/gu, ' $& ')
    .match(/[\p{Letter}\p{Number}]+/gu) ?? [];
  const terms = new Set<string>();
  for (const piece of pieces) {
    if (/^\p{Script=Han}/u.test(piece)) {
      const characters = Array.from(piece);
      for (let i = 0; i < characters.length - 1; i++) terms.add(characters[i]! + characters[i + 1]!);
    } else if (piece.length > 1) {
      terms.add(piece);
    }
  }
  for (const term of commonTerms) terms.delete(term);
  return terms;
}
