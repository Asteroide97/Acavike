import assert from "node:assert/strict";
import { test } from "node:test";
import { quantityError, salePolicy } from "../lib/sales";

const sheet = { sku: "ACV-C0C1B4636F3F42AB", alegraId: "176", unit: "pieza", stock: 1200, importReference: { priceExcludesVat: true } };
const rule = { unit: "pieza", minimum: 300, increment: 300, piecesPerPackage: null, source: "SYNTHETIC TEST ONLY", verified: true, stockInSaleUnits: true, shippingQuoteRequired: false };

test("176: unidad del Excel no confirmada => solo cotización, sin inferir por título", () => {
  assert.equal(salePolicy(sheet).quotationOnly, true);
  assert.match(quantityError(sheet, 1)!, /Solo cotización/);
  assert.match(quantityError(sheet, 300)!, /Solo cotización/);
  assert.equal(quantityError(sheet, 0, true), null);
  assert.equal(salePolicy({ ...sheet, sku: "SKU-RENOMBRADO" }).quotationOnly, true);
  assert.equal(salePolicy({ ...sheet, alegraId: null }).quotationOnly, true);
});
test("176: escenario por pieza confirmado, rechaza 1,299,301 y acepta 300,600", () => {
  const product = { ...sheet, importReference: { ...sheet.importReference, saleRules: rule } };
  assert.equal(salePolicy(product).minimum, 300);
  assert.equal(salePolicy(product).increment, 300);
  assert.equal(salePolicy(product).catalogButtonLabel, "Agregar 300 piezas");
  for (const quantity of [1, 299, 301]) assert.match(quantityError(product, quantity)!, /múltiplos de 300/);
  for (const quantity of [300, 600]) assert.equal(quantityError(product, quantity), null);
  assert.match(quantityError({ ...product, stock: 500 }, 600)!, /disponibles/);
});
test("176: una regla anterior de mínimo 1 no habilita compras por pieza", () => {
  const product = { ...sheet, importReference: { saleRules: { ...rule, minimum: 1, increment: 1, shippingQuoteRequired: true } } };
  assert.equal(salePolicy(product).quotationOnly, true);
  assert.match(quantityError(product, 1)!, /Solo cotización/);
  assert.equal(salePolicy(product).shippingQuoteRequired, true);
});
test("176: paquete confirmado no convierte cantidades ni inventario", () => {
  const product = { ...sheet, stock: 5, importReference: { saleRules: { ...rule, unit: "paquete", minimum: 1, increment: 1, piecesPerPackage: 300 } } };
  assert.equal(salePolicy(product).piecesPerPackage, 300);
  assert.equal(quantityError(product, 1), null);
  assert.match(quantityError(product, 6)!, /disponibles/);
});
test("176: no desbloquea ninguna otra referencia pendiente", () => {
  for (const [sku, alegraId] of [["ACV-5B32CF868BBB4DC6", "131"], ["ACV-A473D48D319242D6", "168"], ["TUK-1", "70"], ["TUK-15", "71"]]) {
    const product = { ...sheet, sku, alegraId };
    assert.equal(salePolicy(product).blocked, true);
    assert.equal(salePolicy(product).quotationOnly, false);
    assert.equal(salePolicy(product).catalogButtonLabel, undefined);
  }
});
