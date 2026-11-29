import { z } from 'zod';
import { discoveryTopicIds } from './discovery-topics';

export const profileGroups=z.array(z.object({
  name:z.string().trim().min(1).max(45), limit:z.number().int().min(1).max(12), section:z.enum(discoveryTopicIds),
  terms:z.array(z.string().trim().min(1).max(48).regex(/^[\p{L}\p{N} @_-]+$/u)).min(1).max(6),
})).min(1).max(3).refine(groups=>groups.reduce((n,g)=>n+g.limit,0)<=12 && new Set(groups.map(g=>g.name.toLowerCase())).size===groups.length && groups.every(g=>g.terms.every(term=>!term.includes('@')||/^@[A-Za-z0-9_]{1,15}$/.test(term))), 'Invalid author, duplicate group or total quota above 12.');
export type XGroup=z.infer<typeof profileGroups>[number];
export const defaultXProfile='AI | 4 | technology | AI, LLM, machine learning\nCognition | 3 | growth | cognition, learning, decision making\nDiscovery | 3 | life | creativity, habits, writing';
export function parseXProfile(text:string) {
  const rows=text.trim().split(/\r?\n/).filter(line=>line.trim()).map(line=>{
    const fields=line.split('|').map(v=>v.trim());if(fields.length!==4)throw new Error('Use Name | Count | Section | keywords or @authors for each X group.');
    return {name:fields[0],limit:Number(fields[1]),section:fields[2],terms:fields[3]!.split(/[,，]/).map(v=>v.trim()).filter(Boolean)};
  });
  const groups=profileGroups.parse(rows);
  if(groups.reduce((sum,group)=>sum+group.limit,0)>12)throw new Error('X group counts must add up to 12 or fewer.');
  if(new Set(groups.map(group=>group.name.toLowerCase())).size!==groups.length)throw new Error('Give every X group a different name.');
  return groups;
}
export const profileQuery=(group:XGroup)=>'('+group.terms.map(term=>{
  if(term.startsWith('@')){if(!/^@[A-Za-z0-9_]{1,15}$/.test(term))throw new Error('Invalid X @author.');return 'from:'+term.slice(1);}
  return term.includes(' ')?'"'+term+'"':term;
}).join(' OR ')+')';
export function xQueries(groups:XGroup[],date:Date){
  const until=Math.floor(date.getTime()/1000);
  return groups.map(group=>profileQuery(group)+' -filter:replies since_time:'+(until-604800)+' until_time:'+until);
}
