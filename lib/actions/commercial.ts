"use server";
import { cookies } from "next/headers";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { DEMO_MODE, DATABASE_ENABLED } from "@/lib/config";
import { CART_COOKIE } from "@/lib/constants";
import { acceptCommercialProposal, confirmCommercialPayment, saveCommercialProposal } from "@/lib/repositories/commercial";

function refreshOrders() { revalidatePath("/admin/pedidos"); revalidatePath("/admin/pagos"); revalidatePath("/mis-pedidos"); revalidatePath("/checkout"); }
function message(error: unknown) { return error instanceof Error && error.name === "Error" && !("code" in error) ? error.message : "No se pudo guardar la revisión. Revisa los campos y recarga el pedido."; }
export async function saveCommercialAction(formData: FormData) {
  const orderId = String(formData.get("orderId") || ""); let error = "";
  try {
    if (DEMO_MODE || !DATABASE_ENABLED) throw Error("Modo demo: la revisión no se guarda.");
    const items = formData.getAll("lineId").map(value => { const id = String(value); return { id, unitPrice: String(formData.get(`price:${id}`) || ""), basis: String(formData.get(`basis:${id}`) || ""), source: String(formData.get(`source:${id}`) || "") }; });
    await saveCommercialProposal({ orderId, version: Number(formData.get("version")), items, shipping: String(formData.get("shipping") || ""), shippingSource: String(formData.get("shippingSource") || ""), pricesVerified: formData.get("pricesVerified") === "on" }, await getCurrentUser());
    refreshOrders();
  } catch (value) { error = message(value); }
  redirect(`/admin/pedidos/${encodeURIComponent(orderId)}?${error ? `error=${encodeURIComponent(error)}` : "saved=1"}`);
}
export async function confirmCommercialAction(formData: FormData) {
  const orderId = String(formData.get("orderId") || ""); let error = "";
  try { if (DEMO_MODE || !DATABASE_ENABLED) throw Error("Modo demo: no se habilita una transferencia real."); await confirmCommercialPayment(orderId, Number(formData.get("version")), await getCurrentUser()); refreshOrders(); }
  catch (value) { error = message(value); }
  redirect(`/admin/pedidos/${encodeURIComponent(orderId)}?${error ? `error=${encodeURIComponent(error)}` : "saved=1"}`);
}
export async function acceptCommercialAction(formData: FormData) {
  const orderId = String(formData.get("orderId") || ""), number = String(formData.get("orderNumber") || ""); let error = "";
  try { if (DEMO_MODE || !DATABASE_ENABLED) throw Error("Modo demo: aceptación simulada no guardada."); await acceptCommercialProposal(orderId, String(formData.get("digest") || ""), await getCurrentUser(), (await cookies()).get(CART_COOKIE)?.value); refreshOrders(); }
  catch (value) { error = message(value); }
  redirect(`/checkout?orden=${encodeURIComponent(number)}${error ? `&commercialError=${encodeURIComponent(error)}` : ""}`);
}
