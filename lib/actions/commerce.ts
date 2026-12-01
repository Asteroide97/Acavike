"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { createSession, getCurrentUser } from "@/lib/auth";
import { logAuditEntry } from "@/lib/audit";
import { getOrCreateCartForMutation } from "@/lib/cart";
import { DATABASE_CONFIG_ERROR, DATABASE_ENABLED, DEMO_MODE } from "@/lib/config";
import { demoOrders, demoQuotes } from "@/lib/demo-data";
import { notifyOrderGenerated } from "@/lib/notifications";
import { prisma } from "@/lib/prisma";
import { makeQuoteNumber } from "@/lib/site";
import { processTransferReceiptUpload } from "@/lib/transfer-receipts";
import { parseLines } from "@/lib/utils";
import { checkoutSchema, contactSchema, quickQuoteSchema } from "@/lib/validators";

type ContactActionResult =
  | { success: false; error: string }
  | { success: true };

type QuickQuoteActionResult =
  | { success: false; error: string }
  | { success: true; quoteNumber: string };

type CheckoutActionResult =
  | { success: false; error: string }
  | { success: true; orderNumber: string };

function appendSearchParam(pathname: string, params: Record<string, string>) {
  const searchParams = new URLSearchParams(params);
  return `${pathname}${pathname.includes("?") ? "&" : "?"}${searchParams.toString()}`;
}

export async function addToCartAction(formData: FormData) {
  const { addToCartAction: add } = await import("@/lib/actions/cart");
  return add(formData);
}

export async function updateCartItemAction(formData: FormData) {
  const { updateCartItemAction: update } = await import("@/lib/actions/cart");
  return update(formData);
}

export async function removeCartItemAction(formData: FormData) {
  if (DEMO_MODE) {
    redirect("/carrito?demo=1");
  }

  if (!DATABASE_ENABLED) {
    redirect("/carrito?error=configuracion");
  }

  const itemId = String(formData.get("itemId") ?? "");
  await prisma.cartItem.delete({ where: { id: itemId } }).catch(() => null);
  revalidatePath("/carrito");
  revalidatePath("/checkout");
  redirect("/carrito");
}

export async function clearCartAction() {
  if (DEMO_MODE) {
    redirect("/carrito?demo=1");
  }

  if (!DATABASE_ENABLED) {
    redirect("/carrito?error=configuracion");
  }

  const user = await getCurrentUser();
  const cart = await getOrCreateCartForMutation(user?.id);
  await prisma.cartItem.deleteMany({
    where: { cartId: cart.id },
  });
  revalidatePath("/carrito");
  revalidatePath("/checkout");
  redirect("/carrito");
}

export async function submitContactMessageAction(input: unknown): Promise<ContactActionResult> {
  const parsed = contactSchema.safeParse(input);

  if (!parsed.success) {
    return { success: false, error: parsed.error.issues[0]?.message ?? "No fue posible enviar el mensaje." };
  }

  if (DEMO_MODE) {
    return { success: true };
  }

  if (!DATABASE_ENABLED) {
    return {
      success: false,
      error: DATABASE_CONFIG_ERROR ?? "La base de datos no esta configurada.",
    };
  }

  await prisma.contactMessage.create({
    data: parsed.data,
  });

  return { success: true };
}

export async function submitQuickQuoteAction(input: unknown): Promise<QuickQuoteActionResult> {
  const parsed = quickQuoteSchema.safeParse(input);

  if (!parsed.success) {
    return { success: false, error: parsed.error.issues[0]?.message ?? "No fue posible registrar la solicitud." };
  }

  if (DEMO_MODE) {
    return { success: true, quoteNumber: demoQuotes[0]?.quoteNumber ?? "COT-DEMO" };
  }

  if (!DATABASE_ENABLED) {
    return {
      success: false,
      error: DATABASE_CONFIG_ERROR ?? "La base de datos no esta configurada.",
    };
  }

  const email = parsed.data.email.toLowerCase();
  const requirementLines = parseLines(parsed.data.requirements);

  const customer = await prisma.customer.upsert({
    where: { email },
    update: {
      name: parsed.data.name,
      companyName: parsed.data.companyName,
      phone: parsed.data.phone,
    },
    create: {
      name: parsed.data.name,
      companyName: parsed.data.companyName,
      email,
      phone: parsed.data.phone,
    },
  });

  const quote = await prisma.quote.create({
    data: {
      quoteNumber: makeQuoteNumber(),
      customerId: customer.id,
      status: "DRAFT",
      subtotal: 0,
      tax: 0,
      total: 0,
      notes: [parsed.data.notes, "Solicitud rápida:", parsed.data.requirements].filter(Boolean).join("\n\n"),
      items: {
        create: requirementLines.map((line) => {
          const [name, qty] = line.split("|").map((part) => part.trim());
          const quantity = Number(qty) > 0 ? Number(qty) : 1;

          return {
            sku: null,
            name: name || line,
            quantity,
            unitPrice: 0,
            total: 0,
          };
        }),
      },
    },
  });

  await logAuditEntry({
    action: "QUICK_QUOTE_CREATED",
    entity: "quote",
    entityId: quote.id,
    metadata: { quoteNumber: quote.quoteNumber, source: "public_form" },
  });

  return { success: true, quoteNumber: quote.quoteNumber };
}

export async function submitCheckoutAction(input: unknown): Promise<CheckoutActionResult> {
  const parsed = checkoutSchema.safeParse(input);
  if (!parsed.success) return { success: false, error: parsed.error.issues[0]?.message || "Revisa los datos del pedido." };
  if (DEMO_MODE) return { success: true, orderNumber: demoOrders[0]?.orderNumber || "PED-DEMO" };
  if (!DATABASE_ENABLED) return { success: false, error: DATABASE_CONFIG_ERROR || "Carrito no disponible." };
  const user = await getCurrentUser();
  try {
    const { createCheckout } = await import("@/lib/repositories/checkout");
    const { getOrCreateCartSessionId } = await import("@/lib/cart");
    const result = await createCheckout(parsed.data, user, await getOrCreateCartSessionId());
    if (result.newUser) await createSession(result.newUser);
    revalidatePath("/carrito");
    revalidatePath("/admin/pedidos");
    revalidatePath("/mis-pedidos");
    if (!result.repeated) {
      // A notification outage must never report a committed order as failed.
      await notifyOrderGenerated({ orderId: result.order.id, userId: user?.id }).catch(() => undefined);
    }
    return { success: true, orderNumber: result.order.orderNumber };
  } catch (error) {
    return { success: false, error: error instanceof Error && !("code" in error) ? error.message : "No se pudo guardar el pedido. Reintenta; no se solicitará ningún pago sin confirmación." };
  }
}

export async function uploadTransferReceiptAction(formData: FormData) {
  const orderNumber = String(formData.get("orderNumber") ?? "");
  const reference = String(formData.get("reference") ?? "");
  const redirectTo = String(formData.get("redirectTo") ?? `/checkout?orden=${orderNumber}`);

  if (DEMO_MODE) {
    redirect(appendSearchParam(redirectTo, { receipt: "1", demo: "1" }));
  }

  if (!DATABASE_ENABLED) {
    redirect(appendSearchParam(redirectTo, { receiptError: "1" }));
  }

  const result = await processTransferReceiptUpload({
    orderNumber,
    reference,
    receipt: formData.get("receipt"),
  });

  if (!result.ok) {
    redirect(appendSearchParam(redirectTo, { receiptError: result.code, receiptMessage: result.message }));
  }

  revalidatePath("/admin/pagos");
  revalidatePath(`/mis-pedidos/${orderNumber}`);
  redirect(appendSearchParam(redirectTo, { receipt: "1" }));
}
