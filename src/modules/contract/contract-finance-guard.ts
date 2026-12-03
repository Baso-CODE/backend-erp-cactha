import type { Prisma } from "@prisma/client";
import { ApiError } from "../../utils/api-error";
import { money, toCents, readPricingDocument } from "../quotation/quotation-pricing";

const MAX_CENTS = 999999999999999;
type DecimalLike = { toString(): string };
type QuotationTerms = { status: string; amount: DecimalLike; pricingDocument: unknown };
function conflict(message: string): never { throw new ApiError(message, 409); }
export function exactCents(value: DecimalLike | string | number): number {
  try { return toCents(String(value)); }
  catch { return conflict("Nominal harus nonnegatif, maksimal dua desimal dan sesuai kapasitas database."); }
}
export function approvedTerms(quotation: QuotationTerms) {
  if (quotation.pricingDocument === null) return null;
  try {
    const doc = readPricingDocument(quotation.pricingDocument);
    if (quotation.status !== "APPROVED" || !doc.approvedAt || !doc.approvedById || doc.approvedAmount === null) throw new Error();
    if (new Set(doc.packages.map(p=>p.id)).size !== doc.packages.length) throw new Error();
    const selected = doc.mode === "ALTERNATIVE" ? doc.packages.filter(p=>p.id===doc.selectedPackageId) : doc.packages;
    if ((doc.mode === "ALTERNATIVE" && selected.length !== 1) || (doc.mode === "COMBINED" && doc.selectedPackageId !== null)) throw new Error();
    let total = 0;
    for (const p of selected) {
      if (!Number.isInteger(p.quantity) || p.quantity < 1 || p.quantity > 10000) throw new Error();
      const cents = exactCents(p.unitPrice) * p.quantity;
      if (!Number.isSafeInteger(cents) || cents > MAX_CENTS || cents !== exactCents(p.total)) throw new Error();
      total += cents;
      if (!Number.isSafeInteger(total) || total > MAX_CENTS) throw new Error();
    }
    if (total !== exactCents(doc.approvedAmount) || total !== exactCents(quotation.amount)) throw new Error();
    if (doc.mode === "COMBINED" && (doc.offeredTotal === null || total !== exactCents(doc.offeredTotal))) throw new Error();
    return { cents: total, currency: doc.currency };
  } catch { return conflict("Pricing quotation Approved tidak konsisten. Periksa data sebelum melanjutkan."); }
}
export function assertTerms(quotation: QuotationTerms, value: DecimalLike | string | number, currency: string) {
  const terms = approvedTerms(quotation);
  if (terms && (exactCents(value) !== terms.cents || currency !== terms.currency)) conflict("Nilai dan currency contract wajib sesuai quotation yang disetujui.");
  return terms;
}
export function assertBudget(limit: number, reserved: number, requested: number) {
  if (![limit,reserved,requested].every(n=>Number.isSafeInteger(n)&&n>=0&&n<=MAX_CENTS) || requested===0) conflict("Nominal billing tidak valid.");
  if (reserved > limit || requested > limit-reserved) conflict(`Total invoice melebihi nilai contract. Sisa kapasitas tagihan: ${money(Math.max(0,limit-reserved))} IDR.`);
  return limit-reserved-requested;
}
export function isPriced(contract: { quotation: { pricingDocument: unknown } | null } | null | undefined) {
  return Boolean(contract?.quotation && contract.quotation.pricingDocument !== null);
}
export async function lockContracts(tx: Prisma.TransactionClient, ids: (string | null | undefined)[]) {
  const keys = [...new Set(ids.filter((id): id is string => Boolean(id)))].sort();
  const rows = [];
  for (const id of keys) {
    await tx.$queryRaw`SELECT "id" FROM "Contract" WHERE "id" = ${id} FOR UPDATE`;
    const row = await tx.contract.findUnique({where:{id},select:{id:true,clientId:true,quotationId:true,status:true,value:true,currency:true,updatedAt:true,quotation:{select:{status:true,amount:true,pricingDocument:true}}}});
    if (!row) conflict("Contract tidak ditemukan atau sudah berubah.");
    rows.push(row);
  }
  return new Map(rows.map(row=>[row.id,row] as const));
}
type LockedContract = Awaited<ReturnType<typeof lockContracts>> extends Map<string, infer T> ? T : never;
export async function guardInvoiceBudget(tx: Prisma.TransactionClient, contract: LockedContract | undefined, total: DecimalLike, currency: string, clientId: string, excludeId?: string, lineTotals: DecimalLike[] = []) {
  if (!contract) return;
  if (contract.clientId !== clientId) conflict("Invoice dan contract berbeda client.");
  if (!contract.quotation || !isPriced(contract)) return;
  const terms = assertTerms(contract.quotation, contract.value, contract.currency)!;
  if (currency !== terms.currency) conflict("Currency invoice wajib sama dengan currency contract.");
  if (contract.status === "TERMINATED") conflict("Contract terminated tidak dapat menerima tagihan baru.");
  if (await tx.contract.count({where:{quotationId:contract.quotationId}}) !== 1) conflict("Quotation memiliki contract duplikat. Rekonsiliasi sebelum membuat tagihan.");
  for (const value of lineTotals) exactCents(value);
  const where: Prisma.InvoiceWhereInput = {contractId:contract.id,status:{not:"CANCELLED"},...(excludeId?{id:{not:excludeId}}:{})};
  const unlinked = await tx.invoice.findFirst({where:{project:{contractId:contract.id},status:{not:"CANCELLED"},OR:[{contractId:null},{contractId:{not:contract.id}}]},select:{id:true}});
  if (unlinked) conflict("Ada invoice project yang tidak terhubung ke contract sumber. Rekonsiliasi terlebih dahulu.");
  const mismatch = await tx.invoice.findFirst({where:{...where,OR:[{currency:{not:terms.currency}},{totalAmount:{lt:0}}]},select:{id:true}});
  if (mismatch) conflict("Invoice existing memiliki currency atau nominal tidak konsisten. Rekonsiliasi terlebih dahulu.");
  const aggregate = await tx.invoice.aggregate({where,_sum:{totalAmount:true}});
  assertBudget(terms.cents, exactCents(aggregate._sum.totalAmount ?? "0"), exactCents(total));
}
export async function lockInvoiceVersion(tx: Prisma.TransactionClient, existing: {id:string;updatedAt:Date;contractId:string|null;status:string}) {
  await tx.$queryRaw`SELECT "id" FROM "Invoice" WHERE "id" = ${existing.id} FOR UPDATE`;
  const current = await tx.invoice.findUnique({where:{id:existing.id}});
  if (!current || current.updatedAt.getTime() !== existing.updatedAt.getTime() || current.contractId !== existing.contractId || current.status !== existing.status) conflict("Invoice sudah berubah. Muat ulang data sebelum melanjutkan.");
  return current;
}
