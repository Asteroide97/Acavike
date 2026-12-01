/* eslint-disable @typescript-eslint/no-require-imports -- Local synthetic SKU 176 regression. */
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const { randomUUID } = require('node:crypto');

exports.runSheet176Tests = async ({ db, browser, base, env, expect }) => {
  assert.ok(env.DATABASE_URL.startsWith('file:') && env.DATABASE_URL.includes('/cart-qa/'));
  Object.assign(process.env, env); global.prismaGlobal = db; require('tsx/cjs');
  const { quantityError, salePolicy } = require('../lib/sales.ts');
  const { createCheckout } = require('../lib/repositories/checkout.ts');
  const source = JSON.parse(await fs.readFile('output/catalog-review/import-review.json', 'utf8'));
  const approved = source.products.find(product => product.alegraId === '176');
  assert.equal(approved.unit, null); assert.equal(approved.publicPrice, '5.66');
  const product = await db.product.create({ data: { id: 'qa-sheet-176', sku: 'ACV-C0C1B4636F3F42AB', alegraId: '176', name: 'Hoja QA de 9 pies (Múltiplos de 300pz)', slug: 'hoja-qa-176', categoryId: 'qa-child', price: approved.publicPrice, unit: 'pieza', stock: 1800, importReference: { priceExcludesVat: true, inventoryVerified: true } } });
  const others = async () => JSON.stringify(await db.product.findMany({ where: { id: { not: product.id } }, orderBy: { id: 'asc' }, include: { images: true, priceTiers: true } }));
  const before = await others();
  const input = () => ({ name: 'Cliente QA 176', email: 'qa-176@example.test', phone: '8187654321', deliveryMethod: 'Recolección en almacén', checkoutKey: randomUUID() });
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  await context.route('**/*', route => new URL(route.request().url()).hostname === '127.0.0.1' ? route.continue() : route.abort());
  const page = await context.newPage(); page.setDefaultTimeout(30000);
  const catalogUrl = `${base}/catalogo/cintas-qa?q=${product.sku}&orden=price_asc`;
  const detailUrl = `${base}/producto/${product.slug}`;
  await page.goto(catalogUrl); await page.waitForLoadState('networkidle');
  const card = page.locator('article').filter({ hasText: product.sku });
  await expect(card.getByRole('link', { name: 'Solicitar cotización', exact: true })).toBeVisible();
  await expect(card.locator('form')).toHaveCount(0);
  await card.getByRole('link', { name: 'Ver ficha', exact: true }).click();
  await expect(page).toHaveURL(detailUrl);
  await expect(page.locator('main input[type=number][name=quantity]')).toHaveCount(0);
  await expect(page.locator('main')).toContainText('Solo cotización');
  assert.equal(salePolicy(product).quotationOnly, true);
  const sessionId = randomUUID();
  const legacy = await db.cart.create({ data: { sessionId, items: { create: { productId: product.id, quantity: 1, unitPrice: '5.66' } } } });
  await assert.rejects(createCheckout(input(), null, sessionId), /Solo cotización/);
  await context.addCookies([{ name: 'acavike_cart', value: sessionId, url: base }]);
  await page.goto(`${base}/carrito`);
  await expect(page.locator('main')).toContainText('Solo cotización');
  const row = page.locator('tr').filter({ hasText: product.sku });
  await row.locator('input[name=quantity]').fill('0');
  await row.getByRole('button', { name: 'Actualizar', exact: true }).click();
  await expect(page.getByText('Tu carrito está vacío', { exact: true })).toBeVisible();

  const rule = { unit: 'pieza', minimum: 300, increment: 300, piecesPerPackage: null, source: 'SYNTHETIC QA ONLY, not confirmed for production', verified: true, stockInSaleUnits: true, shippingQuoteRequired: false };
  const confirmed = await db.product.update({ where: { id: product.id }, data: { importReference: { priceExcludesVat: true, inventoryVerified: true, saleRules: rule } } });
  for (const quantity of [1, 299, 301]) assert.match(quantityError(confirmed, quantity), /múltiplos de 300/);
  for (const quantity of [300, 600]) assert.equal(quantityError(confirmed, quantity), null);
  await page.goto(catalogUrl); await page.waitForLoadState('networkidle');
  await expect(card).toContainText('Por pieza: $5.66');
  await expect(card).toContainText('300 piezas: $1,698.00');
  await expect(card).toContainText('Precio sin IVA');
  const catalogForm = card.locator('form');
  await expect(catalogForm.locator('input[name=quantity]')).toHaveValue('300');
  await expect(catalogForm.getByRole('button', { name: 'Agregar 300 piezas', exact: true })).toBeVisible();
  await catalogForm.locator('[name=quantity]').evaluate(input => { input.value = '1'; });
  await catalogForm.evaluate(form => form.requestSubmit());
  await expect(page.locator('[data-cart-feedback] [role=alert]')).toContainText('múltiplos de 300');
  await expect(catalogForm.locator('button')).toBeEnabled();
  assert.equal(await db.cartItem.count({ where: { cartId: legacy.id } }), 0);
  await catalogForm.locator('[name=quantity]').evaluate(input => { input.value = '300'; });
  await catalogForm.locator('button').scrollIntoViewIfNeeded();
  const scroll = await page.evaluate(() => window.scrollY);
  await page.evaluate(() => { window.__sheet176 = 'same-document'; });
  let release, posts = 0; const gate = new Promise(resolve => { release = resolve; });
  const delay = async route => { if (route.request().method() === 'POST') { posts++; await gate; } await route.continue(); };
  await page.route('**/catalogo/cintas-qa?**', delay);
  await catalogForm.evaluate(form => { form.requestSubmit(); form.requestSubmit(); });
  await expect(catalogForm.locator('button')).toBeDisabled(); release();
  await expect(catalogForm.locator('button')).toBeEnabled();
  await expect(page.locator('header a[href="/carrito"]')).toContainText('$1,969.68 (300)');
  assert.equal(posts, 1); assert.equal(page.url(), catalogUrl);
  assert.equal(await page.evaluate(() => window.__sheet176), 'same-document');
  assert.ok(Math.abs(await page.evaluate(() => window.scrollY) - scroll) <= 2);
  await page.unroute('**/catalogo/cintas-qa?**', delay);
  await fs.mkdir('output/sheet-176', { recursive: true });
  await page.screenshot({ path: 'output/sheet-176/catalog-piece.png', fullPage: true });
  await card.getByRole('link', { name: 'Ver ficha', exact: true }).click();
  await expect(page).toHaveURL(detailUrl); await page.waitForLoadState('networkidle');
  const quantity = page.locator('main input[type=number][name=quantity]').first();
  const form = quantity.locator('xpath=ancestor::form');
  await expect(quantity).toHaveValue('300');
  assert.ok((await form.getByRole('link', { name: 'Solicitar cotización', exact: true }).getAttribute('href')).includes('cantidad=300'));
  await form.evaluate(element => { element.noValidate = true; });
  for (const value of [1, 299, 301]) {
    await quantity.fill(String(value)); await form.evaluate(element => element.requestSubmit());
    await expect(page.locator('[data-cart-feedback] [role=alert]')).toContainText('múltiplos de 300');
    await expect(form.locator('button[type=submit]')).toBeEnabled();
    assert.equal((await db.cartItem.findFirstOrThrow({ where: { cartId: legacy.id } })).quantity, 300);
  }
  await quantity.fill('300'); await form.locator('button[type=submit]').scrollIntoViewIfNeeded();
  const detailScroll = await page.evaluate(() => window.scrollY);
  let detailPosts = 0; const countPost = async route => { if (route.request().method() === 'POST') detailPosts++; await route.continue(); };
  await page.route('**/producto/hoja-qa-176', countPost);
  await form.evaluate(element => element.requestSubmit());
  await expect(page.locator('header a[href="/carrito"]')).toContainText('$3,939.36 (600)');
  await expect(form.locator('button[type=submit]')).toBeEnabled();
  assert.equal(detailPosts, 1); assert.equal(page.url(), detailUrl);
  assert.ok(Math.abs(await page.evaluate(() => window.scrollY) - detailScroll) <= 2);
  await page.unroute('**/producto/hoja-qa-176', countPost);
  await page.reload(); await expect(page.locator('header a[href="/carrito"]')).toContainText('$3,939.36 (600)');
  await page.setViewportSize({ width: 390, height: 844 });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
  await form.locator('button[type=submit]').scrollIntoViewIfNeeded();
  await page.screenshot({ path: 'output/sheet-176/detail-piece-mobile.png' });

  await db.cartItem.updateMany({ where: { cartId: legacy.id }, data: { quantity: 1 } });
  await page.goto(`${base}/carrito`); await expect(row).toContainText('múltiplos de 300');
  await assert.rejects(createCheckout(input(), null, sessionId), /múltiplos de 300/);
  for (const value of [299, 301]) {
    await row.locator('input[name=quantity]').fill(String(value));
    await Promise.all([page.waitForResponse(response => response.request().method() === 'POST' && response.url().includes('/carrito')), row.getByRole('button', { name: 'Actualizar', exact: true }).click()]);
    await expect(page.getByRole('alert').filter({ hasText: 'múltiplos de 300' })).toBeVisible();
    await page.waitForLoadState('networkidle');
    assert.equal((await db.cartItem.findFirstOrThrow({ where: { cartId: legacy.id } })).quantity, 1);
  }
  for (const value of [300, 600]) {
    await page.goto(`${base}/carrito?qa=valid-${value}`);
    await page.waitForLoadState('networkidle');
    await row.locator('input[name=quantity]').fill(String(value));
    await Promise.all([page.waitForURL(url => url.pathname === '/carrito' && !url.search), row.getByRole('button', { name: 'Actualizar', exact: true }).click()]);
    await page.waitForLoadState('networkidle');
    assert.equal((await db.cartItem.findFirstOrThrow({ where: { cartId: legacy.id } })).quantity, value);
  }
  await row.locator('input[name=quantity]').fill('0'); await row.getByRole('button', { name: 'Actualizar', exact: true }).click();
  await expect(page.getByText('Tu carrito está vacío', { exact: true })).toBeVisible();
  for (const value of [1, 299, 301, 300, 600]) {
    const id = randomUUID();
    const cart = await db.cart.create({ data: { sessionId: id, items: { create: { productId: product.id, quantity: value, unitPrice: '5.66' } } } });
    if ([1, 299, 301].includes(value)) { await assert.rejects(createCheckout(input(), null, id), /múltiplos de 300/); assert.equal(await db.order.count(), 0); }
    else { const result = await createCheckout(input(), null, id); const item = await db.orderItem.findFirstOrThrow({ where: { orderId: result.order.id } }); assert.equal(item.quantity, value); assert.equal(Number(item.unitPrice), 5.66); }
    assert.ok(cart.id);
  }
  assert.match(quantityError({ ...confirmed, stock: 500 }, 600), /disponibles/);
  assert.equal(await db.transferPayment.count(), 0);
  assert.equal(await others(), before);
  await context.close();
  return { sku: product.sku, approvedPresentation: 'UNCONFIRMED: unit is null in approved catalog', defaultMode: 'QUOTATION_ONLY', pieceScenario: 'SYNTHETIC_FIXTURE_ONLY', invalid1_299_301: 'PASS', valid300_600: 'PASS', catalogDoubleClickAndNoNavigation: 'PASS', detailSingleAddAndNoNavigation: 'PASS', scrollAndFilters: 'PASS', reload: 'PASS', legacyCorrectionAndRemoval: 'PASS', finalServerValidation: 'PASS', stock: 'PASS', otherProductsUnchanged: 'PASS', syntheticOrders: 2, realOrders: 0, transfers: 0, invoices: 0 };
};
