export function restoreRequest(raw: unknown) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw Error("Payload restore tidak valid.");
  const value = raw as Record<string, unknown>;
  if (Object.keys(value).length !== 1 || typeof value.expectedUpdatedAt !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value.expectedUpdatedAt)) throw Error("Versi task wajib diisi. Muat ulang detail task.");
  const expected = new Date(value.expectedUpdatedAt);
  if (!Number.isFinite(expected.getTime()) || expected.toISOString() !== value.expectedUpdatedAt) throw Error("Versi task tidak valid.");
  return expected;
}
export function restoreVersionNumbers(latest: number, observedBaseline: boolean) {
  if (!Number.isInteger(latest) || latest < 1 || latest > 2147483647 - (observedBaseline ? 2 : 1)) throw Error("Batas nomor versi tercapai.");
  return { baseline: observedBaseline ? latest + 1 : null, restored: latest + (observedBaseline ? 2 : 1) };
}
