export const MAX_MENTIONS = 20;
export const MAX_COMMENT_LENGTH = 5000;
export type Mention = { userId: string; label: string; start: number; end: number };
export type CommentDraft = { text: string; mentions: Mention[] };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function validMentionLabel(label: unknown): label is string {
  return typeof label === "string" && label.length > 0 && label.length <= 160 && label.trim() === label && !/[\u0000-\u001f\u007f]/u.test(label);
}
// UTF-16 offsets, exactly like browser textarea selectionStart and JS slice.
export function validateMentions(text: string, value: unknown): Mention[] {
  if (!Array.isArray(value) || value.length > MAX_MENTIONS) throw new Error("Mention maksimal 20 per komentar.");
  const result: Mention[] = [];
  for (const item of value) {
    if (!item || typeof item !== "object" || Array.isArray(item) || Object.keys(item).some(k => !["userId", "label", "start", "end"].includes(k))) throw new Error("Format mention tidak valid.");
    const { userId, label, start, end } = item as Record<string, unknown>;
    if (typeof userId !== "string" || !UUID.test(userId) || !validMentionLabel(label) || typeof start !== "number" || typeof end !== "number" || !Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end > text.length || end !== start + label.length + 1 || text.slice(start, end) !== `@${label}`) throw new Error("Posisi atau isi mention tidak valid.");
    result.push({ userId, label, start, end });
  }
  result.sort((a, b) => a.start - b.start || a.end - b.end);
  for (let i = 1; i < result.length; i++) if (result[i].start < result[i - 1].end) throw new Error("Mention tidak boleh tumpang tindih.");
  return result;
}
export function readMentions(text: string, value: unknown): Mention[] {
  try { return validateMentions(text, value ?? []); } catch { return []; }
}
export function normalizeMentionDraft(raw: string, value: unknown): CommentDraft {
  if (typeof raw !== "string" || !raw.trim() || raw.length > MAX_COMMENT_LENGTH) throw new Error("Komentar wajib diisi dan maksimal 5000 karakter.");
  const leading = raw.length - raw.trimStart().length;
  const text = raw.trim();
  const mentions = validateMentions(raw, value).map(m => ({ ...m, start: m.start - leading, end: m.end - leading }));
  return { text, mentions: validateMentions(text, mentions) };
}
export function applyMentionEdit(draft: CommentDraft, start: number, end: number, replacement: string): CommentDraft {
  const delta = replacement.length - (end - start);
  const text = draft.text.slice(0, start) + replacement + draft.text.slice(end);
  const mentions = draft.mentions.flatMap(m => m.end <= start ? [m] : m.start >= end ? [{ ...m, start: m.start + delta, end: m.end + delta }] : []);
  return { text, mentions: readMentions(text, mentions) };
}
export function reconcileMentionText(draft: CommentDraft, text: string): CommentDraft {
  if (text === draft.text) return draft;
  let start = 0;
  while (start < draft.text.length && start < text.length && draft.text[start] === text[start]) start++;
  let oldEnd = draft.text.length, newEnd = text.length;
  while (oldEnd > start && newEnd > start && draft.text[oldEnd - 1] === text[newEnd - 1]) { oldEnd--; newEnd--; }
  return applyMentionEdit(draft, start, oldEnd, text.slice(start, newEnd));
}
export function mentionQuery(draft: CommentDraft, caret: number): { start: number; end: number; query: string } | null {
  if (draft.mentions.length >= MAX_MENTIONS || caret < 1 || caret > draft.text.length || draft.mentions.some(m => caret > m.start && caret <= m.end)) return null;
  const before = draft.text.slice(0, caret);
  const start = before.lastIndexOf("@");
  if (start < 0 || (start > 0 && !/[\s([{]/u.test(before[start - 1]))) return null;
  const query = before.slice(start + 1);
  if (query.length > 80 || /[\r\n@]/u.test(query)) return null;
  if (draft.mentions.some(m => m.start < caret && m.end > start)) return null;
  return { start, end: caret, query };
}
export function insertMention(draft: CommentDraft, range: { start: number; end: number }, user: { id: string; name: string }): CommentDraft {
  if (draft.mentions.length >= MAX_MENTIONS || !validMentionLabel(user.name) || !UUID.test(user.id)) return draft;
  const label = `@${user.name}`;
  const tail = draft.text.slice(range.end);
  const suffix = !tail || !/^\s/u.test(tail) ? " " : "";
  const changed = applyMentionEdit(draft, range.start, range.end, label + suffix);
  if (changed.text.length > MAX_COMMENT_LENGTH) return draft;
  const mentions = [...changed.mentions, { userId: user.id, label: user.name, start: range.start, end: range.start + label.length }];
  return { text: changed.text, mentions: validateMentions(changed.text, mentions) };
}
export function newMentionIds(previous: Mention[], next: Mention[], actorId: string): string[] {
  const old = new Set(previous.map(m => m.userId));
  return [...new Set(next.map(m => m.userId))].filter(id => id !== actorId && !old.has(id));
}
export function mergeMentionRecipients(normal: string[], mentions: string[], actorId: string): { userId: string; mentioned: boolean }[] {
  const explicit = new Set(mentions);
  return [...new Set([...normal, ...mentions])].filter(id => id && id !== actorId).map(userId => ({ userId, mentioned: explicit.has(userId) }));
}
