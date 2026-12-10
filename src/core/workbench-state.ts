import type { ZodType } from 'zod';
import { checkReadingPath, readingRoot, type FileStore } from './model';

/** Small plugin-owned JSON state, updated against the exact bytes read. */
export class WorkbenchState<State> {
  private readonly path: string;

  constructor(
    private readonly files: FileStore,
    root: string,
    feature: 'discovery-v2' | 'github-v2' | 'distill-v2',
    private readonly schema: ZodType<State>,
    private readonly empty: () => State,
  ) {
    const directory = readingRoot(root);
    this.path = directory + '/_工作台/' + feature + '/state.json';
    checkReadingPath(directory, this.path);
  }

  private async readRaw(): Promise<string | null> {
    try {
      return await this.files.read(this.path);
    } catch {
      throw new Error('无法读取工作台状态，请检查存储后重试。');
    }
  }

  private decode(raw: string | null): State {
    if (raw === null) return this.empty();
    try {
      return this.schema.parse(JSON.parse(raw));
    } catch {
      throw new Error('工作台状态格式无效，已保留原文件。');
    }
  }

  async read(): Promise<State> {
    return this.decode(await this.readRaw());
  }

  async update<Result>(mutate: (state: State) => Result): Promise<Result> {
    let raw = await this.readRaw();
    for (let attempt = 0; attempt < 4; attempt++) {
      const state = this.decode(raw);
      const previous = JSON.stringify(state);
      const result = mutate(state);
      const next = JSON.stringify(state);
      if (next === previous) return result;
      if (!this.schema.safeParse(state).success) throw new Error('工作台状态校验失败。');
      try {
        await this.files.write(this.path, next, raw);
        return result;
      } catch {
        const current = await this.readRaw();
        if (current === next) return result;
        if (current === raw) throw new Error('工作台状态保存失败，可重试本次保存。');
        raw = current;
      }
    }
    throw new Error('工作台状态已被其他会话修改，请重试保存。');
  }
}
