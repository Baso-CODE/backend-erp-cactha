import { randomUUID } from "node:crypto";
import { ApiError } from "../../utils/api-error";

const MAX_CENTS = 999999999999999;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
type Mode = "ALTERNATIVE" | "COMBINED";
export type ServiceSnapshot = {
  masterServiceId: string;
  serviceCodeSnapshot: string;
  serviceNameSnapshot: string;
  serviceDescriptionSnapshot: string | null;
  categoryIdSnapshot: string | null;
  categoryCodeSnapshot: string | null;
  categoryNameSnapshot: string | null;
  categorySortOrderSnapshot: number | null;
};
export type ClientSnapshot = {
  name: string;
  businessName: string;
  address: string | null;
  email: string | null;
  phone: string;
};
type PackageInput = { name: string; quantity: number; unitPrice: string; masterServiceIds: string[] };
type DraftInput = { expectedUpdatedAt: string; mode: Mode; currency: "IDR"; notes: string; paymentTerms: string; packages: PackageInput[] };
export type PricingPackage = Omit<PackageInput, "masterServiceIds"> & { id: string; total: string; services: ServiceSnapshot[] };
export type PricingDocument = {
  schemaVersion: 1;
  mode: Mode;
  currency: "IDR";
  clientSnapshot: ClientSnapshot;
  notes: string;
  paymentTerms: string;
  packages: PricingPackage[];
  offeredTotal: string | null;
  selectedPackageId: string | null;
  approvedAmount: string | null;
  approvedAt: string | null;
  approvedById: string | null;
};
function invalid(message: string): never { throw new ApiError(message, 400); }
function record(value: unknown, fields: string[]): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) invalid("Payload tidak valid.");
  const obj = value as Record<string, unknown>;
  if (Object.keys(obj).some((key) => !fields.includes(key))) invalid("Terdapat field payload yang tidak didukung.");
  return obj;
}
function stringField(value: unknown, max: number, label: string, min = 0): string {
  if (typeof value !== "string") invalid(`${label} harus berupa teks.`);
  const result = value.trim();
  if (result.length < min || result.length > max) invalid(`${label} tidak valid.`);
  return result;
}
function version(value: unknown): string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value)) invalid("expectedUpdatedAt harus berupa timestamp ISO UTC.");
  const d = new Date(value);
  if (!Number.isFinite(d.getTime()) || d.toISOString() !== value) invalid("expectedUpdatedAt tidak valid.");
  return value;
}
export function toCents(value: unknown): number {
  if (typeof value !== "string" || !/^(0|[1-9]\d{0,12})(\.\d{1,2})?$/.test(value)) invalid("Unit price harus berupa string desimal nonnegatif, maksimal dua angka desimal.");
  const [whole, fraction = ""] = value.split(".");
  return Number(whole + fraction.padEnd(2, "0"));
}
export function money(cents: number): string {
  if (!Number.isSafeInteger(cents) || cents < 0 || cents > MAX_CENTS) invalid("Nominal melebihi kapasitas Decimal(15,2).");
  return `${Math.floor(cents / 100)}.${String(cents % 100).padStart(2, "0")}`;
}
function packageTotal(pkg: Pick<PackageInput, "unitPrice" | "quantity">): string {
  return money(toCents(pkg.unitPrice) * pkg.quantity);
}
export function parseDraftPricing(raw: unknown): DraftInput {
  const input = record(raw, ["expectedUpdatedAt", "mode", "currency", "notes", "paymentTerms", "packages"]);
  if (input.mode !== "ALTERNATIVE" && input.mode !== "COMBINED") invalid("Pricing mode tidak valid.");
  if (input.currency !== "IDR") invalid("Q2 hanya mendukung IDR.");
  if (!Array.isArray(input.packages) || input.packages.length < 1 || input.packages.length > 20) invalid("Quotation wajib memiliki 1 sampai 20 paket.");
  const seen = new Set<string>();
  const packages = input.packages.map((rawPackage: unknown): PackageInput => {
    const p = record(rawPackage, ["name", "quantity", "unitPrice", "masterServiceIds"]);
    if (typeof p.quantity !== "number" || !Number.isInteger(p.quantity) || p.quantity < 1 || p.quantity > 10000) invalid("Quantity harus bilangan bulat 1 sampai 10000.");
    if (!Array.isArray(p.masterServiceIds) || p.masterServiceIds.length < 1 || p.masterServiceIds.length > 100) invalid("Setiap paket wajib memiliki 1 sampai 100 layanan.");
    const ids = p.masterServiceIds.map((id: unknown) => {
      if (typeof id !== "string" || !UUID.test(id)) invalid("Master service ID tidak valid.");
      return id.toLowerCase();
    });
    if (new Set(ids).size !== ids.length) invalid("Layanan duplikat dalam paket.");
    for (const id of ids) {
      if (input.mode === "COMBINED" && seen.has(id)) invalid("Layanan tidak boleh tumpang tindih pada Combined Items.");
      seen.add(id);
    }
    const pkg = { name: stringField(p.name, 200, "Nama paket", 1), quantity: p.quantity, unitPrice: money(toCents(p.unitPrice)), masterServiceIds: ids };
    packageTotal(pkg);
    return pkg;
  });
  if (seen.size > 100) invalid("Maksimal 100 layanan unik per quotation.");
  if (input.mode === "COMBINED") money(packages.reduce((sum, p) => sum + toCents(packageTotal(p)), 0));
  return { expectedUpdatedAt: version(input.expectedUpdatedAt), mode: input.mode, currency: "IDR", notes: stringField(input.notes ?? "", 5000, "Notes"), paymentTerms: stringField(input.paymentTerms ?? "", 5000, "Payment terms"), packages };
}
export function parsePricingApproval(raw: unknown) {
  const input = record(raw, ["expectedUpdatedAt", "selectedPackageId"]);
  const id = input.selectedPackageId;
  if (id !== undefined && id !== null && (typeof id !== "string" || !UUID.test(id))) invalid("Selected package ID tidak valid.");
  return { expectedUpdatedAt: version(input.expectedUpdatedAt), selectedPackageId: typeof id === "string" ? id.toLowerCase() : null };
}
export function allServiceIds(input: DraftInput): string[] {
  return [...new Set(input.packages.flatMap((p) => p.masterServiceIds))];
}
export function buildPricingDocument(input: DraftInput, snapshots: ServiceSnapshot[], client: ClientSnapshot): PricingDocument {
  const index = new Map(snapshots.map((s) => [s.masterServiceId, s]));
  const packages: PricingPackage[] = input.packages.map((pkg) => ({
    id: randomUUID(), name: pkg.name, quantity: pkg.quantity, unitPrice: pkg.unitPrice, total: packageTotal(pkg),
    services: pkg.masterServiceIds.map((id) => {
      const s = index.get(id);
      if (!s) throw new ApiError("Snapshot layanan tidak lengkap.", 409);
      // Explicit projection: do not serialize unrelated fields or Dates.
      return { masterServiceId: s.masterServiceId, serviceCodeSnapshot: s.serviceCodeSnapshot, serviceNameSnapshot: s.serviceNameSnapshot, serviceDescriptionSnapshot: s.serviceDescriptionSnapshot, categoryIdSnapshot: s.categoryIdSnapshot, categoryCodeSnapshot: s.categoryCodeSnapshot, categoryNameSnapshot: s.categoryNameSnapshot, categorySortOrderSnapshot: s.categorySortOrderSnapshot };
    }),
  }));
  return { schemaVersion: 1, mode: input.mode, currency: "IDR", clientSnapshot: client, notes: input.notes, paymentTerms: input.paymentTerms, packages, offeredTotal: input.mode === "COMBINED" ? money(packages.reduce((sum, p) => sum + toCents(p.total), 0)) : null, selectedPackageId: null, approvedAmount: null, approvedAt: null, approvedById: null };
}
export function readPricingDocument(value: unknown): PricingDocument {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new ApiError("Pricing document tidak tersedia.", 409);
  const doc = value as PricingDocument;
  if (doc.schemaVersion !== 1 || !["COMBINED", "ALTERNATIVE"].includes(doc.mode) || doc.currency !== "IDR" || !Array.isArray(doc.packages) || !doc.packages.length) throw new ApiError("Versi pricing document tidak didukung.", 409);
  return doc;
}
export function approveDocument(doc: PricingDocument, selectedPackageId: string | null, actorId: string, now: Date) {
  if (doc.approvedAt || doc.approvedAmount !== null) throw new ApiError("Pricing sudah disetujui.", 409);
  if (doc.mode === "COMBINED" && selectedPackageId !== null) invalid("Combined Items tidak menerima selectedPackageId.");
  const selected = doc.mode === "COMBINED" ? doc.packages : doc.packages.filter((p) => p.id === selectedPackageId);
  if (doc.mode === "ALTERNATIVE" && selected.length !== 1) invalid("Pilih tepat satu paket yang ditawarkan.");
  const approvedAmount = money(selected.reduce((sum, p) => sum + toCents(packageTotal(p)), 0));
  const serviceIds = [...new Set(selected.flatMap((p) => p.services.map((s) => s.masterServiceId)))];
  const document: PricingDocument = { ...doc, selectedPackageId, approvedAmount, approvedAt: now.toISOString(), approvedById: actorId };
  return { document, serviceIds, approvedAmount };
}
