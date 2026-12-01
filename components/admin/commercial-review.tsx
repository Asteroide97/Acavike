import type { Prisma } from "@prisma/client";
import { commercialIssues, proposalFrom, transferEnabled } from "@/lib/commercial-review";
import { privateReceiptsConfigured } from "@/lib/private-receipt-store";
import { getSiteSettingsMap } from "@/lib/site";
import { referenceObject } from "@/lib/sales";
import { formatCurrency } from "@/lib/utils";
import { saveCommercialAction, confirmCommercialAction } from "@/lib/actions/commercial";

type Order = Prisma.OrderGetPayload<{ include: { items: true; checkoutRecord: true; payment: true } }>;
export async function CommercialReview({ order }: { order: Order }) {
  const record = order.checkoutRecord;
  if (!record) return <section className="surface p-5"><h2 className="text-xl font-semibold">Confirmación comercial</h2><p>Pedido anterior sin registro de checkout. Requiere revisión de compatibilidad; no se reconstruye automáticamente.</p></section>;
  const proposal = proposalFrom(record.snapshot);
  const ready = transferEnabled(order);
  const issues = ready ? [] : commercialIssues(order, await getSiteSettingsMap(), privateReceiptsConfigured());
  const original = referenceObject(record.snapshot);
  const originalItems = Array.isArray(original.items) ? original.items.map(referenceObject) : [];
  return <section className="surface min-w-0 space-y-4 break-words p-5" aria-label="Confirmación comercial">
    <h2 className="text-xl font-semibold">Confirmación comercial</h2>
    <p>{ready ? "Transferencia habilitada; esto no acredita el pago ni autoriza surtido." : "Pendiente de confirmación comercial. Guardar operación no habilita el pago."}</p>
    {issues.length ? <ul className="list-disc space-y-1 rounded-xl bg-amber-50 p-5 pl-9">{issues.map(issue => <li key={issue}>{issue}</li>)}</ul> : null}
    <p>Desglose actual: subtotal {formatCurrency(order.subtotal)} · IVA {formatCurrency(order.tax)} · Envío {record.shippingStatus === "CONFIRMED" ? formatCurrency(record.shippingCost ?? 0) : "por confirmar"} · Total {formatCurrency(order.total)}</p>
    {proposal ? <div className="rounded-xl border p-4" data-commercial-proposal>
      <p className="font-semibold">Revisión {proposal.revision}: subtotal {formatCurrency(proposal.net)} · IVA {formatCurrency(proposal.tax)} · Envío {formatCurrency(proposal.shipping)} · Total {formatCurrency(proposal.total)}</p>
      <p>Revisó: {proposal.proposedBy} · {proposal.proposedAt}</p>
      <p>{proposal.requiresAcceptance ? proposal.acceptedAt ? `Aceptado por ${proposal.acceptedBy} · ${proposal.acceptedAt}` : "Falta aceptación del cliente en el detalle de su pedido." : "El importe y desglose no cambian; no requiere nueva aceptación."}</p>
      {proposal.confirmedAt ? <p>Confirmó: {proposal.confirmedBy} · {proposal.confirmedAt}</p> : null}
    </div> : null}
    {!ready ? <>
      <form action={saveCommercialAction} className="space-y-4">
        <input type="hidden" name="orderId" value={order.id} /><input type="hidden" name="version" value={record.version} />
        <p>Verifica cada precio y base fiscal con una fuente autorizada. Solo se modifica este pedido, nunca el catálogo.</p>
        {order.items.map(item => {
          const reviewed = proposal?.items.find(line => line.id === item.id);
          const source = originalItems.find(line => line.sku === item.sku);
          return <fieldset key={item.id} className="grid min-w-0 gap-3 rounded-xl border p-4 md:grid-cols-3">
            <legend className="px-2 font-semibold">{item.name} · {item.sku} · {item.quantity} unidades</legend>
            <input type="hidden" name="lineId" value={item.id} />
            <label>Precio unitario<input className="public-input" type="number" min="0" step="0.01" name={`price:${item.id}`} defaultValue={reviewed?.unitPrice ?? Number(item.unitPrice).toFixed(2)} required /></label>
            <label>Base fiscal<select className="public-input" name={`basis:${item.id}`} defaultValue={reviewed?.basis ?? (typeof source?.priceExcludesVat === "boolean" ? source.priceExcludesVat ? "EXCLUDED" : "INCLUDED" : "")} required><option value="" disabled>Seleccionar base verificada</option><option value="INCLUDED">Precio con IVA</option><option value="EXCLUDED">Precio sin IVA</option></select></label>
            <label>Fuente autorizada<input className="public-input" name={`source:${item.id}`} minLength={3} maxLength={500} defaultValue={reviewed?.source ?? ""} required /></label>
          </fieldset>;
        })}
        <div className="grid gap-3 md:grid-cols-2">
          <label>Envío confirmado (MXN)<input className="public-input" name="shipping" type="number" min="0" step="0.01" defaultValue={proposal?.shipping ?? (record.shippingStatus === "CONFIRMED" ? Number(record.shippingCost ?? 0) : "")} required /></label>
          <label>Fuente de confirmación del envío<input className="public-input" name="shippingSource" minLength={3} maxLength={500} defaultValue={proposal?.shippingSource ?? ""} required /></label>
        </div>
        <label className="flex gap-2"><input type="checkbox" name="pricesVerified" required />Confirmo que verifiqué precios, base de IVA y envío con fuentes autorizadas.</label>
        <button className="public-btn-outline">Guardar revisión comercial</button>
      </form>
      <form action={confirmCommercialAction}>
        <input type="hidden" name="orderId" value={order.id} /><input type="hidden" name="version" value={record.version} />
        <button className="public-btn disabled:opacity-50" disabled={issues.length > 0}>Confirmar importe y habilitar transferencia</button>
      </form>
    </> : null}
  </section>;
}
