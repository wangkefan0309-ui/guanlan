import { createRequire } from 'node:module';
import { DomUtils, parseDocument } from 'htmlparser2';
import TurndownService from 'turndown';
import { assertSafeUrl } from './direct-fetch';

const discard = new Set([
  'script', 'style', 'iframe', 'object', 'embed', 'applet', 'template', 'noscript', 'svg', 'math',
  'form', 'input', 'textarea', 'select', 'button', 'audio', 'video', 'canvas', 'head', 'title',
  'meta', 'link', 'base', 'mp-pay-preview-filter',
]);
const keep = new Set([
  'article', 'aside', 'main', 'div', 'section', 'header', 'footer', 'nav', 'p', 'span', 'br', 'hr',
  'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'b', 'strong', 'i', 'em', 's', 'del', 'code', 'pre',
  'blockquote', 'ul', 'ol', 'li', 'a', 'img', 'figure', 'figcaption',
  'table', 'caption', 'thead', 'tbody', 'tfoot', 'tr', 'th', 'td', 'dl', 'dd', 'dt',
]);
const inspect = new Set(['html', 'head', 'body', 'title', 'meta', 'time', 'form', 'input', 'mp-pay-preview-filter']);
const maxDepth = 128;
const metadataBase = 'https://example.org/';
const imageExtension = /\.(?:jpe?g|png|webp)/i;
const hiddenStyle = /(?:^|;)\s*(?:display\s*:\s*none|visibility\s*:\s*hidden)\b/i;
type HtmlNode = ReturnType<typeof parseDocument>['children'][number];

let nodeDocument: (() => Document) | undefined;

function createOffscreenDocument(): Document {
  if (globalThis.document?.implementation) return globalThis.document.implementation.createHTMLDocument('');
  // Node uses Turndown's existing DOM backend for element operations on the sanitized tree.
  // Resolve at runtime so the desktop bundle can use Turndown's browser entry independently.
  if (!nodeDocument) {
    const load = createRequire(typeof __filename === 'string' ? __filename : `${process.cwd()}/package.json`);
    const backend = createRequire(load.resolve('turndown'))('@mixmark-io/domino') as { createDocument(): Document };
    nodeDocument = () => {
      const document = backend.createDocument();
      // The projection has no base element and its reading links are already absolute.
      Object.defineProperty(document, 'baseURI', { value: document.documentURI || 'about:blank' });
      return document;
    };
    const sample = nodeDocument();
    for (const collection of [sample.querySelectorAll('html'), sample.getElementsByTagName('html'), sample.body.children]) {
      if (typeof collection[Symbol.iterator] === 'function') continue;
      // Readability uses for-of on DOM collections. Take a snapshot before its loop mutates the document.
      Object.defineProperty(Object.getPrototypeOf(collection), Symbol.iterator, {
        configurable: true,
        value(this: ArrayLike<Element>) { return Array.prototype.slice.call(this).values(); },
      });
    }
  }
  return nodeDocument();
}

function safeAddress(value: string | null, base: string): string | undefined {
  if (!value?.trim() || !URL.canParse(value, base)) return;
  try { return assertSafeUrl(new URL(value, base).href).href; }
  catch { return undefined; }
}

/** Parse upstream HTML as data, then project only approved nodes into a detached document. */
export function parseDirectHtml(html: string): { document: Document; content: ParentNode; structuredRestricted: boolean } {
  const document = createOffscreenDocument();
  const content = document.createDocumentFragment();
  let structuredRestricted = false;

  function copy(nodes: HtmlNode[], parent: ParentNode, depth: number) {
    if (depth >= maxDepth) return;
    for (const node of nodes) {
      if (DomUtils.isText(node)) {
        parent.appendChild(document.createTextNode(node.data));
        continue;
      }
      if (!DomUtils.isTag(node)) continue;
      const { name, attribs, children } = node;
      if (name === 'script' && /^application\/ld\+json(?:\s*;|$)/i.test(attribs.type ?? '')) {
        structuredRestricted ||= children.some(child => DomUtils.isText(child)
          && /"isAccessibleForFree"\s*:\s*(?:false\b|"false")/i.test(child.data));
      }
      if (name === 'link' && attribs.rel?.toLowerCase().split(/\s+/).includes('canonical') && attribs.href) {
        const marker = document.createElement('meta');
        marker.setAttribute('data-reader-canonical', attribs.href);
        parent.appendChild(marker);
      }
      if (!keep.has(name) && !inspect.has(name)) {
        if (!discard.has(name)) copy(children, parent, depth + 1);
        continue;
      }
      const element = document.createElement(name);
      for (const key of ['id', 'class', 'role', 'aria-modal', 'hidden', 'aria-hidden', 'itemprop']) {
        if (Object.hasOwn(attribs, key)) element.setAttribute(key, attribs[key]!);
      }
      if (hiddenStyle.test(attribs.style ?? '')) element.setAttribute('hidden', '');
      const copyAttribute = (source: string, target = source) => {
        if (Object.hasOwn(attribs, source)) element.setAttribute(target, attribs[source]!);
      };
      if (name === 'a' && safeAddress(attribs.href ?? null, metadataBase)) copyAttribute('href');
      if (name === 'img') {
        copyAttribute('data-src', 'data-reader-lazy-source');
        copyAttribute('src', 'data-reader-source');
        copyAttribute('alt');
      }
      if (name === 'meta') for (const key of ['name', 'property', 'content']) copyAttribute(key);
      if (name === 'time') copyAttribute('datetime');
      if (name === 'input') copyAttribute('type');
      if (name === 'ol') copyAttribute('start');
      parent.appendChild(element);
      copy(children, element, depth + 1);
    }
  }

  copy(parseDocument(html).children, content, 0);
  return { document, content, structuredRestricted };
}

/** Copy reading content and replace all image addresses with inert placeholders. */
export function sanitizedArticle(document: Document, content: ParentNode, base: string): HTMLElement {
  const article = document.createElement('div');
  function copy(source: ParentNode, parent: HTMLElement, depth: number) {
    if (depth >= 128) return;
    for (const node of Array.from(source.childNodes)) {
      if (node.nodeType === 3) {
        parent.appendChild(document.createTextNode(node.nodeValue ?? ''));
        continue;
      }
      if (node.nodeType !== 1) continue;
      const element = node as Element;
      const tag = element.localName.toLowerCase();
      if (discard.has(tag) || element.hasAttribute('hidden') || element.getAttribute('aria-hidden') === 'true'
        || element.namespaceURI && element.namespaceURI !== 'http://www.w3.org/1999/xhtml') continue;
      if (!keep.has(tag)) {
        copy(element, parent, depth + 1);
        continue;
      }
      const target = document.createElement(tag);
      // Never retain class attributes on code/pre elements so Turndown cannot emit
      // executable Obsidian codeblock languages (e.g. dataviewjs / templater).
      if (tag !== 'code' && tag !== 'pre') {
        for (const name of ['id', 'class', 'role', 'aria-modal']) {
          const value = element.getAttribute(name);
          if ((tag === 'img' || tag === 'figure') && imageExtension.test(value ?? '')) continue;
          if (value) target.setAttribute(name, value);
        }
      }
      if (tag === 'a') {
        const href = safeAddress(element.getAttribute('href'), base);
        if (href) target.setAttribute('href', href);
      }
      if (tag === 'img') {
        const sourceUrl = safeAddress(element.getAttribute('data-reader-lazy-source'), base)
          ?? safeAddress(element.getAttribute('data-reader-source'), base);
        if (!sourceUrl) continue;
        // Readability copies attributes with recognizable image extensions into src or srcset.
        target.setAttribute('data-reader-image', encodeURIComponent(sourceUrl).replaceAll('.', '%2E'));
        // The empty marker keeps the placeholder through Readability's initial image cleanup.
        target.setAttribute('data-src', '');
        target.setAttribute('alt', element.getAttribute('alt') ?? '');
      }
      if (tag === 'ol') {
        const start = element.getAttribute('start');
        if (start && /^\d{1,8}$/.test(start)) target.setAttribute('start', start);
      }
      parent.appendChild(target);
      copy(element, target, depth + 1);
    }
  }
  copy(content, article, 0);
  return article;
}

const turndown = new TurndownService({ headingStyle: 'atx', bulletListMarker: '-', codeBlockStyle: 'fenced' });
const escapeMarkdown = turndown.escape.bind(turndown);
turndown.escape = text => escapeMarkdown(text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;'));
turndown.addRule('reader-image', {
  filter: 'img',
  replacement(_content, node) {
    const source = node.getAttribute('data-reader-image');
    const alt = turndown.escape((node.getAttribute('alt') ?? '').replace(/\s+/g, ' '));
    return source ? `![${alt}](<${decodeURIComponent(source)}>)` : '';
  },
});

export function articleMarkdown(article: HTMLElement): string {
  return turndown.turndown(article).trim();
}

export function htmlText(html: string): string {
  if (!/[<&]/.test(html)) return html.replace(/\s+/g, ' ').trim();
  const parts: string[] = [];
  function collect(nodes: HtmlNode[], depth: number) {
    if (depth >= maxDepth) return;
    for (const node of nodes) {
      if (DomUtils.isText(node)) parts.push(node.data);
      else if (DomUtils.isTag(node) && !discard.has(node.name)
        && !Object.hasOwn(node.attribs, 'hidden') && node.attribs['aria-hidden'] !== 'true' && !hiddenStyle.test(node.attribs.style ?? '')) {
        collect(node.children, depth + 1);
      }
    }
  }
  collect(parseDocument(html).children, 0);
  return parts.join('').replace(/\s+/g, ' ').trim();
}

export function htmlMarkdown(html: string, base: string): string {
  if (!html.trim()) return '';
  const { document, content } = parseDirectHtml(html);
  return articleMarkdown(sanitizedArticle(document, content, base));
}

export function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[character]!);
}
