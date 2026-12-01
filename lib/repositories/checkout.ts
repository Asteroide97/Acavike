import { createHmac, randomUUID } from "node:crypto";
import { hash } from "bcrypt";
import type { z } from "zod";
import { prisma } from "@/lib/prisma";
import { AUTH_SECRET } from "@/lib/config";
import { checkoutSchema } from "@/lib/validators";
import { fiscalSchema } from "@/lib/fiscal";
import { parseShippingRules, resolveShipping, validBankDetails, isPickup } from "@/lib/checkout-policy";
import { quantityError, purchaseTotals, referenceObject, salePolicy } from "@/lib/sales";
import { BANK_SETTING_KEYS } from "@/lib/constants";

export const checkoutSessionHash = (sessionId: string) => createHmac("sha256", AUTH_SECRET).update(sessionId).digest("hex");
type Actor = { id: string; email: string; customer?: { id: string } | null } | null;

export async function createCheckout(input: z.infer<typeof checkoutSchema>, actor: Actor, sessionId: string) {
  input = checkoutSchema.parse(input);
  const sessionHash = checkoutSessionHash(sessionId);
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      return await prisma.$transaction(async tx => {
        const previous = await tx.checkoutRecord.findUnique({ where: { idempotencyKey: input.checkoutKey }, include: { order: true } });
        if (previous) {
          if (previous.sessionHash !== sessionHash || (previous.actorUserId && previous.actorUserId !== actor?.id)) throw Error("Ese intento de compra no pertenece a tu sesión.");
          return { order: previous.order, newUser: null, repeated: true };
        }
        const cart = await tx.cart.findUnique({ where: { sessionId }, include: { items: { include: { product: true } } } });
        if (!cart?.items.length) throw Error("Tu carrito está vacío.");
        if (cart.userId && cart.userId !== actor?.id) throw Error("El carrito no pertenece a tu cuenta.");
        for (const item of cart.items) {
          if (!item.product.isActive) throw Error(`${item.product.sku}: producto no disponible.`);
          const error = quantityError(item.product, item.quantity);
          if (error) throw Error(error);
        }
        const settings = Object.fromEntries((await tx.siteSetting.findMany()).map(s => [s.key, s.value]));
        const amounts = purchaseTotals(cart.items);
        const shipping = resolveShipping(input.deliveryMethod, input.postalCode, parseShippingRules(settings["shipping.rates"]));
        if (!isPickup(input.deliveryMethod) && cart.items.some(item => salePolicy(item.product).shippingQuoteRequired)) {
          shipping.status = "PENDING";
          shipping.amount = null;
        }
        const bank = { bankName: settings[BANK_SETTING_KEYS.bankName] || "", beneficiary: settings[BANK_SETTING_KEYS.beneficiary] || "", clabe: settings[BANK_SETTING_KEYS.clabe] || "" };
        const pricingConfirmed = cart.items.every(item => typeof referenceObject(item.product.importReference).priceExcludesVat === "boolean");
        const paymentReady = shipping.status === "CONFIRMED" && pricingConfirmed && validBankDetails(bank, settings.bank_details_verified === "true");
        const email = (actor?.email || input.email).trim().toLowerCase();
        let customer = actor?.customer ? await tx.customer.findUnique({ where: { id: actor.customer.id } }) : await tx.customer.findUnique({ where: { email } });
        if (customer?.userId && customer.userId !== actor?.id) throw Error("Inicia sesión con la cuenta de ese correo para continuar.");
        let newUser: { id: string; role: "CUSTOMER" } | null = null;
        if (!actor && input.createAccount) {
          if (await tx.user.findUnique({ where: { email } })) throw Error("Ya existe una cuenta con ese correo. Inicia sesión.");
          const user = await tx.user.create({ data: { name: input.name, email, role: "CUSTOMER", passwordHash: await hash(input.password!, 10) } });
          newUser = { id: user.id, role: "CUSTOMER" };
        }
        if (!customer) customer = await tx.customer.create({ data: { name: input.name, email, companyName: input.companyName, phone: input.phone, userId: actor?.id || newUser?.id } });
        else if (newUser || (actor && !customer.userId)) customer = await tx.customer.update({ where: { id: customer.id }, data: { userId: actor?.id || newUser?.id } });
        const fiscal = input.billingRequested ? fiscalSchema.parse(input.fiscal) : null;
        const orderNumber = `PED-${randomUUID().replaceAll("-", "").slice(0, 16).toUpperCase()}`;
        const total = Number((amounts.total + (shipping.amount || 0)).toFixed(2));
        const order = await tx.order.create({ data: {
          orderNumber, customerId: customer.id, status: "PENDING_TRANSFER", subtotal: amounts.net, tax: amounts.tax, discount: 0, total,
          deliveryMethod: input.deliveryMethod, deliveryAddress: isPickup(input.deliveryMethod) ? "" : [input.address, input.postalCode, input.municipality, input.state].join(", "), notes: input.notes || null,
          items: { create: cart.items.map(item => ({ productId: item.productId, sku: item.product.sku, name: item.product.name, quantity: item.quantity, unitPrice: item.unitPrice, total: Number((Number(item.unitPrice) * item.quantity).toFixed(2)) })) },
          ...(paymentReady ? { payment: { create: { ...bank, reference: orderNumber, status: "PENDING" } } } : {}),
          checkoutRecord: { create: {
            idempotencyKey: input.checkoutKey, cartId: cart.id, actorUserId: actor?.id || newUser?.id, sessionHash,
            merchandiseGross: amounts.total, shippingStatus: shipping.status, shippingCost: shipping.amount,
            billingStatus: fiscal ? "PENDING" : "NOT_REQUESTED",
            snapshot: { contact: { name: input.name, email, phone: input.phone, companyName: input.companyName }, fiscal, pricingConfirmed, paymentReady,
              pickup: isPickup(input.deliveryMethod) ? { address: settings["pickup.address"] || "", hours: settings["pickup.hours"] || "", instructions: settings["pickup.instructions"] || "" } : null,
              items: cart.items.map(item => ({ sku: item.product.sku, priceExcludesVat: referenceObject(item.product.importReference).priceExcludesVat ?? null, sale: salePolicy(item.product) })) },
          } },
        } });
        await tx.cartItem.deleteMany({ where: { cartId: cart.id } });
        await tx.auditLog.create({ data: { userId: actor?.id || newUser?.id, action: "ORDER_CREATED", entity: "order", entityId: order.id, metadata: { billingRequested: Boolean(fiscal), shippingStatus: shipping.status } } });
        return { order, newUser, repeated: false };
      }, { isolationLevel: "Serializable", timeout: 15000 });
    } catch (error) {
      const code = error && typeof error === "object" && "code" in error ? error.code : null;
      if ((code === "P2034" || code === "P2002") && attempt < 2) continue;
      throw error;
    }
  }
  throw Error("No se pudo confirmar el pedido. Intenta nuevamente.");
}
