export type DirectFetchErrorCode =
  | 'network' | 'timeout' | 'rate_limit' | 'auth' | 'not_found'
  | 'too_large' | 'unsafe_url' | 'parse' | 'empty' | 'storage';

const messages: Record<DirectFetchErrorCode, string> = {
  network: '请求失败，请稍后重试。',
  timeout: '请求超时，请稍后重试。',
  rate_limit: '来源限制了请求频率，请稍后重试。',
  auth: '来源要求登录或拒绝了访问。',
  not_found: '来源链接不存在或已失效。',
  too_large: '响应超过大小限制。',
  unsafe_url: '链接或重定向地址不符合安全要求。',
  parse: '来源内容格式无效。',
  empty: '来源未返回内容。',
  storage: '订阅正文无法保存，请检查阅读库后重试。',
};

const englishMessages: Record<DirectFetchErrorCode, string> = {
  network: 'Request failed, please retry later.',
  timeout: 'Request timed out, please retry later.',
  rate_limit: 'Rate limited by source, please retry later.',
  auth: 'Source requires login or denied access.',
  not_found: 'Feed URL not found or expired.',
  too_large: 'Response exceeded size limit.',
  unsafe_url: 'URL or redirect target blocked by security policy.',
  parse: 'Invalid feed format.',
  empty: 'Source returned no content.',
  storage: 'Could not save feed content; check your reading library and retry.',
};

export function formatDirectErrorMessage(
  code: string | undefined,
  rawMessage: string | undefined,
  lang: 'zh' | 'en',
): string {
  const key = code as DirectFetchErrorCode | undefined;
  if (lang === 'en') {
    return (key && englishMessages[key]) || 'Fetch failed, please retry later.';
  }
  return rawMessage || (key && messages[key]) || '拉取失败，请稍后重试。';
}

export class DirectFetchError extends Error {
  readonly url: string;
  readonly status?: number;
  readonly retryAfterSeconds?: number;

  constructor(readonly code: DirectFetchErrorCode, url: string, readonly userMessage = messages[code], details: { status?: number; retryAfterSeconds?: number } = {}) {
    super(userMessage);
    this.name = 'DirectFetchError';
    // Diagnostics can be persisted by callers. Keep credentials and query tokens out.
    this.url = URL.canParse(url) && /^https?:/i.test(url) ? new URL(url).origin + new URL(url).pathname : '';
    this.status = details.status;
    this.retryAfterSeconds = details.retryAfterSeconds;
  }
}

export interface DirectFetchRequest {
  url: string;
  method?: 'GET' | 'HEAD';
  headers?: Record<string, string>;
  timeoutMs?: number;
  maxBytes?: number;
  allowLocalhost?: boolean;
}

export interface DirectFetchResponse {
  status: number;
  url: string;
  headers: Record<string, string>;
  text: string;
  byteLength?: number;
}

/**
 * A transport performs one hop without implicit redirects or ambient credentials.
 * Hostname resolution and connection-time public IP enforcement belong to the
 * transport. This renderer-side API has no access to the connected address.
 */
export type HttpTransport = (req: DirectFetchRequest) => Promise<DirectFetchResponse>;

export interface SafeFetchOptions {
  maxBytes?: number;
  timeoutMs?: number;
  maxRedirects?: number;
  allowLocalhost?: boolean;
  headers?: Record<string, string>;
  /** Optional credential for the initial HTTPS request to GitHub's API. */
  githubToken?: string;
}

export const githubApiOrigin = 'https://api.github.com';
export const githubTokenPattern = /^[\x21-\x7e]{1,512}$/;

function loopback(url: URL) {
  return ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname.replace(/\.$/, ''));
}

function publicIpv4(host: string) {
  const parts = host.split('.').map(Number);
  if (parts.length !== 4 || parts.some(n => !Number.isInteger(n) || n < 0 || n > 255)) return false;
  const [a = 0, b = 0, c = 0] = parts;
  return a > 0 && a < 224 && a !== 10 && a !== 127
    && !(a === 100 && b >= 64 && b <= 127)
    && !(a === 169 && b === 254)
    && !(a === 172 && b >= 16 && b <= 31)
    && !(a === 192 && (b === 168 || b === 0 && (c === 0 || c === 2) || b === 88 && c === 99))
    && !(a === 198 && (b === 18 || b === 19 || b === 51 && c === 100))
    && !(a === 203 && b === 0 && c === 113);
}

/** Validate a resolved IPv4 or IPv6 literal address (without brackets) as publicly routable. */
export function isPublicIp(address: string): boolean {
  const ip = address.trim().toLowerCase().replace(/^\[|\]$/g, '').split('%')[0] ?? '';
  if (/^\d+\.\d+\.\d+\.\d+$/.test(ip)) return publicIpv4(ip);
  // IPv4-mapped IPv6 (e.g. ::ffff:127.0.0.1 or ::ffff:7f00:1)
  const mappedDotted = ip.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
  if (mappedDotted) return publicIpv4(mappedDotted[1]!);
  const mappedHex = ip.match(/^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
  if (mappedHex) {
    const hi = parseInt(mappedHex[1]!, 16);
    const lo = parseInt(mappedHex[2]!, 16);
    return publicIpv4(`${(hi >> 8) & 255}.${hi & 255}.${(lo >> 8) & 255}.${lo & 255}`);
  }
  // Global unicast IPv6 (2000::/3) excluding IANA non-globally-reachable special-purpose blocks
  // (2001:0::/23 IETF/Teredo/BMWG/ORCHIDv2, 2001:db8::/32 doc, 2002::/16 6to4, 3fff::/20 doc)
  if (!/^[23][0-9a-f]{3}:/.test(ip)) return false;
  if (/^(?:2001:(?:0?[0-9a-f]{0,2}|1[0-9a-f]{0,2}|db8):|2002:|3fff:)/.test(ip)) return false;
  return true;
}

export function isLoopbackIp(address: string): boolean {
  const ip = address.trim().toLowerCase().replace(/^\[|\]$/g, '').split('%')[0] ?? '';
  return ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1' || ip === '::ffff:7f00:1';
}

/**
 * RFC 2544 benchmark range (198.18.0.0/15) used by local desktop TUN Fake-IP proxies
 * (Clash / Mihomo / Surge / Sing-box) when resolving public hostnames.
 * Literal IP URLs in this range remain rejected by `assertSafeUrl`.
 */
export function isFakeIpTunAddress(address: string): boolean {
  const ip = address.trim().toLowerCase().replace(/^\[|\]$/g, '').split('%')[0] ?? '';
  const match = ip.match(/^(?:(?:::ffff:)?198\.(18|19)\.\d{1,3}\.\d{1,3})$/);
  if (!match) return false;
  const v4 = ip.replace(/^::ffff:/, '');
  const parts = v4.split('.').map(Number);
  return parts.length === 4 && parts.every(n => Number.isInteger(n) && n >= 0 && n <= 255);
}

function publicHost(host: string) {
  if (host.startsWith('[')) {
    return isPublicIp(host);
  }
  if (/^\d+\.\d+\.\d+\.\d+$/.test(host)) return publicIpv4(host);
  return host.includes('.') && !/(?:^|\.)(?:localhost|local|localdomain|internal|lan|home|intranet|corp|onion|test|invalid)$|\.home\.arpa$/.test(host);
}

export function assertSafeUrl(rawUrl: string, allowLocalhost = false): URL {
  let url: URL;
  try { url = new URL(rawUrl); }
  catch { throw new DirectFetchError('unsafe_url', rawUrl); }
  if (rawUrl.length > 4096 || url.href.length > 4096 || !['https:', 'http:'].includes(url.protocol)
    || url.username || url.password || !url.hostname
    || !(loopback(url) ? allowLocalhost : publicHost(url.hostname.replace(/\.$/, '')))) {
    throw new DirectFetchError('unsafe_url', rawUrl);
  }
  url.hash = '';
  return url;
}

const publicHeaders = new Set(['accept', 'accept-language', 'cache-control', 'pragma', 'user-agent']);
const conditionalHeaders = new Set(['if-none-match', 'if-modified-since']);
const redirectStatuses = new Set([301, 302, 303, 307, 308]);

function retryAfter(value: string | undefined): number | undefined {
  if (!value?.trim()) return undefined;
  const text = value.trim();
  const seconds = /^\d+$/.test(text) ? Number(text) : Math.ceil((Date.parse(text) - Date.now()) / 1000);
  return Number.isSafeInteger(seconds) ? Math.max(0, seconds) : undefined;
}

function rateLimitResetSeconds(value: string | undefined): number | undefined {
  if (!value?.trim() || !/^\d+$/.test(value.trim())) return undefined;
  const resetEpoch = Number(value.trim());
  if (!Number.isSafeInteger(resetEpoch) || resetEpoch <= 0) return undefined;
  return Math.max(0, Math.ceil(resetEpoch - Date.now() / 1000));
}

function statusError(status: number, url: URL, headers: Record<string, string>) {
  const isZeroQuota = headers['x-ratelimit-remaining']?.trim() === '0';
  const wait = retryAfter(headers['retry-after'])
    ?? (isZeroQuota ? rateLimitResetSeconds(headers['x-ratelimit-reset']) : undefined);
  let code: DirectFetchErrorCode = 'network';
  if (
    status === 429
    || (status === 503 && wait !== undefined)
    || (status === 403 && (isZeroQuota || wait !== undefined))
  ) {
    code = 'rate_limit';
  }
  else if (status === 401 || status === 403) code = 'auth';
  else if (status === 404 || status === 410) code = 'not_found';
  else if (status === 408 || status === 504) code = 'timeout';
  return new DirectFetchError(code, url.href, undefined, { status, retryAfterSeconds: wait });
}

/**
 * Compute exact UTF-8 byte length matching WHATWG `TextEncoder().encode(value).length`
 * without allocating a temporary Uint8Array (avoids Blink/Electron renderer crashes on multi-MB strings).
 */
export function utf8ByteLength(value: string): number {
  let bytes = 0;
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code <= 0x7f) {
      bytes += 1;
    } else if (code <= 0x7ff) {
      bytes += 2;
    } else if (code >= 0xd800 && code <= 0xdbff) {
      if (i + 1 < value.length) {
        const next = value.charCodeAt(i + 1);
        if (next >= 0xdc00 && next <= 0xdfff) {
          bytes += 4;
          i++;
          continue;
        }
      }
      bytes += 3;
    } else {
      bytes += 3;
    }
  }
  return bytes;
}

/**
 * Pure-JS WHATWG UTF-8 encoder matching `new TextEncoder().encode(value)`
 * without invoking Blink's TextEncoder (which can crash Electron renderers on multi-MB strings).
 */
export function utf8Encode(value: string): Uint8Array {
  const out = new Uint8Array(utf8ByteLength(value));
  let offset = 0;
  for (let i = 0; i < value.length; i++) {
    let code = value.charCodeAt(i);
    if (code <= 0x7f) {
      out[offset++] = code;
    } else if (code <= 0x7ff) {
      out[offset++] = 0xc0 | (code >> 6);
      out[offset++] = 0x80 | (code & 0x3f);
    } else if (code >= 0xd800 && code <= 0xdbff) {
      if (i + 1 < value.length) {
        const next = value.charCodeAt(i + 1);
        if (next >= 0xdc00 && next <= 0xdfff) {
          code = 0x10000 + ((code - 0xd800) << 10) + (next - 0xdc00);
          out[offset++] = 0xf0 | (code >> 18);
          out[offset++] = 0x80 | ((code >> 12) & 0x3f);
          out[offset++] = 0x80 | ((code >> 6) & 0x3f);
          out[offset++] = 0x80 | (code & 0x3f);
          i++;
          continue;
        }
      }
      // Unpaired high surrogate -> U+FFFD
      out[offset++] = 0xef;
      out[offset++] = 0xbf;
      out[offset++] = 0xbd;
    } else if (code >= 0xdc00 && code <= 0xdfff) {
      // Unpaired low surrogate -> U+FFFD
      out[offset++] = 0xef;
      out[offset++] = 0xbf;
      out[offset++] = 0xbd;
    } else {
      out[offset++] = 0xe0 | (code >> 12);
      out[offset++] = 0x80 | ((code >> 6) & 0x3f);
      out[offset++] = 0x80 | (code & 0x3f);
    }
  }
  return out;
}

export async function safeFetch(rawUrl: string, transport: HttpTransport, options: SafeFetchOptions = {}): Promise<DirectFetchResponse> {
  let url = assertSafeUrl(rawUrl, options.allowLocalhost);
  const initialOrigin = url.origin;
  const allowLoopback = options.allowLocalhost && loopback(url);
  const maxBytes = options.maxBytes ?? 5_000_000;
  const timeoutMs = options.timeoutMs ?? 20_000;
  const maxRedirects = options.maxRedirects ?? 5;
  const started = performance.now();
  const headers = Object.fromEntries(Object.entries(options.headers ?? {}).flatMap(([key, value]) => {
    const name = key.toLowerCase();
    return (publicHeaders.has(name) || conditionalHeaders.has(name)) && !/[\r\n\0]/.test(value)
      ? [[name, value]] : [];
  }));
  const githubToken = options.githubToken?.trim();
  if (initialOrigin === githubApiOrigin && githubToken && githubTokenPattern.test(githubToken)) {
    headers.authorization = 'Bearer ' + githubToken;
  }
  const visited = new Set([url.href]);

  for (let redirects = 0; ; redirects++) {
    const remaining = Math.ceil(timeoutMs - (performance.now() - started));
    if (remaining <= 0) throw new DirectFetchError('timeout', url.href);
    const requestHeaders = Object.fromEntries(Object.entries(headers).filter(([name]) => redirects === 0 || publicHeaders.has(name)));
    let timer: ReturnType<typeof setTimeout> | undefined;
    let response: DirectFetchResponse;
    try {
      const deadline = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new DirectFetchError('timeout', url.href)), remaining);
      });
      response = await Promise.race([
        deadline,
        transport({
          url: url.href,
          method: 'GET',
          headers: requestHeaders,
          timeoutMs: remaining,
          maxBytes,
          allowLocalhost: allowLoopback,
        }),
      ]);
    } catch (error) {
      if (error instanceof DirectFetchError) throw error;
      const timedOut = error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError');
      throw new DirectFetchError(timedOut ? 'timeout' : 'network', url.href);
    } finally {
      if (timer !== undefined) clearTimeout(timer);
    }
    const finalUrl = assertSafeUrl(response.url, allowLoopback);
    if (finalUrl.href !== url.href) throw new DirectFetchError('unsafe_url', finalUrl.href, '请求适配器必须逐跳交回重定向。');
    const normalized = Object.fromEntries(Object.entries(response.headers).map(([name, value]) => [name.toLowerCase(), value]));
    const status = response.status;
    if (redirectStatuses.has(status)) {
      const location = normalized.location;
      if (!location || redirects >= maxRedirects || !URL.canParse(location, url)) {
        throw new DirectFetchError('unsafe_url', url.href, '重定向缺少有效地址或次数过多。', { status });
      }
      const next = assertSafeUrl(new URL(location, url).href, allowLoopback);
      if (visited.has(next.href) || (loopback(next) && next.origin !== initialOrigin) || (url.protocol === 'https:' && next.protocol !== 'https:')) {
        throw new DirectFetchError('unsafe_url', next.href, undefined, { status });
      }
      visited.add(next.href);
      url = next;
      continue;
    }
    if (status === 304) return { status, url: url.href, headers: normalized, text: '', byteLength: 0 };
    if (status < 200 || status >= 300 || !Number.isInteger(status)) throw statusError(status, url, normalized);
    if (Number(normalized['content-length']) > maxBytes || (response.byteLength ?? 0) > maxBytes || response.text.length > maxBytes) {
      throw new DirectFetchError('too_large', url.href, undefined, { status });
    }
    const byteLength = utf8ByteLength(response.text);
    if (byteLength > maxBytes) throw new DirectFetchError('too_large', url.href, undefined, { status });
    if (!response.text.trim()) throw new DirectFetchError('empty', url.href, undefined, { status });
    return { status, url: url.href, headers: normalized, text: response.text, byteLength: Math.max(byteLength, response.byteLength ?? 0) };
  }
}
