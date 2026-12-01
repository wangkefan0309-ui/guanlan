import path from 'node:path';
import { promises as fs } from 'node:fs';
import { checkReadingPath } from '../core/model';
import { storageRoot } from '../core/storage';
import type { WikiTarget } from '../core/portable-wiki';
import { contains, inspect, safeChain, writeAtomicFile } from './disk-archive';

export async function wikiTarget(vault: string, configDir: string, input: string, corpora: string[]): Promise<WikiTarget> {
  const raw = input.trim(), home = path.resolve(vault);
  if (!raw || /[\x00-\x1f]/.test(raw) || raw.split(/[\\/]/).some(part => part === '.' || part === '..' || /Rocker|摇杆/i.test(part))) throw new Error('请选择独立的知识库文件夹');
  const target = path.isAbsolute(raw) ? path.resolve(raw) : path.join(home, storageRoot(raw,configDir));
  if (contains(target,home) || target === path.parse(target).root) throw new Error('知识库需要独立文件夹，不能使用 Vault 或磁盘根目录');
  const relative = contains(home,target) ? storageRoot(path.relative(home,target).split(path.sep).join('/'),configDir) : '';
  if (!relative && target.split(path.sep).slice(1).some(part => !part || /^\.(?:obsidian|git)$/i.test(part) || /[<>:"|?*]/.test(part) || /[. ]$/.test(part))) throw new Error('知识库路径包含不允许的目录名称');
  if (corpora.some(root => contains(root,target) || contains(target,root))) throw new Error('知识库与阅读语料库需要各自独立的目录');
  await safeChain(target);
  const item = await inspect(target);
  if (item && !item.isDirectory()) throw new Error('知识库路径已被同名文件占用');
  return { location:relative || target, basePath:target, external:!relative };
}

export class WikiFolder {
  constructor(readonly target: WikiTarget) {}
  location(file: string) {
    checkReadingPath('Wiki', 'Wiki/' + file);
    const target=path.resolve(this.target.basePath,...file.split('/'));
    if(!contains(this.target.basePath,target))throw new Error('知识库路径越界');
    return target;
  }
  async readBinary(file:string) {
    const target=this.location(file);
    await safeChain(target);
    const entry=await inspect(target);
    if(!entry)return null;
    if(!entry.isFile() || entry.size>1_500_000)throw new Error('知识库产物不是可校验的普通文件');
    return new Uint8Array(await fs.readFile(target));
  }

  async writeBinary(file:string, bytes:Uint8Array) {
    const target = this.location(file);
    await safeChain(target);
    await fs.mkdir(path.dirname(target),{recursive:true});
    await safeChain(target);
    await writeAtomicFile(target,bytes,true);
  }
}
