import { isAlias, isMap, isNode, isScalar, isSeq, parseDocument, Scalar, visit, type Document, type Node, type Pair } from 'yaml';
import { vaultRelativePath, type FileStore } from './model';

const overlaps = (a: string, b: string) => a === b || a.startsWith(b + '/') || b.startsWith(a + '/');

export function vaultNotePath(value: string): string {
  const path = vaultRelativePath(value);
  if (/[#\[\]^\x7f]/.test(path)) throw new Error('笔记路径包含 Obsidian 保留字符');
  return path;
}

export function validateVaultNoteRoot(value: string, configDir: string): string {
  const root = vaultNotePath(value);
  const config = configDir.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '').normalize('NFC');
  if (config && overlaps(root.toLowerCase(), config.toLowerCase())) {
    throw new Error('知识笔记目录不能位于 Obsidian 配置目录内或包含配置目录');
  }
  return root;
}

export function splitVaultNote(markdown: string): { metadata: string; body: string } {
  const normalized = markdown.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const frontmatter = /^---[ \t]*\n([\s\S]*?)^---[ \t]*(?:\n|$)/m.exec(normalized);
  return frontmatter?.index === 0
    ? { metadata: frontmatter[1]!, body: normalized.slice(frontmatter[0].length) }
    : { metadata: '', body: normalized };
}

function sanitizeProseSegment(text: string): string {
  return text
    .replace(/<(?!https?:\/\/)(?=[a-z!/?%])/gi, '&lt;')
    .replace(/!\[/g, '[');
}

export function escapeTemplaterSyntax(text: string): string {
  return text.replace(/<%/g, '&lt;%');
}

function escapeTemplater(text: string): string {
  return escapeTemplaterSyntax(text);
}

function hasOddPrecedingBackslashes(text: string, index: number): boolean {
  let count = 0;
  for (let i = index - 1; i >= 0 && text[i] === '\\'; i--) count++;
  return count % 2 === 1;
}

function neutralizeInlineSpansInParagraph(paragraph: string): string {
  let out = '';
  let pos = 0;
  while (pos < paragraph.length) {
    const tickStart = paragraph.indexOf('`', pos);
    if (tickStart === -1) {
      out += sanitizeProseSegment(paragraph.slice(pos));
      break;
    }
    // CommonMark §6.1: a backslash-escaped backtick outside a code span is literal text, not an opener.
    if (hasOddPrecedingBackslashes(paragraph, tickStart)) {
      out += sanitizeProseSegment(paragraph.slice(pos, tickStart + 1));
      pos = tickStart + 1;
      continue;
    }
    out += sanitizeProseSegment(paragraph.slice(pos, tickStart));
    let tickEnd = tickStart;
    while (tickEnd < paragraph.length && paragraph[tickEnd] === '`') tickEnd++;
    const tickLen = tickEnd - tickStart;
    const ticks = paragraph.slice(tickStart, tickEnd);
    let search = tickEnd;
    let closeStart = -1;
    while (search < paragraph.length) {
      const next = paragraph.indexOf('`', search);
      if (next === -1) break;
      let nextEnd = next;
      while (nextEnd < paragraph.length && paragraph[nextEnd] === '`') nextEnd++;
      if (nextEnd - next === tickLen) {
        closeStart = next;
        break;
      }
      search = nextEnd;
    }
    if (closeStart === -1) {
      out += ticks;
      pos = tickEnd;
      continue;
    }
    let inner = paragraph.slice(tickEnd, closeStart);
    if (/^(?:[ \t\r\n]|[ ]{0,3}>[ \t]?)*\$?=/.test(inner)) {
      inner = inner.replace(/^((?:[ \t\r\n]|[ ]{0,3}>[ \t]?)*)(\$?=)/, '$1\\$2');
    }
    out += ticks + escapeTemplater(inner) + ticks;
    pos = closeStart + tickLen;
  }
  return out;
}

export type MarkdownContainerToken =
  | { kind: 'quote' }
  | { kind: 'list'; minIndent: number };

export interface OpenMarkdownFence {
  char: '`' | '~';
  len: number;
  containers: MarkdownContainerToken[];
  closePrefix: string;
}

export interface MarkdownBlockState {
  containers: MarkdownContainerToken[];
  fence: OpenMarkdownFence | null;
}

export function createMarkdownBlockState(): MarkdownBlockState {
  return { containers: [], fence: null };
}

interface LineCursor {
  pos: number;
  col: number;
  extraSpaces: number;
}

function measureIndent(line: string, cur: LineCursor): { cols: number; nextPos: number; nextCol: number } {
  let cols = cur.extraSpaces;
  let c = cur.col + cur.extraSpaces;
  let p = cur.pos;
  while (p < line.length) {
    const ch = line[p];
    if (ch === ' ') {
      cols += 1;
      c += 1;
      p++;
    } else if (ch === '\t') {
      const w = 4 - (c % 4);
      cols += w;
      c += w;
      p++;
    } else {
      break;
    }
  }
  return { cols, nextPos: p, nextCol: c };
}

function advanceCols(line: string, cur: LineCursor, count: number): LineCursor | null {
  let { pos, col, extraSpaces } = cur;
  let need = count;
  if (extraSpaces > 0) {
    const take = Math.min(extraSpaces, need);
    extraSpaces -= take;
    col += take;
    need -= take;
  }
  while (need > 0 && pos < line.length) {
    const ch = line[pos];
    if (ch === ' ') {
      pos++;
      col++;
      need--;
    } else if (ch === '\t') {
      const w = 4 - (col % 4);
      pos++;
      if (w <= need) {
        col += w;
        need -= w;
      } else {
        col += need;
        extraSpaces = w - need;
        need = 0;
      }
    } else {
      return null;
    }
  }
  return need === 0 ? { pos, col, extraSpaces } : null;
}

function matchBlockquoteMarker(line: string, cur: LineCursor): LineCursor | null {
  const ind = measureIndent(line, cur);
  if (ind.cols > 3 || line[ind.nextPos] !== '>') return null;
  const afterGt: LineCursor = { pos: ind.nextPos + 1, col: ind.nextCol + 1, extraSpaces: 0 };
  return advanceCols(line, afterGt, 1) ?? afterGt;
}

// CommonMark §4.1: a thematic break consists of 3+ matching '-', '*', or '_' characters (optionally separated by spaces/tabs).
const THEMATIC_BREAK_RE = /^([-*_])(?:[ \t]*\1){2,}[ \t]*$/;

function matchListMarker(line: string, cur: LineCursor): { next: LineCursor; minIndent: number } | null {
  const ind = measureIndent(line, cur);
  if (ind.cols > 3) return null;
  const tail = line.slice(ind.nextPos);
  // CommonMark §4.1: thematic breaks take precedence over list markers (e.g. "- - -", "* * *"),
  // whereas mixed markers like "- * -" are nested list items.
  if (THEMATIC_BREAK_RE.test(tail)) return null;
  const m = /^([-*+]|\d{1,9}[.)])/.exec(tail);
  if (!m) return null;
  const markerLen = m[1]!.length;
  const afterMarker: LineCursor = { pos: ind.nextPos + markerLen, col: ind.nextCol + markerLen, extraSpaces: 0 };
  const ws = measureIndent(line, afterMarker);
  if (ws.cols === 0 && ws.nextPos < line.length) return null;
  let consumedWsCols: number;
  let minIndent: number;
  if (ws.nextPos >= line.length) {
    consumedWsCols = Math.min(1, ws.cols);
    minIndent = ind.cols + markerLen + 1;
  } else if (ws.cols >= 1 && ws.cols <= 4) {
    consumedWsCols = ws.cols;
    minIndent = ind.cols + markerLen + ws.cols;
  } else {
    consumedWsCols = 1;
    minIndent = ind.cols + markerLen + 1;
  }
  const next = consumedWsCols > 0 ? advanceCols(line, afterMarker, consumedWsCols)! : afterMarker;
  return { next, minIndent };
}

function matchOpenContainers(
  line: string,
  containers: readonly MarkdownContainerToken[],
): { matched: true; cur: LineCursor } | { matched: false } {
  let cur: LineCursor = { pos: 0, col: 0, extraSpaces: 0 };
  for (let idx = 0; idx < containers.length; idx++) {
    const token = containers[idx]!;
    if (token.kind === 'quote') {
      const next = matchBlockquoteMarker(line, cur);
      if (!next) return { matched: false };
      cur = next;
    } else {
      const ind = measureIndent(line, cur);
      if (ind.nextPos >= line.length) {
        // An unquoted blank line ends any nested blockquote deeper than this list container.
        if (containers.slice(idx + 1).some(inner => inner.kind === 'quote')) {
          return { matched: false };
        }
        return { matched: true, cur: { pos: line.length, col: ind.nextCol, extraSpaces: 0 } };
      }
      const next = advanceCols(line, cur, token.minIndent);
      if (!next) return { matched: false };
      cur = next;
    }
  }
  return { matched: true, cur };
}

function parseContainersForLine(
  line: string,
  activeContainers: readonly MarkdownContainerToken[],
): {
  prefix: string;
  rest: string;
  containers: MarkdownContainerToken[];
  closePrefix: string;
  quoteDepth: number;
  hasListMarker: boolean;
} {
  let cur: LineCursor = { pos: 0, col: 0, extraSpaces: 0 };
  const containers: MarkdownContainerToken[] = [];
  let closePrefix = '';
  let quoteDepth = 0;
  let hasListMarker = false;

  // 1. Match continuing outer containers from prior lines (CommonMark §5.1–5.2 + §2.2 tabs).
  for (const token of activeContainers) {
    if (token.kind === 'quote') {
      const next = matchBlockquoteMarker(line, cur);
      if (!next) break;
      cur = next;
      containers.push(token);
      closePrefix += '> ';
      quoteDepth++;
    } else {
      const ind = measureIndent(line, cur);
      if (ind.nextPos >= line.length) {
        containers.push(token);
        closePrefix += ' '.repeat(token.minIndent);
        continue;
      }
      const next = advanceCols(line, cur, token.minIndent);
      if (!next) break;
      cur = next;
      containers.push(token);
      closePrefix += ' '.repeat(token.minIndent);
    }
  }

  // 2. Parse any newly opened blockquote or list markers on the remainder of this line.
  while (true) {
    const qNext = matchBlockquoteMarker(line, cur);
    if (qNext) {
      cur = qNext;
      containers.push({ kind: 'quote' });
      closePrefix += '> ';
      quoteDepth++;
      continue;
    }
    const lNext = matchListMarker(line, cur);
    if (lNext) {
      cur = lNext.next;
      containers.push({ kind: 'list', minIndent: lNext.minIndent });
      closePrefix += ' '.repeat(lNext.minIndent);
      hasListMarker = true;
      continue;
    }
    break;
  }

  const ind = measureIndent(line, cur);
  const rest = ind.cols <= 3
    ? line.slice(ind.nextPos)
    : ' '.repeat(ind.cols) + line.slice(ind.nextPos);
  const prefix = ind.cols <= 3
    ? line.slice(0, ind.nextPos)
    : line.slice(0, cur.pos);
  return {
    prefix,
    rest,
    containers,
    closePrefix,
    quoteDepth,
    hasListMarker,
  };
}

/**
 * Step a CommonMark block-container & fenced-code state machine across one line.
 * Tracks cross-line list continuations, arbitrary nested blockquote/list containers,
 * CommonMark §2.2 tab expansion, and ensures inner code lines never close an outer fence.
 */
export function stepMarkdownLine(
  state: MarkdownBlockState,
  line: string,
): {
  state: MarkdownBlockState;
  inFence: boolean;
  openedFence: { prefix: string; marker: string } | null;
  parsed: ReturnType<typeof parseContainersForLine> | null;
} {
  let activeContainers = state.containers;
  if (state.fence) {
    const cont = matchOpenContainers(line, state.fence.containers);
    if (cont.matched) {
      const closeInd = measureIndent(line, cont.cur);
      const closeMatch = closeInd.cols <= 3
        ? /^(`{3,}|~{3,})[ \t]*$/.exec(line.slice(closeInd.nextPos))
        : null;
      if (closeMatch && closeMatch[1]![0] === state.fence.char && closeMatch[1]!.length >= state.fence.len) {
        return {
          state: { containers: state.fence.containers, fence: null },
          inFence: true,
          openedFence: null,
          parsed: null,
        };
      }
      return { state, inFence: true, openedFence: null, parsed: null };
    }
    // Enclosing blockquote or list container ended: auto-close the fence before parsing this line.
    activeContainers = state.fence.containers;
  }

  const parsed = parseContainersForLine(line, activeContainers);
  const markerMatch = /^(`{3,}|~{3,})([\s\S]*)$/.exec(parsed.rest);
  if (markerMatch) {
    const marker = markerMatch[1]!;
    const char = marker[0] as '`' | '~';
    const afterMarker = markerMatch[2]!;
    // CommonMark §4.5: a backtick fence opening info string cannot contain backticks.
    if (char === '~' || !afterMarker.includes('`')) {
      const fence: OpenMarkdownFence = {
        char,
        len: marker.length,
        containers: parsed.containers,
        closePrefix: parsed.closePrefix,
      };
      return {
        state: { containers: parsed.containers, fence },
        inFence: true,
        openedFence: { prefix: parsed.prefix, marker },
        parsed,
      };
    }
  }
  return {
    state: { containers: parsed.containers, fence: null },
    inFence: false,
    openedFence: null,
    parsed,
  };
}

export function findOpenMarkdownFence(markdown: string): OpenMarkdownFence | null {
  let state = createMarkdownBlockState();
  for (const line of markdown.split('\n')) {
    state = stepMarkdownLine(state, line).state;
  }
  return state.fence;
}

function sanitizeFencesAndInlineDataview(markdown: string): string {
  const lines = markdown.split('\n');
  let state = createMarkdownBlockState();
  const output: string[] = [];
  let plainBuffer: string[] = [];
  let plainQuoteDepth = -1;

  const flushPlain = () => {
    if (!plainBuffer.length) return;
    output.push(neutralizeInlineSpansInParagraph(plainBuffer.join('\n')));
    plainBuffer = [];
    plainQuoteDepth = -1;
  };

  for (const line of lines) {
    const step = stepMarkdownLine(state, line);
    state = step.state;

    if (step.openedFence) {
      flushPlain();
      // Strip info strings (e.g. dataviewjs, dataview, templater) while preserving valid container prefix.
      output.push(step.openedFence.prefix + step.openedFence.marker);
      continue;
    }

    if (step.inFence) {
      output.push(escapeTemplater(line));
      continue;
    }

    const { rest, quoteDepth, hasListMarker } = step.parsed!;
    if (rest.trim() === '' && !hasListMarker) {
      flushPlain();
      output.push(line);
      continue;
    }

    const isAtxHeading = /^#{1,6}(?:[ \t]|$)/.test(rest);
    const isThematicBreak = !hasListMarker && THEMATIC_BREAK_RE.test(rest);
    if (isAtxHeading) {
      flushPlain();
      output.push(neutralizeInlineSpansInParagraph(line));
      continue;
    }
    if (isThematicBreak) {
      flushPlain();
      output.push(sanitizeProseSegment(line));
      continue;
    }

    // CommonMark §5.1: increasing quote depth or starting a list item breaks the previous paragraph;
    // a non-block-breaking line with lower quote depth is a lazy continuation of the active blockquote paragraph.
    const startsNewBlock = hasListMarker || (plainQuoteDepth >= 0 && quoteDepth > plainQuoteDepth);
    if (plainBuffer.length > 0 && startsNewBlock) {
      flushPlain();
    }
    if (plainBuffer.length === 0) {
      plainQuoteDepth = quoteDepth;
    }
    plainBuffer.push(line);
  }
  flushPlain();
  return output.join('\n');
}

function shouldUnwrapOuterMarkdownFence(text: string): boolean {
  let state = createMarkdownBlockState();
  let topFences = 0;
  for (const line of text.split(/\r?\n/)) {
    const step = stepMarkdownLine(state, line);
    if (step.openedFence && step.state.containers.length === 0) topFences++;
    state = step.state;
  }
  // Unwrap when the entire text is a single outer ```markdown wrapper, or when an inner same-length
  // code block caused the outer wrapper's final closer to remain dangling at EOF.
  // Never unwrap two separate balanced fenced code blocks separated by prose.
  return topFences === 1 || state.fence !== null;
}

export function trimMarkdownEdgeLines(text: string): string {
  const withoutLeadingBlanks = text.replace(/^(?:[ \t]*\r?\n)+/, '');
  return /^[ \t]*$/.test(withoutLeadingBlanks) ? '' : withoutLeadingBlanks.trimEnd();
}

export function cleanGeneratedMarkdown(markdown: string): string {
  let current = trimMarkdownEdgeLines(markdown);
  // Strip outer ```markdown/```md wrappers and any number of consecutive leading YAML frontmatter blocks
  // until reaching a fixed point so cleanGeneratedMarkdown is strictly idempotent regardless of block count.
  // Preserve leading horizontal indentation on the first content line so indented code headings are never promoted.
  while (true) {
    const fence = /^(\x60{3,}|~{3,})(?:markdown|md)[ \t]*\r?\n([\s\S]+?)\r?\n\1[ \t]*$/i.exec(current);
    const unwrapped = fence && shouldUnwrapOuterMarkdownFence(current) ? trimMarkdownEdgeLines(fence[2]!) : current;
    const stripped = trimMarkdownEdgeLines(splitVaultNote(unwrapped).body);
    if (stripped.length >= current.length) break;
    current = stripped;
  }
  return sanitizeFencesAndInlineDataview(current);
}

type YamlValue = string | number | null | readonly string[];
function sanitizeYamlValue(value: YamlValue): YamlValue {
  if (typeof value === 'string') return escapeTemplaterSyntax(value);
  if (Array.isArray(value)) return value.map(item => escapeTemplaterSyntax(item));
  return value;
}

export function renderVaultNote(
  schema: string,
  metadata: Record<string, YamlValue>,
  body: string,
  preserved = '',
  rootHeader = '',
): string {
  const fields = Object.entries(metadata).map(([key, value]) => {
    const yaml = JSON.stringify(sanitizeYamlValue(value))
      .replace(/[\u0085\u2028\u2029]/g, char => '\\u' + char.charCodeAt(0).toString(16).padStart(4, '0'));
    return key + ': ' + yaml;
  });
  const safeHeader = rootHeader ? escapeTemplaterSyntax(rootHeader) : '';
  const safePreserved = preserved ? escapeTemplaterSyntax(preserved) : '';
  return [
    '---',
    ...(safeHeader ? [safeHeader] : []),
    'schema: ' + escapeTemplaterSyntax(schema),
    ...fields,
    ...(safePreserved ? [safePreserved] : []),
    '---',
    '',
    trimMarkdownEdgeLines(body),
    '',
  ].join('\n');
}

function stripYamlNodeProps(value: string): string {
  let text = value.trim();
  // Strip any combination/order of YAML node properties: tags (`!!str`, `!<uri>`, `!local`) and anchors (`&anchor`).
  while (true) {
    const next = text.replace(/^(?:!![\w.-]+|!<[^>]+>|![\w.-]*|&[^\s,\[\]{}]+)(?:[ \t]+|$)/, '').trimStart();
    if (next === text) break;
    text = next;
  }
  return text;
}

function detectYamlRootIndent(lines: readonly string[]): number {
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    return /^ +/.exec(line)?.[0].length ?? 0;
  }
  return 0;
}

function scalar(value: string): string | undefined {
  const text = stripYamlNodeProps(value);
  if (!text || /^[|>]/.test(text)) return undefined;
  if (text.startsWith('"')) {
    const quoted = /^"(?:\\.|[^"\\])*"/.exec(text)?.[0];
    try { return quoted && JSON.parse(quoted) as string; } catch { return undefined; }
  }
  if (text.startsWith("'")) return /^'((?:''|[^'])*)'/.exec(text)?.[1]?.replaceAll("''", "'");
  return text.replace(/\s+#.*$/, '').trim();
}

/** Parse a top-level YAML mapping key line at the mapping's root indentation, supporting unquoted/quoted keys. */
function parseTopLevelYamlKey(line: string, rootIndent = 0): { key: string; rest: string } | null {
  if (rootIndent > 0) {
    if (!line.startsWith(' '.repeat(rootIndent))) return null;
    const sliced = line.slice(rootIndent);
    if (/^[ \t]/.test(sliced)) return null;
    line = sliced;
  }
  const unquoted = /^([\w-]+)[ \t]*:[ \t]*([\s\S]*)$/.exec(line);
  if (unquoted) return { key: unquoted[1]!, rest: unquoted[2]! };
  const doubleQuoted = /^"([\w-]+)"[ \t]*:[ \t]*([\s\S]*)$/.exec(line);
  if (doubleQuoted) return { key: doubleQuoted[1]!, rest: doubleQuoted[2]! };
  const singleQuoted = /^'([\w-]+)'[ \t]*:[ \t]*([\s\S]*)$/.exec(line);
  if (singleQuoted) return { key: singleQuoted[1]!, rest: singleQuoted[2]! };
  return null;
}

function parseYamlBlockScalar(
  header: string,
  lines: readonly string[],
  startIdx: number,
  parentIndent = 0,
): { value: string; nextIdx: number } | null {
  const stripped = stripYamlNodeProps(header);
  const match = /^([|>])(?:([1-9])([-+])?|([-+])([1-9])?)?(?:[ \t]+#.*)?$/.exec(stripped);
  if (!match) return null;
  const style = match[1]!;
  const explicitIndent = Number(match[2] ?? match[5] ?? 0);
  const rawLines: string[] = [];
  let j = startIdx;
  while (j < lines.length) {
    const line = lines[j]!;
    if (/^[ \t]*$/.test(line)) {
      rawLines.push(line);
      j++;
      continue;
    }
    const leadingSpaces = /^ +/.exec(line)?.[0].length ?? (line.startsWith('\t') ? parentIndent + 1 : 0);
    if (leadingSpaces > parentIndent) {
      rawLines.push(line);
      j++;
      continue;
    }
    break;
  }
  while (rawLines.length > 0 && /^[ \t]*$/.test(rawLines[rawLines.length - 1]!)) {
    rawLines.pop();
  }
  let indent = explicitIndent > 0 ? parentIndent + explicitIndent : 0;
  if (indent === 0) {
    for (const line of rawLines) {
      if (!/^[ \t]*$/.test(line)) {
        const leading = /^ +/.exec(line)?.[0].length ?? (line.startsWith('\t') ? 1 : 0);
        indent = leading;
        break;
      }
    }
  }
  const dedented = rawLines.map(line => {
    if (/^[ \t]*$/.test(line)) return '';
    if (indent > 0 && line.startsWith(' '.repeat(indent))) return line.slice(indent);
    return line.replace(/^[ \t]+/, '');
  });
  let value: string;
  if (style === '>') {
    const parts: string[] = [];
    for (let k = 0; k < dedented.length; k++) {
      const cur = dedented[k]!;
      if (k === 0) {
        parts.push(cur);
      } else if (cur === '' || dedented[k - 1] === '') {
        parts.push('\n' + cur);
      } else {
        parts.push(' ' + cur);
      }
    }
    value = parts.join('').trim();
  } else {
    value = dedented.join('\n').trim();
  }
  return { value, nextIdx: j };
}

function yamlKeyName(node: unknown, doc: Document): string | undefined {
  try {
    if (isScalar(node) && typeof node.value === 'symbol' && node.value.description === '<<') {
      return '<<';
    }
    const val = isNode(node) ? node.toJS(doc, { maxAliasCount: 50 }) : node;
    if (typeof val === 'symbol' && val.description === '<<') {
      return '<<';
    }
    if (typeof val === 'string' || typeof val === 'number' || typeof val === 'boolean') {
      return String(val);
    }
  } catch {
    return undefined;
  }
  return undefined;
}

function yamlPrimitiveString(value: unknown): string | undefined {
  if (typeof value === 'string') {
    const trimmed = value.trim();
    return trimmed || undefined;
  }
  if (typeof value === 'number' || typeof value === 'boolean') {
    return String(value);
  }
  return undefined;
}

function readNoteScalarFromYaml(metadata: string, key: string): { handled: true; value: string | undefined } | { handled: false } {
  if (!metadata.trim()) return { handled: true, value: undefined };
  try {
    const doc = parseDocument(metadata, { uniqueKeys: false, merge: true });
    if (doc.errors.length > 0) return { handled: false };
    if (!isMap(doc.contents)) return { handled: true, value: undefined };
    const explicitMatches = doc.contents.items.filter(pair => yamlKeyName(pair.key, doc) === key);
    if (explicitMatches.length > 1) return { handled: true, value: undefined };
    if (explicitMatches.length === 1) {
      const pair = explicitMatches[0]!;
      const rawVal = isNode(pair.value) ? pair.value.toJS(doc, { maxAliasCount: 50 }) : pair.value;
      return { handled: true, value: yamlPrimitiveString(rawVal) };
    }
    // Check merged keys (e.g. `<<: *anchor`) when no explicit pair exists.
    const js = doc.toJS({ maxAliasCount: 50 });
    if (js && typeof js === 'object' && !Array.isArray(js) && Object.prototype.hasOwnProperty.call(js, key)) {
      return { handled: true, value: yamlPrimitiveString((js as Record<string, unknown>)[key]) };
    }
    return { handled: true, value: undefined };
  } catch {
    return { handled: false };
  }
}

const YAML11_AMBIGUOUS_SCALAR_RE = /^(?:y|yes|n|no|true|false|on|off|null|~|[+-]?(?:\d[\d_]*|\.\d+|0x[\da-f_]+|0o[0-7_]+))$/i;

function takeNoteMetadataFromYaml(
  metadata: string,
  keys: readonly string[],
): { handled: true; sources: string[]; other: string; rootHeader?: string } | { handled: false } {
  if (!metadata.trim()) return { handled: true, sources: [], other: '' };
  try {
    const doc: Document = parseDocument(metadata, { uniqueKeys: false, merge: true });
    if (doc.errors.length > 0) return { handled: false };
    if (!isMap(doc.contents)) return { handled: false };

    const keySet = new Set(keys);
    const sources: string[] = [];
    // Extract source items directly from YAML AST nodes before type coercion so Obsidian unquoted wikilinks
    // like `[[001]]`, `[[null]]`, and `[[Transit,  shift 2]]` keep their exact raw text and horizontal spaces.
    const extractUnquotedWikiLink = (node: Node): string | undefined => {
      if (!isSeq(node) || !node.flow || node.items.length !== 1) return undefined;
      const inner = node.items[0];
      if (!isNode(inner) || !isSeq(inner) || !inner.flow) return undefined;
      if (node.range && node.range[1] > node.range[0]) {
        const rawText = metadata.slice(node.range[0], node.range[1]).replace(/[ \t]*\r?\n[ \t]*/g, ' ').trim();
        if (/^\[\[[\s\S]+\]\]$/.test(rawText)) return rawText;
      }
      const parts = inner.items
        .map(part => {
          if (isNode(part) && part.range && part.range[1] > part.range[0]) {
            return metadata.slice(part.range[0], part.range[1]).replace(/[ \t]*\r?\n[ \t]*/g, ' ').trim();
          }
          if (isScalar(part)) {
            return typeof part.source === 'string' && part.source ? part.source : String(part.value ?? '');
          }
          return '';
        })
        .filter(Boolean);
      return parts.length ? `[[${parts.join(', ')}]]` : undefined;
    };
    const pushSourceNode = (rawNode: unknown, depth = 0): void => {
      if (depth > 8 || rawNode == null) return;
      if (!isNode(rawNode)) {
        const prim = yamlPrimitiveString(rawNode);
        if (prim) sources.push(prim);
        return;
      }
      const node: Node = isAlias(rawNode) ? (rawNode.resolve(doc) ?? rawNode) : rawNode;
      if (isAlias(node)) return;
      const wikiLink = extractUnquotedWikiLink(node);
      if (wikiLink) {
        sources.push(wikiLink);
        return;
      }
      if (isSeq(node)) {
        for (const item of node.items) {
          pushSourceNode(item, depth + 1);
        }
        return;
      }
      if (isScalar(node)) {
        const prim = yamlPrimitiveString(node.toJS(doc, { maxAliasCount: 50 }));
        if (prim) sources.push(prim);
      }
    };
    // Extract sources inherited through YAML 1.1 merge keys (`<<: *defaults` or `<<: [*a, *b]`) directly from AST
    // so unquoted wikilinks in merged defaults are never coerced or dropped and cyclic root anchors never crash.
    const extractMergedSources = (mergeVal: unknown, visitedMaps = new Set<unknown>()): boolean => {
      if (!isNode(mergeVal)) return false;
      const resolved = isAlias(mergeVal) ? mergeVal.resolve(doc) : mergeVal;
      if (!resolved || visitedMaps.has(resolved)) return false;
      visitedMaps.add(resolved);
      if (isSeq(resolved)) {
        for (const item of resolved.items) {
          if (extractMergedSources(item, visitedMaps)) return true;
        }
        return false;
      }
      if (isMap(resolved)) {
        for (const pair of resolved.items) {
          if (yamlKeyName(pair.key, doc) === 'sources') {
            pushSourceNode(pair.value);
            return true;
          }
        }
        for (const pair of resolved.items) {
          if (yamlKeyName(pair.key, doc) === '<<') {
            if (extractMergedSources(pair.value, visitedMaps)) return true;
          }
        }
      }
      return false;
    };

    const deletedAnchors = new Set<string>();
    const collectAnchors = (node: unknown) => {
      if (!isNode(node)) return;
      const rootAnchor = (node as { anchor?: unknown }).anchor;
      if (typeof rootAnchor === 'string' && rootAnchor) deletedAnchors.add(rootAnchor);
      visit(node, (_, visited) => {
        if (isNode(visited)) {
          const anchor = (visited as { anchor?: unknown }).anchor;
          if (typeof anchor === 'string' && anchor) deletedAnchors.add(anchor);
        }
      });
    };

    const keptItems: Pair<unknown, unknown>[] = [];
    const mergeValues: unknown[] = [];
    let sawExplicitSources = false;
    for (const pair of doc.contents.items) {
      const k = yamlKeyName(pair.key, doc);
      if (k === 'sources') {
        sawExplicitSources = true;
        pushSourceNode(pair.value);
      } else if (k === '<<') {
        mergeValues.push(pair.value);
      }
      if (k !== undefined && keySet.has(k)) {
        collectAnchors(pair.key);
        collectAnchors(pair.value);
      } else {
        keptItems.push(pair);
      }
    }
    if (!sawExplicitSources) {
      for (const mv of mergeValues) {
        if (extractMergedSources(mv)) break;
      }
    }

    // Inline any alias in preserved pairs that referenced an anchor inside a removed managed field,
    // preserving quoting (so YAML 1.1 strings like `"on"` stay quoted strings in PyYAML) and inline comments.
    if (deletedAnchors.size > 0) {
      const cloneWithoutAnchors = (target: Node, seen = new Set<string>()): Node => {
        const cloned = target.clone() as Node;
        if ('anchor' in cloned) (cloned as { anchor?: string }).anchor = undefined;
        if (isScalar(cloned) && typeof cloned.value === 'string' && YAML11_AMBIGUOUS_SCALAR_RE.test(cloned.value)) {
          if (!cloned.type || cloned.type === Scalar.PLAIN) {
            cloned.type = Scalar.QUOTE_DOUBLE;
          }
        }
        visit(cloned, (_, visited) => {
          if (isAlias(visited) && deletedAnchors.has(visited.source) && !seen.has(visited.source)) {
            const innerTarget = visited.resolve(doc);
            if (!innerTarget) return undefined;
            const nextSeen = new Set(seen);
            nextSeen.add(visited.source);
            const inlined = cloneWithoutAnchors(innerTarget, nextSeen);
            if (visited.comment) inlined.comment = visited.comment;
            if (visited.commentBefore) inlined.commentBefore = visited.commentBefore;
            return inlined;
          }
          if (isNode(visited) && 'anchor' in visited) {
            (visited as { anchor?: string }).anchor = undefined;
          }
          if (isScalar(visited) && typeof visited.value === 'string' && YAML11_AMBIGUOUS_SCALAR_RE.test(visited.value)) {
            if (!visited.type || visited.type === Scalar.PLAIN) {
              visited.type = Scalar.QUOTE_DOUBLE;
            }
          }
          return undefined;
        });
        return cloned;
      };
      const resolveDeletedAlias = (node: Node): Node | undefined => {
        if (!isAlias(node) || !deletedAnchors.has(node.source)) return undefined;
        const target = node.resolve(doc);
        if (!target) return undefined;
        const replacement = cloneWithoutAnchors(target, new Set([node.source]));
        if (node.comment) replacement.comment = node.comment;
        if (node.commentBefore) replacement.commentBefore = node.commentBefore;
        return replacement;
      };
      for (const pair of keptItems) {
        if (isNode(pair.key)) {
          const replacedKey = resolveDeletedAlias(pair.key);
          if (replacedKey) {
            pair.key = replacedKey;
          } else {
            visit(pair.key, { Alias: (_, alias) => resolveDeletedAlias(alias) });
          }
        }
        if (isNode(pair.value)) {
          const replacedVal = resolveDeletedAlias(pair.value);
          if (replacedVal) {
            pair.value = replacedVal;
          } else {
            visit(pair.value, { Alias: (_, alias) => resolveDeletedAlias(alias) });
          }
        }
      }
    }

    // Check if the root mapping anchor (e.g. `!!map &properties`) is still referenced by a preserved field
    // (such as `self_reference: *properties`). If so, hoist the root anchor to line 1 via `rootHeader`
    // instead of letting `&properties !!map` land mid-mapping between top-level fields.
    const rootAnchor = (doc.contents as { anchor?: string }).anchor;
    let rootAnchorReferenced = false;
    if (rootAnchor) {
      const checkAlias = (node: unknown) => {
        if (!isNode(node)) return;
        if (isAlias(node) && node.source === rootAnchor) {
          rootAnchorReferenced = true;
          return;
        }
        visit(node, {
          Alias: (_, alias) => {
            if (alias.source === rootAnchor) rootAnchorReferenced = true;
          },
        });
      };
      for (const pair of keptItems) {
        checkAlias(pair.key);
        checkAlias(pair.value);
      }
    }
    const rootHeader = rootAnchor && rootAnchorReferenced ? `!!map &${rootAnchor}` : undefined;

    doc.contents.items = keptItems;
    doc.contents.flow = false;
    // Strip root-map node properties (`!!map`, `&properties`) so serialized preserved keys sit cleanly
    // at column 0 beneath the managed fields rendered by `renderVaultNote`.
    // When `rootHeader` is hoisted because a preserved field aliases the root anchor (`*properties`),
    // keep `doc.contents.anchor` during `doc.toString()` so `yaml` resolves `*properties`, then strip
    // the emitted `&<rootAnchor>` line from `other`.
    doc.contents.tag = undefined;
    if (!rootHeader) {
      (doc.contents as { anchor?: string }).anchor = undefined;
    }
    if (doc.directives) doc.directives.docStart = null;
    let other = keptItems.length === 0 ? '' : doc.toString({ lineWidth: 0, directives: false }).trimEnd();
    if (rootHeader && rootAnchor && other) {
      const anchorLine = `&${rootAnchor}`;
      other = other
        .split('\n')
        .filter((line, idx, arr) => !(line.trim() === anchorLine && arr.slice(0, idx).every(prev => !prev.trim() || prev.trimStart().startsWith('#'))))
        .join('\n')
        .trimEnd();
    }
    return { handled: true, sources, other, ...(rootHeader ? { rootHeader } : {}) };
  } catch {
    return { handled: false };
  }
}

/** Read the top-level scalar fields written here (full YAML 1.2 support for tags, anchors, aliases, comments, block scalars, and indented root mappings). */
export function readNoteScalar(metadata: string, key: string): string | undefined {
  const fromYaml = readNoteScalarFromYaml(metadata, key);
  if (fromYaml.handled) return fromYaml.value;

  const lines = metadata.split('\n');
  const rootIndent = detectYamlRootIndent(lines);
  const fields: Array<string | undefined> = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const parsed = parseTopLevelYamlKey(line, rootIndent);
    if (!parsed || parsed.key !== key) continue;
    const trimmedRest = parsed.rest.trim();
    const block = parseYamlBlockScalar(trimmedRest, lines, i + 1, rootIndent);
    if (block) {
      fields.push(block.value || undefined);
      i = block.nextIdx - 1;
      continue;
    }
    const strippedRest = stripYamlNodeProps(trimmedRest);
    if (!strippedRest && i + 1 < lines.length) {
      const nextLine = lines[i + 1]!;
      const nextIndent = /^ +/.exec(nextLine)?.[0].length ?? (nextLine.startsWith('\t') ? rootIndent + 1 : 0);
      if (nextIndent > rootIndent) {
        const nextTrimmed = nextLine.trim();
        if (!nextTrimmed.startsWith('- ') && !/^[\w"' -]+[ \t]*:/.test(nextTrimmed)) {
          fields.push(scalar(nextTrimmed));
          i++;
          continue;
        }
      }
    }
    fields.push(scalar(parsed.rest));
  }
  return fields.length === 1 ? fields[0] : undefined;
}

function isYamlFlowSequenceStart(raw: string): boolean {
  const trimmed = raw.trimStart();
  return trimmed.startsWith('[');
}

/**
 * Determine whether a YAML 1.2.2 §7.4.1 flow sequence (single-line or multi-line)
 * has reached its matching top-level closing `]`, respecting quotes and `#` comments.
 */
function isYamlFlowSequenceClosed(raw: string): boolean {
  const text = raw.trimStart();
  if (!text.startsWith('[')) return false;
  let inSingle = false;
  let inDouble = false;
  let atScalarStart = false;
  let depth = 0;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (inDouble) {
      if (ch === '\\') { i++; continue; }
      if (ch === '"') inDouble = false;
      continue;
    }
    if (inSingle) {
      if (ch === "'") {
        if (text[i + 1] === "'") { i++; continue; }
        inSingle = false;
      }
      continue;
    }
    if (ch === '#' && (i === 0 || text[i - 1] === ' ' || text[i - 1] === '\t' || text[i - 1] === '\n' || text[i - 1] === '\r')) {
      while (i < text.length && text[i] !== '\n') i++;
      continue;
    }
    if (atScalarStart && ch === '"') {
      inDouble = true;
      atScalarStart = false;
      continue;
    }
    if (atScalarStart && ch === "'") {
      inSingle = true;
      atScalarStart = false;
      continue;
    }
    if (ch === '[') {
      depth++;
      atScalarStart = true;
      continue;
    }
    if (ch === ']') {
      depth--;
      atScalarStart = false;
      if (depth === 0) return true;
      continue;
    }
    if (ch === ',') {
      atScalarStart = true;
    } else if (ch !== ' ' && ch !== '\t' && ch !== '\r' && ch !== '\n') {
      atScalarStart = false;
    }
  }
  return false;
}

/**
 * Parse a YAML 1.2.2 §7.4.1 single-line or multi-line flow sequence
 * (supporting double-quoted, single-quoted, unquoted plain scalars, trailing commas, and `#` comments).
 */
function parseYamlFlowSequence(raw: string): string[] | null {
  let i = 0;
  const skipWsAndComments = () => {
    while (i < raw.length) {
      const ch = raw[i]!;
      if (ch === ' ' || ch === '\t' || ch === '\r' || ch === '\n') {
        i++;
        continue;
      }
      if (ch === '#' && (i === 0 || raw[i - 1] === ' ' || raw[i - 1] === '\t' || raw[i - 1] === '\r' || raw[i - 1] === '\n')) {
        while (i < raw.length && raw[i] !== '\n') i++;
        continue;
      }
      break;
    }
  };

  skipWsAndComments();
  if (raw[i] !== '[') return null;
  i++;
  const items: string[] = [];

  while (true) {
    skipWsAndComments();
    if (i >= raw.length) return null;
    if (raw[i] === ']') {
      i++;
      skipWsAndComments();
      return i === raw.length ? items : null;
    }
    const ch = raw[i]!;
    if (ch === ',') {
      i++;
      continue;
    }
    if (ch === '"') {
      let end = i + 1;
      let closed = false;
      while (end < raw.length) {
        if (raw[end] === '\\') { end += 2; continue; }
        if (raw[end] === '"') { end++; closed = true; break; }
        end++;
      }
      if (!closed) return null;
      const token = raw.slice(i, end).replace(/[ \t]*\r?\n[ \t]*/g, ' ');
      try {
        const parsed = JSON.parse(token);
        if (typeof parsed === 'string' && parsed) items.push(parsed);
      } catch {
        return null;
      }
      i = end;
    } else if (ch === "'") {
      let end = i + 1;
      let closed = false;
      let buf = '';
      while (end < raw.length) {
        if (raw[end] === "'") {
          if (raw[end + 1] === "'") {
            buf += "'";
            end += 2;
            continue;
          }
          end++;
          closed = true;
          break;
        }
        buf += raw[end++];
      }
      if (!closed) return null;
      const normalized = buf.replace(/[ \t]*\r?\n[ \t]*/g, ' ');
      if (normalized) items.push(normalized);
      i = end;
    } else {
      let end = i;
      let nestedBrackets = 0;
      while (end < raw.length) {
        const cur = raw[end]!;
        if (cur === '[') {
          nestedBrackets++;
          end++;
          continue;
        }
        if (cur === ']') {
          if (nestedBrackets === 0) break;
          nestedBrackets--;
          end++;
          continue;
        }
        if (cur === ',' && nestedBrackets === 0) break;
        if (
          cur === '#'
          && nestedBrackets === 0
          && end > i
          && (raw[end - 1] === ' ' || raw[end - 1] === '\t' || raw[end - 1] === '\r' || raw[end - 1] === '\n')
        ) {
          break;
        }
        end++;
      }
      const folded = raw.slice(i, end).replace(/[ \t]*\r?\n[ \t]*/g, ' ').trim();
      if (folded) items.push(folded);
      i = end;
    }
    skipWsAndComments();
    if (i >= raw.length) return null;
    if (raw[i] === ',') {
      i++;
      continue;
    }
    if (raw[i] === ']') {
      continue;
    }
    return null;
  }
}

/** Extract managed properties while keeping unrelated top-level YAML intact (full YAML 1.2 support including tags, anchors, aliases, and indented root mappings). */
export function takeNoteMetadata(metadata: string, keys: readonly string[]): { sources: string[]; other: string; rootHeader?: string } {
  const fromYaml = takeNoteMetadataFromYaml(metadata, keys);
  if (fromYaml.handled) {
    return {
      sources: fromYaml.sources,
      other: fromYaml.other,
      ...(fromYaml.rootHeader ? { rootHeader: fromYaml.rootHeader } : {}),
    };
  }

  const other: string[] = [];
  const sources: string[] = [];
  const lines = metadata.trimEnd().split('\n');
  const rootIndent = detectYamlRootIndent(lines);
  const rootPrefix = ' '.repeat(rootIndent);
  const dedent = (line: string) => (rootIndent > 0 && line.startsWith(rootPrefix) ? line.slice(rootIndent) : line);
  let current: string | undefined;
  let sourcesFlowLines: string[] | null = null;
  for (const line of lines) {
    if (sourcesFlowLines !== null) {
      sourcesFlowLines.push(line);
      const joined = sourcesFlowLines.join('\n');
      if (isYamlFlowSequenceClosed(joined)) {
        const flow = parseYamlFlowSequence(joined);
        if (flow !== null) sources.push(...flow);
        sourcesFlowLines = null;
      }
      if (!keys.includes('sources')) other.push(dedent(line));
      continue;
    }
    const entry = parseTopLevelYamlKey(line, rootIndent);
    if (entry) {
      current = entry.key;
      if (current === 'sources' && entry.rest) {
        const rawVal = entry.rest;
        if (isYamlFlowSequenceStart(rawVal)) {
          if (isYamlFlowSequenceClosed(rawVal)) {
            const flow = parseYamlFlowSequence(rawVal);
            if (flow !== null) sources.push(...flow);
          } else {
            sourcesFlowLines = [rawVal];
          }
        } else {
          const value = scalar(rawVal);
          if (value) sources.push(value);
        }
      }
    } else if (line) {
      const dedented = dedent(line);
      if (dedented && !/^\s|^- /.test(dedented)) {
        current = undefined;
      }
    }
    if (current === 'sources' && !entry) {
      if (isYamlFlowSequenceStart(line)) {
        if (isYamlFlowSequenceClosed(line)) {
          const flow = parseYamlFlowSequence(line);
          if (flow !== null) sources.push(...flow);
        } else {
          sourcesFlowLines = [line];
        }
      } else {
        const item = /^\s*-\s+([\s\S]*)$/.exec(line);
        const value = item && scalar(item[1]!);
        if (value) sources.push(value);
      }
    }
    if (!current || !keys.includes(current)) other.push(dedent(line));
  }
  return { sources, other: other.join('\n').trimEnd() };
}

/** Detect a CAS conflict even when an adapter does not expose an error type. */
export async function writeVaultNote(files: FileStore, path: string, text: string, expected: string | null): Promise<
  { status: 'saved' } | { status: 'conflict'; existingContent: string | null } | { status: 'failed' }
> {
  try {
    await files.write(path, text, expected);
    return { status: 'saved' };
  } catch {
    try {
      const existingContent = await files.read(path);
      if (existingContent === text) return { status: 'saved' };
      if (existingContent !== expected) return { status: 'conflict', existingContent };
    } catch {
      // The caller can retry the same prepared note if reading also fails.
    }
    return { status: 'failed' };
  }
}
