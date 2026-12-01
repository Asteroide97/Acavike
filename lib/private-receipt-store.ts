import { put, get } from "@vercel/blob";
import path from "node:path";
import { mkdir, readFile, writeFile } from "node:fs/promises";

function testRoot() {
  const root = process.env.RECEIPT_LOCAL_TEST_ROOT;
  if (process.env.NODE_ENV === "production" || process.env.ACAVIKE_RECEIPT_TEST_MODE !== "true" || !root) return null;
  const resolved = path.resolve(root);
  return resolved.replaceAll("\\", "/").includes("/node_modules/.cache/cart-qa/") ? resolved : null;
}
function blobOptions() {
  const storeId = process.env.RECEIPT_BLOB_STORE_ID?.trim();
  const token = process.env.RECEIPT_BLOB_READ_WRITE_TOKEN?.trim();
  if (!storeId || storeId === process.env.BLOB_STORE_ID || (!token && !process.env.VERCEL_OIDC_TOKEN && process.env.VERCEL !== "1")) return null;
  return { storeId, ...(token ? { token } : {}) };
}
export function privateReceiptsConfigured() { return Boolean(testRoot() || blobOptions()); }
function checkPath(pathname: string) {
  if (!/^receipts\/[a-zA-Z0-9_-]+\/[a-f0-9-]+\.(png|jpg|webp|pdf)$/.test(pathname)) throw Error("Ruta privada de comprobante inválida.");
}
export async function savePrivateReceipt(pathname: string, bytes: Uint8Array, contentType: string) {
  checkPath(pathname);
  const root = testRoot();
  if (root) { const file = path.join(root, pathname); await mkdir(path.dirname(file), { recursive: true }); await writeFile(file, bytes, { flag: "wx" }); return; }
  const config = blobOptions();
  if (!config) throw Error("Almacenamiento privado de comprobantes no configurado.");
  await put(pathname, Buffer.from(bytes), { ...config, access: "private", contentType, addRandomSuffix: false });
}
export async function readPrivateReceipt(pathname: string) {
  checkPath(pathname);
  const root = testRoot();
  if (root) { try { const bytes = await readFile(path.join(root, pathname)); return new ReadableStream<Uint8Array>({ start(controller) { controller.enqueue(bytes); controller.close(); } }); } catch { return null; } }
  const config = blobOptions();
  if (!config) return null;
  const result = await get(pathname, { ...config, access: "private", useCache: false });
  return result?.statusCode === 200 ? result.stream : null;
}
