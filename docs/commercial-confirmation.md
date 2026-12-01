# Confirmación comercial de pedidos

## Causa raíz

`createCheckout` guarda el pedido con `PENDING_TRANSFER`, pero solo crea
`TransferPayment` cuando están confirmados el envío, la base fiscal de todos los
precios y los datos bancarios. Guarda `paymentReady=false` en el snapshot si falta
alguno. Antes de esta corrección no existía una acción para resolver ese bloqueo.
Admin/Pagos consulta TransferPayment, no Order: por eso el folio sin pago no aparece.
Guardar operación solo cambia Order.status y no resuelve el bloqueo financiero.

## Flujo corregido

1. Admin/SuperAdmin abre el pedido y consulta los motivos concretos.
2. Verifica precio, base fiscal y envío con fuentes autorizadas. Guarda una revisión
   específica del pedido, sin alterar catálogo ni configuración bancaria.
3. Si cambia precio, subtotal, IVA, envío, total, o el flete no estaba confirmado,
   el propietario acepta el nuevo desglose desde `/checkout?orden=FOLIO`.
   El importe anterior sigue vigente hasta la confirmación final.
4. Admin pulsa **Confirmar importe y habilitar transferencia**. Se validan de nuevo
   permisos, versión, líneas, cantidades, aceptación, banco y almacenamiento privado.
   Una transacción actualiza el desglose aceptado y crea/reutiliza un único pago
   pendiente. La restricción única existente en orderId, control de versión y
   transacción serializable evitan confirmaciones duplicadas. Se audita usuario y fecha.
5. El mismo folio aparece en Pagos. El cliente propietario puede adjuntar un archivo;
   el pago queda EN REVISIÓN, nunca aprobado automáticamente. Operación es independiente.

No se envían correos en la nueva acción, se timbran facturas ni se autoriza surtido.
El equipo debe comunicar al cliente que tiene una propuesta pendiente en su cuenta.
La aceptación de invitado requiere la sesión original y solo aplica a pedidos sin
usuario propietario. Admin no puede aceptar en nombre del cliente.

## Comprobantes privados: requisito de publicación

El almacenamiento de imágenes de producto sigue intacto. Nunca se usa para recibos.
Se requiere un almacén Vercel Blob **privado separado**, expresamente configurado con
`RECEIPT_BLOB_STORE_ID` y `RECEIPT_BLOB_READ_WRITE_TOKEN` o credenciales OIDC autorizadas
para ese almacén. No se ha creado ni configurado infraestructura en esta tarea.
La opción `access: private` impide una subida pública accidental; un almacén público
mal configurado devuelve error sin cambiar el estado del pago.

La descarga pasa por `/api/orders/FOLIO/receipt`, con autenticación de Admin/SuperAdmin
o propietario; no expone URL de almacenamiento. Respuesta privada, sin caché y con
nosniff. Límite 5 MB; PDF/JPG/PNG/WebP, verificación básica de firma/contenido.
La comprobación de firma no sustituye un antivirus para documentos arbitrarios.
Un fallo de persistencia puede dejar un blob privado huérfano; no se borra
automáticamente para evitar eliminar archivos referenciados. La limpieza requiere
un proceso posterior que compruebe referencias.

Los comprobantes públicos históricos NO se borran ni se migran automáticamente.
La nueva ruta no publica sus URLs antiguas; un archivo sin metadatos privados
requiere migración privada separada y autorizada. No se puede convertir en privado
un archivo ya público solo protegiendo su enlace en la aplicación.

## Retomar PED-199D8E24AE3A4C59 después de autorización

No se consultó ni modificó este folio. No se requiere una nueva migración de Prisma:
la revisión, aceptación y metadatos privados usan el snapshot/version ya existentes.

1. Autorizar y preparar almacenamiento privado de comprobantes (sin inventar banco).
2. Tras autorizar despliegue, abrir Admin/Pedidos y localizar el folio existente.
3. Comprobar que tiene CheckoutRecord y revisar sus motivos, importes y pago actual.
4. Si tiene snapshot `paymentReady=false` pero aún no tiene `commercial`, es compatible:
   guardar la revisión usando documentos aprobados, sin reconstruir el pedido ni
   cambiar el SKU. No inferir si los $30.23 incluyen IVA.
5. Si cambia el desglose, solicitar aceptación del propietario en el mismo folio.
6. Con banco real verificado y todos los requisitos resueltos, confirmar explícitamente.
   Verificar en Pagos un único registro Pendiente. No aprobar pago por esta operación.
7. Si no tiene CheckoutRecord, o ya existe un pago en revisión/aprobado/rechazado,
   detenerse y revisar compatibilidad; no hacer backfill ni restablecer estados en masa.

## Validación local

`node scripts/qa-add-to-cart.cjs --commercial-only` crea una SQLite nueva en caché,
genera un cliente Prisma independiente y ejecuta Next local y Chrome. No usa las
conexiones del proyecto ni proveedores externos. El almacenamiento de prueba solo
funciona fuera de producción y dentro de la carpeta aislada de caché.

Resultados y capturas: `output/commercial-qa/`. Los pedidos y datos bancarios de esta
prueba son sintéticos y nunca deben copiarse a producción.

## Archivos de esta corrección

- `components/admin/commercial-review.tsx`
- `lib/commercial-review.ts`
- `lib/repositories/commercial.ts`
- `lib/actions/commercial.ts`
- `lib/order-ownership.ts`
- `lib/private-receipt-store.ts`
- `lib/receipt-service.ts`
- `lib/transfer-receipts.ts`
- `lib/repositories/orders.ts`
- `lib/actions/admin.ts`
- `lib/actions/cart.ts` (solo respuesta de error del comprobante)
- `lib/actions/commerce.ts` (solo respuesta de error del comprobante)
- `app/admin/pedidos/[id]/page.tsx`
- `app/admin/pedidos/page.tsx`
- `app/admin/pagos/page.tsx`
- `app/(public)/checkout/page.tsx` (detalle del pedido; no formulario de compra)
- `app/(public)/mis-pedidos/page.tsx`
- `app/(public)/mis-pedidos/[orderNumber]/page.tsx`
- `app/api/orders/[orderNumber]/receipt/route.ts`
- `scripts/commercial-integration.ts`
- `scripts/commercial-review.test.ts`
- `scripts/qa-add-to-cart.cjs`
- Este documento.

Pruebas unitarias/regresión: 49 aprobadas, incluyendo la regla de la hoja de 9 pies.
Las pruebas funcionales usan SQLite aislada, no PostgreSQL/Azure. El adaptador privado
local prueba autorización, persistencia y descarga; no constituye una prueba contra
un almacén Blob privado real. Esas integraciones requerirán un entorno autorizado.
