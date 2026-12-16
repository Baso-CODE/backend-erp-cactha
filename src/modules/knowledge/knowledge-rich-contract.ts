// Shared safe JSON contract: deliberately no HTML, URLs, embeds, images, or custom attributes.
export type RichMark={type:string};
export type RichNode={type:string;attrs?:{level?:number;start?:number};text?:string;marks?:RichMark[];content?:RichNode[]};
export const MAX_TEXT=50000,MAX_RICH=200000,MAX_NODES=4000;
const blocks=['paragraph','heading','bulletList','orderedList','blockquote','horizontalRule'];
const inline=['text','hardBreak'];
const marks=['bold','italic','underline','strike'];
const bad=():never=>{throw Error('Format rich text tidak valid atau melampaui batas dokumen.');};
function object(raw:unknown):Record<string,unknown>{if(!raw||typeof raw!=='object'||Array.isArray(raw))return bad();return raw as Record<string,unknown>;}
function keys(o:Record<string,unknown>,allowed:string[]){if(Object.keys(o).some(k=>!allowed.includes(k)))bad();}
export function richPlainText(n:RichNode):string{if(n.type==='text')return n.text??'';if(n.type==='hardBreak')return '\n';if(n.type==='horizontalRule')return '---';return (n.content??[]).map(richPlainText).join(['paragraph','heading'].includes(n.type)?'':'\n');}
export function normalizeRich(raw:unknown):{document:RichNode;plain:string}{
 let count=0,chars=0;
 function visit(value:unknown,allowed:string[],depth:number):RichNode{
  if(++count>MAX_NODES||depth>16)bad();const o=object(value);keys(o,['type','attrs','text','marks','content']);
  if(typeof o.type!=='string'||!allowed.includes(o.type))return bad();const type=o.type;const result:RichNode={type};
  const a=o.attrs===undefined?{}:object(o.attrs);
  if(type==='heading'){keys(a,['level']);if(typeof a.level!=='number'||![1,2,3].includes(a.level))return bad();result.attrs={level:a.level};}
  else if(type==='orderedList'){keys(a,['start','type']);const start=a.start??1;if(a.type!=null&&a.type!=='1'||typeof start!=='number'||!Number.isInteger(start)||start<1||start>100000)return bad();result.attrs={start};}
  else keys(a,[]);
  if(type==='text'){if(typeof o.text!=='string'||!o.text.length||o.text.includes('\u0000')||(chars+=o.text.length)>MAX_TEXT)return bad();result.text=o.text;}else if(o.text!==undefined)bad();
  if(o.marks!==undefined){if(!inline.includes(type)||!Array.isArray(o.marks)||o.marks.length>marks.length)return bad();const seen=new Set<string>();const normalized=o.marks.map(rawMark=>{const m=object(rawMark);keys(m,['type','attrs']);if(typeof m.type!=='string'||!marks.includes(m.type)||seen.has(m.type))return bad();if(m.attrs!==undefined)keys(object(m.attrs),[]);seen.add(m.type);return {type:m.type};});if(normalized.length)result.marks=normalized;}
  if([...inline,'horizontalRule'].includes(type)){if(o.content!==undefined)bad();return result;}
  const children=o.content??[];if(!Array.isArray(children)||children.length>MAX_NODES)return bad();
  if(!children.length&&!['paragraph','heading'].includes(type))bad();
  if(type==='listItem'&&object(children[0]).type!=='paragraph')bad();
  const childTypes=type==='paragraph'||type==='heading'?inline:type==='bulletList'||type==='orderedList'?['listItem']:blocks;
  if(children.length)result.content=children.map(c=>visit(c,childTypes,depth+1));return result;
 }
 const document=visit(raw,['doc'],0),plain=richPlainText(document);
 if(plain.length>MAX_TEXT||JSON.stringify(document).length>MAX_RICH)bad();return {document,plain};
}
export function plainToRich(text:string):RichNode{return normalizeRich({type:'doc',content:text.split(/\r\n|\n|\r/).map(line=>({type:'paragraph',...(line?{content:[{type:'text',text:line}]}:{})}))}).document;}
