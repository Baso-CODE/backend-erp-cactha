// Shared editor document contract. Keep the frontend and backend copies identical.
export const MAX_BRIEF = 20_000;
export const MAX_DOCUMENT = 100_000;
export type BriefMark = { type: string; attrs?: Record<string, string | number | boolean> };
export type BriefNode = { type: string; attrs?: Record<string, string | number | boolean>; text?: string; marks?: BriefMark[]; content?: BriefNode[] };
const blockTypes = ['paragraph','heading','bulletList','orderedList','blockquote','horizontalRule'];
const topLevelTypes = [...blockTypes,'taskList','table','taskImage'];
const nestedBlockTypes = [...blockTypes,'taskList'];
export const MAX_TABLE_ROWS = 30;
export const MAX_TABLE_COLS = 10;
export const MAX_IMAGES = 20;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const BRIEF_IMAGE_TYPES = ['image/jpeg','image/jpg','image/png','image/webp'] as const;
export function isBriefImageType(value: unknown): boolean { return typeof value === 'string' && (BRIEF_IMAGE_TYPES as readonly string[]).includes(value.toLowerCase()); }
export function briefImageIds(node: BriefNode | null): string[] {
  if (!node) return [];
  const ids = new Set<string>();
  function walk(n: BriefNode) { if (n.type === 'taskImage' && typeof n.attrs?.attachmentId === 'string') ids.add(n.attrs.attachmentId); for (const child of n.content ?? []) walk(child); }
  walk(node); return [...ids];
}
export function assertBriefImageAttachments(ids: readonly string[], attachments: readonly {id:string;fileType:string;fileUrl:string}[]): void {
  const eligible = new Set(attachments.filter(a=>isBriefImageType(a.fileType)&&validBriefLink(a.fileUrl)&&new URL(a.fileUrl).protocol==='https:').map(a=>a.id));
  if (ids.some(id=>!eligible.has(id))) throw new Error('Gambar brief harus berupa attachment JPEG, PNG, atau WebP yang tersedia pada task ini. Hapus blok gambar yang tidak tersedia.');
}
const inlineTypes = ['text','hardBreak'];
const markTypes = ['bold','italic','underline','strike','link'];
const bad = () => { throw new Error('Format brief tidak valid atau melampaui batas dokumen.'); };
function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return bad() as never;
  return value as Record<string, unknown>;
}
export function validBriefLink(url: unknown): url is string {
  if (typeof url !== 'string' || url.length > 2048 || !/^https?:\/\//i.test(url) || /[\s\\\u0000-\u001f\u007f]/u.test(url)) return false;
  try { const u = new URL(url); return ['http:', 'https:'].includes(u.protocol) && !!u.hostname && !u.username && !u.password; } catch { return false; }
}
export function plainToBriefDocument(text: string): BriefNode {
  return {type:'doc', content:text.split(/\r\n|\n|\r/).map(line => ({type:'paragraph', ...(line ? {content:[{type:'text',text:line}]} : {})}))};
}
export function briefPlainText(node: BriefNode): string {
  if (node.type === 'text') return node.text ?? '';
  if (node.type === 'hardBreak') return '\n';
  if (node.type === 'horizontalRule') return '---';
  if (node.type === 'taskImage') return '[Gambar attachment]';
  if (node.type === 'taskItem') return (node.attrs?.checked ? '[x] ' : '[ ] ') + (node.content ?? []).map(briefPlainText).join('\n');
  if (node.type === 'tableRow') return '| ' + (node.content ?? []).map(briefPlainText).join(' | ') + ' |';
  const separator = ['paragraph','heading'].includes(node.type) ? '' : '\n';
  return (node.content ?? []).map(briefPlainText).join(separator);
}
export function normalizeBriefDocument(value: unknown): { document: BriefNode | null; plain: string | null } {
  if (value === null) return {document:null,plain:null};
  const serialized = JSON.stringify(value);
  if (typeof serialized !== "string" || serialized.length > MAX_DOCUMENT) return bad() as never;
  let nodes = 0, chars = 0, images = 0;
  function visit(raw: unknown, allowed: string[], depth: number): BriefNode {
    if (++nodes > 4000 || depth > 16) return bad() as never;
    const n = object(raw);
    if (typeof n.type !== 'string' || !allowed.includes(n.type)) return bad() as never;
    const type = n.type;
    if (Object.keys(n).some(k=>!['type','attrs','content','text','marks'].includes(k))) return bad() as never;
    const result: BriefNode = {type};
    const attrs = n.attrs === undefined ? {} : object(n.attrs);
    const attrKeys = Object.keys(attrs);
    if (type === 'heading') {
      if (attrKeys.some(k=>k!=='level') || typeof attrs.level !== 'number' || ![1,2,3].includes(attrs.level)) return bad() as never;
      result.attrs={level:attrs.level};
    } else if (type === 'orderedList') {
      const start = attrs.start ?? 1;
      if (attrKeys.some(k=>!['start','type'].includes(k)) || (attrs.type != null && attrs.type !== '1') || typeof start !== 'number' || !Number.isInteger(start) || start < 1 || start > 100000) return bad() as never;
      result.attrs={start};
    } else if (type === 'taskItem') {
      if (attrKeys.some(k=>k!=='checked') || (attrs.checked !== undefined && typeof attrs.checked !== 'boolean')) return bad() as never;
      result.attrs={checked:attrs.checked===true};
    } else if (type === 'tableCell' || type === 'tableHeader') {
      // T8 deliberately supports rectangular tables, no merged or resized cells.
      if (attrKeys.some(k=>!['colspan','rowspan','colwidth','align'].includes(k)) || (attrs.colspan ?? 1)!==1 || (attrs.rowspan ?? 1)!==1 || attrs.colwidth != null || attrs.align != null) return bad() as never;
      result.attrs={colspan:1,rowspan:1};
    } else if (type === 'taskImage') {
      if (++images > MAX_IMAGES || attrKeys.some(k=>!['attachmentId','alt'].includes(k)) || typeof attrs.attachmentId!=='string' || !uuid.test(attrs.attachmentId)) return bad() as never;
      if (attrs.alt != null && (typeof attrs.alt!=='string' || attrs.alt.length>300)) return bad() as never;
      result.attrs={attachmentId:attrs.attachmentId,...(typeof attrs.alt==='string'&&attrs.alt?{alt:attrs.alt}:{})};
    } else if (attrKeys.length) return bad() as never;
    if (type === 'text') {
      if (typeof n.text !== 'string' || !n.text.length || n.content !== undefined || (chars += n.text.length) > MAX_BRIEF) return bad() as never;
      result.text=n.text;
    } else if (n.text !== undefined) return bad() as never;
    // ProseMirror may carry marks on hard breaks as well as text.
    if (n.marks !== undefined) {
      if (!inlineTypes.includes(type) || !Array.isArray(n.marks) || n.marks.length > markTypes.length) return bad() as never;
      const seen = new Set<string>();
      const marks: BriefMark[] = n.marks.map(rawMark=>{
        const m=object(rawMark);
        if (typeof m.type !== 'string' || !markTypes.includes(m.type) || seen.has(m.type) || Object.keys(m).some(k=>!['type','attrs'].includes(k))) return bad() as never;
        seen.add(m.type);
        const a=m.attrs===undefined?{}:object(m.attrs);
        if (m.type==='link') {
          if (!validBriefLink(a.href) || Object.keys(a).some(k=>!['href','target','rel','class','title'].includes(k))) return bad() as never;
          // Only the validated href survives. Never trust client target, class or rel.
          return {type:m.type,attrs:{href:a.href}};
        }
        if (Object.keys(a).length) return bad() as never;
        return {type:m.type};
      });
      if (marks.length) result.marks=marks;
    }
    if (['text','hardBreak','horizontalRule','taskImage'].includes(type)) {
      if (n.content !== undefined) return bad() as never;
      return result;
    }
    const children = n.content ?? [];
    if (!Array.isArray(children) || children.length > 4000) return bad() as never;
    const validChildren = type==='doc'?topLevelTypes:type==='paragraph'||type==='heading'?inlineTypes:type==='bulletList'||type==='orderedList'?['listItem']:type==='taskList'?['taskItem']:type==='table'?['tableRow']:type==='tableRow'?['tableCell','tableHeader']:nestedBlockTypes;
    if (type==='table' && children.length>MAX_TABLE_ROWS) return bad() as never;
    if (type==='tableRow' && children.length>MAX_TABLE_COLS) return bad() as never;
    if (!children.length && !['paragraph','heading'].includes(type)) return bad() as never;
    if (['listItem','taskItem'].includes(type) && object(children[0]).type !== 'paragraph') return bad() as never;
    if (children.length) result.content=children.map(c=>visit(c,validChildren,depth+1));
    if (type==='table') {
      const widths=(result.content ?? []).map(row=>row.content?.length ?? 0);
      if (!widths[0] || widths.some(w=>w!==widths[0])) return bad() as never;
    }
    return result;
  }
  const document=visit(value,['doc'],0);
  const plain=briefPlainText(document);
  if (plain.length > MAX_BRIEF || JSON.stringify(document).length > MAX_DOCUMENT) return bad() as never;
  return plain.trim() ? {document,plain} : {document:null,plain:null};
}
