import { cookies } from "next/headers";
import { getCurrentUser } from "@/lib/auth";
import { DATABASE_ENABLED, DEMO_MODE } from "@/lib/config";
import { CART_COOKIE } from "@/lib/constants";
import { saveOrderReceipt } from "@/lib/receipt-service";
export { TRANSFER_RECEIPT_MAX_SIZE_BYTES, TRANSFER_RECEIPT_ALLOWED_MIME_TYPES } from "@/lib/receipt-service";

export function getTransferReceiptErrorMessage(code?: string | null) {
  switch(code) {
    case "missing-file": return "Selecciona un comprobante antes de enviarlo.";
    case "invalid-type": return "Formato o contenido no permitido para el comprobante.";
    case "too-large": return "El comprobante excede el límite de 5 MB.";
    case "order-not-found": return "Pedido no disponible para esta cuenta.";
    case "order-pending": return "El pedido sigue pendiente de confirmación comercial.";
    case "private-storage": return "No se pudo guardar el comprobante privado. Reintenta o contacta al equipo comercial.";
    default: return "No fue posible cargar el comprobante. Revisa el estado del pedido e intenta nuevamente.";
  }
}

export async function processTransferReceiptUpload(input: { orderNumber: string; reference?: string; receipt: FormDataEntryValue | null }) {
  try {
    if(DEMO_MODE || !DATABASE_ENABLED) throw Error("La carga privada solo está disponible en modo real.");
    if(!(input.receipt instanceof File)) throw Error("Selecciona un comprobante antes de enviarlo.");
    const result=await saveOrderReceipt({orderNumber:input.orderNumber,receipt:input.receipt,actor:await getCurrentUser(),sessionId:(await cookies()).get(CART_COOKIE)?.value});
    return {ok:true as const,...result,receiptUrl:`/api/orders/${encodeURIComponent(result.orderNumber)}/receipt`};
  } catch(error) {
    return {ok:false as const,code:"private-storage",message:error instanceof Error && error.name==="Error" && !("code" in error) ? error.message : "No se pudo guardar el comprobante privado. El estado no cambió."};
  }
}
