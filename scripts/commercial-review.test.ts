import test from "node:test";
import assert from "node:assert/strict";
import { commercialInputSchema, commercialIssues, reviewedAmounts, transferEnabled } from "../lib/commercial-review";

const input = { orderId: "qa", version: 0, items: [{ id: "line", unitPrice: "30.23", basis: "INCLUDED" as const, source: "QA authorized fixture" }], shipping: "0.00", shippingSource: "Pickup QA", pricesVerified: true as const };
const order = { deliveryMethod: "Recolección en almacén", items: [{ id: "line", quantity: 1 }] };
test("commercial: readiness depends on snapshot, not operational status", () => {
  assert.equal(transferEnabled({ payment: null, checkoutRecord: { snapshot: { paymentReady: false } } }), false);
  assert.equal(transferEnabled({ payment: {}, checkoutRecord: { snapshot: { paymentReady: false } } }), false);
  assert.equal(transferEnabled({ payment: {}, checkoutRecord: { snapshot: { paymentReady: true } } }), true);
  assert.equal(transferEnabled({ payment: {}, checkoutRecord: null }), true);
});
test("commercial: preserves inclusive arithmetic and computes explicit exclusive proposal", () => {
  assert.deepEqual(reviewedAmounts(input, order), { net: 26.06, tax: 4.17, merchandise: 30.23, shipping: 0, total: 30.23 });
  assert.equal(reviewedAmounts({ ...input, items: [{ ...input.items[0], basis: "EXCLUDED" }] }, order).total, 35.07);
});
test("commercial: rejects missing, duplicate or foreign lines and pickup freight", () => {
  for (const items of [[], [input.items[0], input.items[0]], [{ ...input.items[0], id: "foreign" }]]) assert.throws(() => reviewedAmounts({ ...input, items }, order), /líneas/);
  assert.throws(() => reviewedAmounts({ ...input, shipping: "10.00" }, order), /recolección/);
});
test("commercial: attestation, valid source, exact decimals and version required", () => {
  for (const change of [{ pricesVerified: false }, { version: -1 }, { shipping: "-1" }, { items: [{ ...input.items[0], unitPrice: "30.239" }] }, { items: [{ ...input.items[0], source: "" }] }]) assert.equal(commercialInputSchema.safeParse({ ...input, ...change }).success, false);
});
test("commercial: reports pricing, freight, bank and private storage independently", () => {
  const issues = commercialIssues({ checkoutRecord: { snapshot: { pricingConfirmed: false }, shippingStatus: "PENDING" } }, {}, false).join(" ");
  for (const reason of ["IVA", "Flete", "banco", "beneficiario", "CLABE", "privado"]) assert.ok(issues.includes(reason));
});
test("commercial: missing historical record is a controlled compatibility block", () => {
  assert.match(commercialIssues({ checkoutRecord: null }, {}, false)[0], /compatibilidad/);
});
