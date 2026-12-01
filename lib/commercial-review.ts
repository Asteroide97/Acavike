import { z } from "zod";
import { moneyCents, validBankDetails, isPickup } from "@/lib/checkout-policy";
import { purchaseTotals, referenceObject } from "@/lib/sales";
import { BANK_SETTING_KEYS } from "@/lib/constants";

export const commercialInputSchema = z.object({
  orderId: z.string().min(1), version: z.number().int().nonnegative(),
  items: z.array(z.object({ id: z.string().min(1), unitPrice: z.string().regex(/^\d+(?:\.\d{1,2})?$/), basis: z.enum(["INCLUDED", "EXCLUDED"]), source: z.string().trim().min(3).max(500) })).min(1),
  shipping: z.string().regex(/^\d+(?:\.\d{1,2})?$/), shippingSource: z.string().trim().min(3).max(500),
  pricesVerified: z.literal(true),
});
export type CommercialInput = z.infer<typeof commercialInputSchema>;
export type Proposal = { revision: number; digest: string; items: CommercialInput["items"]; net: number; tax: number; shipping: number; total: number; merchandise: number; shippingSource: string; proposedBy: string; proposedAt: string; requiresAcceptance: boolean; acceptedAt?: string; acceptedBy?: string; confirmedAt?: string; confirmedBy?: string };

export function proposalFrom(snapshot: unknown): Proposal | null {
  const value = referenceObject(referenceObject(snapshot).commercial);
  return typeof value.digest === "string" && Number.isInteger(value.revision) ? value as unknown as Proposal : null;
}
export function bankFromSettings(settings: Record<string, string>) {
  return { bankName: settings[BANK_SETTING_KEYS.bankName] || "", beneficiary: settings[BANK_SETTING_KEYS.beneficiary] || "", clabe: settings[BANK_SETTING_KEYS.clabe] || "" };
}
export function transferConfigurationIssues(settings: Record<string, string>, privateStorage: boolean) {
  const bank = bankFromSettings(settings), issues: string[] = [];
  if (!bank.bankName.trim()) issues.push("Falta el banco de transferencia.");
  if (!bank.beneficiary.trim()) issues.push("Falta el beneficiario de transferencia.");
  if (!bank.clabe.trim()) issues.push("Falta la CLABE de transferencia.");
  if (settings.bank_details_verified !== "true") issues.push("La configuración bancaria no está verificada (bank_details_verified).");
  if (bank.clabe && !validBankDetails(bank, true)) issues.push("Los datos bancarios o la CLABE no son válidos; deben revisarse en la configuración existente.");
  if (!privateStorage) issues.push("Falta configurar almacenamiento privado para comprobantes.");
  return issues;
}
type StateOrder = { payment?: unknown; checkoutRecord?: { snapshot: unknown } | null };
export function transferEnabled(order: StateOrder) {
  return Boolean(order.payment && (!order.checkoutRecord || referenceObject(order.checkoutRecord.snapshot).paymentReady === true));
}
export function commercialPending(order: StateOrder) {
  return Boolean(order.checkoutRecord && !transferEnabled(order));
}
export function commercialIssues(order: { checkoutRecord?: { snapshot: unknown; shippingStatus: string } | null }, settings: Record<string, string>, privateStorage: boolean) {
  if (!order.checkoutRecord) return ["Pedido sin registro de checkout: requiere revisión de compatibilidad; no se reconstruye automáticamente."];
  const snapshot = referenceObject(order.checkoutRecord.snapshot);
  const proposal = proposalFrom(snapshot);
  const issues: string[] = [];
  if (!proposal && snapshot.pricingConfirmed !== true) issues.push("Precio o base de IVA sin validar en el snapshot del pedido.");
  if (!proposal && order.checkoutRecord.shippingStatus !== "CONFIRMED") issues.push("Flete pendiente de confirmación comercial.");
  if (!proposal) issues.push("Falta guardar la revisión comercial y sus fuentes de verificación.");
  if (proposal?.requiresAcceptance && !proposal.acceptedAt) issues.push("El nuevo desglose requiere aceptación del cliente propietario.");
  issues.push(...transferConfigurationIssues(settings, privateStorage));
  return issues;
}
export function reviewedAmounts(input: CommercialInput, order: { deliveryMethod: string; items: Array<{ id: string; quantity: number }> }) {
  if (new Set(input.items.map(item => item.id)).size !== order.items.length || input.items.length !== order.items.length || order.items.some(item => !input.items.some(line => line.id === item.id))) throw Error("Las líneas no corresponden exactamente a este pedido.");
  const amounts = purchaseTotals(order.items.map(item => {
    const line = input.items.find(line => line.id === item.id)!;
    moneyCents(line.unitPrice);
    return { quantity: item.quantity, unitPrice: line.unitPrice, product: { importReference: { priceExcludesVat: line.basis === "EXCLUDED" } } };
  }));
  const shipping = moneyCents(input.shipping) / 100;
  moneyCents(amounts.net.toFixed(2));
  moneyCents((amounts.total + shipping).toFixed(2));
  if (isPickup(order.deliveryMethod) && shipping !== 0) throw Error("La recolección debe conservar costo cero.");
  return { net: amounts.net, tax: amounts.tax, merchandise: amounts.total, shipping, total: Number((amounts.total + shipping).toFixed(2)) };
}
