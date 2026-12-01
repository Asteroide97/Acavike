import { randomUUID } from "node:crypto";
import { cookies } from "next/headers";
import Link from "next/link";
import { getCurrentUser } from "@/lib/auth";
import { getCartTotals, getOrCreateCart } from "@/lib/cart";
import { getOrderDetails, getSiteSettingsMap } from "@/lib/site";
import { DEMO_MODE } from "@/lib/config";
import { CART_COOKIE } from "@/lib/constants";
import { ownsPurchase } from "@/lib/order-ownership";
import { proposalFrom, transferEnabled } from "@/lib/commercial-review";
import { acceptCommercialAction } from "@/lib/actions/commercial";
import { ORDER_STATUS_LABELS, TRANSFER_STATUS_LABELS } from "@/lib/constants";
import { parseShippingRules } from "@/lib/checkout-policy";
import { quantityError, referenceObject, salePolicy } from "@/lib/sales";
import { CheckoutForm } from "@/components/auth/checkout-form";
import { EmptyState } from "@/components/ui/empty-state";
import { formatCurrency, formatDate } from "@/lib/utils";
import { uploadTransferReceiptAction } from "@/lib/actions/cart";
import { getTransferReceiptErrorMessage } from "@/lib/transfer-receipts";

export const dynamic = "force-dynamic";
type SearchParams = Promise<Record<string, string | string[] | undefined>>;
const one = (value: string | string[] | undefined) => Array.isArray(value) ? value[0] : value;
export default async function CheckoutPage({ searchParams }: { searchParams: SearchParams }) {
  const params = await searchParams;
  const user = await getCurrentUser();
  const number = one(params.orden);
  if (number) {
    const order = await getOrderDetails(number);
    const record = order && "checkoutRecord" in order ? order.checkoutRecord : null;
    const sessionId = (await cookies()).get(CART_COOKIE)?.value;
    const owns = order && (DEMO_MODE || ownsPurchase(order, user, sessionId));
    if (!order || !owns) return <div className="section-shell py-10"><EmptyState title="Pedido no disponible" description="Inicia sesión con la cuenta del pedido o utiliza la sesión en la que lo creaste." actionHref="/mi-cuenta" actionLabel="Mi cuenta" /></div>;
    const snapshot = referenceObject(record?.snapshot);
    const fiscal = referenceObject(snapshot.fiscal);
    const ready = transferEnabled(order);
    const proposal = proposalFrom(snapshot);
    return <div className="section-shell space-y-6 py-10">
      <h1 className="text-3xl font-bold">Pedido generado: {order.orderNumber}</h1>
      <p>{formatDate(order.createdAt)} · {order.deliveryMethod}</p>
      <p>Estado del pedido: {!ready && order.status === "PENDING_TRANSFER" ? "Pendiente de confirmación comercial" : ORDER_STATUS_LABELS[order.status]}</p>
      {one(params.commercialError) ? <p role="alert">{one(params.commercialError)}</p> : null}
      {proposal && !ready ? <section className="surface space-y-3 p-5" aria-label="Revisión del importe">
        <h2 className="text-xl font-semibold">Revisión del importe</h2>
        <p>Importe que viste al generar el pedido: {formatCurrency(order.total)}</p>
        <ul className="space-y-1">{proposal.items.map(line => {
          const item = order.items.find(item => item.id === line.id);
          return <li key={line.id}>{item?.name || line.id}: {item?.quantity} × {formatCurrency(line.unitPrice)} por unidad {line.basis === "EXCLUDED" ? "sin IVA" : "con IVA"}</li>;
        })}</ul>
        <p>Propuesta: subtotal {formatCurrency(proposal.net)} · IVA {formatCurrency(proposal.tax)} · Envío {formatCurrency(proposal.shipping)} · Total {formatCurrency(proposal.total)}</p>
        {proposal.requiresAcceptance && !proposal.acceptedAt ? <form action={acceptCommercialAction} className="space-y-3">
          <input type="hidden" name="orderId" value={order.id} /><input type="hidden" name="orderNumber" value={order.orderNumber} /><input type="hidden" name="digest" value={proposal.digest} />
          <p>El desglose ha cambiado. Aceptarlo no realiza ni confirma un pago.</p>
          <button className="public-btn">Aceptar nuevo importe y desglose</button>
        </form> : <p>{proposal.acceptedAt ? "Aceptación recibida. Falta la confirmación final del equipo comercial." : "El equipo debe habilitar la transferencia. No transfieras todavía."}</p>}
      </section> : null}
      <div className="grid gap-6 lg:grid-cols-2">
        <section className="surface space-y-3 p-5"><h2 className="text-xl font-semibold">Productos</h2>{order.items.map(item => <p key={item.id}>{item.quantity} × {item.name} · {item.sku} · {formatCurrency(item.total)}</p>)}
          <p>Mercancía sin IVA: {formatCurrency(record ? order.subtotal : Number(order.subtotal) - Number(order.tax))}</p><p>IVA: {formatCurrency(order.tax)}</p>
          <p>Envío: {record?.shippingStatus === "CONFIRMED" ? formatCurrency(record.shippingCost ?? 0) : "Envío por cotizar"}</p>
          <p className="font-bold">{record?.shippingStatus === "CONFIRMED" ? "Total con envío" : "Importe provisional de mercancía"}: {formatCurrency(order.total)}</p>
          {snapshot.pricingConfirmed === false ? <p>La base fiscal de algunos precios requiere confirmación comercial antes de pagar.</p> : null}
          {record?.billingStatus === "PENDING" ? <div className="border-t pt-3"><h2 className="font-semibold">Solicitud de factura recibida</h2><p>{String(fiscal.rfc || "")} · {String(fiscal.legalName || "")}</p><p>CP {String(fiscal.postalCode || "")} · Régimen {String(fiscal.regime || "")} · Uso {String(fiscal.usage || "")}</p><p>El equipo de Acavike revisará la solicitud. No se ha emitido una factura.</p></div> : null}
        </section>
        <section className="surface space-y-4 p-5">
          {ready && order.payment ? <>
            <h2 className="text-xl font-semibold">Instrucciones de transferencia</h2>
            <p>Pago: {TRANSFER_STATUS_LABELS[order.payment.status]}</p>
            <p>Banco: {order.payment.bankName}</p><p>Beneficiario: {order.payment.beneficiary}</p><p>CLABE: {order.payment.clabe}</p><p>Referencia: {order.payment.reference}</p><p>Total confirmado: {formatCurrency(order.total)}</p>
            {one(params.receipt) ? <p role="status">Comprobante recibido.</p> : null}
            {one(params.receiptError) ? <p role="alert">{one(params.receiptMessage) || getTransferReceiptErrorMessage(one(params.receiptError))}</p> : null}
            {["PENDING", "REJECTED"].includes(order.payment.status) ? <form action={uploadTransferReceiptAction} className="space-y-3">
              <input type="hidden" name="orderNumber" value={order.orderNumber} /><input type="hidden" name="redirectTo" value={`/checkout?orden=${order.orderNumber}`} />
              <label className="block">Referencia<input className="public-input" name="reference" defaultValue={order.payment.reference || order.orderNumber} /></label>
              <label className="block">Comprobante<input className="block w-full" type="file" name="receipt" accept=".pdf,.jpg,.jpeg,.png,.webp" /></label><button className="public-btn">Enviar comprobante</button>
            </form> : <p>{order.payment.status === "IN_REVIEW" ? "Tu comprobante está en revisión. No es necesario volver a enviarlo." : "El pago ya fue revisado; no se admiten más comprobantes."}</p>}
          </> : <><h2 className="text-xl font-semibold">Confirmación comercial pendiente</h2><p>{record?.shippingStatus !== "CONFIRMED" ? "Envío por cotizar. No realices una transferencia hasta que confirmemos el flete y el importe definitivo." : "El equipo debe verificar la configuración de pago y los precios antes de habilitar la transferencia."}</p></>}
        </section>
      </div>
      <Link href="/catalogo" className="public-btn-outline">Seguir comprando</Link>
    </div>;
  }
  const [cart, settings] = await Promise.all([getOrCreateCart(user?.id), getSiteSettingsMap()]);
  if (!cart.items.length) return <div className="section-shell py-10"><EmptyState title="No hay productos para checkout" description="Agrega productos al carrito." actionHref="/catalogo" actionLabel="Ir al catálogo" /></div>;
  const totals = getCartTotals(cart);
  const errors = cart.items.map(item => quantityError(item.product, item.quantity)).filter(Boolean);
  return <div className="section-shell space-y-6 py-10">
    <h1 className="text-3xl font-bold">Confirma tu pedido</h1>
    {errors.length ? <div role="alert" className="rounded-xl bg-amber-50 p-4">{errors.map((error, index) => <p key={index}>{error}</p>)}<Link href="/carrito" className="underline">Corregir cantidades en el carrito</Link></div> : null}
    <CheckoutForm checkoutKey={randomUUID()} isAuthenticated={Boolean(user)} blocked={Boolean(errors.length)}
      amounts={{ net: totals.net, tax: totals.tax, total: totals.total }} shippingRules={parseShippingRules(settings["shipping.rates"])}
      forceShippingQuote={cart.items.some(item => salePolicy(item.product).shippingQuoteRequired)}
      pickup={{ address: settings["pickup.address"], hours: settings["pickup.hours"], instructions: settings["pickup.instructions"] }}
      defaultValues={{ name: user?.customer?.name || user?.name || "", email: user?.email || "", phone: user?.customer?.phone || "", companyName: user?.customer?.companyName || "", address: user?.customer?.address || "" }} />
  </div>;
}
