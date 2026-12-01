"use server";

import type { OrderStatus, Prisma } from "@prisma/client";
import { referenceObject, saleRulesSchema } from "@/lib/sales";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { logAuditEntry } from "@/lib/audit";
import { descendantCategoryIds } from "@/lib/catalog-filters";
import { createCatalogSku } from "@/lib/catalog-sku";
import { parseCategoryImageField } from "@/lib/category-images";
import { DATABASE_CONFIG_ERROR, DATABASE_ENABLED, DEMO_MODE } from "@/lib/config";
import { ADMIN_ROLES, ORDER_ROLES, QUOTE_ROLES } from "@/lib/constants";
import {
  WAREHOUSE_OPERATIONAL_STATUSES,
  getOrderStatusAfterPaymentReview,
  isOperationalOrderStatus,
} from "@/lib/order-status";
import { prisma } from "@/lib/prisma";
import {
  MAX_PRODUCT_IMAGES,
  parseLegacyProductImages,
  parseProductImagesJson,
} from "@/lib/product-images";
import { notifyOrderGenerated, notifyPaymentApproved } from "@/lib/notifications";
import { getBankSettings, makeOrderNumber, makeQuoteNumber } from "@/lib/site";
import { parseCheckbox, parseLines, slugify, toNumber, toStringValue } from "@/lib/utils";

function redirectWithMessage(path: string, params: Record<string, string>): never {
  const searchParams = new URLSearchParams(params);
  redirect(`${path}?${searchParams.toString()}`);
}

export async function saveSaleRulesAction(formData: FormData) {
  const user = await requireUser(ADMIN_ROLES);
  const id = String(formData.get("productId") || "");
  if (DEMO_MODE || !DATABASE_ENABLED) redirectWithMessage(`/admin/productos/${id}`, { error: "Modo demo: no se guardan reglas." });
  const parsed = saleRulesSchema.safeParse({
    unit: formData.get("saleUnit"), minimum: Number(formData.get("saleMinimum")), increment: Number(formData.get("saleIncrement")),
    piecesPerPackage: formData.get("salePieces") ? Number(formData.get("salePieces")) : null,
    source: formData.get("saleSource"), verified: formData.get("saleVerified") === "on", stockInSaleUnits: formData.get("saleStockUnits") === "on", shippingQuoteRequired: formData.get("saleShippingQuote") === "on",
  });
  if (!parsed.success) redirectWithMessage(`/admin/productos/${id}`, { error: parsed.error.issues[0]?.message || "Confirma las reglas y la unidad del inventario." });
  await prisma.$transaction(async tx => {
    const product = await tx.product.findUniqueOrThrow({ where: { id } });
    await tx.product.update({ where: { id }, data: { importReference: { ...referenceObject(product.importReference), saleRules: parsed.data } as Prisma.InputJsonValue } });
    await tx.auditLog.create({ data: { userId: user.id, action: "PRODUCT_SALE_RULES_CONFIRMED", entity: "product", entityId: id, metadata: { source: parsed.data.source } } });
  });
  revalidatePath("/catalogo", "layout");
  redirectWithMessage(`/admin/productos/${id}`, { success: "Reglas de venta guardadas. No se modificaron precio ni stock." });
}

function ensureWritableAction(path: string, mode: "saved" | "deleted" | "converted" = "saved") {
  if (DEMO_MODE) {
    redirectWithMessage(path, { [mode]: "1", demo: "1" });
  }

  if (!DATABASE_ENABLED) {
    redirectWithMessage(path, {
      error: DATABASE_CONFIG_ERROR ?? "La base de datos no esta configurada.",
    });
  }
}

function parseSubmittedProductImages(formData: FormData) {
  const imagesJson = toStringValue(formData.get("imagesJson"));
  if (imagesJson) {
    return parseProductImagesJson(imagesJson);
  }

  return parseLegacyProductImages(toStringValue(formData.get("imagesText")));
}

async function syncProductImages(productId: string, submittedImages: ReturnType<typeof parseSubmittedProductImages>) {
  const images = submittedImages.slice(0, MAX_PRODUCT_IMAGES);
  const existingImages = await prisma.productImage.findMany({
    where: { productId },
    select: { id: true },
  });
  const existingIds = new Set(existingImages.map((image) => image.id));
  const submittedIds = new Set(images.flatMap((image) => (image.id && existingIds.has(image.id) ? [image.id] : [])));
  const imageOperations = [];

  if (existingImages.length) {
    const deleteIds = existingImages
      .filter((image) => !submittedIds.has(image.id))
      .map((image) => image.id);

    if (deleteIds.length) {
      imageOperations.push(
        prisma.productImage.deleteMany({
          where: {
            id: {
              in: deleteIds,
            },
          },
        }),
      );
    }
  }

  for (const image of images) {
    const imageData = {
      url: image.url,
      alt: image.alt || null,
      sortOrder: image.sortOrder,
    };

    if (image.id && existingIds.has(image.id)) {
      imageOperations.push(
        prisma.productImage.update({
          where: { id: image.id },
          data: imageData,
        }),
      );
      continue;
    }

    imageOperations.push(
      prisma.productImage.create({
        data: {
          productId,
          ...imageData,
        },
      }),
    );
  }

  if (imageOperations.length) {
    await prisma.$transaction(imageOperations);
  }

  // TODO: borrar blobs huérfanos de Vercel Blob cuando se implemente una estrategia segura de limpieza.
}

function parseTierLines(value: string) {
  return parseLines(value)
    .map((line) => {
      const [minQuantity, price] = line.split("|").map((part) => part.trim());
      const quantity = Number(minQuantity);
      const parsedPrice = Number(price);

      if (!Number.isFinite(quantity) || quantity <= 0 || !Number.isFinite(parsedPrice) || parsedPrice <= 0) {
        return null;
      }

      return {
        minQuantity: quantity,
        price: parsedPrice,
      };
    })
    .filter(Boolean) as Array<{ minQuantity: number; price: number }>;
}

function parseQuoteItems(value: string) {
  return parseLines(value)
    .map((line) => {
      const [sku, name, quantityValue, priceValue, productId] = line.split("|").map((part) => part.trim());
      const quantity = Number(quantityValue);
      const unitPrice = Number(priceValue);

      if (!name || !Number.isFinite(quantity) || quantity <= 0 || !Number.isFinite(unitPrice)) {
        return null;
      }

      return {
        productId: productId || null,
        sku: sku || null,
        name,
        quantity,
        unitPrice,
        total: quantity * unitPrice,
      };
    })
    .filter(Boolean) as Array<{
      productId: string | null;
      sku: string | null;
      name: string;
      quantity: number;
      unitPrice: number;
      total: number;
    }>;
}

export async function saveCategoryAction(formData: FormData) {
  ensureWritableAction("/admin/categorias");
  const user = await requireUser(ADMIN_ROLES);
  const categoryId = toStringValue(formData.get("categoryId"));
  const name = toStringValue(formData.get("name"));

  if (!name) {
    redirectWithMessage(categoryId ? `/admin/categorias/${categoryId}` : "/admin/categorias/nueva", {
      error: "El nombre de la categoría es obligatorio.",
    });
  }

  const slug = toStringValue(formData.get("slug")) || slugify(name);
  const parentId = toStringValue(formData.get("parentId"));
  let imageUrl: string | null = null;
  try { imageUrl = parseCategoryImageField(formData.get("imageUrl")); }
  catch {
    const previous = categoryId ? await prisma.category.findUnique({ where: { id: categoryId }, select: { imageUrl: true } }) : null;
    const submitted = formData.get("imageUrl");
    if (previous?.imageUrl && typeof submitted === "string" && submitted.trim() === previous.imageUrl) imageUrl = previous.imageUrl;
    else redirectWithMessage(categoryId ? `/admin/categorias/${categoryId}` : "/admin/categorias/nuevo", { error: "La imagen no es válida. Selecciona otra fotografía o quita la imagen." });
  }

  if (categoryId && parentId === categoryId) {
    redirectWithMessage(`/admin/categorias/${categoryId}`, {
      error: "Una categoría no puede depender de sí misma.",
    });
  }

  if (categoryId && parentId) {
    const categories = await prisma.category.findMany();
    if (descendantCategoryIds(categories, categoryId).includes(parentId)) {
      redirectWithMessage(`/admin/categorias/${categoryId}`, { error: "Una categoría no puede depender de una de sus subcategorías." });
    }
  }

  const data = {
    name,
    slug,
    description: toStringValue(formData.get("description")) || null,
    imageUrl,
    parentId: parentId || null,
    sortOrder: toNumber(formData.get("sortOrder")),
    isActive: parseCheckbox(formData.get("isActive")),
  };

  const category = categoryId
    ? await prisma.category.update({
        where: { id: categoryId },
        data,
      })
    : await prisma.category.create({ data });

  await logAuditEntry({
    userId: user.id,
    action: categoryId ? "CATEGORY_UPDATED" : "CATEGORY_CREATED",
    entity: "category",
    entityId: category.id,
  });

  revalidatePath("/catalogo");
  revalidatePath("/");
  revalidatePath(`/catalogo/${category.slug}`);
  revalidatePath("/admin/categorias");
  redirect("/admin/categorias?saved=1");
}

export async function deleteCategoryAction(formData: FormData) {
  ensureWritableAction("/admin/categorias", "deleted");
  const user = await requireUser(ADMIN_ROLES);
  const categoryId = toStringValue(formData.get("categoryId"));

  const category = await prisma.category.findUnique({
    where: { id: categoryId },
    include: { products: true, children: true },
  });

  if (!category) {
    redirect("/admin/categorias");
  }

  if (category.products.length || category.children.length) {
    redirectWithMessage("/admin/categorias", {
      error: "No puedes eliminar una categoría con productos o subcategorías asociadas.",
    });
  }

  await prisma.category.delete({ where: { id: category.id } });
  await logAuditEntry({
    userId: user.id,
    action: "CATEGORY_DELETED",
    entity: "category",
    entityId: category.id,
  });
  revalidatePath("/catalogo");
  revalidatePath("/admin/categorias");
  redirect("/admin/categorias?deleted=1");
}

export async function saveProductAction(formData: FormData) {
  ensureWritableAction("/admin/productos");
  const user = await requireUser(ADMIN_ROLES);
  const productId = toStringValue(formData.get("productId"));
  const name = toStringValue(formData.get("name"));
  const sku = toStringValue(formData.get("sku")) || (!productId ? createCatalogSku() : "");
  const categoryId = toStringValue(formData.get("categoryId"));

  if (!name || !sku || !categoryId) {
    redirectWithMessage(productId ? `/admin/productos/${productId}` : "/admin/productos/nuevo", {
      error: "Nombre, SKU y categoría son obligatorios.",
    });
  }

  const slug = toStringValue(formData.get("slug")) || slugify(name);
  const images = parseSubmittedProductImages(formData);
  const tiers = parseTierLines(toStringValue(formData.get("tiersText")));
  const existingReference = productId
    ? (await prisma.product.findUnique({ where: { id: productId }, select: { importReference: true } }))?.importReference
    : null;
  const reference = existingReference && typeof existingReference === "object" && !Array.isArray(existingReference) ? existingReference : null;
  const inventoryVerified = parseCheckbox(formData.get("importInventoryVerified"));
  if (reference?.sourceFile && parseCheckbox(formData.get("isActive")) && !inventoryVerified) {
    redirectWithMessage(`/admin/productos/${productId}`, { error: "Verifica y confirma las existencias reales antes de activar un producto importado." });
  }

  const productData = {
    ...(reference ? { importReference: { ...reference, inventoryVerified } } : {}),
    name,
    slug,
    sku,
    brand: toStringValue(formData.get("brand")) || null,
    shortDescription: toStringValue(formData.get("shortDescription")) || null,
    description: toStringValue(formData.get("description")) || null,
    categoryId,
    price: toNumber(formData.get("price")),
    unit: toStringValue(formData.get("unit")) || "pieza",
    stock: Math.max(0, toNumber(formData.get("stock"))),
    lowStockThreshold: Math.max(0, toNumber(formData.get("lowStockThreshold"), 5)),
    leadTimeText: toStringValue(formData.get("leadTimeText")) || null,
    isActive: parseCheckbox(formData.get("isActive")),
    isFeatured: parseCheckbox(formData.get("isFeatured")),
  };

  const product = productId
    ? await prisma.product.update({
        where: { id: productId },
        data: {
          ...productData,
          priceTiers: {
            deleteMany: {},
            create: tiers,
          },
        },
      })
    : await prisma.product.create({
        data: {
          ...productData,
          priceTiers: {
            create: tiers,
          },
        },
      });

  await syncProductImages(product.id, images);

  await logAuditEntry({
    userId: user.id,
    action: productId ? "PRODUCT_UPDATED" : "PRODUCT_CREATED",
    entity: "product",
    entityId: product.id,
  });

  revalidatePath("/catalogo");
  revalidatePath(`/producto/${product.slug}`);
  revalidatePath("/admin/productos");
  redirect("/admin/productos?saved=1");
}

export async function deleteProductAction(formData: FormData) {
  ensureWritableAction("/admin/productos", "deleted");
  const user = await requireUser(ADMIN_ROLES);
  const productId = toStringValue(formData.get("productId"));

  const product = await prisma.product.findUnique({ where: { id: productId } });
  if (!product) {
    redirect("/admin/productos");
  }

  await prisma.product.delete({ where: { id: product.id } });
  await logAuditEntry({
    userId: user.id,
    action: "PRODUCT_DELETED",
    entity: "product",
    entityId: product.id,
  });
  revalidatePath("/catalogo");
  revalidatePath("/admin/productos");
  redirect("/admin/productos?deleted=1");
}

export async function updateOrderStatusAction(formData: FormData) {
  const orderId = toStringValue(formData.get("orderId"));
  ensureWritableAction(`/admin/pedidos/${orderId}`);
  const user = await requireUser(ORDER_ROLES);
  const status = toStringValue(formData.get("status"));
  const existingOrder = await prisma.order.findUnique({
    where: { id: orderId },
    select: { id: true, status: true },
  });

  if (!existingOrder) {
    redirect("/admin/pedidos");
  }

  const submittedStatus = isOperationalOrderStatus(status) ? status : null;

  if (!submittedStatus) {
    redirectWithMessage(`/admin/pedidos/${orderId}`, {
      error: "Selecciona un estado operativo válido.",
    });
  }

  const nextOperationalStatus = submittedStatus as OrderStatus;

  if (user.role === "WAREHOUSE" && !WAREHOUSE_OPERATIONAL_STATUSES.includes(nextOperationalStatus)) {
    redirectWithMessage(`/admin/pedidos/${orderId}`, {
      error: "Tu rol solo puede actualizar estados operativos.",
    });
  }

  const order = await prisma.order.update({
    where: { id: orderId },
    data: { status: nextOperationalStatus },
  });

  await logAuditEntry({
    userId: user.id,
    action: "ORDER_STATUS_UPDATED",
    entity: "order",
    entityId: order.id,
    metadata: { status: nextOperationalStatus },
  });
  revalidatePath("/admin/pedidos");
  revalidatePath(`/admin/pedidos/${order.id}`);
  revalidatePath("/admin/almacen");
  revalidatePath("/mis-pedidos");
  if (existingOrder.status !== nextOperationalStatus) {
    revalidatePath(`/mis-pedidos/${order.orderNumber}`);
  }
  redirect(`/admin/pedidos/${order.id}?saved=1`);
}

export async function reviewTransferPaymentAction(formData: FormData) {
  const redirectTo = toStringValue(formData.get("redirectTo")) || "/admin/pagos";
  ensureWritableAction(redirectTo);
  const user = await requireUser(ADMIN_ROLES);
  const paymentId = toStringValue(formData.get("paymentId"));
  const status = toStringValue(formData.get("status"));
  const adminNotes = toStringValue(formData.get("adminNotes"));
  const allowedStatuses = ["PENDING", "IN_REVIEW", "APPROVED", "REJECTED"];

  const payment = await prisma.transferPayment.findUnique({
    where: { id: paymentId },
    include: { order: { include: { checkoutRecord: true } } },
  });

  if (!payment) {
    redirect("/admin/pagos");
  }

  if (payment.order.checkoutRecord && referenceObject(payment.order.checkoutRecord.snapshot).paymentReady !== true) {
    redirectWithMessage(redirectTo, { error: "Primero completa la confirmación comercial del pedido. No se modificó el pago." });
  }

  if (!allowedStatuses.includes(status)) {
    redirectWithMessage(redirectTo, {
      error: "Selecciona un estado de pago válido.",
    });
  }

  const nextOrderStatus = getOrderStatusAfterPaymentReview(payment.order.status, status);

  await prisma.$transaction([
    prisma.transferPayment.update({
      where: { id: payment.id },
      data: {
        status: status as never,
        adminNotes: adminNotes || null,
        reviewedById: user.id,
        reviewedAt: new Date(),
      },
    }),
    prisma.order.update({
      where: { id: payment.orderId },
      data: { status: nextOrderStatus },
    }),
  ]);

  await logAuditEntry({
    userId: user.id,
    action: "TRANSFER_REVIEWED",
    entity: "payment",
    entityId: payment.id,
    metadata: { status, orderNumber: payment.order.orderNumber },
  });
  revalidatePath("/admin/pagos");
  revalidatePath("/admin/pedidos");
  revalidatePath(`/admin/pedidos/${payment.orderId}`);
  revalidatePath("/admin/almacen");
  revalidatePath("/mis-pedidos");
  revalidatePath(`/mis-pedidos/${payment.order.orderNumber}`);
  if (status === "APPROVED" && payment.status !== "APPROVED") {
    await notifyPaymentApproved({
      orderId: payment.orderId,
      userId: user.id,
    });
  }
  redirectWithMessage(redirectTo, { saved: "1" });
}

export async function saveQuoteAction(formData: FormData) {
  ensureWritableAction("/admin/cotizaciones");
  const user = await requireUser(QUOTE_ROLES);
  const quoteId = toStringValue(formData.get("quoteId"));
  const customerId = toStringValue(formData.get("customerId"));
  const items = parseQuoteItems(toStringValue(formData.get("itemsText")));

  if (!customerId || !items.length) {
    redirectWithMessage(quoteId ? `/admin/cotizaciones/${quoteId}` : "/admin/cotizaciones/nueva", {
      error: "Selecciona un cliente y agrega al menos una partida válida.",
    });
  }

  const subtotal = items.reduce((sum, item) => sum + item.total, 0);
  const tax = Number((subtotal * 0.16 / 1.16).toFixed(2));
  const total = Number(subtotal.toFixed(2));
  const validUntil = toStringValue(formData.get("validUntil"));

  const data = {
    customerId,
    status: (toStringValue(formData.get("status")) || "DRAFT") as never,
    subtotal,
    tax,
    total,
    validUntil: validUntil ? new Date(validUntil) : null,
    notes: toStringValue(formData.get("notes")) || null,
  };

  const quote = quoteId
    ? await prisma.quote.update({
        where: { id: quoteId },
        data: {
          ...data,
          items: {
            deleteMany: {},
            create: items,
          },
        },
      })
    : await prisma.quote.create({
        data: {
          ...data,
          quoteNumber: makeQuoteNumber(),
          items: {
            create: items,
          },
        },
      });

  await logAuditEntry({
    userId: user.id,
    action: quoteId ? "QUOTE_UPDATED" : "QUOTE_CREATED",
    entity: "quote",
    entityId: quote.id,
    metadata: { status: data.status },
  });
  revalidatePath("/admin/cotizaciones");
  redirect("/admin/cotizaciones?saved=1");
}

export async function updateQuoteStatusAction(formData: FormData) {
  ensureWritableAction("/admin/cotizaciones");
  const user = await requireUser(QUOTE_ROLES);
  const quoteId = toStringValue(formData.get("quoteId"));
  const status = toStringValue(formData.get("status"));

  await prisma.quote.update({
    where: { id: quoteId },
    data: { status: status as never },
  });

  await logAuditEntry({
    userId: user.id,
    action: "QUOTE_STATUS_UPDATED",
    entity: "quote",
    entityId: quoteId,
    metadata: { status },
  });
  revalidatePath("/admin/cotizaciones");
  redirect("/admin/cotizaciones?saved=1");
}

export async function convertQuoteToOrderAction(formData: FormData) {
  ensureWritableAction("/admin/pedidos", "converted");
  const user = await requireUser(QUOTE_ROLES);
  const quoteId = toStringValue(formData.get("quoteId"));
  const quote = await prisma.quote.findUnique({
    where: { id: quoteId },
    include: { items: true, customer: true },
  });

  if (!quote || !quote.items.length) {
    redirectWithMessage("/admin/cotizaciones", {
      error: "No fue posible convertir la cotización seleccionada.",
    });
  }

  const sourceQuote = quote!;

  const bankSettings = await getBankSettings();

  const order = await prisma.$transaction(async (tx) => {
    const fallbackProduct = await tx.product.findFirst({
      select: { id: true },
    });

    if (!fallbackProduct) {
      throw new Error("No hay productos disponibles para convertir la cotización.");
    }

    const orderNumber = makeOrderNumber();
    const createdOrder = await tx.order.create({
      data: {
        orderNumber,
        customerId: sourceQuote.customerId,
        status: "PENDING_TRANSFER",
        subtotal: sourceQuote.subtotal,
        tax: sourceQuote.tax,
        total: sourceQuote.total,
        deliveryMethod: "Pendiente de definir",
        deliveryAddress: sourceQuote.customer.address ?? "Dirección por confirmar",
        notes: `Pedido convertido desde cotización ${sourceQuote.quoteNumber}.`,
        items: {
          create: sourceQuote.items.map((item) => ({
            productId: item.productId ?? fallbackProduct.id,
            sku: item.sku ?? "SIN-SKU",
            name: item.name,
            quantity: item.quantity,
            unitPrice: item.unitPrice,
            total: item.total,
          })),
        },
        payment: {
          create: {
            bankName: bankSettings.bankName,
            beneficiary: bankSettings.beneficiary,
            clabe: bankSettings.clabe,
            reference: orderNumber,
            status: "PENDING",
          },
        },
      },
    });

    await tx.quote.update({
      where: { id: sourceQuote.id },
      data: { status: "CONVERTED" },
    });

    return createdOrder;
  });

  await logAuditEntry({
    userId: user.id,
    action: "QUOTE_CONVERTED",
    entity: "quote",
    entityId: sourceQuote.id,
    metadata: { orderNumber: order.orderNumber },
  });
  revalidatePath("/admin/cotizaciones");
  revalidatePath("/admin/pedidos");
  await notifyOrderGenerated({
    orderId: order.id,
    userId: user.id,
  });
  redirect(`/admin/pedidos/${order.id}?converted=1`);
}

export async function saveCouponAction(formData: FormData) {
  ensureWritableAction("/admin/cupones");
  const user = await requireUser(ADMIN_ROLES);
  const couponId = toStringValue(formData.get("couponId"));
  const data = {
    code: toStringValue(formData.get("code")).toUpperCase(),
    description: toStringValue(formData.get("description")) || null,
    type: (toStringValue(formData.get("type")) || "PERCENTAGE") as never,
    amount: toNumber(formData.get("amount")),
    isActive: parseCheckbox(formData.get("isActive")),
    startsAt: toStringValue(formData.get("startsAt")) ? new Date(toStringValue(formData.get("startsAt"))) : null,
    endsAt: toStringValue(formData.get("endsAt")) ? new Date(toStringValue(formData.get("endsAt"))) : null,
    usageLimit: toStringValue(formData.get("usageLimit")) ? toNumber(formData.get("usageLimit")) : null,
  };

  if (!data.code || !data.amount) {
    redirectWithMessage(couponId ? `/admin/cupones/${couponId}` : "/admin/cupones/nuevo", {
      error: "Código y monto son obligatorios.",
    });
  }

  const coupon = couponId
    ? await prisma.coupon.update({ where: { id: couponId }, data })
    : await prisma.coupon.create({ data });

  await logAuditEntry({
    userId: user.id,
    action: couponId ? "COUPON_UPDATED" : "COUPON_CREATED",
    entity: "coupon",
    entityId: coupon.id,
  });
  revalidatePath("/admin/cupones");
  redirect("/admin/cupones?saved=1");
}

export async function deleteCouponAction(formData: FormData) {
  ensureWritableAction("/admin/cupones", "deleted");
  const user = await requireUser(ADMIN_ROLES);
  const couponId = toStringValue(formData.get("couponId"));
  await prisma.coupon.delete({ where: { id: couponId } }).catch(() => null);
  await logAuditEntry({
    userId: user.id,
    action: "COUPON_DELETED",
    entity: "coupon",
    entityId: couponId,
  });
  revalidatePath("/admin/cupones");
  redirect("/admin/cupones?deleted=1");
}

export async function saveEmailTemplateAction(formData: FormData) {
  ensureWritableAction("/admin/email-templates");
  const user = await requireUser(ADMIN_ROLES);
  const templateId = toStringValue(formData.get("templateId"));
  const key = toStringValue(formData.get("key"));

  if (!key) {
    redirectWithMessage(templateId ? `/admin/email-templates/${templateId}` : "/admin/email-templates", {
      error: "La clave interna es obligatoria.",
    });
  }

  const data = {
    key,
    name: toStringValue(formData.get("name")),
    subject: toStringValue(formData.get("subject")),
    body: toStringValue(formData.get("body")),
    isActive: parseCheckbox(formData.get("isActive")),
  };

  const template = templateId
    ? await prisma.emailTemplate.update({ where: { id: templateId }, data })
    : await prisma.emailTemplate.create({ data });

  await logAuditEntry({
    userId: user.id,
    action: templateId ? "EMAIL_TEMPLATE_UPDATED" : "EMAIL_TEMPLATE_CREATED",
    entity: "email_template",
    entityId: template.id,
  });
  revalidatePath("/admin/email-templates");
  redirect("/admin/email-templates?saved=1");
}

export async function updateSiteSectionAction(formData: FormData) {
  ensureWritableAction("/admin/contenido");
  const user = await requireUser(ADMIN_ROLES);
  const sectionId = toStringValue(formData.get("sectionId"));

  const section = await prisma.siteSection.update({
    where: { id: sectionId },
    data: {
      title: toStringValue(formData.get("title")),
      subtitle: toStringValue(formData.get("subtitle")) || null,
      body: toStringValue(formData.get("body")) || null,
      imageUrl: toStringValue(formData.get("imageUrl")) || null,
      buttonText: toStringValue(formData.get("buttonText")) || null,
      buttonHref: toStringValue(formData.get("buttonHref")) || null,
      isActive: parseCheckbox(formData.get("isActive")),
      sortOrder: toNumber(formData.get("sortOrder")),
    },
  });

  await logAuditEntry({
    userId: user.id,
    action: "SITE_SECTION_UPDATED",
    entity: "site_section",
    entityId: section.id,
  });
  revalidatePath("/");
  revalidatePath("/admin/contenido");
  redirect("/admin/contenido?saved=1");
}

export async function updateSiteSettingAction(formData: FormData) {
  ensureWritableAction("/admin/settings");
  const user = await requireUser(ADMIN_ROLES);
  const key = toStringValue(formData.get("key"));
  const value = toStringValue(formData.get("value"));

  await prisma.siteSetting.upsert({
    where: { key },
    update: { value },
    create: { key, value },
  });

  await logAuditEntry({
    userId: user.id,
    action: "SITE_SETTING_UPDATED",
    entity: "site_setting",
    entityId: key,
  });
  revalidatePath("/");
  revalidatePath("/checkout");
  revalidatePath("/admin/settings");
  redirect("/admin/settings?saved=1");
}

export async function updateUserRoleAction(formData: FormData) {
  ensureWritableAction("/admin/usuarios");
  const user = await requireUser(ADMIN_ROLES);
  const userId = toStringValue(formData.get("userId"));
  const role = toStringValue(formData.get("role"));

  await prisma.user.update({
    where: { id: userId },
    data: { role: role as never },
  });

  await logAuditEntry({
    userId: user.id,
    action: "USER_ROLE_UPDATED",
    entity: "user",
    entityId: userId,
    metadata: { role },
  });
  revalidatePath("/admin/usuarios");
  redirect("/admin/usuarios?saved=1");
}

export async function updateMessageStatusAction(formData: FormData) {
  ensureWritableAction("/admin/mensajes");
  const user = await requireUser(ADMIN_ROLES);
  const messageId = toStringValue(formData.get("messageId"));
  const status = toStringValue(formData.get("status"));

  await prisma.contactMessage.update({
    where: { id: messageId },
    data: { status: status as never },
  });

  await logAuditEntry({
    userId: user.id,
    action: "CONTACT_MESSAGE_UPDATED",
    entity: "contact_message",
    entityId: messageId,
    metadata: { status },
  });
  revalidatePath("/admin/mensajes");
  redirect("/admin/mensajes?saved=1");
}
