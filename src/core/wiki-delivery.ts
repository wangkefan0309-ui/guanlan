import { z } from 'zod';
import type { KnowledgeReceipt } from './knowledge';
import type { FileStore } from './model';
import { hash } from './model';
import { readerWriting } from './reader-writing';

export const outputPaths = (receipt:Pick<KnowledgeReceipt,'id'|'version'>) => {
  const key = receipt.id.slice(0,20) + '-' + receipt.version.slice(0,20);
  return { reader: '08_LLM Wiki/wiki/readings/' + key + '.md', agent: '08_LLM Wiki/sources/' + key + '-agent.json' };
};
export function deliveryBrief(receipt:KnowledgeReceipt, language:'en'|'zh') {
  const paths=outputPaths(receipt);
  return [
    '## Reader edition and Wiki integration',
    'Write the reader edition in ' + (language==='en'?'English.':'Chinese.') + ' Save it to ' + paths.reader + '. Lead with the most consequential idea in the author’s own terms. Reconstruct how the author gets there, using concrete cases, numbers, contrasts or timestamps from this material. Preserve a distinctive detail worth returning to. When a section is an excerpt, give the actual scope in one sentence. Use headings that say something about this source. Keep the length proportional to the source. A brief source can be one or two paragraphs. State each inference once. Put a scope limit beside the claim it qualifies. Use a separate limitations section only when the material needs one.',
    readerWriting(language) + ' Apply this style to the discussion draft and any passages written for the reader on Wiki topic pages.',
    'Write an independent agent dossier to ' + paths.agent + '. Each claim must have a short verbatim source quotation and an exact heading, timestamp or the opening words of the paragraph as its searchable anchor. Store coverage and unresolved questions in the dossier. Keep repetitive verification language out of the reader edition.',
    'Consult the Wiki index, then only the relevant existing topic pages. Integrate a specific new claim, qualification, or contradiction and link back to the source and the reader edition. If a topic is genuinely new, create one page and link it from the index. Preserve user edits. Update the index and the existing run log. For a source that corroborates a known claim, record what it corroborates.',
    'Dossier JSON shape: ' + JSON.stringify({schema:1,sourceId:receipt.sourceId,runId:'<current run>',id:receipt.id,version:receipt.version,sourceHash:receipt.originalHash,readerPath:paths.reader,readerHash:'<SHA-256 of reader file bytes>',coverage:receipt.inputCoverage??'partial',unresolved:[],evidence:[{anchor:'<source location>',quote:'<literal excerpt>',claim:'<supported claim>'}],topics:[{path:'08_LLM Wiki/wiki/<topic>.md',change:'<specific change or corroboration>'}]}),
    'Link the reader edition to each integrated topic using a Vault-relative wikilink. Link each integrated topic back to the registered source record AND to the reader edition. List the actual topic pages as integrate outputs and both deliveries as finalize outputs. Report the two files separately. In discussion mode, draft first and continue the same run after the user authorizes finalization.',
  ].join('\n\n');
}
const coverageLevel = z.enum(['full', 'partial', 'metadata']);
const unresolvedQuestions = z.array(z.object({ question: z.string().trim().min(1) })).max(50);
const normalize = (text:string) => text.normalize('NFC').replace(/\s+/g, ' ').trim();
function citedInSource(source:string, evidence:{anchor:string; quote:string}[]) {
  const sections = source.split(/(?=^#{1,6}\s)/m).map(normalize);
  const lines = source.split(/\r?\n/);
  return evidence.every(entry => {
    const quote = normalize(entry.quote), anchor = normalize(entry.anchor);
    if (sections.some(section => section.includes(anchor) && section.includes(quote))) return true;
    // Claudian can provide a heading, quoted paragraph opening and numbered source line together.
    const parts = /^(.+?) \/ paragraph opening: (.+?) \/ original line ([1-9]\d*)$/i.exec(anchor);
    if (!parts) return false;
    const lineNumber = Number(parts[3]);
    if (lineNumber > lines.length) return false;
    const line = normalize(lines[lineNumber - 1]!);
    if (!line.startsWith(parts[2]!) || !line.includes(quote)) return false;
    for (let i = lineNumber - 2; i >= 0; i--) {
      const heading = /^#{1,6}\s+(.+)$/.exec(lines[i]!);
      if (heading) return normalize(heading[1]!) === parts[1];
    }
    return false;
  });
}
const dossierSchema=z.object({
  schema:z.literal(1),sourceId:z.string(),runId:z.string(),id:z.string(),version:z.string(),sourceHash:z.string(),readerPath:z.string(),readerHash:z.string(),
  coverage:z.union([coverageLevel,z.object({status:coverageLevel}).transform(value=>value.status)]).optional(),
  unresolved:z.array(z.string().trim().min(1)).max(50).optional(),unresolvedQuestions:unresolvedQuestions.optional(),
  evidence:z.array(z.object({anchor:z.string().trim().min(1),quote:z.string().trim().min(1),claim:z.string().trim().min(1)})).min(1).max(100),
  topics:z.array(z.object({path:z.string(),change:z.string().trim().min(1)})).min(1).max(24),
});
export async function verifyDelivery(receipt:KnowledgeReceipt,runId:string,files:Pick<FileStore,'read'>,source:string,integrated:string[],finalized:string[],recordPath:string) {
  const {reader,agent}=outputPaths(receipt);
  if(!finalized.includes(reader)||!finalized.includes(agent))throw new Error('The current run has not delivered both the reader note and the agent dossier.');
  const [note,json]=await Promise.all([files.read(reader),files.read(agent)]);
  if(!note?.trim()||!json)throw new Error('A Wiki delivery is missing.');
  const dossier=dossierSchema.parse(JSON.parse(json));
  if(dossier.sourceId!==receipt.sourceId||dossier.runId!==runId||dossier.id!==receipt.id||dossier.version!==receipt.version||dossier.sourceHash!==receipt.originalHash||dossier.readerPath!==reader||await hash(note)!==dossier.readerHash)throw new Error('The Wiki delivery refers to a different source, run, or reader edition.');
  if (receipt.inputCoverage && (dossier.coverage !== receipt.inputCoverage || !(dossier.unresolved ?? dossier.unresolvedQuestions))) {
    throw new Error('The dossier must record the original coverage and unresolved questions.');
  }
  if(!citedInSource(source,dossier.evidence))throw new Error('An evidence quotation could not be found in the selected source version.');
  for(const topic of dossier.topics) {
    if(topic.path===reader||!topic.path.startsWith('08_LLM Wiki/wiki/')||!integrated.includes(topic.path))throw new Error('The run did not integrate the named Wiki topic.');
    const target=topic.path.replace(/\.md$/,'');
    if(![target,topic.path].some(p=>note.includes('[['+p+']]')||note.includes('[['+p+'|')))throw new Error('The reader edition is missing a link to its integrated topic.');
    const content=await files.read(topic.path);
    const linked=(p:string)=>[p,p.replace(/\.md$/,'')].some(name=>content?.includes('[['+name+']]')||content?.includes('[['+name+'|'));
    if(!linked(recordPath)||!linked(reader))throw new Error('The integrated topic is missing a source backlink.');
  }
}
