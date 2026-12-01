import { createHash } from "node:crypto";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { commercialInputSchema, proposalFrom, reviewedAmounts, transferConfigurationIssues, bankFromSettings, type Proposal } from "@/lib/commercial-review";
import { referenceObject } from "@/lib/sales";
import { privateReceiptsConfigured } from "@/lib/private-receipt-store";
import { ownsPurchase } from "@/lib/order-ownership";

type Actor = { id: string; role: string } | null;
const include = { items: true, customer: true, checkoutRecord: true, payment: true } as const;
async function serial<T>(work: (tx: Prisma.TransactionClient) => Promise<T>) {
  for (let retry = 0; retry < 3; retry++) {
    try { return await prisma.$transaction(work, { isolationLevel: "Serializable", timeout: 15000 }); }
    catch (error) { if (error && typeof error === "object" && "code" in error && ["P2034", "P2002"].includes(String(error.code)) && retry < 2) continue; throw error; }
  }
  throw Error("Reintenta la confirmación.");
}
async function admin(tx: Prisma.TransactionClient, actor: Actor) {
  const user = actor && await tx.user.findUnique({ where: { id: actor.id } });
  if (!user || !["ADMIN", "SUPERADMIN"].includes(user.role)) throw Error("Solo Admin y SuperAdmin pueden confirmar comercialmente.");
  return user;
}
async function versioned(tx: Prisma.TransactionClient, record: { orderId: string; version: number }, snapshot: unknown) {
  const result = await tx.checkoutRecord.updateMany({ where: { orderId: record.orderId, version: record.version }, data: { snapshot: snapshot as Prisma.InputJsonValue, version: { increment: 1 } } });
  if (result.count !== 1) throw Error("El pedido cambió. Recarga antes de confirmar.");
}
export async function saveCommercialProposal(raw: unknown, actor: Actor) {
  const input = commercialInputSchema.parse(raw);
  return serial(async tx => {
    const user = await admin(tx, actor);
    const order = await tx.order.findUniqueOrThrow({ where: { id: input.orderId }, include });
    const record = order.checkoutRecord;
    if (!record) throw Error("Sin registro de checkout: requiere revisión de compatibilidad, no se inicializa automáticamente.");
    if (Number(order.discount) !== 0) throw Error("Este pedido tiene descuentos previos y requiere una revisión de compatibilidad; no se recalcula automáticamente.");
    if (["CANCELLED", "SHIPPED", "DELIVERED"].includes(order.status)) throw Error("Este pedido no admite una nueva revisión comercial.");
    const snapshot = referenceObject(record.snapshot), previous = proposalFrom(snapshot);
    const digest = createHash("sha256").update(JSON.stringify({ items: [...input.items].sort((a,b)=>a.id.localeCompare(b.id)), shipping: input.shipping, shippingSource: input.shippingSource })).digest("hex");
    if (previous?.digest === digest) return { repeated: true, revision: previous.revision };
    if (snapshot.paymentReady === true || order.payment) throw Error("La transferencia ya está habilitada. No se cambian importes ni pagos existentes mediante esta acción.");
    if (record.version !== input.version) throw Error("La revisión cambió. Recarga el pedido.");
    const amounts = reviewedAmounts(input, order);
    const requiresAcceptance = record.shippingStatus !== "CONFIRMED" || amounts.net !== Number(order.subtotal) || amounts.tax !== Number(order.tax) || amounts.shipping !== Number(record.shippingCost ?? 0) || amounts.total !== Number(order.total) || input.items.some(line => Number(line.unitPrice) !== Number(order.items.find(item=>item.id===line.id)!.unitPrice));
    const proposal: Proposal = { ...amounts, revision: (previous?.revision || 0) + 1, digest, items: input.items, shippingSource: input.shippingSource, proposedBy: user.id, proposedAt: new Date().toISOString(), requiresAcceptance };
    await versioned(tx, record, { ...snapshot, commercialOriginal: snapshot.commercialOriginal ?? { subtotal: Number(order.subtotal), tax: Number(order.tax), shipping: record.shippingCost === null ? null : Number(record.shippingCost), total: Number(order.total) }, commercial: proposal, paymentReady: false });
    await tx.auditLog.create({ data: { userId: user.id, action: "COMMERCIAL_PROPOSAL_SAVED", entity: "order", entityId: order.id, metadata: { revision: proposal.revision, requiresAcceptance, previousTotal: Number(order.total), proposedTotal: proposal.total } } });
    return { repeated: false, revision: proposal.revision };
  });
}
export async function acceptCommercialProposal(orderId: string, digest: string, actor: Actor, sessionId?: string | null) {
  return serial(async tx => {
    const order = await tx.order.findUniqueOrThrow({ where: { id: orderId }, include });
    const user = actor ? await tx.user.findUnique({ where: { id: actor.id }, include: { customer: true } }) : null;
    if (!ownsPurchase(order, user, sessionId)) throw Error("No puedes aceptar el importe de otro cliente.");
    const record = order.checkoutRecord, proposal = proposalFrom(record?.snapshot);
    if (!record || !proposal || proposal.digest !== digest || ["CANCELLED", "SHIPPED", "DELIVERED"].includes(order.status)) throw Error("La propuesta ya no está disponible. Recarga el pedido.");
    if (proposal.acceptedAt || proposal.confirmedAt) return { repeated: true };
    const snapshot = referenceObject(record.snapshot);
    await versioned(tx, record, { ...snapshot, commercial: { ...proposal, acceptedAt: new Date().toISOString(), acceptedBy: user?.id || "guest-owner-session" } });
    await tx.auditLog.create({ data: { userId: user?.id, action: "COMMERCIAL_PROPOSAL_ACCEPTED", entity: "order", entityId: order.id, metadata: { revision: proposal.revision, total: proposal.total } } });
    return { repeated: false };
  });
}
export async function confirmCommercialPayment(orderId: string, expectedVersion: number, actor: Actor) {
  return serial(async tx => {
    const user = await admin(tx, actor);
    const order = await tx.order.findUniqueOrThrow({ where: { id: orderId }, include });
    const record = order.checkoutRecord;
    if (!record) throw Error("Pedido sin registro compatible: no se habilita automáticamente.");
    const snapshot = referenceObject(record.snapshot), proposal = proposalFrom(snapshot);
    if (snapshot.paymentReady === true && order.payment) return { repeated: true, orderNumber: order.orderNumber };
    if (["CANCELLED", "SHIPPED", "DELIVERED"].includes(order.status)) throw Error("El estado actual no admite habilitar una transferencia nueva.");
    if (record.version !== expectedVersion) throw Error("La revisión cambió. Recarga antes de confirmar.");
    if (!proposal) throw Error("Primero guarda la revisión comercial y sus fuentes.");
    const checked = reviewedAmounts({ orderId, version: expectedVersion, items: proposal.items, shipping: proposal.shipping.toFixed(2), shippingSource: proposal.shippingSource, pricesVerified: true }, order);
    if (checked.net !== proposal.net || checked.tax !== proposal.tax || checked.total !== proposal.total) throw Error("Las cantidades cambiaron. Repite la revisión y aceptación comercial.");
    if (proposal.requiresAcceptance && !proposal.acceptedAt) throw Error("Falta la aceptación del nuevo desglose por el cliente propietario.");
    if (order.payment && order.payment.status !== "PENDING") throw Error("El pago ya está en revisión o resuelto; no se modifica.");
    const settings = Object.fromEntries((await tx.siteSetting.findMany()).map(s=>[s.key,s.value]));
    const issues = transferConfigurationIssues(settings, privateReceiptsConfigured());
    if (issues.length) throw Error(issues.join(" "));
    const bank = bankFromSettings(settings), now = new Date().toISOString();
    await versioned(tx, record, { ...snapshot, pricingConfirmed: true, paymentReady: true, commercial: { ...proposal, confirmedAt: now, confirmedBy: user.id } });
    await tx.checkoutRecord.update({ where: { orderId }, data: { shippingStatus: "CONFIRMED", shippingCost: proposal.shipping, merchandiseGross: proposal.merchandise } });
    for (const line of proposal.items) {
      const item = order.items.find(item=>item.id===line.id);
      if (!item) throw Error("Las líneas cambiaron. Repite la revisión comercial.");
      await tx.orderItem.update({ where: { id: item.id }, data: { unitPrice: line.unitPrice, total: Number((Number(line.unitPrice)*item.quantity).toFixed(2)) } });
    }
    await tx.order.update({ where: { id: orderId }, data: { subtotal: proposal.net, tax: proposal.tax, total: proposal.total } });
    await tx.transferPayment.upsert({ where: { orderId }, create: { orderId, ...bank, reference: order.orderNumber, status: "PENDING" }, update: { ...bank, reference: order.orderNumber } });
    await tx.auditLog.create({ data: { userId: user.id, action: "COMMERCIAL_TRANSFER_ENABLED", entity: "order", entityId: orderId, metadata: { revision: proposal.revision, total: proposal.total, confirmedAt: now } } });
    // No automatic email, payment approval, invoice or fulfillment side effect.
    return { repeated: false, orderNumber: order.orderNumber };
  });
}
