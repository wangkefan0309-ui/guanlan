import { canonicalIdentity } from './model';
import { assertSafeUrl, DirectFetchError } from './direct-fetch';
import { escapeHtml, htmlMarkdown, htmlText } from './direct-html';
import { parseFeedXml, parseFeedXmlAsync, xmlText, type FeedXmlContent, type FeedXmlNode } from './direct-xml';

export type DirectSourceKind = 'rss' | 'youtube' | 'podcast' | 'reddit' | 'wechat-rss';

export interface ParsedFeedItem {
  url: string;
  identity: string;
  title: string;
  author?: string;
  publishedAt?: string;
  summary: string;
  bodyMarkdown: string;
  hasFullBody: boolean;
  audioUrl?: string;
  videoId?: string;
}

export interface ParsedFeed {
  title: string;
  siteUrl?: string;
  kind: DirectSourceKind;
  items: ParsedFeedItem[];
  totalEntries?: number;
}

export interface OpmlEntry {
  title: string;
  xmlUrl: string;
  htmlUrl?: string;
  category?: string;
}

const youtubeHosts = new Set(['youtube.com', 'www.youtube.com', 'm.youtube.com']);
const redditHosts = new Set(['reddit.com', 'www.reddit.com', 'old.reddit.com']);
const channelId = /^UC[\w-]+$/;

export function normalizeFeedUrl(input: string): string {
  const value = input.trim();
  if (channelId.test(value)) return `https://www.youtube.com/feeds/videos.xml?channel_id=${value}`;
  const shorthand = /^\/?r\/([\w]+)\/?$/i.exec(value);
  if (shorthand) return `https://www.reddit.com/r/${shorthand[1]}/.rss`;
  const url = assertSafeUrl(value, true);
  const channel = /^\/channel\/(UC[\w-]+)\/?$/.exec(url.pathname);
  if (youtubeHosts.has(url.hostname) && channel) return normalizeFeedUrl(channel[1]!);
  if (redditHosts.has(url.hostname) && /^\/r\/[\w]+\/?$/i.test(url.pathname)) {
    url.pathname = url.pathname.replace(/\/$/, '') + '/.rss';
  }
  return url.href;
}

export function detectSourceKind(feedUrl: string, xmlSnippet = ''): DirectSourceKind {
  const url = URL.canParse(feedUrl) ? new URL(feedUrl) : undefined;
  if (url && youtubeHosts.has(url.hostname) || /<(?:yt:videoId|yt:channelId)\b/i.test(xmlSnippet)) return 'youtube';
  if (url && redditHosts.has(url.hostname)) return 'reddit';
  if (url?.hostname === 'mp.weixin.qq.com' || /\/(?:wechat|weixin|mp_wxs_|wewe-rss)/i.test(url?.pathname ?? '')
    || /<(?:link|guid)\b[^>]*>\s*https?:\/\/mp\.weixin\.qq\.com\//i.test(xmlSnippet)) return 'wechat-rss';
  if (/<(?:itunes:|podcast:)|<(?:enclosure|link)\b[^>]*\btype\s*=\s*['"]audio\//i.test(xmlSnippet)
    || /(?:podcast|\/rss\/art19|feeds\.megaphone\.fm)/i.test(url?.href ?? '')) return 'podcast';
  return 'rss';
}

const localName = (element: FeedXmlNode) => element.name.split(':').at(-1)!.toLowerCase();
const hasName = (part: FeedXmlContent, name: string): part is FeedXmlNode => part.kind === 'element' && localName(part) === name;
const children = (node: FeedXmlNode, name: string) => node.children.filter(part => hasName(part, name));
const child = (node: FeedXmlNode, name: string) => node.children.find(part => hasName(part, name));
const text = (node?: FeedXmlNode) => xmlText(node).trim();

function resolve(value: string | null | undefined, base: string): string | undefined {
  if (!value?.trim() || !URL.canParse(value, base)) return;
  try {
    const url = new URL(value, base);
    return assertSafeUrl(url.href, url.origin === new URL(base).origin).href;
  } catch { return undefined; }
}

function elementBase(node: FeedXmlNode, base: string): string {
  return resolve(node.attrs['xml:base'], base) ?? base;
}

function alternate(node: FeedXmlNode, base: string): string | undefined {
  for (const link of children(node, 'link')) {
    const rel = link.attrs.rel;
    if (!rel || rel === 'alternate') {
      const href = resolve(link.attrs.href ?? text(link), elementBase(link, base));
      if (href) return href;
    }
  }
}

const xhtmlNamespace = 'http://www.w3.org/1999/xhtml';
const htmlVoidTags = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr']);

function serializeHtml(part: FeedXmlContent, base: string): string {
  if (part.kind !== 'element') return escapeHtml(part.value);
  if (part.name.includes(':') && part.namespace !== xhtmlNamespace) return '';
  const name = localName(part);
  const nestedBase = elementBase(part, base);
  const attrs = Object.entries(part.attrs).flatMap(([key, value]) => {
    if (key === 'xmlns' || key.includes(':')) return [];
    const lower = key.toLowerCase();
    const address = lower === 'href' || lower === 'src' || lower === 'data-src';
    const safeValue = address ? resolve(value, nestedBase) : value;
    return safeValue === undefined ? [] : [` ${lower}="${escapeHtml(safeValue)}"`];
  }).join('');
  if (htmlVoidTags.has(name)) return `<${name}${attrs}>`;
  return `<${name}${attrs}>${part.children.map(nested => serializeHtml(nested, nestedBase)).join('')}</${name}>`;
}

function htmlField(node: FeedXmlNode | undefined, base: string, atom = false): string {
  if (!node || Object.hasOwn(node.attrs, 'src')) return '';
  const tagType = node.attrs.type?.toLowerCase() ?? 'text';
  if (atom && tagType === 'text') return escapeHtml(text(node));
  if (atom && !['html', 'text/html', 'xhtml'].includes(tagType)) return '';
  if (node.children.some(part => part.kind === 'element')) return node.children.map(part => serializeHtml(part, base)).join('');
  const value = xmlText(node);
  if (tagType === 'xhtml') return escapeHtml(value);
  const trimmed = value.trim();
  if (trimmed.startsWith('<![CDATA[') && trimmed.endsWith(']]>')) return trimmed.slice(9, -3);
  return value;
}

function audioLink(node: FeedXmlNode, base: string): string | undefined {
  for (const candidate of [...children(node, 'enclosure'), ...children(node, 'link')]) {
    if (localName(candidate) === 'link' && candidate.attrs.rel !== 'enclosure') continue;
    const url = resolve(candidate.attrs.url ?? candidate.attrs.href, elementBase(candidate, base));
    const type = candidate.attrs.type ?? '';
    if (url && (/^audio\//i.test(type) || !type && /\.(?:mp3|m4a|aac|ogg|opus|wav)(?:[?#]|$)/i.test(url))) return url;
  }
}

function identifyEntry(node: FeedXmlNode, base: string, atom: boolean, kind: DirectSourceKind) {
  const entryBase = elementBase(node, base);
  const audioUrl = audioLink(node, entryBase);
  const guid = child(node, 'guid');
  const fallback = atom ? text(child(node, 'id')) : guid?.attrs.isPermaLink !== 'false' ? text(guid) : '';
  const candidate = alternate(node, entryBase) ?? (/^https?:\/\//i.test(fallback) ? resolve(fallback, entryBase) : undefined) ?? audioUrl;
  const suppliedVideoId = text(child(node, 'videoid'));
  const videoId = kind === 'youtube' && /^[\w-]{11}$/.test(suppliedVideoId) ? suppliedVideoId : undefined;
  const url = videoId ? `https://www.youtube.com/watch?v=${videoId}` : candidate && canonicalIdentity(candidate);
  if (!url) return;
  return { node, entryBase, url, identity: videoId ? `youtube:${videoId}` : url, audioUrl, videoId };
}

type FeedEntry = NonNullable<ReturnType<typeof identifyEntry>>;

function readEntry({ node, entryBase, url, identity, audioUrl, videoId }: FeedEntry, atom: boolean, kind: DirectSourceKind): ParsedFeedItem {
  const media = child(node, 'group');
  const description = child(node, atom ? 'summary' : 'description');
  const encoded = child(node, 'encoded');
  const content = child(node, 'content');
  const field = (value: FeedXmlNode | undefined, atomField = atom) => {
    const base = value ? elementBase(value, entryBase) : entryBase;
    return { base, html: htmlField(value, base, atomField) };
  };
  const summary = description ? field(description) : { base: entryBase, html: escapeHtml(media ? text(child(media, 'description')) : '') };
  const encodedBody = field(encoded, false);
  const full = encodedBody.html || !atom ? encodedBody : field(content);
  const fullBody = htmlMarkdown(full.html, full.base);
  const descriptionBody = fullBody ? '' : htmlMarkdown(summary.html, summary.base);
  const wechatBody = kind === 'wechat-rss' && new URL(url).hostname === 'mp.weixin.qq.com'
    && /<(?:p|section|div|img)\b/i.test(summary.html) && !!descriptionBody;
  const author = child(node, 'author') ?? child(node, 'creator');
  const published = child(node, 'published') ?? child(node, 'pubdate') ?? child(node, 'updated') ?? child(node, 'date');
  const timestamp = Date.parse(text(published));
  const title = htmlText(field(child(node, 'title')).html).slice(0, 240) || new URL(url).hostname;
  return {
    url, identity, title,
    author: author ? text(child(author, 'name') ?? author).slice(0, 160) || undefined : undefined,
    publishedAt: Number.isFinite(timestamp) ? new Date(timestamp).toISOString() : undefined,
    summary: htmlText(summary.html).slice(0, 6_000),
    bodyMarkdown: fullBody || descriptionBody,
    hasFullBody: !!fullBody || wechatBody,
    audioUrl, videoId,
  };
}

function entryTimestamp(node: FeedXmlNode): number {
  const published = child(node, 'published') ?? child(node, 'pubdate') ?? child(node, 'updated') ?? child(node, 'date');
  const ts = Date.parse(text(published));
  return Number.isFinite(ts) ? ts : 0;
}

function prepareFeed(
  root: FeedXmlNode,
  xml: string,
  feedUrl: string,
  hintKind?: DirectSourceKind,
  options?: { maxItems?: number },
) {
  const atom = localName(root) === 'feed';
  const channel = atom ? root : localName(root) === 'rss' ? child(root, 'channel') : undefined;
  if (!channel) throw new DirectFetchError('parse', feedUrl, '订阅没有返回 RSS 2.0 或 Atom。');
  const base = atom ? elementBase(root, feedUrl) : elementBase(channel, elementBase(root, feedUrl));
  const detected = detectSourceKind(feedUrl, xml);
  const kind = hintKind && hintKind !== 'rss' ? hintKind : detected;
  const rawEntries = children(channel, atom ? 'entry' : 'item');
  const maxItems = options?.maxItems !== undefined && Number.isFinite(options.maxItems)
    ? Math.max(0, Math.floor(options.maxItems))
    : undefined;
  const entries = maxItems !== undefined && rawEntries.length > maxItems
    ? rawEntries
      .map((node, index) => ({ node, index, ts: entryTimestamp(node) }))
      .sort((a, b) => b.ts - a.ts || a.index - b.index)
      .map(entry => entry.node)
    : rawEntries;
  const seen = new Set<string>();
  const selected: FeedEntry[] = [];
  for (const entry of entries) {
    if (maxItems !== undefined && selected.length >= maxItems) break;
    const candidate = identifyEntry(entry, base, atom, kind);
    if (!candidate || seen.has(candidate.identity)) continue;
    seen.add(candidate.identity);
    selected.push(candidate);
  }
  if (rawEntries.length && maxItems !== 0 && !selected.length) throw new DirectFetchError('parse', feedUrl, '订阅条目没有可用的文章或节目链接。');
  return {
    atom, selected,
    feed: {
      title: htmlText(htmlField(child(channel, 'title'), base, atom)) || new URL(feedUrl).hostname,
      siteUrl: alternate(channel, base), kind, totalEntries: rawEntries.length,
    },
  };
}

export function parseDirectFeed(xml: string, feedUrl: string, hintKind?: DirectSourceKind, options?: { maxItems?: number }): ParsedFeed {
  const { feed, selected, atom } = prepareFeed(parseFeedXml(xml, feedUrl), xml, feedUrl, hintKind, options);
  return { ...feed, items: selected.map(entry => readEntry(entry, atom, feed.kind)) };
}

export async function parseDirectFeedAsync(xml: string, feedUrl: string, hintKind?: DirectSourceKind, options?: { maxItems?: number }): Promise<ParsedFeed> {
  const root = await parseFeedXmlAsync(xml, feedUrl);
  const { feed, selected, atom } = prepareFeed(root, xml, feedUrl, hintKind, options);
  const items: ParsedFeedItem[] = [];
  const batchSize = 8;
  for (let start = 0; start < selected.length; start += batchSize) {
    if (start > 0) await new Promise<void>(resolve => setTimeout(resolve, 0));
    for (const entry of selected.slice(start, start + batchSize)) items.push(readEntry(entry, atom, feed.kind));
  }
  return { ...feed, items };
}

export function parseOpml(xml: string): OpmlEntry[] {
  const root = parseFeedXml(xml);
  const body = child(root, 'body');
  if (localName(root) !== 'opml' || !body) throw new DirectFetchError('parse', '', '文件不是有效的 OPML 订阅清单。');
  const entries: OpmlEntry[] = [];
  function outlineBase(node: FeedXmlNode, base?: string): string | undefined {
    const value = node.attrs['xml:base'];
    if (!value) return base;
    if (base) return elementBase(node, base);
    try { return assertSafeUrl(value, true).href; } catch { return undefined; }
  }
  const base = outlineBase(body, outlineBase(root));
  const pending = children(body, 'outline').reverse().map(node => ({ node, base, category: undefined as string | undefined }));
  while (pending.length) {
    const { node, base: parentBase, category } = pending.pop()!;
    const base = outlineBase(node, parentBase);
    const title = node.attrs.title || node.attrs.text || '';
    const xmlUrl = node.attrs.xmlUrl;
    if (xmlUrl) {
      let url: string;
      try { url = normalizeFeedUrl(xmlUrl); }
      catch {
        const relative = base && resolve(xmlUrl, base);
        if (!relative) continue;
        url = normalizeFeedUrl(relative);
      }
      entries.push({ title: title || new URL(url).hostname, xmlUrl: url, htmlUrl: resolve(node.attrs.htmlUrl, base ?? url), category });
    } else {
      for (const nested of children(node, 'outline').reverse()) pending.push({ node: nested, base, category: title || category });
    }
  }
  return entries;
}

export function exportOpml(entries: OpmlEntry[], title = 'Tidepool'): string {
  const outlines: string[] = [];
  let category: string | undefined;
  for (const entry of entries) {
    const next = entry.category || undefined;
    if (next !== category) {
      if (category) outlines.push('    </outline>');
      if (next) outlines.push(`    <outline text="${escapeHtml(next)}" title="${escapeHtml(next)}">`);
      category = next;
    }
    const name = escapeHtml(entry.title);
    const site = entry.htmlUrl ? ` htmlUrl="${escapeHtml(entry.htmlUrl)}"` : '';
    outlines.push(`${category ? '      ' : '    '}<outline type="rss" text="${name}" title="${name}" xmlUrl="${escapeHtml(entry.xmlUrl)}"${site}/>`);
  }
  if (category) outlines.push('    </outline>');
  return ['<?xml version="1.0" encoding="UTF-8"?>', '<opml version="2.0">', `  <head><title>${escapeHtml(title)}</title></head>`, '  <body>', ...outlines, '  </body>', '</opml>', ''].join('\n');
}
