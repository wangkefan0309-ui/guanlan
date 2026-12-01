import path from 'node:path';
import { promises as fs } from 'node:fs';
import { createHash } from 'node:crypto';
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
  for(let parent=target;parent!==path.parse(parent).root;parent=path.dirname(parent)) {
    if(await inspect(path.join(parent,'.guanlan-archive.json')))throw new Error('知识库与阅读语料库需要各自独立的目录');
  }
  const item = await inspect(target);
  if (item && !item.isDirectory()) throw new Error('知识库路径已被同名文件占用');
  return { location:relative || target, basePath:target, external:!relative };
}

export class WikiFolder {
  private readonly marker: string;
  private readonly identity: string;
  constructor(readonly target: WikiTarget, vault: string, private readonly writeGuard = () => {}) {
    this.marker=path.join(target.basePath,'.guanlan-wiki.json');
    const key=JSON.stringify([path.resolve(vault),target.basePath]);
    this.identity=JSON.stringify({schema:1,owner:createHash('sha256').update(process.platform==='win32'?key.toLowerCase():key).digest('hex')});
  }
  async connect(allowNew: boolean) {
    await safeChain(this.marker);
    if(allowNew&&!await inspect(this.marker)) {
      await fs.mkdir(this.target.basePath,{recursive:true});
      await safeChain(this.marker);
      try { await writeAtomicFile(this.marker,Buffer.from(this.identity),true); }
      catch (error) { if((error as NodeJS.ErrnoException).code!=='EEXIST')throw error; }
    }
    await this.checkOwner();
  }
  private async checkOwner() {
    await safeChain(this.marker);
    const marker=await inspect(this.marker);
    if(!marker?.isFile()||marker.size>300||await fs.readFile(this.marker,'utf8')!==this.identity)throw new Error('原知识库不可用，请恢复原目录，或为新任务选择独立目录');
  }
  location(file: string) {
    checkReadingPath('Wiki', 'Wiki/' + file);
    const target=path.resolve(this.target.basePath,...file.split('/'));
    if(!contains(this.target.basePath,target))throw new Error('知识库路径越界');
    return target;
  }
  async readBinary(file:string) {
    await this.checkOwner();
    const target=this.location(file);
    await safeChain(target);
    const entry=await inspect(target);
    if(!entry)return null;
    if(!entry.isFile() || entry.size>1_500_000)throw new Error('知识库产物不是可校验的普通文件');
    return new Uint8Array(await fs.readFile(target));
  }

  async writeBinary(file:string, bytes:Uint8Array) {
    this.writeGuard();
    await this.checkOwner();
    const target = this.location(file);
    let folder=this.target.basePath;
    for(const part of file.split('/').slice(0,-1)) {
      folder=path.join(folder,part);
      try { await fs.mkdir(folder); }
      catch(error) { if((error as NodeJS.ErrnoException).code!=='EEXIST')throw error; }
      await safeChain(folder);
    }
    await safeChain(target);
    await this.checkOwner();
    this.writeGuard();
    await writeAtomicFile(target,bytes,true);
  }
}
