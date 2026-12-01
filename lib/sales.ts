import { z } from "zod";

export const saleRulesSchema = z.object({
  unit: z.string().trim().min(1).max(40),
  piecesPerPackage: z.number().int().positive().nullable(),
  minimum: z.number().int().positive().max(2147483647),
  increment: z.number().int().positive().max(2147483647),
  source: z.string().trim().min(3).max(500),
  verified: z.literal(true),
  stockInSaleUnits: z.literal(true),
  shippingQuoteRequired: z.boolean().default(false),
}).superRefine((value, ctx) => {
  if (value.minimum % value.increment) ctx.addIssue({ code: "custom", path: ["minimum"], message: "El mínimo debe ser múltiplo del incremento." });
  if (/^(caja|paquete)$/i.test(value.unit) && !value.piecesPerPackage) ctx.addIssue({ code: "custom", path: ["piecesPerPackage"], message: "Indica el contenido confirmado del paquete o caja." });
});

export function referenceObject(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

type SaleProduct = { sku: string; unit: string; importReference?: unknown; stock?: number; alegraId?: string | null };
export const isNineFootSheet = (product: Pick<SaleProduct, "sku" | "alegraId">) => product.sku === "ACV-C0C1B4636F3F42AB" || product.alegraId === "176";
const pendingSkus = new Set(["ACV-5B32CF868BBB4DC6", "ACV-A473D48D319242D6", "ACV-C0C1B4636F3F42AB"]);

export function salePolicy(product: SaleProduct) {
  const reference = referenceObject(product.importReference);
  const parsed = saleRulesSchema.safeParse(reference.saleRules);
  const required = pendingSkus.has(product.sku) || reference.saleRules !== undefined ||
    (["70", "71", "131", "168", "176"].includes(String(product.alegraId || "")));
  const incompatible176 = isNineFootSheet(product) && parsed.success && (
    parsed.data.unit.toLowerCase() === "pieza"
      ? parsed.data.minimum !== 300 || parsed.data.increment !== 300
      : !/^(paquete|caja)$/i.test(parsed.data.unit) || parsed.data.piecesPerPackage !== 300 || parsed.data.minimum !== 1 || parsed.data.increment !== 1
  );
  const blocked = incompatible176 || (!parsed.success && (required || (reference.priceExcludesVat === true && /^(caja|paquete|por confirmar)$/i.test(product.unit))));
  const rule = parsed.success && !blocked ? parsed.data : null;
  return {
    minimum: rule?.minimum ?? 1, increment: rule?.increment ?? 1,
    unit: rule?.unit || product.unit || "pieza", piecesPerPackage: rule?.piecesPerPackage ?? null,
    shippingQuoteRequired: parsed.success ? parsed.data.shippingQuoteRequired : false,
    quotationOnly: isNineFootSheet(product) && blocked,
    catalogButtonLabel: isNineFootSheet(product) && rule?.unit.toLowerCase() === "pieza" ? `Agregar ${rule.minimum} piezas` : undefined,
    blocked, message: blocked ? isNineFootSheet(product) ? "Solo cotización: falta confirmar si el precio y el inventario corresponden a una hoja o a un paquete de 300 piezas." : "Presentación y cantidades pendientes de confirmar. Solicita una cotización." : "",
  };
}

export function quantityError(product: SaleProduct, quantity: number, allowRemoval = false) {
  if (allowRemoval && quantity === 0) return null;
  const policy = salePolicy(product);
  if (policy.blocked) return `${product.sku}: ${policy.message}`;
  if (!Number.isSafeInteger(quantity) || quantity < policy.minimum || quantity % policy.increment !== 0) {
    return `${product.sku}: compra mínima de ${policy.minimum} ${policy.unit}; cantidades en múltiplos de ${policy.increment}. Corrige la cantidad, no se redondeará automáticamente.`;
  }
  if (product.stock !== undefined && quantity > product.stock) return `${product.sku}: hay ${product.stock} ${policy.unit} disponibles; ajusta la cantidad o solicita cotización.`;
  return null;
}

export function priceExcludesVat(product: { importReference?: unknown }) {
  return referenceObject(product.importReference).priceExcludesVat === true;
}
export function priceLabel(product: { importReference?: unknown }) {
  return priceExcludesVat(product) ? "Precio sin IVA" : "Precio con IVA (cálculo actual)";
}

export function purchaseTotals(items: ReadonlyArray<{ quantity: number; unitPrice: unknown; product: { importReference?: unknown } }>, discount = 0) {
  let exclusive = 0, inclusive = 0;
  for (const item of items) {
    // Extend the original unit price first. Never convert/round a unit price before multiplying.
    const line = Number(item.unitPrice) * item.quantity;
    if (priceExcludesVat(item.product)) exclusive += line; else inclusive += line;
  }
  const merchandise = Number((exclusive + inclusive).toFixed(2));
  if (discount) {
    // Preserve the existing discount behavior; no new discount allocation policy is invented.
    const total = Number(Math.max(merchandise - discount, 0).toFixed(2));
    const tax = Number((total * 16 / 116).toFixed(2));
    return { merchandise, net: Number((total - tax).toFixed(2)), tax, total, mixedDiscountPending: exclusive > 0 };
  }
  const tax = Number((exclusive * 0.16 + inclusive * 16 / 116).toFixed(2));
  const total = Number((merchandise + Number((exclusive * 0.16).toFixed(2))).toFixed(2));
  return { merchandise, net: Number((total - tax).toFixed(2)), tax, total, mixedDiscountPending: false };
}
