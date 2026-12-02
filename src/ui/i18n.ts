import english from './english.json';
let language:'zh'|'en'='zh';
export function configureLanguage(setting:'system'|'en'|'zh',system:string){language=setting==='system'?(system.toLowerCase().startsWith('zh')?'zh':'en'):setting;}
export function readerLanguage(){return language;}
export function uiText(key:string,...values:unknown[]):string{
  const phrase = language === 'en' && Object.hasOwn(english, key) ? (english as Record<string, string>)[key]! : key;
  return phrase.replace(/\{(\d+)\}/g,(token,index)=>Number(index)<values.length?String(values[Number(index)]):token);
}
