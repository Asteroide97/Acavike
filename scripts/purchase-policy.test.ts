import assert from "node:assert/strict";
import { test } from "node:test";
import { randomUUID } from "node:crypto";
import { purchaseTotals, quantityError, salePolicy, saleRulesSchema } from "../lib/sales";
import { checkoutSchema } from "../lib/validators";
import { resolveShipping, parseShippingRules } from "../lib/checkout-policy";

const rule = (unit: string, minimum: number, increment: number) => ({ unit, minimum, increment, piecesPerPackage: null, verified: true, stockInSaleUnits: true, source: "Synthetic test fixture", shippingQuoteRequired: false });
const foam = { sku: "ACV-5B32CF868BBB4DC6", unit: "rollo", stock: 1200, importReference: { saleRules: rule("rollo", 6, 6) } };
const sheet = { sku: "ACV-A473D48D319242D6", unit: "pieza", stock: 1200, importReference: { saleRules: rule("pieza", 300, 300) } };

test("Polifoam: rechaza 1,5,7 y acepta 6,12 sin redondear", () => {
  for (const quantity of [1, 5, 7]) assert.match(quantityError(foam, quantity)!, /múltiplos de 6/);
  for (const quantity of [6, 12]) assert.equal(quantityError(foam, quantity), null);
});
test("Hoja: rechaza 1,299,301 y acepta 300,600 si hay stock", () => {
  for (const quantity of [1, 299, 301]) assert.match(quantityError(sheet, quantity)!, /múltiplos de 300/);
  for (const quantity of [300, 600]) assert.equal(quantityError(sheet, quantity), null);
  assert.match(quantityError({ ...sheet, stock: 500 }, 600)!, /disponibles/);
});
test("carritos anteriores se pueden vaciar pero no confirmar con cantidades inválidas", () => {
  assert.equal(quantityError(foam, 0, true), null);
  for (const quantity of [0, -6, 1.5, NaN, Infinity]) assert.ok(quantityError(foam, quantity));
  assert.ok(quantityError({ ...foam, importReference: {} }, 6));
});
test("no se infiere contenido de caja ni se acepta una configuración no confirmada", () => {
  assert.equal(salePolicy({ sku: "X", unit: "Caja", alegraId: "70", importReference: { priceExcludesVat: true } }).blocked, true);
  assert.equal(saleRulesSchema.safeParse({ ...rule("caja", 1, 1), piecesPerPackage: null }).success, false);
  assert.equal(saleRulesSchema.safeParse({ ...rule("rollo", 5, 6) }).success, false);
  const pack = { sku: "QA-PACK", unit: "paquete", stock: 10, importReference: { saleRules: { ...rule("paquete", 1, 1), piecesPerPackage: 6 } } };
  assert.equal(quantityError(pack, 1), null); assert.equal(salePolicy(pack).piecesPerPackage, 6);
});
test("IVA: se extiende el precio original antes de calcular, sin conversión unitaria", () => {
  for (const excludes of [true, false]) {
    const product = { importReference: { priceExcludesVat: excludes } };
    const result = purchaseTotals([{ product, quantity: 1, unitPrice: "38.82" }, { product, quantity: 2, unitPrice: "58.24" }]);
    assert.deepEqual([result.net, result.tax, result.total], excludes ? [155.30, 24.85, 180.15] : [133.88, 21.42, 155.30]);
  }
  const legacy = purchaseTotals([{ product: {}, quantity: 1, unitPrice: "38.82" }, { product: {}, quantity: 2, unitPrice: "58.24" }]);
  assert.equal(legacy.total, 155.30);
});
test("tarifas desconocidas o ambiguas nunca equivalen a flete gratuito", () => {
  assert.equal(resolveShipping("Entrega local", "54000", []).amount, null);
  assert.equal(resolveShipping("Paquetería", "54000", []).amount, null);
  assert.equal(resolveShipping("Recolección en almacén", "", []).amount, 0);
  const rules = parseShippingRules(JSON.stringify([{ method: "Entrega local", postalCodes: ["54000"], amount: "10.00", verified: true }]));
  assert.equal(resolveShipping("Entrega local", "54000", rules).amount, 10);
  assert.equal(resolveShipping("Entrega local", "54000", [...rules, ...rules]).amount, null);
});
test("recolección no exige dirección ni factura; local/paquetería sí exigen dirección", () => {
  const input = { name: "Cliente QA", email: "qa@example.test", phone: "8187654321", checkoutKey: randomUUID(), deliveryMethod: "Recolección en almacén" };
  assert.equal(checkoutSchema.safeParse(input).success, true);
  for (const deliveryMethod of ["Entrega local", "Paquetería"]) assert.equal(checkoutSchema.safeParse({ ...input, deliveryMethod }).success, false);
  assert.equal(checkoutSchema.safeParse({ ...input, billingRequested: true }).success, false);
});
