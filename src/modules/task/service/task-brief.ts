import { ApiError } from "../../../utils/api-error";

export const MAX_BRIEF_LENGTH = 20000;
export const MAX_REFERENCE_COUNT = 20;
export const MAX_REFERENCE_LENGTH = 2048;

export function normalizeTaskBrief(value: unknown): string | null {
  if (value === null) return null;
  if (typeof value !== "string" || value.length > MAX_BRIEF_LENGTH) {
    throw new ApiError("Brief harus berupa teks maksimal 20.000 karakter.", 400);
  }
  // Preserve all line breaks, including blank paragraphs.
  return value.trim() ? value : null;
}

export function normalizeTaskReferences(value: unknown): string[] {
  if (!Array.isArray(value) || value.length > MAX_REFERENCE_COUNT) {
    throw new ApiError("Referensi maksimal 20 URL.", 400);
  }
  const urls: string[] = [];
  for (const raw of value) {
    if (typeof raw !== "string" || raw.length > MAX_REFERENCE_LENGTH) {
      throw new ApiError("URL referensi tidak valid atau terlalu panjang.", 400);
    }
    const url = raw.trim();
    try {
      if (!/^https?:\/\//i.test(url) || /[\s\\\u0000-\u001f\u007f]/u.test(url)) throw new Error();
      const parsed = new URL(url);
      if (!["http:", "https:"].includes(parsed.protocol) || !parsed.hostname || parsed.username || parsed.password) throw new Error();
    } catch {
      throw new ApiError("Referensi harus berupa URL HTTP atau HTTPS yang valid tanpa kredensial.", 400);
    }
    if (urls.includes(url)) throw new ApiError("URL referensi duplikat.", 400);
    urls.push(url);
  }
  return urls;
}

export function assertTaskBriefVersion(expected: unknown, actual: Date): void {
  if (typeof expected !== "string" || !Number.isFinite(Date.parse(expected))) {
    throw new ApiError("Versi task wajib diisi. Muat ulang detail task.", 400);
  }
  if (Date.parse(expected) !== actual.getTime()) {
    throw new ApiError("Task telah berubah. Muat ulang detail sebelum menyimpan.", 409);
  }
}
