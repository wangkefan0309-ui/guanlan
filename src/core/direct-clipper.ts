import { Readability } from '@mozilla/readability';
import { assertSafeUrl, DirectFetchError, safeFetch, utf8ByteLength, type HttpTransport } from './direct-fetch';
import { articleMarkdown, parseDirectHtml, sanitizedArticle } from './direct-html';
import { canonicalIdentity, materialSchema, type Material, type ReadingItem, type Topic } from './model';
import type { FullTextEvidence } from './phase35-contract';

export interface ClipOptions {
  title?: string;
  source?: string;
  topic?: Topic;
  allowLocalhost?: boolean;
  capturedAt?: string;
  failOnAuth?: boolean;
}

export interface ClipResult {
  material: Material;
  degraded: boolean;
  reason?: string;
  evidence: FullTextEvidence;
}

const wallTitle = /^(?:just a moment\b|attention required\b|access denied\b|verify (?:you are human|your identity)\b|sign in\b|log in\b|login\b|安全验证|访问受限|请完成验证|登录后)/i;
const CONSENT_ATTR_RE = /\b(?:cookie|consent|gdpr|cmp|onetrust|cookiebot|privacy-banner|cookie-banner|cookie-modal|cookie-notice|consent-banner|consent-modal|consent-dialog)\b/i;
const CONSENT_TEXT_RE = /(?:(?:we|this (?:website|site)) uses? cookies (?:on this (?:site|website)|(?:and similar technologies )?(?:to (?:improve|enhance|personalize|provide|analyze|remember|ensure|deliver)|for (?:analytics|marketing|advertising|essential|functional)))|(?:read|view|see|review) our (?:privacy (?:statement|policy|notice)|cookie (?:policy|notice))|accept (?:all )?cookies|reject (?:all )?cookies|manage (?:your )?(?:cookie|privacy) (?:preferences|settings)|consent to (?:our )?(?:use of )?cookies|cookie (?:policy|notice|preferences|settings|banner|consent)|by continuing to (?:browse|use) (?:this )?(?:site|website),?\s*you (?:agree|consent) to (?:our )?(?:use of )?cookies|privacy preferences|your privacy choices|necessary cookies|analytics cookies|marketing cookies|我们使用\s*cookie|同意使用\s*cookie|接受全部\s*cookie|拒绝全部\s*cookie|管理\s*cookie\s*偏好)/i;
const CONSENT_ACTION_RE = /^(?:accept all|reject all|decline all|manage (?:preferences|settings)|save preferences|cookie settings|privacy settings|allow all|deny all|接受全部|拒绝全部|管理偏好)$/i;
const JS_SHELL_PRIMARY_RE = /(?:(?:please |you (?:need|must) to )?(?:enable|turn on|allow) javascript(?: in your browser)?(?:\s+(?:to (?:view|use|run|load|access|continue|open|browse|render|see)(?:\s+(?:this|the)\s+(?:page|site|website|app|application|content))?|and (?:refresh|reload)|before continuing)|[.!?\s]*$)|javascript (?:is |appears to be )?disabled in your browser|javascript (?:is |must be )?required (?:to|for)\b|this (?:app|site|website|page|application) (?:requires?|needs?) javascript|doesn'?t work properly without javascript|(?:cannot|can't|unable to) (?:load|display|view) (?:this )?(?:page|site|content) without javascript|(?:to (?:view|use|run|access) this (?:page|site|app|application))[^.!?]{0,60}javascript|your browser (?:is )?(?:not supported|out of date)|请开启\s*javascript|请启用\s*javascript|需要启用\s*javascript|浏览器不支持)/i;
const JS_SHELL_SUPPORT_RE = /(?:^(?:page|content|site) (?:is )?(?:currently )?unavailable\.?$|try (?:refreshing|reloading) (?:this|the) page|please (?:refresh|reload) (?:this|the) page|(?:refresh|reload) (?:this|the) page (?:after|once|and|or)|check (?:our |the )?(?:status|help|support|troubleshooting) (?:page|guide|center)|(?:see|visit|read) (?:our |the )?(?:help|support|troubleshooting) (?:page|guide|center|docs?)|contact support if (?:the )?(?:problem|issue) persists|in your browser settings|请刷新页面或联系客服)/i;
const TECHNICAL_PROSE_CUE_RE = /\b(?:hydration|import maps?|reconciliation|benchmark|p95|p99|latency|millisecond|server-side|ssr|webpack|vite|bundler|content-security-policy|permissions[- ]policy|service worker|stack trace|memory leak|module graph|requestanimationframe|setinterval|settimeout)\b/i;
const restrictedContainer = /(?:^|[\s_-])(?:paywall|registration-?wall|subscription-?(?:wall|gate)|subscriber-?only|login-?(?:wall|gate)|preview-?only|article-?(?:preview|teaser)|(?:article|content)-?truncated)(?=$|[\s_-])/i;
const restrictedCopy = /(?:\b(?:subscribe|sign\s*in|log\s*in|register)\s+(?:now\s+)?(?:to\s+)?(?:continue reading|read (?:this|the|more)|unlock (?:this|the))\b|\b(?:read|unlock) the full (?:article|story|post)\b|\b(?:this|the) (?:article|story|post) is (?:only )?(?:for|available (?:only )?to) subscribers\b|\b(?:this is (?:a|an) (?:preview|excerpt)|(?:article|content) (?:has been |is )?truncated)\b|(?:付费|订阅|登录|注册)(?:后|即可)?(?:继续阅读|阅读全文|查看全文)|仅供试读|全文仅对.{0,12}(?:开放|可见)|(?:内容|正文)已截断)/i;

function articleText(markdown: string): string {
  return markdown.replace(/!\[[^\]]*\]\((?:<[^>]*>|[^)]*)\)/g, '')
    .replace(/\[([^\]]*)\]\((?:<[^>]*>|[^)]*)\)/g, '$1')
    .replace(/^\s{0,3}[#>]+[ \t]+/gm, '')
    .replace(/[`*_~]/g, '').replace(/\s+/g, ' ').trim();
}

export function extendsArticleSummary(body: string, previous: string, guide: string): boolean {
  const length = articleText(body).length;
  const baseline = Math.max(articleText(previous).length, articleText(guide).length);
  return length >= Math.max(160, baseline + 90, Math.ceil(baseline * 1.25));
}

export function fullTextArticleUrl(item: Pick<ReadingItem, 'kind' | 'purpose' | 'url' | 'identity'>, allowLocalhost?: boolean): string | undefined {
  if (item.kind !== 'article' || item.purpose !== 'reading' || !item.url || /^(?:youtube|bilibili):/i.test(item.identity)) return;
  try {
    const url = assertSafeUrl(item.url, allowLocalhost);
    if (/(?:^|\.)(?:youtube\.com|youtu\.be|youtube-nocookie\.com|bilibili\.com|b23\.tv|vimeo\.com)$/.test(url.hostname)
      || /\.(?:mp3|m4a|aac|flac|ogg|opus|wav|mp4|m4v|mov|webm|m3u8|pdf)$/i.test(url.pathname)) return;
    return url.href;
  } catch { return; }
}

export function fullTextArticleIdentity(value: string): string | undefined {
  if (!URL.canParse(value)) return;
  const url = new URL(value);
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return;
  // BBC Technology RSS marks attribution in these two query fields. Keep the stored feed URL and ID.
  if (/(?:^|\.)bbc\.(?:com|co\.uk)$/.test(url.hostname)) {
    url.searchParams.delete('at_campaign');
    url.searchParams.delete('at_medium');
  }
  return canonicalIdentity(url.href);
}

function sameArticleUrl(declaredUrl: string, finalUrl: URL): boolean {
  if (!URL.canParse(declaredUrl, finalUrl)) return false;
  const declared = new URL(declaredUrl, finalUrl);
  return fullTextArticleIdentity(declared.href) === fullTextArticleIdentity(finalUrl.href);
}

function hasArticleEvidence(body: string, summary: string | undefined): boolean {
  if (!extendsArticleSummary(body, '', summary ?? '') || restrictedCopy.test(articleText(body))) return false;
  const ending = body.trimEnd().split('\n').at(-1) ?? '';
  if (/^(?:[-*>]\s+)?(?:\[)?(?:read more|continue reading|阅读全文|阅读原文|查看全文)(?:\]|[.…。\s]*$)/i.test(ending)) return false;
  const paragraphs = new Set(body.split(/\n\s*\n/)
    .filter(block => !/^\s*(?:#|```|~~~)/.test(block)).map(articleText).filter(block => block.length >= 45));
  return paragraphs.size >= 2 || [...paragraphs].some(block => block.length >= 300 && (block.match(/[.!?。！？]/g)?.length ?? 0) >= 2);
}

function splitBoilerplateUnits(text: string): string[] {
  const cleaned = text
    .split(/\n+/)
    .map(p => p.replace(/!\[[^\]]*\]\([^)]*\)|\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/[#>*_`~|\-]+/g, ' ').replace(/\s+/g, ' ').trim())
    .filter(Boolean);
  const units: string[] = [];
  for (const para of cleaned) {
    const sentences = para.split(/(?<=[.!?。！？])\s+/).map(s => s.trim()).filter(Boolean);
    if (sentences.length > 1) {
      units.push(...sentences);
    } else {
      units.push(para);
    }
  }
  return units;
}

function stripConsentContainers(root: HTMLElement): void {
  for (const el of Array.from(root.querySelectorAll('[role="dialog"],[role="alertdialog"],[aria-modal="true"],div,section,aside,form'))) {
    const id = el.getAttribute('id') ?? '';
    const cls = el.getAttribute('class') ?? '';
    const role = el.getAttribute('role') ?? '';
    const isModal = role === 'dialog' || role === 'alertdialog' || el.getAttribute('aria-modal') === 'true';
    const isConsentAttr = CONSENT_ATTR_RE.test(id) || CONSENT_ATTR_RE.test(cls);
    if (isConsentAttr || (isModal && CONSENT_TEXT_RE.test(el.textContent ?? ''))) {
      el.remove();
    }
  }
}

export function isConsentBoilerplateOnly(text: string): boolean {
  const units = splitBoilerplateUnits(text);
  if (units.length === 0) return false;
  let totalChars = 0;
  let consentChars = 0;
  let nonConsentChars = 0;
  let hasStrongConsent = false;
  for (const unit of units) {
    totalChars += unit.length;
    if (CONSENT_TEXT_RE.test(unit)) {
      hasStrongConsent = true;
      consentChars += unit.length;
    } else if (CONSENT_ACTION_RE.test(unit)) {
      consentChars += unit.length;
    } else {
      nonConsentChars += unit.length;
    }
  }
  if (!hasStrongConsent || consentChars === 0) return false;
  return nonConsentChars < 40 || (totalChars > 0 && nonConsentChars / totalChars < 0.3 && nonConsentChars < 80);
}

export function isJsOrBrowserShellOnly(text: string): boolean {
  const units = splitBoilerplateUnits(text);
  if (units.length === 0) return false;
  let totalChars = 0;
  let shellChars = 0;
  let nonShellChars = 0;
  let hasPrimaryJsCue = false;
  for (const unit of units) {
    totalChars += unit.length;
    if (JS_SHELL_PRIMARY_RE.test(unit)) {
      hasPrimaryJsCue = true;
      shellChars += unit.length;
    } else if (JS_SHELL_SUPPORT_RE.test(unit)) {
      shellChars += unit.length;
    } else if (TECHNICAL_PROSE_CUE_RE.test(unit)) {
      nonShellChars += unit.length;
    } else {
      nonShellChars += unit.length;
    }
  }
  if (!hasPrimaryJsCue || shellChars === 0) return false;
  return nonShellChars < 40 || (totalChars > 0 && nonShellChars / totalChars < 0.3 && nonShellChars < 80);
}

function metadata(contents: ParentNode, key: string): string {
  return contents.querySelector(`meta[property="${key}"],meta[name="${key}"]`)?.getAttribute('content')?.trim() ?? '';
}

function cleanAuthor(raw: string | null | undefined): string | undefined {
  const value = (raw ?? '').replace(/\s+/g, ' ').trim();
  if (!value || value.length > 200 || /^https?:\/\//i.test(value)) return undefined;
  return value;
}

function makeClip(url: URL, options: ClipOptions, values: { title?: string; author?: string; source?: string; date?: string; body?: string; summary?: string; reason?: string; gap?: string; publicArticle?: boolean }): ClipResult {
  const body = values.body ?? '';
  if (body.length > 1_500_000) throw new DirectFetchError('too_large', url.href);
  const reason = body ? undefined : values.reason ?? '页面没有可提取的正文。';
  const date = Date.parse(values.date ?? '');
  const guide = (values.summary ?? '').replace(/\s+/g, ' ').trim().slice(0, 240);
  const source = (options.source?.trim() || values.source?.trim() || url.hostname).slice(0, 160);
  const author = cleanAuthor(values.author);
  return {
    degraded: !body, ...(reason ? { reason } : {}),
    evidence: { finalUrl: url.href, quality: body && values.publicArticle ? 'public-article' : 'incomplete' },
    material: materialSchema.parse({
      title: (options.title?.trim() || values.title?.trim() || url.hostname).slice(0, 240),
      ...(author ? { author } : {}),
      source,
      url: url.href, identity: canonicalIdentity(url.href), topic: options.topic ?? 'headlines', kind: 'article',
      capturedAt: options.capturedAt ?? new Date().toISOString(),
      publishedAt: Number.isFinite(date) ? new Date(date).toISOString() : undefined,
      body, coverage: body ? 'partial' : 'metadata', gaps: reason || values.gap ? [reason ?? values.gap!] : [],
      guide: body ? guide : '', guideKind: body && guide ? 'excerpt' : 'none',
    }),
  };
}

export function clipHtmlToMaterial(html: string, rawUrl: string, options: ClipOptions = {}): ClipResult {
  const url = assertSafeUrl(rawUrl, options.allowLocalhost);
  if (html.length > 5_000_000 || utf8ByteLength(html) > 5_000_000) throw new DirectFetchError('too_large', url.href);
  const { document, content, structuredRestricted } = parseDirectHtml(html);
  const wechat = url.hostname === 'mp.weixin.qq.com';
  const title = (wechat ? content.querySelector('#activity-name')?.textContent?.trim() : '') ||
    metadata(content, 'og:title') || content.querySelector('title')?.textContent?.trim() || '';
  const source = (wechat ? content.querySelector('#js_name')?.textContent?.trim() : '') || metadata(content, 'og:site_name');
  const metaAuthor = metadata(content, 'author') || metadata(content, 'article:author');
  const date = metadata(content, 'article:published_time') || content.querySelector('time[datetime]')?.getAttribute('datetime') || undefined;
  const values = { title, author: metaAuthor || undefined, source, date, summary: metadata(content, 'description') || metadata(content, 'og:description') };
  const explicitArticle = wechat ? content.querySelector('#js_content') : content.querySelector('article,[itemprop="articleBody"]');
  const primary = explicitArticle ?? (wechat ? null : content.querySelector('main,[role="main"]'));
  const preview = primary && sanitizedArticle(document, primary, url.href);
  const challenge = content.querySelector('#challenge-form,#cf-challenge-running,#verify_content,#captcha,input[type="password"]');
  if (wallTitle.test(title) || challenge && !preview?.textContent?.trim()) {
    return makeClip(url, options, { ...values, reason: '页面要求登录或验证，仅保存页面信息。' });
  }
  const declaredUrls = Array.from(content.querySelectorAll('meta[data-reader-canonical]')).map(node => node.getAttribute('data-reader-canonical')!);
  if (!declaredUrls.length && metadata(content, 'og:url')) declaredUrls.push(metadata(content, 'og:url'));
  const restricted = structuredRestricted || Boolean(challenge)
    || Boolean(content.querySelector('mp-pay-preview-filter,.js_pay_preview_filter,meta[itemprop="isAccessibleForFree"][content="false"]'))
    || Array.from(content.querySelectorAll('[class],[id]')).some(node => restrictedContainer.test(`${node.getAttribute('id') ?? ''} ${node.getAttribute('class') ?? ''}`))
    || restrictedCopy.test((primary?.textContent ?? '').replace(/\s+/g, ' '));
  const eligible = !restricted && declaredUrls.every(declared => sameArticleUrl(declared, url));
  if (wechat) {
    const body = preview ? articleMarkdown(preview) : '';
    const paywall = primary?.querySelector('mp-pay-preview-filter,.js_pay_preview_filter');
    return makeClip(url, options, { ...values, body, publicArticle: eligible && hasArticleEvidence(body, values.summary), gap: paywall ? '仅取得公众号页面的公开预览。' : undefined });
  }

  document.title = title;
  const sanitizedBody = sanitizedArticle(document, content.querySelector('body') ?? content, url.href);
  document.body.appendChild(sanitizedBody.cloneNode(true));
  let readable: ReturnType<Readability<string>['parse']> = null;
  try {
    readable = new Readability(document, {
      disableJSONLD: true, maxElemsToParse: 40_000,
      serializer: node => articleMarkdown(node as HTMLElement),
    }).parse();
  } catch {
    // Keep an explicitly marked main article available when the host DOM lacks a Readability feature.
  }
  const fallbackNode = sanitizedBody.cloneNode(true) as HTMLElement;
  for (const chrome of Array.from(fallbackNode.querySelectorAll('nav,header,footer,aside,[role="navigation"],[role="banner"],[role="contentinfo"]'))) {
    chrome.remove();
  }
  stripConsentContainers(fallbackNode);
  const fallbackText = (fallbackNode.textContent ?? '').replace(/\s+/g, ' ').trim();
  let linkTextLen = 0;
  for (const anchor of Array.from(fallbackNode.querySelectorAll('a'))) {
    linkTextLen += (anchor.textContent ?? '').replace(/\s+/g, ' ').trim().length;
  }
  const nonLinkLen = Math.max(0, fallbackText.length - linkTextLen);
  const isNonArticleShell = (value: string) => isConsentBoilerplateOnly(value) || isJsOrBrowserShellOnly(value);
  const fallbackBody = fallbackText.length >= 40 && nonLinkLen >= 40 && !isNonArticleShell(fallbackText)
    ? articleMarkdown(fallbackNode)
    : '';
  const candidateBody = readable?.content || (preview ? articleMarkdown(preview) : '') || fallbackBody;
  const body = candidateBody && !isNonArticleShell(candidateBody) ? candidateBody : '';
  const articleStructure = Boolean(explicitArticle || primary?.querySelector('h1') || (readable && (date || metadata(content, 'og:type').toLowerCase() === 'article')));
  return makeClip(url, options, {
    ...values, body,
    publicArticle: eligible && articleStructure && hasArticleEvidence(body, values.summary),
    title: title || readable?.title || primary?.querySelector('h1')?.textContent || undefined,
    author: values.author || readable?.byline || undefined,
    source: source || readable?.siteName || undefined,
    summary: readable?.excerpt || values.summary || undefined,
  });
}

export async function clipUrl(rawUrl: string, transport: HttpTransport, options: ClipOptions = {}): Promise<ClipResult> {
  const url = assertSafeUrl(rawUrl, options.allowLocalhost);
  try {
    const response = await safeFetch(url.href, transport, {
      allowLocalhost: options.allowLocalhost,
      headers: { Accept: 'text/html,application/xhtml+xml' },
    });
    const type = response.headers['content-type']?.split(';')[0]?.trim();
    if (type && !['text/html', 'application/xhtml+xml', 'text/plain'].includes(type.toLowerCase())) {
      throw new DirectFetchError('parse', response.url, '链接未返回 HTML 网页。');
    }
    return clipHtmlToMaterial(response.text, response.url, options);
  } catch (error) {
    if (error instanceof DirectFetchError && (error.code === 'empty' || (error.code === 'auth' && !options.failOnAuth))) {
      return makeClip(url, options, { reason: error.userMessage });
    }
    throw error;
  }
}
