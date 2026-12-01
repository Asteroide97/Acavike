/* eslint-disable @typescript-eslint/no-require-imports -- Isolated browser/Prisma QA. */
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { execFileSync, spawn } = require('node:child_process');
const { DatabaseSync } = require('node:sqlite');
const { chromium } = require('C:/Users/joseh/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const { expect: baseExpect } = require('C:/Users/joseh/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright/test');
const expect = baseExpect.configure({ timeout: 30000 });

(async () => {
  const root = path.resolve('node_modules/.cache/cart-qa', randomUUID());
  await fs.mkdir(root, { recursive: true });
  await fs.mkdir('output/cart-qa', { recursive: true });
  const env = { ...process.env, DATABASE_URL: `file:${path.join(root, 'test.db').replaceAll('\\', '/')}`, DEMO_MODE: 'false', FORCE_REAL_MODE: 'true', AUTH_SECRET: 'local-cart-qa-only-not-production', JWT_SECRET: '', RESEND_API_KEY: '', BLOB_READ_WRITE_TOKEN: '', BLOB_STORE_ID: '', VERCEL: '', NODE_ENV: 'development' };
  const cli = path.resolve('node_modules/prisma/build/index.js');
  Object.assign(env, { RECEIPT_BLOB_STORE_ID: '', RECEIPT_BLOB_READ_WRITE_TOKEN: '', VERCEL_OIDC_TOKEN: '', ACAVIKE_RECEIPT_TEST_MODE: 'true', RECEIPT_LOCAL_TEST_ROOT: path.join(root, 'private-receipts') });
  const prismaCommand = args => execFileSync(process.execPath, [cli, ...args], { env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  // Generate DDL for a NEW isolated local file; never migrate, push or reset any database.
  const sql = prismaCommand(['migrate', 'diff', '--from-empty', '--to-schema-datamodel', 'prisma/schema.sqlite.prisma', '--script']);
  const sqlite = new DatabaseSync(path.join(root, 'test.db'));
  sqlite.exec(sql);
  sqlite.close();
  const schema = (await fs.readFile('prisma/schema.sqlite.prisma', 'utf8')).replace('provider = "prisma-client-js"', 'provider = "prisma-client-js"\n  output = "./client"');
  const schemaPath = path.join(root, 'schema.prisma');
  await fs.writeFile(schemaPath, schema);
  prismaCommand(['generate', '--schema', schemaPath]);
  const { PrismaClient } = require(path.join(root, 'client'));
  const db = new PrismaClient({ datasources: { db: { url: env.DATABASE_URL } } });
  let server, browser;
  const results = [];
  let logs = '';
  try {
    const { hash } = require('bcrypt');
    await db.category.create({ data: { id: 'qa-category', name: 'Empaque QA', slug: 'empaque-qa' } });
    await db.category.create({ data: { id: 'qa-child', name: 'Cintas QA', slug: 'cintas-qa', parentId: 'qa-category' } });
    for (let i = 0; i < 12; i++) {
      await db.product.create({ data: { id: `qa-product-${i}`, name: `Cinta de prueba ${String(i).padStart(2, '0')} 1½ pulgadas`, sku: `QA-CINTA-${i}`, slug: `cinta-qa-${i}`, categoryId: 'qa-child', price: '38.82', unit: 'pieza', stock: 100, description: 'Producto sintético de prueba local.', priceTiers: { create: { minQuantity: 5, price: '35.00' } } } });
    }
    await db.user.create({ data: { id: 'qa-user', name: 'Cliente QA', email: 'cart-qa@example.test', passwordHash: await hash('LocalOnly123!', 10), role: 'CUSTOMER', customer: { create: { name: 'Cliente QA', companyName: 'QA', email: 'cart-qa@example.test' } } } });
    const snapshot = JSON.stringify(await db.product.findMany({ orderBy: { id: 'asc' }, include: { priceTiers: true, images: true } }));
    server = spawn(process.execPath, ['--require', path.resolve('scripts/cart-qa-preload.cjs'), path.resolve('node_modules/next/dist/bin/next'), 'dev', '--port', '3017'], { env: { ...env, ACAVIKE_CART_QA_CLIENT: path.join(root, 'client') }, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    server.stdout.on('data', chunk => { logs += chunk.toString(); });
    server.stderr.on('data', chunk => { logs += chunk.toString(); });
    const base = 'http://127.0.0.1:3017';
    for (let i = 0; i < 120; i++) {
      try { if ((await fetch(`${base}/api/health`, { signal: AbortSignal.timeout(1500) })).ok) break; } catch { /* Wait for local server. */ }
      if (i === 119) throw Error('Local server did not start');
      await new Promise(resolve => setTimeout(resolve, 500));
    }
    browser = await chromium.launch({ channel: 'chrome', headless: true });
    for (const authenticated of (process.argv.includes('--sheet-176-only') || process.argv.includes('--commercial-only') ? [] : [false, true])) {
      const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
      // Prevent accidental external calls during functional tests.
      await context.route('**/*', route => new URL(route.request().url()).hostname === '127.0.0.1' ? route.continue() : route.abort());
      const page = await context.newPage();
      page.setDefaultTimeout(30000);
      if (authenticated) {
        await page.goto(`${base}/mi-cuenta`);
        await page.locator('#login-email').fill('cart-qa@example.test');
        await page.locator('#login-password').fill('LocalOnly123!');
        await page.getByRole('button', { name: 'Ingresar', exact: true }).click();
        await expect.poll(async () => (await context.cookies()).some(cookie => cookie.name === 'acavike_session')).toBe(true);
        await expect(page.locator('header')).toContainText('Cliente');
      }
      console.log(`Testing ${authenticated ? 'customer' : 'guest'} cart`);
      const url = `${base}/catalogo/cintas-qa?q=Cinta&min=10&max=50&disponibilidad=disponible&orden=price_asc`;
      await page.goto(url);
      await page.waitForLoadState('networkidle');
      await page.evaluate(() => { window.__cartQaDocument = 'same-document'; });
      const first = page.locator('article').first();
      const form = first.locator('form');
      const productId = await form.locator('[name=productId]').inputValue();
      const productHref = await first.locator('a[href^="/producto/"]').first().getAttribute('href');
      await first.getByRole('link', { name: 'Ver ficha', exact: true }).click();
      await expect(page).toHaveURL(base + productHref);
      await expect(page.locator('h1')).toContainText('Cinta de prueba');
      await page.goto(url);
      await page.waitForLoadState('networkidle');
      await page.evaluate(() => { window.__cartQaDocument = 'same-document'; });
      const button = form.locator('button[type=submit]');
      await button.scrollIntoViewIfNeeded();
      const scroll = await page.evaluate(() => window.scrollY);
      let posts = 0;
      let releaseAction;
      const actionGate = new Promise(resolve => { releaseAction = resolve; });
      const delayAction = async route => {
        if (route.request().method() === 'POST') { posts++; await actionGate; }
        await route.continue();
      };
      await page.route('**/catalogo/cintas-qa?**', delayAction);
      await form.evaluate(element => { element.requestSubmit(); element.requestSubmit(); });
      await expect(button).toBeDisabled();
      releaseAction();
      await expect(page.getByRole('status')).toContainText('Agregado al carrito');
      await expect(page.locator('header a[href="/carrito"]')).toContainText('$38.82 (1)');
      await expect(button).toBeEnabled();
      assert.equal(posts, 1, 'Double submit must send exactly one action');
      await page.unroute('**/catalogo/cintas-qa?**', delayAction);
      assert.equal(page.url(), url);
      assert.equal(await page.evaluate(() => window.__cartQaDocument), 'same-document');
      const afterScroll = await page.evaluate(() => window.scrollY);
      assert.ok(Math.abs(afterScroll - scroll) <= 2, `Scroll must remain unchanged: ${scroll} -> ${afterScroll}`);
      await page.screenshot({ path: `output/cart-qa/${authenticated ? 'customer' : 'guest'}-catalog.png` });
      await page.goto(base + productHref);
      await page.waitForLoadState('networkidle');
      const quantity = page.locator('main input[name=quantity]').first();
      const add = page.getByRole('button', { name: 'Agregar al carrito', exact: true });
      await quantity.fill('2');
      await add.scrollIntoViewIfNeeded();
      const detailScroll = await page.evaluate(() => window.scrollY);
      await add.click();
      await expect(page.locator('header a[href="/carrito"]')).toContainText('$116.46 (3)');
      await expect(add).toBeEnabled();
      assert.equal(page.url(), base + productHref);
      assert.equal(await quantity.inputValue(), '2');
      assert.ok(Math.abs(await page.evaluate(() => window.scrollY) - detailScroll) <= 2);
      await add.click();
      await expect(page.locator('header a[href="/carrito"]')).toContainText('$175.00 (5)');
      await expect(add).toBeEnabled();
      await page.reload();
      await expect(page.locator('header a[href="/carrito"]')).toContainText('$175.00 (5)');
      const cookies = await context.cookies();
      const sessionId = cookies.find(cookie => cookie.name === 'acavike_cart')?.value;
      const cart = await db.cart.findUniqueOrThrow({ where: { sessionId }, include: { items: true } });
      assert.equal(cart.items.length, 1); assert.equal(cart.items[0].quantity, 5); assert.equal(Number(cart.items[0].unitPrice), 35);
      assert.equal(cart.userId, authenticated ? 'qa-user' : null);
      // Force a real DB write failure on the isolated file, and verify no success/optimistic totals.
      await db.$executeRawUnsafe(`CREATE TRIGGER qa_reject_add BEFORE UPDATE ON CartItem BEGIN SELECT RAISE(ABORT, 'QA_WRITE_FAILURE'); END;`);
      await add.click();
      await expect(page.locator('[data-cart-feedback] [role=alert]')).toContainText('No se pudo guardar el producto');
      await expect(page.getByRole('status')).not.toContainText('Agregado al carrito');
      await expect(page.locator('header a[href="/carrito"]')).toContainText('$175.00 (5)');
      assert.equal((await db.cartItem.findUniqueOrThrow({ where: { id: cart.items[0].id } })).quantity, 5);
      assert.equal(page.url(), base + productHref);
      await db.$executeRawUnsafe('DROP TRIGGER qa_reject_add');
      // Validation failure is also returned without navigation.
      await page.locator('main input[name=productId]').first().evaluate(input => { input.value = 'missing-product'; });
      await add.click();
      await expect(page.locator('[data-cart-feedback] [role=alert]')).toContainText('Este producto ya no está disponible');
      await expect(page.locator('header a[href="/carrito"]')).toContainText('$175.00 (5)');
      await page.locator('main input[name=productId]').first().evaluate((input, id) => { input.value = id; }, productId);
      await quantity.fill('2');
      await add.click();
      await expect(page.locator('header a[href="/carrito"]')).toContainText('$245.00 (7)');
      await expect(add).toBeEnabled();
      await expect(page.getByRole('status')).toContainText('Agregado al carrito');
      await page.getByRole('link', { name: 'Ver carrito', exact: true }).click();
      await expect(page).toHaveURL(base + '/carrito');
      await expect(page.locator('main input[name=quantity]')).toHaveValue('7');
      await expect(page.locator('header a[href="/carrito"]')).toContainText('$245.00 (7)');
      await page.reload();
      await expect(page.locator('main input[name=quantity]')).toHaveValue('7');
      await page.setViewportSize({ width: 390, height: 844 });
      await page.goto(base + productHref);
      await add.scrollIntoViewIfNeeded();
      await quantity.fill('2');
      await add.click();
      await expect(page.locator('header a[href="/carrito"]')).toContainText('$315.00 (9)');
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
      await page.screenshot({ path: `output/cart-qa/${authenticated ? 'customer' : 'guest'}-mobile.png` });
      results.push({ mode: authenticated ? 'authenticated' : 'guest', filteredCatalog: 'PASS', doubleClick: 'PASS', noDocumentReload: 'PASS', scrollAndUrl: 'PASS', quantityTwo: 'PASS', sameSkuMerged: 'PASS', existingTierPrice: 'PASS', reloadPersistence: 'PASS', databaseError: 'PASS', validationError: 'PASS', retry: 'PASS', explicitCartLink: 'PASS', mobile: 'PASS' });
      await context.close();
    }
    assert.equal(await db.order.count(), 0); assert.equal(await db.transferPayment.count(), 0);
    assert.equal(JSON.stringify(await db.product.findMany({ orderBy: { id: 'asc' }, include: { priceTiers: true, images: true } })), snapshot);
    async function runCommercial() {
      // Keep the event loop free so Next's logs cannot fill its output pipe.
      const child = spawn(process.execPath, ['--require', path.resolve('scripts/cart-qa-preload.cjs'), '--import', 'tsx', 'scripts/commercial-integration.ts'], { env: { ...env, ACAVIKE_CART_QA_CLIENT: path.join(root, 'client') }, windowsHide: true, stdio: ['ignore', 'pipe', 'inherit'] });
      let output = '';
      child.stdout.on('data', chunk => { output += chunk.toString(); });
      await new Promise((resolve, reject) => { child.once('error', reject); child.once('exit', code => code === 0 ? resolve() : reject(Error(`Commercial QA failed (${code})`))); });
      return JSON.parse(output);
    }
    const purchase = process.argv.includes('--commercial-only')
      ? await runCommercial()
      : process.argv.includes('--sheet-176-only')
      ? await require('./sheet-176-integration.cjs').runSheet176Tests({ db, browser, base, env, expect })
      : await require('./purchase-flow-integration.cjs').runPurchaseTests({ db, browser, base, env, expect });
    const report = { engine: 'isolated SQLite + real Prisma Client + browser', results, purchase, realOrdersCreated: 0, realPaymentsCreated: 0, isolatedOrdersCreated: await db.order.count(), isolatedPaymentsCreated: await db.transferPayment.count(), productDataUnchanged: true, productionConnections: 0 };
    const reportDir = process.argv.includes('--sheet-176-only') ? 'output/sheet-176' : 'output/cart-qa';
    await fs.mkdir(reportDir, { recursive: true });
    await fs.writeFile(`${reportDir}/results.json`, JSON.stringify(report, null, 2));
    console.log(JSON.stringify(report, null, 2));
  } finally {
    if (browser) await browser.close();
    if (server && server.exitCode === null) {
      if (process.platform === 'win32') {
        try { execFileSync('taskkill', ['/PID', String(server.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true }); } catch { server.kill(); }
      } else server.kill();
      await new Promise(resolve => { server.once('exit', resolve); setTimeout(resolve, 3000); });
    }
    await db.$disconnect();
    await fs.writeFile('output/cart-qa/local-server.log', logs);
  }
})().catch(error => { console.error(error.message); process.exitCode = 1; });
