import { isNineFootSheet, priceLabel, salePolicy } from "@/lib/sales";
import { formatCurrency } from "@/lib/utils";

export function NineFootSalePrice({ product }: { product: { sku: string; alegraId?: string | null; unit: string; price: unknown; importReference?: unknown } }) {
  if (!isNineFootSheet(product)) return null;
  const policy = salePolicy(product);
  if (policy.blocked) return <p className="mt-2 text-xs text-amber-900">Precio de referencia; unidad y presentación por confirmar.</p>;
  const piece = policy.unit.toLowerCase() === "pieza";
  return <div className="mt-2 space-y-1 text-xs text-slate-700">
    <p>{piece ? "Por pieza" : policy.piecesPerPackage ? `Paquete de ${policy.piecesPerPackage} piezas` : `Por ${policy.unit}`}: {formatCurrency(Number(product.price))} · {priceLabel(product)}</p>
    {piece ? <p>{policy.minimum} piezas: <strong>{formatCurrency(Number(product.price) * policy.minimum)}</strong> · {priceLabel(product)}</p> : null}
  </div>;
}
