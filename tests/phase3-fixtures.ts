import type { FileStore } from '../src/core/model';
import type { LlmConfig } from '../src/core/reader-chat';
import type { DirectFetchResponse } from '../src/core/direct-fetch';

export class CasFiles implements FileStore {
  readonly files = new Map<string, string>();
  readonly writes: Array<{ path: string; contents: string; expected: string | null }> = [];
  beforeWrite?: (path: string, contents: string) => void | Promise<void>;

  async read(path: string): Promise<string | null> { return this.files.get(path) ?? null; }
  async write(path: string, contents: string, expected?: string | null): Promise<void> {
    if (expected === undefined) throw new Error('Missing CAS precondition');
    await this.beforeWrite?.(path, contents);
    if ((this.files.get(path) ?? null) !== expected) throw new Error('CAS conflict');
    this.writes.push({ path, contents, expected });
    this.files.set(path, contents);
  }
  async readBinary(): Promise<Uint8Array | null> { throw new Error('Unexpected binary read'); }
  async writeBinary(): Promise<void> { throw new Error('Unexpected binary write'); }
}

export const modelConfig: LlmConfig = { endpointUrl: 'https://model.example.org/v1', model: 'test-model', apiKey: 'sk-test-private-value' };
export const completion = (text: string) => ({ status: 200, text: JSON.stringify({ choices: [{ message: { content: text } }] }) });
export const jsonCompletion = (value: unknown) => completion(JSON.stringify(value));

export function httpReply(url: string, payload: unknown, options: { status?: number; headers?: Record<string, string> } = {}): DirectFetchResponse {
  return { url, status: options.status ?? 200, headers: options.headers ?? {}, text: typeof payload === 'string' ? payload : JSON.stringify(payload) };
}
