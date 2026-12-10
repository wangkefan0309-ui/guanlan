import path from 'node:path';
import { promises as fs } from 'node:fs';
import { z } from 'zod';
import { checkReadingPath, hash, stateSchema } from '../core/model';
import { knowledgeExtraction } from '../core/knowledge';
import { bodyFromReadingNote } from '../core/library';
import { assembleItem, checkBodyPath, poolIndexSchema } from '../core/pool-storage';
import { DiskArchive, contains, safeChain } from './disk-archive';

const digest=z.string().regex(/^[a-f0-9]{64}$/);
const references=z.object({id:digest,version:digest,originalPath:z.string(),originalHash:digest,textPath:z.string(),textHash:digest.optional(),taskPath:z.string(),taskHash:digest.optional()});

/** Copy the explicitly selected corpus, retaining its original logical keys. No source writes. */
export async function copyVaultCorpus(vault:string, root:string, archive:DiskArchive, allowNew:boolean) {
  if (archive.root!==root) throw new Error('迁移目标未绑定原阅读库');
  const index = root+'/_工作台/state.json', source=path.resolve(vault,...root.split('/'));
  if(!contains(vault,source)||source===path.resolve(vault))throw new Error('阅读库迁移路径越界');
  await safeChain(source);
  const entries = new Map<string,{from:string;hash?:string}>();
  const read = async (logical:string) => {
    checkReadingPath(root,logical);
    const file=path.resolve(source,...logical.slice(root.length+1).split('/'));
    await safeChain(file);
    return fs.readFile(file);
  };
  const walk = async (folder:string, logical:string) => {
    for (const entry of await fs.readdir(folder,{withFileTypes:true})) {
      const name=logical+'/'+entry.name, physical=path.join(folder,entry.name);
      checkReadingPath(root,name);
      await safeChain(physical);
      if (entry.isDirectory()) await walk(physical,name);
      else if (entry.isFile()) entries.set(name,{from:name});
      else throw new Error('阅读库包含无法复制的文件 '+name);
    }
  };
  const initial = await read(index);
  await walk(source,root);
  const raw = JSON.parse(initial.toString('utf8'));
  const state = raw?.schema === 2 ? poolIndexSchema.parse(raw) : stateSchema.parse(raw);
  const materials=[...state.items,...state.trash.map(entry=>entry.item)];
  const expected=(logical:string,sha?:string)=>{
    checkReadingPath(root,logical);
    const entry=entries.get(logical);
    if(!entry)throw new Error('阅读库缺少已登记文件 '+logical);
    if(sha && entry.hash && entry.hash!==sha)throw new Error('阅读库同一路径有不同哈希 '+logical);
    if(sha)entry.hash=sha;
  };
  for(const item of materials){
    expected(item.path);
    if(item.originalPath)expected(item.originalPath,item.originalHash);
    if('bodyPath' in item && item.bodyPath !== undefined){
      checkBodyPath(root,item.bodyPath);
      expected(item.bodyPath, item.bodyHash);
    }
  }
  const replacements=new Map<string,Buffer>(), preserved=new Map<string,Buffer>();
  const sourceHashes=new Map<string,string>();
  for(const {from} of entries.values()){
    if(!/\/_工作台\/知识接续\/[a-f0-9]{64}-[a-f0-9]{64}\.json$/.test(from))continue;
    const receipt=references.parse(JSON.parse((await read(from)).toString('utf8')));
    expected(receipt.originalPath,receipt.originalHash);expected(receipt.taskPath,receipt.taskHash);
    if(!receipt.textHash){expected(receipt.textPath);continue;}
    expected(receipt.textPath,receipt.textHash);
    const snapshot=await read(receipt.textPath), actual=await hash(snapshot);
    sourceHashes.set(receipt.textPath,actual);
    if(actual===receipt.textHash)continue;
    const item=materials.find(item=>item.id===receipt.id&&item.version===receipt.version);
    let restored: Buffer | undefined;
    if (item && 'body' in item) restored = Buffer.from(knowledgeExtraction(item));
    else if (item) {
      const shard = item.bodyPath && entries.has(item.bodyPath) ? item.bodyPath : undefined;
      const from = shard ?? item.path;
      const contents = await read(from);
      expected(from, await hash(contents));
      const body = shard ? contents.toString('utf8') : bodyFromReadingNote(item, contents.toString('utf8'));
      restored = Buffer.from(knowledgeExtraction(assembleItem(item, body)));
    }
    if(!restored||await hash(restored)!==receipt.textHash)throw new Error('接续提取稿无法从同版本重建 '+receipt.textPath);
    replacements.set(receipt.textPath,restored);
    preserved.set(`${root}/迁移保留/${actual}-${path.basename(receipt.textPath)}`,snapshot);
  }
  const ensure = async (logical:string, bytes:Uint8Array) => {
    const expected=await hash(bytes), previous=await archive.readBinary(logical);
    if(previous===null) await archive.writeBinary(logical,bytes);
    const confirmed=await archive.readBinary(logical);
    if(!confirmed||await hash(confirmed)!==expected)throw new Error('迁移目标有不同内容或写入未核验 '+logical);
  };
  await archive.connect(allowNew);
  for(const [logical,bytes] of preserved)await ensure(logical,bytes);
  for(const {from,hash:wanted} of entries.values()){
    if(from===index)continue;
    const bytes=replacements.get(from)??await read(from);
    const current=await hash(bytes);
    if(!replacements.has(from))sourceHashes.set(from,current);
    if(wanted&&current!==wanted)throw new Error('阅读库原件或接续文件哈希不符 '+from);
    await ensure(from,bytes);
  }
  const files=entries.size;
  entries.clear();
  await walk(source,root);
  if(entries.size!==files||[...entries.keys()].some(file=>file!==index&&!sourceHashes.has(file)))throw new Error('迁移期间原阅读库增减了文件，请重新核对');
  for(const [file,sha] of sourceHashes)if(await hash(await read(file))!==sha)throw new Error('迁移期间原阅读库有文件修改 '+file);
  if(!initial.equals(await read(index)))throw new Error('迁移期间原阅读库索引有更新，请重新核对');
  await ensure(index,initial);
  return { files:files+preserved.size, versions:materials.length, recovered:replacements.size };
}
