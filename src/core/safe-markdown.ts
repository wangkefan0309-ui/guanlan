import { assertSafeUrl } from './direct-fetch';

function safeHref(raw: string): string | null {
  const cleaned = raw.trim().replace(/^<|>$/g, '');
  try {
    return assertSafeUrl(cleaned).href;
  } catch {
    return null;
  }
}

function appendInline(
  doc: Document,
  parent: HTMLElement,
  text: string,
  openOriginal?: (url: string) => void,
  lang: 'zh' | 'en' = 'zh',
): void {
  // Tokenize inline code, images, links, bold, italic without ever using innerHTML.
  const pattern = /(`[^`\n]+`|!\[([^\]]*)\]\(([^)\s]+)\)|\[([^\]]+)\]\(([^)\s]+)\)|\*\*([^*]+)\*\*|\*([^*\n]+)\*)/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = pattern.exec(text)) !== null) {
    if (match.index > lastIndex) {
      parent.appendChild(doc.createTextNode(text.slice(lastIndex, match.index)));
    }
    const token = match[0];
    if (token.startsWith('`')) {
      const code = doc.createElement('code');
      code.textContent = token.slice(1, -1);
      parent.appendChild(code);
    } else if (token.startsWith('![')) {
      const alt = match[2] ?? '';
      const href = safeHref(match[3] ?? '');
      if (href) {
        const link = doc.createElement('a');
        link.href = href;
        link.textContent = lang === 'en'
          ? (alt ? `[Image: ${alt}]` : '[View image]')
          : (alt ? `[图片：${alt}]` : '[查看原文图片]');
        link.rel = 'noopener noreferrer';
        link.target = '_blank';
        if (openOriginal) {
          link.addEventListener('click', e => {
            e.preventDefault();
            openOriginal(href);
          });
        }
        parent.appendChild(link);
      } else if (alt) {
        parent.appendChild(doc.createTextNode(alt));
      }
    } else if (token.startsWith('[')) {
      const label = match[4] ?? '';
      const href = safeHref(match[5] ?? '');
      if (href) {
        const link = doc.createElement('a');
        link.href = href;
        link.textContent = label;
        link.rel = 'noopener noreferrer';
        link.target = '_blank';
        if (openOriginal) {
          link.addEventListener('click', e => {
            e.preventDefault();
            openOriginal(href);
          });
        }
        parent.appendChild(link);
      } else {
        parent.appendChild(doc.createTextNode(label));
      }
    } else if (token.startsWith('**')) {
      const strong = doc.createElement('strong');
      strong.textContent = match[6] ?? '';
      parent.appendChild(strong);
    } else if (token.startsWith('*')) {
      const em = doc.createElement('em');
      em.textContent = match[7] ?? '';
      parent.appendChild(em);
    }
    lastIndex = pattern.lastIndex;
  }

  if (lastIndex < text.length) {
    parent.appendChild(doc.createTextNode(text.slice(lastIndex)));
  }
}

function splitTableRow(line: string): string[] {
  const trimmed = line.trim().replace(/^\|/, '').replace(/\|$/, '');
  return trimmed.split('|').map(cell => cell.trim());
}

function isTableSeparatorRow(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed.includes('|') && !/^:?-+:?$/.test(trimmed)) return false;
  const cells = splitTableRow(trimmed);
  return cells.length >= 1 && cells.every(cell => /^:?-{3,}:?$/.test(cell));
}

/**
 * Static, zero-innerHTML, zero-post-processor Markdown renderer for untrusted
 * remote feeds, clipped web pages, and reader previews.
 *
 * Security invariants:
 * - Never invokes Obsidian's MarkdownRenderer post-processors (so DataviewJS,
 *   Templater, or other executable codeblock plugins can never run on publisher content).
 * - Never writes `innerHTML`.
 * - Never auto-loads remote images (renders safe external links so reading never
 *   triggers ambient network requests outside `safeFetch`).
 */
export function renderSafeReaderMarkdown(
  markdown: string,
  container: HTMLElement,
  openOriginal?: (url: string) => void,
  lang: 'zh' | 'en' = 'zh',
): void {
  const doc = container.ownerDocument ?? document;
  container.replaceChildren();
  const lines = markdown.replace(/\r\n?/g, '\n').split('\n');

  let i = 0;
  while (i < lines.length) {
    const line = lines[i]!;
    const trimmed = line.trim();

    if (!trimmed) {
      i++;
      continue;
    }

    // Fenced code blocks -> strictly static <pre><code> text, never executable
    const fence = trimmed.match(/^(`{3,}|~{3,})(.*)$/);
    if (fence) {
      const marker = fence[1]!;
      const codeLines: string[] = [];
      i++;
      while (i < lines.length && !lines[i]!.trim().startsWith(marker)) {
        codeLines.push(lines[i]!);
        i++;
      }
      if (i < lines.length) i++;
      const pre = doc.createElement('pre');
      pre.className = 'gl-safe-code';
      const code = doc.createElement('code');
      code.textContent = codeLines.join('\n');
      pre.appendChild(code);
      container.appendChild(pre);
      continue;
    }

    // Horizontal rule
    if (/^(?:[-*_]\s*){3,}$/.test(trimmed)) {
      container.appendChild(doc.createElement('hr'));
      i++;
      continue;
    }

    // GFM Table (header row + |---| separator row)
    if (trimmed.includes('|') && i + 1 < lines.length && isTableSeparatorRow(lines[i + 1]!)) {
      const headerCells = splitTableRow(trimmed);
      const tableWrap = doc.createElement('div');
      tableWrap.className = 'gl-table-wrap';
      const table = doc.createElement('table');
      table.className = 'gl-safe-table';
      const thead = doc.createElement('thead');
      const headRow = doc.createElement('tr');
      for (const cell of headerCells) {
        const th = doc.createElement('th');
        appendInline(doc, th, cell, openOriginal, lang);
        headRow.appendChild(th);
      }
      thead.appendChild(headRow);
      table.appendChild(thead);
      i += 2;
      const tbody = doc.createElement('tbody');
      while (i < lines.length && lines[i]!.trim() !== '' && lines[i]!.includes('|')) {
        const rowCells = splitTableRow(lines[i]!);
        const tr = doc.createElement('tr');
        const colCount = Math.max(headerCells.length, rowCells.length);
        for (let c = 0; c < colCount; c++) {
          const td = doc.createElement('td');
          appendInline(doc, td, rowCells[c] ?? '', openOriginal, lang);
          tr.appendChild(td);
        }
        tbody.appendChild(tr);
        i++;
      }
      table.appendChild(tbody);
      tableWrap.appendChild(table);
      container.appendChild(tableWrap);
      continue;
    }

    // ATX Headings (match trimmed so indented headings never stall the loop)
    const heading = trimmed.match(/^(#{1,6})\s+(.+)$/);
    if (heading) {
      const level = Math.min(6, Math.max(1, heading[1]!.length)) as 1 | 2 | 3 | 4 | 5 | 6;
      const h = doc.createElement(`h${level}`);
      appendInline(doc, h, heading[2]!.trim(), openOriginal, lang);
      container.appendChild(h);
      i++;
      continue;
    }

    // Blockquote
    if (trimmed.startsWith('>')) {
      const quoteLines: string[] = [];
      while (i < lines.length && lines[i]!.trim().startsWith('>')) {
        quoteLines.push(lines[i]!.trim().replace(/^>\s?/, ''));
        i++;
      }
      const bq = doc.createElement('blockquote');
      const p = doc.createElement('p');
      appendInline(doc, p, quoteLines.join(' '), openOriginal, lang);
      bq.appendChild(p);
      container.appendChild(bq);
      continue;
    }

    // Unordered list
    if (/^[-*+]\s+/.test(trimmed)) {
      const ul = doc.createElement('ul');
      while (i < lines.length && /^[-*+]\s+/.test(lines[i]!.trim())) {
        const li = doc.createElement('li');
        appendInline(doc, li, lines[i]!.trim().replace(/^[-*+]\s+/, ''), openOriginal, lang);
        ul.appendChild(li);
        i++;
      }
      container.appendChild(ul);
      continue;
    }

    // Ordered list
    if (/^\d+\.\s+/.test(trimmed)) {
      const ol = doc.createElement('ol');
      while (i < lines.length && /^\d+\.\s+/.test(lines[i]!.trim())) {
        const li = doc.createElement('li');
        appendInline(doc, li, lines[i]!.trim().replace(/^\d+\.\s+/, ''), openOriginal, lang);
        ol.appendChild(li);
        i++;
      }
      container.appendChild(ol);
      continue;
    }

    // Paragraph (collect consecutive plain lines; guarantee forward progress on every iteration)
    const paraLines: string[] = [];
    while (
      i < lines.length &&
      lines[i]!.trim() !== '' &&
      !/^(?:`{3,}|~{3,}|#{1,6}\s+|>\s?|[-*+]\s+|\d+\.\s+|(?:[-*_]\s*){3,}$)/.test(lines[i]!.trim()) &&
      !(lines[i]!.includes('|') && i + 1 < lines.length && isTableSeparatorRow(lines[i + 1]!))
    ) {
      paraLines.push(lines[i]!.trim());
      i++;
    }
    if (paraLines.length === 0) {
      paraLines.push(trimmed);
      i++;
    }
    const p = doc.createElement('p');
    appendInline(doc, p, paraLines.join(' '), openOriginal, lang);
    container.appendChild(p);
  }
}
