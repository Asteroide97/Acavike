# Flujo de compra: validación local y decisiones pendientes

## Alcance y fuentes

- No se modificó producción, Azure, Vercel, credenciales ni variables de entorno persistentes. Sin push ni despliegue.
- Se preservan los cambios locales previos de registro, teléfono y esquema. No se ejecutó el seed general, db push, reset ni migraciones sobre una base existente.
- Fuente de precios: `output/catalog-review/import-review.json`, `AUDIT.md` e `IMPORT_COMPLETED.md`. La fuente aprobada es **precio público sin IVA**, sin descuentos automáticos. El importador conserva `Product.importReference.priceExcludesVat=true`.
- Para productos sin base fiscal estructurada se conserva el cálculo previo (IVA incluido) y se identifica como cálculo actual. No se habilita el pago de un pedido nuevo si contiene precios sin base confirmada.
- No se modifican precios unitarios, SKU, imágenes ni inventario para corregir el IVA.
- Caso aprobado: 1 × 38.82 + 2 × 58.24 = 155.30 sin IVA; IVA agregado al total extendido 24.85; mercancía con IVA 180.15. Caso inclusivo de regresión: base 133.88 + IVA 21.42 = 155.30. No se convierte/redondea el precio unitario antes de multiplicar.
- El método de redondeo de una factura emitida sigue siendo responsabilidad del emisor; aquí no se integra ni timbra en Alegra.

## Correcciones

- Catálogo y ficha usan una sola acción de agregado sin redirect. El cliente mantiene URL, búsqueda, orden y scroll; la cabecera se reconcilia mediante Server Components sin recargar el documento. Aviso accesible `Agregado al carrito` y enlace voluntario `Ver carrito`.
- Bloqueo de solicitud en curso; sin actualización optimista de importes. Los errores conservan el carrito anterior y admiten reintento.
- `Ver ficha` no se modifica; hay regresión de navegación al producto correcto.
- Reglas de cantidades compartidas por agregar, actualizar y confirmar; validación de stock, sin redondeos silenciosos. Cantidades históricas incorrectas se muestran y pueden corregirse o eliminarse.
- Recolección no exige dirección en cliente ni servidor y cuesta cero. Solo se muestran datos `pickup.address`, `pickup.hours`, `pickup.instructions` si están configurados; nunca se inventa una dirección.
- Entrega local y paquetería exigen dirección, CP, municipio y estado. El teléfono de contacto se conserva en el snapshot del pedido.
- Envío desconocido es `Envío por cotizar`, no gratuito. El pedido mantiene un importe provisional; no crea un registro de transferencia ni muestra instrucciones bancarias mientras falte la confirmación necesaria.
- `shipping.rates` admite reglas verificadas por método y CP, con importe decimal explícito. Cero o múltiples coincidencias válidas dejan el flete pendiente. `shippingQuoteRequired` invalida la tarifa automática para mercancía que requiere cotización especial.
- Solicitud de factura opcional: RFC, razón social, CP fiscal, régimen, Uso del CFDI y confirmación. Snapshot asociado al folio y visible para ADMIN/SUPERADMIN en el pedido; no emisión automática. No es necesario solicitar factura para comprar.
- La confirmación del pedido valida la propiedad por cuenta o sesión de compra. Los reintentos con la misma clave no crean otro pedido.

## Presentación estructurada: NO deducir del nombre

Se utiliza el campo JSON existente `Product.importReference.saleRules`; no se necesita una migración de productos. El formulario independiente **Presentación y cantidades de venta**, en el editor administrativo, actualiza solo esos metadatos y la auditoría. No convierte precio ni inventario.

```json
{
  "unit": "rollo",
  "piecesPerPackage": null,
  "minimum": 6,
  "increment": 6,
  "source": "Referencia comercial aprobada",
  "verified": true,
  "stockInSaleUnits": true,
  "shippingQuoteRequired": false
}
```

Este ejemplo **no se aplicó a ningún producto real**. Para venta por pieza, el mínimo/incremento puede ser 300 si así se confirma. Para venta por paquete/caja, mínimo e incremento pueden ser 1, pero es obligatorio registrar el contenido confirmado y verificar que precio y stock ya estén expresados por paquete/caja. No se realiza ninguna conversión automática.

Los SKU `ACV-5B32CF868BBB4DC6`, `ACV-A473D48D319242D6` y referencias Alegra 131, 168, 70 y 71 requieren reglas confirmadas. También se bloquean cajas/paquetes importados sin presentación estructurada. El administrador debe confirmar:

- Polifoam: ¿venta por rollo, con mínimo/múltiplo 6, o por paquete? Relación entre precio, unidad e inventario.
- Hoja de 12 pies: ¿venta por hoja, mínimo/múltiplo 300, o por paquete? Condiciones de flete y unidad del inventario.
- TUK de 1 y 1.5 pulgadas: contenido real de cada caja, si se vende por caja o rollo y correspondencia del precio/stock. **La fuente Excel no contiene este dato. No se inventó.**

## Base y configuración antes de una eventual publicación

- La migración aditiva local pendiente `20261124180000_purchase_flow` permite `CheckoutRecord` (flete, snapshot fiscal, idempotencia y estado de facturación). Incluye también `CustomerFiscalProfile`, propuesto por el trabajo previo y no utilizado por esta entrega. Revisar ese alcance antes de aprobarla.
- **No se aplicó a PostgreSQL.** Revisar y autorizar esquema y permisos de `acavike_app` antes de publicar código que lo consulta. Aplicar primero una copia de prueba y verificar compatibilidad. Los modelos de productos no cambian.
- No recalcular ni reinterpretar pedidos anteriores. Los pedidos sin nuevo registro no habilitan nuevas instrucciones de pago/comprobantes automáticamente; requieren revisión comercial de importe y envío.
- La configuración bancaria real permanece intacta. Para nuevos pedidos, solo se habilita el pago con CLABE válida, datos no demo y `bank_details_verified=true`, además de flete y precios confirmados. No se añadió esa variable/configuración en producción.
- Las cotizaciones pendientes necesitan confirmación comercial posterior; esta entrega no inventa tarifas ni confirma fletes automáticamente.
- El catálogo fiscal incluido fue obtenido del SAT el 24/11/2026 (archivo del 20/11/2026, fuente y SHA en `data/sat-cfdi.json`). Revisar actualizaciones posteriores antes de publicar.

## CSF: pendiente explícito

`Subir tu CSF` permanece visible y deshabilitado, con aviso de carga segura pendiente. No existe input de archivo ni subida a almacenamiento público. La captura manual de factura funciona sin CSF.

No se implementó ni se declara probado el flujo **con archivo CSF**: requiere almacenamiento privado autorizado y controles de acceso, contenido, tamaño y descarga. No se contrató ni configuró infraestructura.

## Reproducir las pruebas sin tocar producción

Desde la raíz del repositorio:

```powershell
node scripts/qa-add-to-cart.cjs
$env:DEMO_MODE='true'
$env:DATABASE_URL=''
$env:AUTH_SECRET='local-purchase-qa'
npx tsx --test scripts/purchase-policy.test.ts scripts/catalog.test.ts scripts/category-images.test.ts scripts/product-order.test.ts
npm run lint
npx prisma generate
npm run build
```

El primer comando crea un archivo SQLite nuevo bajo `node_modules/.cache/cart-qa/<uuid>`, genera un cliente separado e inicia un servidor local con conexión y secretos de prueba explícitos. No carga la conexión de producción ni modifica `.env`. El adaptador `cart-qa-preload.cjs` elimina únicamente `mode: insensitive`, una opción exclusiva de PostgreSQL, de las consultas de búsqueda de la prueba SQLite. No altera el repositorio de catálogo ni los datos de producción.

Se usan productos y usuarios sintéticos. Se crean **cinco pedidos sintéticos**, cero transferencias, cero registros de pago y cero facturas emitidas. La tarifa de 10.00 y las presentaciones por rollo/hoja/paquete de las pruebas son fixtures, no decisiones comerciales sobre el catálogo real.

Evidencias: `output/cart-qa/results.json`, capturas de catálogo y móvil por tipo de usuario y `checkout-desktop.png`/`checkout-mobile.png`. El script cierra el navegador y servidor al terminar. La integración real de PostgreSQL/Azure y una carga real de CSF no fueron probadas ni modificadas.

## Archivos del flujo

- `lib/sales.ts`, `lib/checkout-policy.ts`, `lib/fiscal.ts`, `lib/validators.ts`, `data/sat-cfdi.json`.
- `lib/actions/cart.ts`, `lib/actions/commerce.ts`, `lib/actions/admin.ts`, `lib/cart.ts`.
- `lib/repositories/checkout.ts`, `lib/repositories/orders.ts`, `lib/repositories/settings.ts`, `lib/transfer-receipts.ts`.
- `components/public/add-to-cart-form.tsx`, `cart-feedback.tsx`, `product-card.tsx`.
- `components/auth/checkout-form.tsx`, `components/admin/sale-rules-editor.tsx`.
- Páginas de carrito, checkout, producto, detalle de mis pedidos, detalle administrativo de productos/pedidos y layout público.
- `scripts/qa-add-to-cart.cjs`, `cart-qa-preload.cjs`, `purchase-flow-integration.cjs`, `purchase-policy.test.ts`.

Se mantienen sin revertir los cambios previos de registro/autenticación y los esquemas/migración propuestos. No forman una autorización de publicación ni de modificación de datos reales.
