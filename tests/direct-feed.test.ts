import { expect, it, vi } from 'vitest';
import { detectSourceKind, exportOpml, normalizeFeedUrl, parseDirectFeed, parseDirectFeedAsync, parseOpml } from '../src/core/direct-feed';
import { installFeedXmlWorker, parseFeedXml, parseFeedXmlAsync } from '../src/core/direct-xml';

it('parses RSS 2.0 CDATA, relative links, authors and publication dates, and deduplicates URLs', () => {
  const xml = `<?xml version="1.0"?>
    <rss version="2.0" xmlns:content="http://purl.org/rss/1.0/modules/content/" xmlns:dc="http://purl.org/dc/elements/1.1/">
      <channel><title>Features &amp; News</title><link>https://example.org/</link>
        <item><title>New release</title><link>/story?utm_source=feed</link>
          <dc:creator>Editorial team</dc:creator><pubDate>Fri, 04 Dec 2026 12:00:00 GMT</pubDate>
          <description><![CDATA[<p>Short summary</p>]]></description>
          <content:encoded><![CDATA[<p>The complete <strong>article</strong>.</p><script>internal metadata</script>]]></content:encoded>
        </item>
        <item><title>Duplicate</title><link>https://example.org/story#link</link></item>
        <item><title>Preview only</title><link>/preview</link><description>One paragraph.</description></item>
      </channel>
    </rss>`;
  const feed = parseDirectFeed(xml, 'https://example.org/feed.xml');
  expect(feed).toMatchObject({ title: 'Features & News', siteUrl: 'https://example.org/', kind: 'rss' });
  expect(feed.items).toHaveLength(2);
  expect(feed.items[0]).toMatchObject({
    url: 'https://example.org/story', identity: 'https://example.org/story', hasFullBody: true,
    summary: 'Short summary', bodyMarkdown: 'The complete **article**.', author: 'Editorial team', publishedAt: '2026-12-04T12:00:00.000Z',
  });
  expect(feed.items[1]).toMatchObject({ hasFullBody: false, bodyMarkdown: 'One paragraph.' });
});

it('resolves Atom entry bases and alternate links and converts XHTML content', () => {
  const xml = `<feed xmlns="http://www.w3.org/2005/Atom" xml:base="https://publisher.org/library/">
    <title>Research</title><link rel="self" href="/feed"/><link rel="alternate" href="../"/>
    <entry xml:base="letters/"><title type="html">A &lt;em&gt;letter&lt;/em&gt;</title>
      <id>tag:publisher.org,2026:a</id><link rel="alternate" href="article"/>
      <author><name>Editor</name></author><updated>2026-12-01T06:00:00Z</updated>
      <content type="xhtml"><div xmlns="http://www.w3.org/1999/xhtml"><p>Attached <a href="notes">notes</a>.</p></div></content>
    </entry>
  </feed>`;
  const feed = parseDirectFeed(xml, 'https://example.org/atom');
  expect(feed.siteUrl).toBe('https://publisher.org/');
  expect(feed.items[0]).toMatchObject({
    title: 'A letter', url: 'https://publisher.org/library/letters/article', author: 'Editor',
    bodyMarkdown: 'Attached [notes](https://publisher.org/library/letters/notes).', hasFullBody: true,
  });
});

it('keeps podcast enclosures available when an episode has no alternate web page', () => {
  const xml = `<rss version="2.0" xmlns:itunes="http://www.itunes.com/dtds/podcast-1.0.dtd">
    <channel><title>Weekly Podcast</title><item><title>Episode 1</title><guid isPermaLink="false">e1</guid>
    <itunes:author>Host</itunes:author><description>Episode notes</description>
    <enclosure url="https://media.example.org/episode.mp3" type="audio/mpeg"/></item></channel>
  </rss>`;
  const feed = parseDirectFeed(xml, 'https://example.org/feed');
  expect(feed.kind).toBe('podcast');
  expect(feed.items[0]).toMatchObject({
    author: 'Host', url: 'https://media.example.org/episode.mp3', audioUrl: 'https://media.example.org/episode.mp3',
    bodyMarkdown: 'Episode notes', hasFullBody: false,
  });
});

it('normalizes YouTube channels and Reddit communities and reads platform Atom metadata', () => {
  const channel = 'UCYO_jab_esuFRV4b17AJtAw';
  const youtube = normalizeFeedUrl(`https://www.youtube.com/channel/${channel}`);
  expect(youtube).toBe(`https://www.youtube.com/feeds/videos.xml?channel_id=${channel}`);
  expect(normalizeFeedUrl(channel)).toBe(youtube);
  expect(normalizeFeedUrl('r/askscience')).toBe('https://www.reddit.com/r/askscience/.rss');
  expect(normalizeFeedUrl('https://www.reddit.com/r/askscience/')).toBe('https://www.reddit.com/r/askscience/.rss');
  const xml = `<feed xmlns="http://www.w3.org/2005/Atom" xmlns:yt="http://www.youtube.com/xml/schemas/2015"
    xmlns:media="http://search.yahoo.com/mrss/">
    <title>Video channel</title><entry><title>New video</title><yt:videoId>a1b2c3d4e5f</yt:videoId>
      <media:group><media:description>Episode description</media:description></media:group>
    </entry></feed>`;
  expect(parseDirectFeed(xml, youtube)).toMatchObject({
    kind: 'youtube', items: [{ videoId: 'a1b2c3d4e5f', identity: 'youtube:a1b2c3d4e5f', url: 'https://www.youtube.com/watch?v=a1b2c3d4e5f', summary: 'Episode description' }],
  });
  const reddit = parseDirectFeed('<feed><title>Community</title><entry><title>Post</title><link href="/r/askscience/comments/abc/post"/><content type="html">&lt;p&gt;Discussion&lt;/p&gt;</content></entry></feed>', normalizeFeedUrl('r/askscience'));
  expect(reddit.kind).toBe('reddit');
  expect(reddit.items[0]).toMatchObject({ url: 'https://www.reddit.com/r/askscience/comments/abc/post', bodyMarkdown: 'Discussion' });
});

it('takes WeChat article bodies from the socket payload', () => {
  const xml = `<rss version="2.0" xmlns:content="http://purl.org/rss/1.0/modules/content/">
    <channel><title>Public account</title><item><title>Article</title><link>https://mp.weixin.qq.com/s/example</link>
    <description>Short description</description>
    <content:encoded>&lt;![CDATA[&lt;section&gt;&lt;p&gt;Complete feed body&lt;/p&gt;&lt;/section&gt;]]&gt;</content:encoded>
    </item></channel></rss>`;
  const socket = 'http://localhost:4000/feeds/MP_WXS_example.xml';
  expect(detectSourceKind(socket, xml)).toBe('wechat-rss');
  expect(parseDirectFeed(xml, socket).items[0]).toMatchObject({ hasFullBody: true, bodyMarkdown: 'Complete feed body' });
});

it('reports malformed XML and rejects DTDs while allowing a valid feed with no entries', () => {
  const url = 'https://example.org/feed';
  for (const xml of ['<rss>', '<html><body>Login</body></html>', '<!DOCTYPE rss><rss><channel/></rss>']) {
    expect(() => parseDirectFeed(xml, url)).toThrow(expect.objectContaining({ code: 'parse' }));
  }
  expect(parseDirectFeed('<rss><channel><title>New feed</title></channel></rss>', url).items).toEqual([]);
});

it('round-trips grouped OPML with XML escaping and skips unsupported subscription links', () => {
  const entries = [
    { title: 'World & Science', xmlUrl: 'https://example.org/rss?page=1&limit=2', htmlUrl: 'https://example.org/', category: 'Tech "News"' },
    { title: 'Podcast', xmlUrl: 'https://publisher.org/podcast.xml' },
    { title: 'More Science', xmlUrl: 'https://publisher.org/rss.xml', category: 'Tech "News"' },
  ];
  const xml = exportOpml(entries, 'My feeds & notes');
  expect(xml).toContain('<title>My feeds &amp; notes</title>');
  expect(parseOpml(xml)).toEqual(entries);
  const nested = '<opml version="2.0"><body><outline text="Top"><outline text="Child"><outline text="Valid" xmlUrl="https://example.org/rss" /><outline text="File" xmlUrl="file:///notes" /></outline></outline></body></opml>';
  expect(parseOpml(nested)).toEqual([{ title: 'Valid', xmlUrl: 'https://example.org/rss', category: 'Child' }]);
});

it('caps parsed entries by newest timestamp via maxItems and reports totalEntries for huge feeds', () => {
  const xml = `<rss version="2.0"><channel><title>Huge Podcast</title>
    <item><title>Oldest</title><link>https://example.org/1</link><pubDate>Mon, 01 Jan 2024 00:00:00 GMT</pubDate><description>First</description></item>
    <item><title>Newest</title><link>https://example.org/3</link><pubDate>Wed, 03 Jan 2024 00:00:00 GMT</pubDate><description>Third</description></item>
    <item><title>Middle</title><link>https://example.org/2</link><pubDate>Tue, 02 Jan 2024 00:00:00 GMT</pubDate><description>Second</description></item>
  </channel></rss>`;
  const feed = parseDirectFeed(xml, 'https://example.org/podcast.xml', 'podcast', { maxItems: 2 });
  expect(feed.totalEntries).toBe(3);
  expect(feed.items.map(i => i.title)).toEqual(['Newest', 'Middle']);
});

it('keeps ordered XML text, CDATA, qualified names and identifiers as strings', () => {
  const root = parseFeedXml(`<feed xmlns:x="http://www.w3.org/1999/xhtml" xml:base="https://example.org/">
    <id code="000007" flag="false" label="A &amp;lt; B">000007</id><title>One &amp;lt; <![CDATA[&lt;]]><x:b>&#x1F30A;</x:b> &#62;</title>
  </feed>`);
  expect(root.attrs).toMatchObject({ 'xml:base': 'https://example.org/', 'xmlns:x': 'http://www.w3.org/1999/xhtml' });
  const elements = root.children.filter(node => node.kind === 'element');
  expect(elements[0]).toMatchObject({ name: 'id', attrs: { code: '000007', flag: 'false', label: 'A &lt; B' }, children: [{ kind: 'text', value: '000007' }] });
  expect(elements[1]?.children).toEqual([
    { kind: 'text', value: 'One &lt; ' }, { kind: 'cdata', value: '&lt;' },
    expect.objectContaining({ name: 'x:b', namespace: 'http://www.w3.org/1999/xhtml', children: [{ kind: 'text', value: '🌊' }] }),
    { kind: 'text', value: ' >' },
  ]);
});

it('serializes prefixed XHTML and resolves per-node bases without interpreting XML text as HTML', () => {
  const feed = parseDirectFeed(`<a:feed xmlns:a="http://www.w3.org/2005/Atom" xmlns:x="http://www.w3.org/1999/xhtml" xml:base="https://example.org/news/">
    <a:title type="text">A &lt;b&gt; &amp;lt;title&amp;gt;</a:title><a:entry xml:base="stories/">
    <a:title>Story</a:title><a:link href="item"/><a:content type="xhtml" xml:base="assets/">
    <x:div><x:p>Caption &lt;em&gt; <x:a xml:base="../" href="notes?a=1&amp;b=2">Notes</x:a></x:p>
    <x:img src="cover.jpg" alt="cover"/></x:div></a:content></a:entry></a:feed>`, 'https://example.org/feed');
  expect(feed.title).toBe('A <b> &lt;title&gt;');
  expect(feed.items[0]?.bodyMarkdown).toContain('Caption &lt;em&gt; [Notes](https://example.org/news/stories/notes?a=1&b=2)');
  expect(feed.items[0]?.bodyMarkdown).toContain('![cover](<https://example.org/news/stories/assets/cover.jpg>)');
  expect(parseOpml(`<opml xml:base="https://example.org/streams/"><body><outline title="Topics" xml:base="tech/">
    <outline text="A &amp; B" xmlUrl="feed.xml?q=0001&amp;b=2" htmlUrl="site"/></outline></body></opml>`)).toEqual([
    { title: 'A & B', category: 'Topics', xmlUrl: 'https://example.org/streams/tech/feed.xml?q=0001&b=2', htmlUrl: 'https://example.org/streams/tech/site' },
  ]);
});

it('rejects declarations, excessive XML nesting, multiple roots and inputs over the UTF-8 limit', () => {
  const rss = '<rss><channel/></rss>';
  for (const xml of [
    `<!DOCTYPE rss>${rss}`, `<!ENTITY label "test">${rss}`, `${rss}<another/>`,
    `<rss>${'<layer>'.repeat(130)}${'</layer>'.repeat(130)}</rss>`,
  ]) expect(() => parseFeedXml(xml)).toThrow(expect.objectContaining({ code: 'parse' }));
  expect(() => parseFeedXml('<rss>' + '潮'.repeat(1_700_000) + '</rss>')).toThrow(expect.objectContaining({ code: 'too_large' }));
  expect(parseFeedXml('<rss><!-- <!DOCTYPE example> --><title><![CDATA[<!ENTITY text>]]></title></rss>').children[0])
    .toMatchObject({ children: [{ kind: 'cdata', value: '<!ENTITY text>' }] });
});

it('yields between asynchronous conversion batches and returns the same newest unique feed entries', async () => {
  const items = Array.from({ length: 15 }, (_, index) => `<item><title>Item ${index}</title><link>https://example.org/post/${index}</link>
    <pubDate>2026-12-${String(index + 1).padStart(2, '0')}T12:00:00Z</pubDate><description><![CDATA[<p>${index} &gt; older</p>]]></description></item>`);
  const xml = `<rss><channel><title>Feed</title>${items.join('')}${items.at(-1)}</channel></rss>`;
  const url = 'https://example.org/feed';
  let yielded = false;
  setTimeout(() => { yielded = true; }, 0);
  const parsed = await parseDirectFeedAsync(xml, url, undefined, { maxItems: 9 });
  expect(yielded).toBe(true);
  expect(parsed).toEqual(parseDirectFeed(xml, url, undefined, { maxItems: 9 }));
  expect(parsed.totalEntries).toBe(16);
  expect(parsed.items.map(item => item.title)).toEqual(Array.from({ length: 9 }, (_, index) => `Item ${14 - index}`));
  expect(parsed.items[0]).toMatchObject({ summary: '14 > older', bodyMarkdown: '14 &gt; older' });
});

it('serializes large XML worker jobs and restarts the queue after a parse error', async () => {
  let workers = 0;
  let active = 0;
  let peak = 0;
  class TestWorker {
    onmessage?: (event: { data: unknown }) => void;
    constructor() { workers++; peak = Math.max(peak, ++active); }
    postMessage(data: string) {
      const scope: Parameters<typeof installFeedXmlWorker>[0] = {
        onmessage: null, postMessage: response => this.onmessage?.({ data: response }),
      };
      installFeedXmlWorker(scope);
      queueMicrotask(() => scope.onmessage?.(new MessageEvent('message', { data })));
    }
    terminate() { active--; }
  }
  vi.stubGlobal('__TIDEPOOL_FEED_XML_WORKER__', 'local bundled worker');
  vi.stubGlobal('Worker', TestWorker);
  try {
    const valid = '<rss><channel/><long>' + 'a'.repeat(1_000_000) + '</long></rss>';
    const results = await Promise.allSettled([
      parseFeedXmlAsync('<!DOCTYPE rss>' + valid, 'https://example.org/rejected'),
      parseFeedXmlAsync(valid, 'https://example.org/large'),
    ]);
    expect(results[0]).toMatchObject({ status: 'rejected', reason: { code: 'parse' } });
    expect(results[1]).toMatchObject({ status: 'fulfilled', value: { name: 'rss' } });
    expect({ workers, active, peak }).toEqual({ workers: 2, active: 0, peak: 1 });

    // UTF-8 CJK XML over 1 MB (>1,000,000 bytes) with UTF-16 length < 500,000 must still use Worker.
    const cjkXml = '<rss><channel><item><title>' + '潮'.repeat(350_000) + '</title></item></channel></rss>';
    expect(cjkXml.length).toBeLessThan(1_000_000);
    const cjkRoot = await parseFeedXmlAsync(cjkXml, 'https://example.org/cjk-large');
    expect(cjkRoot.name).toBe('rss');
    expect(workers).toBe(3);
  } finally { vi.unstubAllGlobals(); }
});
