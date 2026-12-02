import { promises as fs } from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import type { FileStore } from '../core/model';
import { checkReadingPath, readingRoot } from '../core/model';

const marker = '.guanlan-archive.json';
const missing = (error: unknown) => (error as NodeJS.ErrnoException).code === 'ENOENT';
const keyOf = (name: string) => createHash('sha256').update(process.platform === 'win32' ? name.toLowerCase() : name).digest('hex');
export const contains = (parent: string, child: string) => { const relative = path.relative(parent, child); return !relative || (!relative.startsWith('..' + path.sep) && relative !== '..' && !path.isAbsolute(relative)); };

export async function inspect(target: string) {
  try { return await fs.lstat(target); } catch (error) { if (missing(error)) return null; throw error; }
}
export async function safeChain(target: string) {
  const base = path.parse(target).root;
  let current = base;
  for (const part of path.relative(base, target).split(path.sep).filter(Boolean)) {
    current = path.join(current, part);
    const entry = await inspect(current);
    if (!entry) break;
    if (entry.isSymbolicLink()) throw new Error('Archive path crosses a symbolic link or junction: ' + current);
    if (current !== target && !entry.isDirectory()) throw new Error('Archive parent is not a folder: ' + current);
  }
}
export function suggestedArchive(vault: string) { return path.join(path.dirname(vault), path.basename(vault)+' - Guanlan Corpus'); }

export async function writeAtomicFile(target:string, bytes:Uint8Array, exclusive:boolean) {
  const temp = target + '.' + randomUUID() + '.tmp';
  await fs.writeFile(temp, bytes, { flag:'wx', mode:0o600 });
  try { if (exclusive) await fs.link(temp,target); else await fs.rename(temp,target); }
  finally { await fs.unlink(temp).catch(error => { if (!missing(error)) throw error; }); }
}

/** A dedicated sibling archive. The owning vault and logical library stay fixed for this instance. */
export class DiskArchive implements FileStore {
  readonly identity: string;
  readonly root: string;
  readonly directory: string;
  private readonly owner: string;
  private readonly physicalLibrary: string;
  private readonly libraryName:string;
  private readonly libraryRecord:string;
  private readonly libraryMarker:string;
  constructor(vault: string, directory: string, logicalDirectory: string, private readonly guard = () => {}, relocatedRoot?: string) {
    if (!path.isAbsolute(directory) || !path.isAbsolute(vault)) throw new Error('Choose an absolute local archive folder.');
    this.directory = path.resolve(directory);
    const home = path.resolve(vault);
    if (contains(home, this.directory) || contains(this.directory, home) || this.directory === path.parse(this.directory).root)
      throw new Error('Choose a dedicated archive folder outside the vault.');
    if (path.basename(this.directory).startsWith('.') || this.directory.split(path.sep).some(part => /Rocker|摇杆/i.test(part))) throw new Error('Choose a dedicated corpus folder.');
    this.owner = keyOf(home);
    const name = readingRoot(logicalDirectory);
    this.identity = 'Guanlan-' + keyOf(this.directory).slice(0,20) + '/' + name;
    this.root = relocatedRoot ? readingRoot(relocatedRoot) : this.identity;
    this.physicalLibrary = path.join(this.directory, ...name.split('/'));
    this.libraryName=name;
    this.libraryRecord=path.join(this.directory,'.library-'+keyOf(name)+'.json');
    this.libraryMarker=path.join(this.physicalLibrary,'.guanlan-library.json');
  }
  private get markerPath() { return path.join(this.directory, marker); }
  private async checkOwner() {
    await safeChain(this.markerPath);
    let data: string;
    try { data = await fs.readFile(this.markerPath, 'utf8'); } catch (error) {
      if (missing(error)) throw new Error('Archive unavailable. Restore the original folder or reconnect its drive.');
      throw error;
    }
    if (data !== JSON.stringify({ schema: 1, vault: this.owner, location:keyOf(this.directory) })) throw new Error('This archive belongs to another vault or its identity has changed.');
  }
  async connect(allowNew: boolean) {
    await safeChain(this.directory);
    if (allowNew && !await inspect(this.markerPath)) {
      // An explicitly chosen empty directory can become an archive; never adopt unrelated files.
      await fs.mkdir(this.directory, { recursive:true });
      if ((await fs.readdir(this.directory)).length) throw new Error('Choose an empty folder or an existing Guanlan archive for this vault.');
      await writeAtomicFile(this.markerPath, Buffer.from(JSON.stringify({ schema:1, vault:this.owner, location:keyOf(this.directory) })), true);
    }
    await this.checkOwner();
    await safeChain(this.physicalLibrary);
    await safeChain(this.libraryRecord);
    if(allowNew&&!await inspect(this.libraryRecord)){
      for(const record of (await fs.readdir(this.directory)).filter(file=>/^\.library-[a-f0-9]{64}\.json$/.test(file))){
        const target=path.join(this.directory,record);await safeChain(target);
        const other=JSON.parse(await fs.readFile(target,'utf8')) as {name:string};
        const old=readingRoot(other.name).toLowerCase(), next=this.libraryName.toLowerCase();
        if(old===next||old.startsWith(next+'/')||next.startsWith(old+'/'))throw new Error('Reading libraries in one archive must have independent folders.');
      }
      await fs.mkdir(this.physicalLibrary,{recursive:true});
      if((await fs.readdir(this.physicalLibrary)).length)throw new Error('Choose an empty library folder.');
      const identity=Buffer.from(JSON.stringify({name:this.libraryName,id:randomUUID(),root:this.root===this.identity?undefined:this.root}));
      await writeAtomicFile(this.libraryMarker,identity,true);await writeAtomicFile(this.libraryRecord,identity,true);
    }
    await this.checkLibrary();
  }
  private async checkLibrary(){
    await Promise.all([safeChain(this.libraryRecord),safeChain(this.libraryMarker)]);
    const [expected,actual]=await Promise.all([fs.readFile(this.libraryRecord,'utf8'),fs.readFile(this.libraryMarker,'utf8')]);
    const record=JSON.parse(expected) as {name?:string;root?:string};
    if(expected!==actual||record.name!==this.libraryName||(record.root??this.identity)!==this.root)throw new Error('The original archive library has been moved or replaced.');
    if(await inspect(this.libraryRecord+'.initialized') && !await inspect(path.join(this.physicalLibrary,'_工作台','state.json')))throw new Error('The archive index is missing. Restore the original library.');
  }
  location(logical: string) {
    checkReadingPath(this.root, logical);
    const result = path.resolve(this.physicalLibrary, ...logical.slice(this.root.length + 1).split('/'));
    if (!contains(this.physicalLibrary, result) || result === this.physicalLibrary) throw new Error('Invalid archive file.');
    return result;
  }
  private async target(logical: string) {
    await this.checkOwner(); await this.checkLibrary();
    const target = this.location(logical);
    await safeChain(target);
    return target;
  }
  async readBinary(logical: string): Promise<Uint8Array | null> {
    const file = await this.target(logical);
    try { return await fs.readFile(file); } catch (error) { if (missing(error)) return null; throw error; }
  }
  async read(logical: string) {
    const file = await this.target(logical);
    try { return await fs.readFile(file, 'utf8'); } catch (error) { if (missing(error)) return null; throw error; }
  }
  private async save(logical:string, bytes:Uint8Array, expected?:string|null) {
    this.guard(); const target = await this.target(logical);
    await fs.mkdir(path.dirname(target),{recursive:true}); await safeChain(target); this.guard();
    if (expected === null) { await writeAtomicFile(target,bytes,true);await this.markIndex(logical); return; }
    const lock = target + '.guanlan-lock';
    const handle = await fs.open(lock,'wx',0o600);
    try {
      if (typeof expected === 'string' && await this.read(logical) !== expected) throw new Error('File changed. Your existing copy was preserved: ' + logical);
      this.guard();
      if(typeof expected==='string'){
        // Claim the actual directory entry. A racing editor can create its own replacement;
        // installation and rollback both refuse to overwrite that replacement.
        const displaced=target+'.'+randomUUID()+'.previous';
        await fs.rename(target,displaced);
        try{
          if(await fs.readFile(displaced,'utf8')!==expected)throw new Error('File changed. Your existing copy was preserved: '+logical);
          await writeAtomicFile(target,bytes,true);
        }catch(error){
          try{await fs.link(displaced,target);await fs.unlink(displaced);}
          catch{throw new Error('Concurrent edit preserved. Compare the current file with '+displaced);}
          throw error;
        }
        await fs.unlink(displaced);
      }else await writeAtomicFile(target,bytes,false);
      await this.markIndex(logical);
    } finally { await handle.close(); await fs.unlink(lock); }
  }
  private async markIndex(logical:string){
    if(logical!==this.root+'/_工作台/state.json')return;
    const marker=this.libraryRecord+'.initialized';
    if(!await inspect(marker))try{await writeAtomicFile(marker,Buffer.from('1'),true);}catch(error){if((error as NodeJS.ErrnoException).code!=='EEXIST')throw error;}
  }
  async write(logical:string, text:string, expected?:string|null) { await this.save(logical,Buffer.from(text),expected); }
  async writeBinary(logical:string, data:Uint8Array) { await this.save(logical,data,null); }
  async remove(logical:string) {
    this.guard(); if (!logical.startsWith(this.root + '/_工作台/待提交/')) throw new Error('Only an import recovery record can be removed.');
    const target = await this.target(logical); try { await fs.unlink(target); } catch (error) { if (!missing(error)) throw error; }
  }
}
