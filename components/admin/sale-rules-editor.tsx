import type { Product } from "@prisma/client";
import { saveSaleRulesAction } from "@/lib/actions/admin";
import { referenceObject, saleRulesSchema } from "@/lib/sales";

export function SaleRulesEditor({ product }: { product: Product }) {
  const parsed = saleRulesSchema.safeParse(referenceObject(product.importReference).saleRules);
  const value = parsed.success ? parsed.data : null;
  return <form action={saveSaleRulesAction} className="space-y-3 rounded-xl border bg-white p-5 text-sm">
    <h2 className="text-lg font-semibold">Presentación y cantidades de venta</h2>
    <p>Solo confirma datos de una fuente aprobada. El stock y el precio deben corresponder a la unidad de venta; aquí no se convierten ni se modifican.</p>
    <input type="hidden" name="productId" value={product.id} />
    <label className="block">Unidad de venta<input required className="public-input" name="saleUnit" defaultValue={value?.unit || ""} placeholder="rollo, pieza, caja o paquete" /></label>
    <label className="block">Piezas por paquete/caja (si aplica)<input className="public-input" type="number" min="1" name="salePieces" defaultValue={value?.piecesPerPackage ?? ""} /></label>
    <label className="block">Cantidad mínima<input required className="public-input" type="number" min="1" name="saleMinimum" defaultValue={value?.minimum ?? ""} /></label>
    <label className="block">Incremento/múltiplo<input required className="public-input" type="number" min="1" name="saleIncrement" defaultValue={value?.increment ?? ""} /></label>
    <label className="block">Fuente aprobada<input required className="public-input" name="saleSource" defaultValue={value?.source || ""} /></label>
    <label className="flex gap-2"><input type="checkbox" name="saleShippingQuote" defaultChecked={value?.shippingQuoteRequired} />Requiere cotización de flete (por dimensiones u otra condición)</label>
    <label className="flex gap-2"><input type="checkbox" name="saleVerified" required defaultChecked={Boolean(value)} />Presentación y cantidades verificadas</label>
    <label className="flex gap-2"><input type="checkbox" name="saleStockUnits" required defaultChecked={Boolean(value)} />Precio e inventario ya expresados en esta unidad de venta; no requieren conversión</label>
    <button className="public-btn">Guardar reglas de venta</button>
  </form>;
}
