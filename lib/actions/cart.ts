"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import {
  addDemoCartItem,
  clearDemoCartItems,
  getDemoCartProductIdFromItemId,
  getDemoCartItems,
  getOrCreateCartForMutation,
  setDemoCartItemQuantity,
} from "@/lib/cart";
import { DATABASE_ENABLED, DEMO_MODE } from "@/lib/config";
import { demoProductsById } from "@/lib/demo-data";
import { prisma } from "@/lib/prisma";
import { processTransferReceiptUpload } from "@/lib/transfer-receipts";
import { quantityError } from "@/lib/sales";

type ProductWithTiers = {
  price: { toString(): string };
  priceTiers: Array<{
    minQuantity: number;
    price: { toString(): string };
  }>;
};

function resolveTieredPrice(product: ProductWithTiers, quantity: number) {
  const eligibleTiers = product.priceTiers
    .filter((tier) => tier.minQuantity <= quantity)
    .sort((a, b) => b.minQuantity - a.minQuantity);

  return Number((eligibleTiers[0]?.price ?? product.price).toString());
}

function appendSearchParam(pathname: string, params: Record<string, string>) {
  const searchParams = new URLSearchParams(params);
  return `${pathname}${pathname.includes("?") ? "&" : "?"}${searchParams.toString()}`;
}

export async function addToCartAction(formData: FormData): Promise<
  { success: true } | { success: false; error: string }
> {
  const productId = String(formData.get("productId") ?? "").trim();
  const quantity = Number(formData.get("quantity") ?? 1);
  if (!productId) return { success: false, error: "No se identificó el producto. Vuelve a abrir su ficha." };
  if (!Number.isSafeInteger(quantity) || quantity < 1) {
    return { success: false, error: "Selecciona una cantidad entera mayor que cero." };
  }

  try {
    if (DEMO_MODE) {
      const product = demoProductsById.get(productId);
      if (!product || !product.isActive) {
        return { success: false, error: "Este producto ya no está disponible para agregar al carrito." };
      }
      const before = (await getDemoCartItems()).find(item => item.productId === productId)?.quantity ?? 0;
      const error = quantityError(product, quantity) || quantityError(product, before + quantity);
      if (error) return { success: false, error };
      await addDemoCartItem(productId, quantity);
      const saved = (await getDemoCartItems()).find(item => item.productId === productId)?.quantity;
      if (saved !== before + quantity) {
        return { success: false, error: "No se pudo guardar el carrito demo. Habilita las cookies e intenta nuevamente." };
      }
    } else {
      if (!DATABASE_ENABLED) {
        return { success: false, error: "El carrito no está disponible por un problema de configuración. Intenta más tarde." };
      }
      const [user, product] = await Promise.all([
        getCurrentUser(),
        prisma.product.findUnique({
          where: { id: productId },
          include: { priceTiers: true },
        }),
      ]);
      if (!product || !product.isActive) {
        return { success: false, error: "Este producto ya no está disponible para agregar al carrito." };
      }
      const cart = await getOrCreateCartForMutation(user?.id);
      const existing = cart.items.find((item) => item.productId === product.id);
      const nextQuantity = (existing?.quantity ?? 0) + quantity;
      const error = quantityError(product, quantity) || quantityError(product, nextQuantity);
      if (error) return { success: false, error };
      const unitPrice = resolveTieredPrice(product, nextQuantity);

      if (existing) {
        await prisma.cartItem.update({
          where: { id: existing.id },
          data: { quantity: nextQuantity, unitPrice },
        });
      } else {
        await prisma.cartItem.create({
          data: { cartId: cart.id, productId: product.id, quantity, unitPrice },
        });
      }
    }
  } catch (error) {
    const code = error && typeof error === "object" && "code" in error ? error.code : null;
    if (code === "P1001" || code === "P1002" || code === "P1017") {
      return { success: false, error: "No se pudo conectar con el carrito. Intenta nuevamente en unos momentos." };
    }
    return { success: false, error: "No se pudo guardar el producto en el carrito. Intenta nuevamente; si el problema continúa, contáctanos." };
  }
  return { success: true };
}

export async function updateCartItemAction(formData: FormData) {
  const requested = Number(formData.get("quantity"));
  if (!Number.isSafeInteger(requested) || requested < 0) redirect(`/carrito?error=${encodeURIComponent("La cantidad debe ser un entero mayor o igual a cero.")}`);
  if (DEMO_MODE) {
    const itemId = String(formData.get("itemId") ?? "");
    const quantity = requested;
    const product = demoProductsById.get(getDemoCartProductIdFromItemId(itemId));
    const error = product ? quantityError(product, quantity, true) : "Producto no encontrado.";
    if (error) redirect(`/carrito?error=${encodeURIComponent(error)}`);

    await setDemoCartItemQuantity(getDemoCartProductIdFromItemId(itemId), quantity);
    revalidatePath("/carrito");
    revalidatePath("/checkout");
    redirect("/carrito?demo=1");
  }

  if (!DATABASE_ENABLED) {
    redirect("/carrito?error=configuracion");
  }

  const itemId = String(formData.get("itemId") ?? "");
  const quantity = requested;

  const item = await prisma.cartItem.findUnique({
    where: { id: itemId },
    include: { product: { include: { priceTiers: true } } },
  });

  if (!item) {
    redirect("/carrito");
  }

  const user = await getCurrentUser();
  const cart = await getOrCreateCartForMutation(user?.id);
  if (cart.id !== item.cartId) redirect("/carrito?error=Carrito%20no%20autorizado.");

  if (quantity <= 0) {
    await prisma.cartItem.delete({ where: { id: item.id } });
  } else {
    const error = quantityError(item.product, quantity);
    if (error) redirect(`/carrito?error=${encodeURIComponent(error)}`);
    const unitPrice = resolveTieredPrice(item.product, quantity);
    await prisma.cartItem.update({
      where: { id: item.id },
      data: {
        quantity,
        unitPrice,
      },
    });
  }

  revalidatePath("/carrito");
  revalidatePath("/checkout");
  redirect("/carrito");
}

export async function removeCartItemAction(formData: FormData) {
  if (DEMO_MODE) {
    const itemId = String(formData.get("itemId") ?? "");
    await setDemoCartItemQuantity(getDemoCartProductIdFromItemId(itemId), 0);
    revalidatePath("/carrito");
    revalidatePath("/checkout");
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
    await clearDemoCartItems();
    revalidatePath("/carrito");
    revalidatePath("/checkout");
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
