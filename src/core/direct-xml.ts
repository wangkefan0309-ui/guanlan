import { XMLParser, XMLValidator } from 'fast-xml-parser';
import { DirectFetchError, utf8ByteLength, type DirectFetchErrorCode } from './direct-fetch';

export type FeedXmlContent = FeedXmlNode | { kind: 'text' | 'cdata'; value: string };

export interface FeedXmlNode {
  kind: 'element';
  name: string;
  namespace?: string;
  attrs: Readonly<Record<string, string>>;
  children: FeedXmlContent[];
}

const maxBytes = 5_000_000;
const maxDepth = 128;
const workerThreshold = 1_000_000;
const noAttributes: Readonly<Record<string, string>> = Object.freeze({});
// The plugin build embeds the worker entry generated from this module as a local script.
declare const __TIDEPOOL_FEED_XML_WORKER__: string | undefined;
const parser = new XMLParser({
  preserveOrder: true,
  ignoreAttributes: false,
  removeNSPrefix: false,
  parseTagValue: false,
  parseAttributeValue: false,
  processEntities: false,
  trimValues: false,
  cdataPropName: '#cdata',
  ignoreDeclaration: true,
  ignorePiTags: true,
  maxNestedTags: maxDepth,
  jPath: false,
});

const entities = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

function decodeXml(value: string): string {
  if (!value.includes('&')) return value;
  return value.replace(/&(amp|lt|gt|quot|apos|#\d+|#x[\da-fA-F]+);/g, (reference, name: string) => {
    if (!name.startsWith('#')) return entities[name as keyof typeof entities];
    const point = name.startsWith('#x') ? Number.parseInt(name.slice(2), 16) : Number(name.slice(1));
    return point === 9 || point === 10 || point === 13
      || (point >= 0x20 && point <= 0xD7FF) || (point >= 0xE000 && point <= 0xFFFD)
      || (point >= 0x10000 && point <= 0x10FFFF)
      ? String.fromCodePoint(point) : reference;
  });
}

type OrderedNode = { ':@'?: Record<string, string>; '#text'?: string; '#cdata'?: { '#text': string }[] }
  & Record<string, unknown>;

function readChildren(nodes: OrderedNode[], depth: number, namespaces: ReadonlyMap<string, string>): FeedXmlContent[] {
  const children: FeedXmlContent[] = [];
  for (const node of nodes) {
    if (node['#text'] !== undefined) {
      children.push({ kind: 'text', value: decodeXml(node['#text']) });
    } else if (node['#cdata']) {
      children.push({ kind: 'cdata', value: node['#cdata'][0]?.['#text'] ?? '' });
    } else {
      const [name] = Object.keys(node);
      if (!name || !Array.isArray(node[name]) || depth >= maxDepth) throw new Error('Invalid XML tree');
      const rawAttrs = node[':@'];
      const attrs = rawAttrs ? Object.fromEntries(Object.entries(rawAttrs).map(([key, value]) => [key.slice(2), decodeXml(value)])) : noAttributes;
      const declarations = rawAttrs ? Object.entries(attrs).filter(([key]) => key === 'xmlns' || key.startsWith('xmlns:')) : [];
      let scope = namespaces;
      if (declarations.length) {
        const nestedScope = new Map(namespaces);
        for (const [key, value] of declarations) nestedScope.set(key.slice(6), value);
        scope = nestedScope;
      }
      const separator = name.indexOf(':');
      const prefix = separator < 0 ? '' : name.slice(0, separator);
      children.push({ kind: 'element', name, namespace: scope.get(prefix), attrs, children: readChildren(node[name] as OrderedNode[], depth + 1, scope) });
    }
  }
  return children;
}

export function parseFeedXml(xml: string, url = ''): FeedXmlNode {
  if (xml.length > maxBytes || (xml.length * 3 > maxBytes && /[^\x00-\x7f]/.test(xml) && utf8ByteLength(xml) > maxBytes)) {
    throw new DirectFetchError('too_large', url);
  }
  if (!xml.trim()) throw new DirectFetchError('empty', url);
  const openings = /<[!?]/g;
  let match: RegExpExecArray | null;
  while ((match = openings.exec(xml))) {
    const comment = xml.startsWith('<!--', match.index);
    const cdata = xml.startsWith('<![CDATA[', match.index);
    if (!comment && !cdata && match[0] !== '<?') throw new DirectFetchError('parse', url);
    const closing = comment ? '-->' : cdata ? ']]>' : '?>';
    const end = xml.indexOf(closing, match.index + (comment ? 4 : cdata ? 9 : 2));
    if (end < 0) throw new DirectFetchError('parse', url);
    openings.lastIndex = end + closing.length;
  }
  try {
    if (XMLValidator.validate(xml) === true) {
      const nodes = readChildren(parser.parse(xml) as OrderedNode[], 0, new Map());
      const root = nodes[0];
      if (nodes.length === 1 && root?.kind === 'element') return root;
    }
  } catch {
    // Upstream parser diagnostics may include document text.
  }
  throw new DirectFetchError('parse', url);
}

type WorkerReply = { root: FeedXmlNode } | { error: DirectFetchErrorCode };
type XmlWorkerScope = {
  onmessage: ((event: MessageEvent<string>) => void) | null;
  postMessage(reply: WorkerReply): void;
};

/** Entry called by the build's standalone browser worker. Only XML and the bounded tree cross the boundary. */
export function installFeedXmlWorker(scope: XmlWorkerScope): void {
  scope.onmessage = ({ data }) => {
    try { scope.postMessage({ root: parseFeedXml(data) }); }
    catch (error) { scope.postMessage({ error: error instanceof DirectFetchError ? error.code : 'parse' }); }
  };
}

let workerQueue: Promise<unknown> = Promise.resolve();

function parseInWorker(xml: string, url: string, source: string): Promise<FeedXmlNode> {
  const workerUrl = URL.createObjectURL(new Blob([source], { type: 'text/javascript' }));
  let worker: Worker;
  try { worker = new Worker(workerUrl); }
  catch {
    URL.revokeObjectURL(workerUrl);
    throw new DirectFetchError('parse', url, '无法启动大型订阅的后台解析。');
  }
  return new Promise((resolve, reject) => {
    const finish = () => {
      clearTimeout(timer);
      worker.terminate();
      URL.revokeObjectURL(workerUrl);
    };
    const fail = (code: DirectFetchErrorCode) => {
      finish();
      reject(new DirectFetchError(code, url));
    };
    const timer = setTimeout(() => fail('timeout'), 20_000);
    worker.onmessage = ({ data }: MessageEvent<WorkerReply>) => {
      if ('error' in data) fail(data.error);
      else { finish(); resolve(data.root); }
    };
    worker.onerror = event => { event.preventDefault(); fail('parse'); };
    worker.onmessageerror = () => fail('parse');
    try { worker.postMessage(xml); } catch { fail('parse'); }
  });
}

export async function parseFeedXmlAsync(xml: string, url: string): Promise<FeedXmlNode> {
  const bytes = utf8ByteLength(xml);
  if (bytes > maxBytes) throw new DirectFetchError('too_large', url);
  const source = typeof __TIDEPOOL_FEED_XML_WORKER__ === 'string' ? __TIDEPOOL_FEED_XML_WORKER__ : undefined;
  if (!source || typeof Worker !== 'function' || bytes < workerThreshold) return parseFeedXml(xml, url);
  const task = workerQueue.then(() => parseInWorker(xml, url, source));
  workerQueue = task.catch(() => {});
  return task;
}

export function xmlText(node?: FeedXmlNode): string {
  return node?.children.map(part => part.kind === 'element' ? xmlText(part) : part.value).join('') ?? '';
}
