import { createHash, randomUUID } from "node:crypto";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { ownsPurchase } from "@/lib/order-ownership";
import { referenceObject } from "@/lib/sales";
import { privateReceiptsConfigured, savePrivateReceipt } from "@/lib/private-receipt-store";

export const TRANSFER_RECEIPT_MAX_SIZE_BYTES = 5 * 1024 * 1024;
export const TRANSFER_RECEIPT_ALLOWED_MIME_TYPES = new Set(["application/pdf", "image/jpeg", "image/png", "image/webp"]);
export function validateReceiptBytes(bytes: Uint8Array, type: string) {
  const b = Buffer.from(bytes);
  if (type === "image/png") return b.length >= 24 && b.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])) && b.includes(Buffer.from("IEND"));
  if (type === "image/jpeg") return b.length >= 4 && b[0]===255 && b[1]===216 && b[b.length-2]===255 && b[b.length-1]===217;
  if (type === "image/webp") return b.length >= 12 && b.toString("ascii",0,4)==="RIFF" && b.toString("ascii",8,12)==="WEBP";
  if (type === "application/pdf") return b.toString("ascii",0,5)==="%PDF-" && b.includes(Buffer.from("%%EOF")) && !/\/(JavaScript|JS|Launch|EmbeddedFile)\b/i.test(b.toString("latin1"));
  return false;
}
export type ReceiptActor = { id: string; customer?: { id: string } | null } | null;
export async function saveOrderReceipt(input: { orderNumber: string; receipt: File; actor: ReceiptActor; sessionId?: string | null }) {
  if (!input.receipt.size) throw Error("Selecciona un comprobante antes de enviarlo.");
  if (input.receipt.size > TRANSFER_RECEIPT_MAX_SIZE_BYTES) throw Error("El comprobante excede el límite de 5 MB.");
  if (!TRANSFER_RECEIPT_ALLOWED_MIME_TYPES.has(input.receipt.type)) throw Error("Formato no permitido. Aceptamos PDF, JPG, PNG o WEBP.");
  const bytes = new Uint8Array(await input.receipt.arrayBuffer());
  if (!validateReceiptBytes(bytes,input.receipt.type)) throw Error("El contenido del archivo no corresponde a un comprobante válido del formato indicado.");
  const order = await prisma.order.findUnique({ where: { orderNumber: input.orderNumber }, include: { customer: true, checkoutRecord: true, payment: true } });
  if (!order || !ownsPurchase(order,input.actor,input.sessionId)) throw Error("Pedido no disponible para esta cuenta.");
  const record = order.checkoutRecord, payment = order.payment;
  if (!record || !payment || record.shippingStatus!=="CONFIRMED" || referenceObject(record.snapshot).paymentReady!==true) throw Error("El pedido sigue pendiente de confirmación comercial. No adjuntes ni realices una transferencia todavía.");
  if (!["PENDING","REJECTED","IN_REVIEW"].includes(payment.status) || ["CANCELLED","SHIPPED","DELIVERED"].includes(order.status)) throw Error("El estado del pedido o pago no permite otro comprobante.");
  const digest = createHash("sha256").update(bytes).digest("hex");
  const previous = referenceObject(referenceObject(record.snapshot).privateReceipt);
  if (payment.status==="IN_REVIEW" && previous.digest===digest) return { orderId:order.id,orderNumber:order.orderNumber,repeated:true };
  if (payment.status==="IN_REVIEW") throw Error("Ya hay un comprobante en revisión. Espera la respuesta del equipo.");
  if (!privateReceiptsConfigured()) throw Error("Almacenamiento privado de comprobantes no configurado. Contacta al equipo comercial.");
  const ext = ({"image/png":"png","image/jpeg":"jpg","image/webp":"webp","application/pdf":"pdf"} as Record<string,string>)[input.receipt.type];
  const pathname=`receipts/${order.id}/${randomUUID()}.${ext}`;
  try { await savePrivateReceipt(pathname,bytes,input.receipt.type); } catch { throw Error("No se pudo guardar el comprobante en almacenamiento privado. Intenta de nuevo; el estado no cambió."); }
  return prisma.$transaction(async tx=>{
    const current=await tx.order.findUniqueOrThrow({where:{id:order.id},include:{payment:true,checkoutRecord:true}});
    const snapshot=referenceObject(current.checkoutRecord?.snapshot), oldReceipt=referenceObject(snapshot.privateReceipt);
    if (current.payment?.status==="IN_REVIEW" && oldReceipt.digest===digest) return {orderId:order.id,orderNumber:order.orderNumber,repeated:true};
    if (!current.checkoutRecord || current.checkoutRecord.version!==record.version || snapshot.paymentReady!==true || !current.payment || !["PENDING","REJECTED"].includes(current.payment.status) || ["CANCELLED","SHIPPED","DELIVERED"].includes(current.status)) throw Error("El pedido cambió durante la carga. Recarga para comprobar su estado.");
    const updated=await tx.checkoutRecord.updateMany({where:{orderId:order.id,version:record.version},data:{version:{increment:1},snapshot:{...snapshot,privateReceipt:{pathname,contentType:input.receipt.type,size:bytes.length,digest,uploadedAt:new Date().toISOString(),uploadedBy:input.actor?.id || "guest-owner-session"}} as Prisma.InputJsonValue}});
    if(updated.count!==1)throw Error("El comprobante cambió. Recarga el pedido.");
    await tx.transferPayment.update({where:{orderId:order.id},data:{receiptUrl:`/api/orders/${encodeURIComponent(order.orderNumber)}/receipt`,reference:payment.reference || order.orderNumber,status:"IN_REVIEW"}});
    // Receipt submission never approves payment or releases warehouse operation.
    if (["PENDING_TRANSFER","RECEIPT_UPLOADED","PAYMENT_REJECTED"].includes(current.status)) await tx.order.update({where:{id:order.id},data:{status:"RECEIPT_UPLOADED"}});
    await tx.auditLog.create({data:{userId:input.actor?.id,action:"TRANSFER_RECEIPT_UPLOADED",entity:"order",entityId:order.id,metadata:{orderNumber:order.orderNumber,private:true}}});
    return {orderId:order.id,orderNumber:order.orderNumber,repeated:false};
  },{isolationLevel:"Serializable"});
}
