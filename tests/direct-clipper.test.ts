import { Readability } from '@mozilla/readability';
import { expect, it, vi } from 'vitest';
import { clipHtmlToMaterial, clipUrl } from '../src/core/direct-clipper';
import type { DirectFetchResponse, HttpTransport } from '../src/core/direct-fetch';
import { articleMarkdown, parseDirectHtml, sanitizedArticle } from '../src/core/direct-html';

const url = 'https://publisher.org/news/story';
const capturedAt = '2026-12-04T12:00:00Z';

it('uses Readability to keep the article and turn its links and formatting into Markdown', () => {
  const paragraph = 'This article explains how the fictional expedition catalogued the coast, including surveying instruments and the dates of individual observations. ';
  const html = `<!doctype html><html><head><title>Field notes</title><meta property="og:site_name" content="Research Weekly">
    <meta property="article:published_time" content="2026-12-01T06:00:00Z"></head><body>
    <nav>Navigation should disappear</nav><div id="reader-content" class="article"><h1>Field notes</h1>
    <p>${paragraph.repeat(3)}<strong>Important detail</strong> and <a href="../index">the archive</a>.</p>
    </div><footer>Unrelated footer</footer></body></html>`;
  const clip = clipHtmlToMaterial(html, url, { capturedAt, topic: 'cognition' });
  expect(clip.degraded).toBe(false);
  expect(clip.material).toMatchObject({
    title: 'Field notes', source: 'Research Weekly', identity: url, topic: 'cognition',
    capturedAt, publishedAt: '2026-12-01T06:00:00.000Z', coverage: 'partial',
  });
  expect(clip.material.body).toContain('**Important detail**');
  expect(clip.material.body).toContain('[the archive](https://publisher.org/index)');
  expect(clip.material.body).not.toMatch(/Navigation should disappear|Unrelated footer/);
});

it('clips the WeChat content region, including lazy-loaded images', () => {
  const html = `<h1 id="activity-name">公众号标题</h1><span id="js_name">公开账号</span>
    <main><p>页面导航</p><div id="js_content"><p>微信文章正文。</p>
    <img data-src="https://images.example.org/photo.png" alt="配图"></div></main>`;
  const clip = clipHtmlToMaterial(html, 'https://mp.weixin.qq.com/s/article?utm_source=feed', { capturedAt });
  expect(clip).toMatchObject({ degraded: false, material: { title: '公众号标题', source: '公开账号', identity: 'https://mp.weixin.qq.com/s/article' } });
  expect(clip.material.body).toContain('微信文章正文。');
  expect(clip.material.body).toContain('![配图](<https://images.example.org/photo.png>)');
  expect(clip.material.body).not.toContain('页面导航');
});

it('returns metadata for a challenge or login-wall response', async () => {
  const challenge = clipHtmlToMaterial('<title>Just a moment...</title><form id="challenge-form">Verify</form>', url, { capturedAt });
  expect(challenge).toMatchObject({ degraded: true, material: { title: 'Just a moment...', body: '', coverage: 'metadata', url } });
  expect(challenge.reason).toContain('验证');
  const blocked = await clipUrl(url, async request => ({ url: request.url, status: 403, text: '', headers: {} }), { title: 'Saved title' });
  expect(blocked).toMatchObject({ degraded: true, material: { title: 'Saved title', body: '', coverage: 'metadata' } });
});

it('omits scripts, event attributes, and unsupported link schemes in both DOM and Markdown', () => {
  const html = `<div id="js_content"><p onclick="track()">Reading note <a href="javascript:void(0)">text link</a>.</p>
    <script>internalOnly()</script><iframe src="https://frame.example.org"></iframe>
    <img onload="track()" src="data:image/png,discard"><a href="https://publisher.org/normal">Normal link</a>
    <p>&lt;demo&gt; and [bracket text]</p></div>`;
  const { document, content } = parseDirectHtml(html);
  const article = sanitizedArticle(document, content, url);
  expect(article.querySelectorAll('script,iframe,img,[onclick],[onload]')).toHaveLength(0);
  expect(article.querySelector('a')?.hasAttribute('href')).toBe(false);
  const { material } = clipHtmlToMaterial(html, 'https://mp.weixin.qq.com/s/test');
  expect(material.body).toContain('[Normal link](https://publisher.org/normal)');
  expect(material.body).toContain('&lt;demo&gt;');
  expect(material.body).not.toMatch(/javascript:|internalOnly|onclick|onload|<demo>/);
});

it('clips only the resolved page and uses its address as the base for links', async () => {
  const finalUrl = 'https://publisher.org/features/final';
  const transport = vi.fn<HttpTransport>(async (request): Promise<DirectFetchResponse> => request.url === url
    ? { status: 302, url, text: '', headers: { location: finalUrl } }
    : { status: 200, url: finalUrl, text: '<title>Saved page</title><article><p>See <a href="notes">notes</a> for more.</p></article>', headers: { 'content-type': 'text/html' } });
  const clipped = await clipUrl(url, transport);
  expect(transport).toHaveBeenCalledTimes(2);
  expect(clipped.material.url).toBe(finalUrl);
  expect(clipped.material.body).toContain('[notes](https://publisher.org/features/notes)');
});

it('extracts title, metadata, and clean markdown from full <!doctype html> documents without <article> tags', () => {
  const fullDoc = [
    '<!doctype html>',
    '<html lang="en"><head><meta charset="utf-8">',
    '<title>Example Domain</title>',
    '<meta name="description" content="Concise standalone document.">',
    '</head><body><div><h1>Example Domain</h1>',
    '<p>This domain is for use in documentation examples without needing permission and should clip cleanly.</p>',
    '</div></body></html>',
  ].join('');
  const clipped = clipHtmlToMaterial(fullDoc, 'https://example.com/');
  expect(clipped.degraded).toBe(false);
  expect(clipped.material.title).toBe('Example Domain');
  expect(clipped.material.body).toContain('documentation examples without needing permission');
});

it('keeps inspection and reading trees free of active resource attributes', () => {
  const html = `<link rel="stylesheet" href="/style.css"><base href="https://elsewhere.org/">
    <article><img src="/photo.png" srcset="/other.png 2x" onload="eventHandler()" alt="Image">
    <video src="/video.mp4" poster="/poster.jpg"></video><svg><foreignObject><p>Foreign content</p></foreignObject></svg>
    <p hidden>Hidden text</p><a href="notes">Notes</a></article>`;
  const { document, content } = parseDirectHtml(html);
  const article = sanitizedArticle(document, content, url);
  for (const tree of [content, article]) {
    expect(tree.querySelectorAll('[src],[srcset],[onload],link,base,video,svg')).toHaveLength(0);
    expect(tree.textContent).not.toContain('Foreign content');
  }
  expect(article.textContent).not.toContain('Hidden text');
  expect(decodeURIComponent(article.querySelector('img')!.getAttribute('data-reader-image')!)).toBe('https://publisher.org/photo.png');
  expect(article.querySelector('a')?.getAttribute('href')).toBe('https://publisher.org/news/notes');
  expect(document.body.childNodes).toHaveLength(0);
});

const publicBody = `<article><h1>Field report</h1>
  <p>After reviewing the morning measurements, the team compared results from the northern and southern stretches of the coast. The field logs recorded a stable tide throughout the first sampling period.</p>
  <p>On the return visit the team found a change near the harbor. They traced it to a change in the channel and checked their records against a second set of instruments.</p></article>`;

it('preserves Markdown images without letting Readability promote image-like attributes', () => {
  const html = publicBody.replace('</article>', '<figure class="https://elsewhere.org/wrong.jpg"><img src="/photo.png" alt="Figure"></figure></article>');
  const { document, content } = parseDirectHtml(html);
  document.body.appendChild(sanitizedArticle(document, content, url));
  const readable = new Readability(document, {
    serializer: node => {
      const article = node as HTMLElement;
      expect(article.querySelectorAll('[src],[srcset]')).toHaveLength(0);
      return articleMarkdown(article);
    },
  }).parse();
  expect(readable?.content).toContain('![Figure](<https://publisher.org/photo.png>)');
});

it('exposes full-text evidence without changing the ordinary clip coverage', () => {
  const html = `<title>Field report</title><link rel="canonical" href="/news/story?utm_source=mail">${publicBody}`;
  expect(clipHtmlToMaterial(html, url)).toMatchObject({
    material: { coverage: 'partial' }, evidence: { finalUrl: url, quality: 'public-article' },
  });
});

it('matches a BBC RSS article to its canonical URL while preserving semantic query parameters', () => {
  const target = 'https://www.bbc.co.uk/news/articles/sample?at_campaign=rss&at_medium=RSS';
  const html = '<link rel="canonical" href="/news/articles/sample">' + publicBody;
  expect(clipHtmlToMaterial(html, target).evidence).toEqual({ finalUrl: target, quality: 'public-article' });
  expect(clipHtmlToMaterial(html, target + '&page=2').evidence.quality).toBe('incomplete');
});

it.each([
  ['different canonical article', `<link rel="canonical" href="/news/another">${publicBody}`],
  ['paywall metadata', `<script type="application/ld+json">{"isAccessibleForFree":false}</script>${publicBody}`],
  ['paywall markup', `${publicBody}<div class="soft-paywall">Subscribe</div>`],
  ['login gate', `<form><input type="password"></form>${publicBody}`],
  ['truncated body', publicBody.replace('</article>', '<p>Log in to continue reading</p></article>')],
  ['summary repeated as body', `<meta name="description" content="This is a summary">${publicBody.replace(/<p>[\s\S]*?<\/p>/g, '<p>This is a summary</p>')}`],
  ['browser challenge', `<title>Just a moment...</title><div id="challenge-form">Please verify</div>${publicBody}`],
])('keeps full-text evidence incomplete for %s', (_reason, html) => {
  expect(clipHtmlToMaterial(html, url).evidence).toEqual({ finalUrl: url, quality: 'incomplete' });
});
