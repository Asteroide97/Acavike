# Hoja de polietileno de 9 pies: SKU ACV-C0C1B4636F3F42AB, Alegra 176

## Fuente aprobada y decisión

El manifiesto aprobado `output/catalog-review/import-review.json`, fila 16 de Recurrentes, identifica la referencia 176 con precio público 5.66 MXN sin IVA. `unit`, `sku` y `verifiedStock` son nulos en la fuente original. No informa contenido comercial ni conversión de stock. La asociación SKU/176 procede de la solicitud del propietario.

El nombre menciona múltiplos, pero **no se usa como regla**. Falta confirmar si 5.66 corresponde a una hoja, a un paquete o a otra unidad, y en qué unidad se cuentan las existencias. No se configuraron datos reales como si esa confirmación existiese.

Por defecto esta referencia queda **solo para cotización** cuando no tiene reglas estructuradas verificadas y compatibles. Identificación por SKU exacto o Alegra 176, no por título. Una regla antigua de mínimo 1 por pieza tampoco habilita compras.

Con confirmación explícita por pieza, la configuración compatible exige mínimo 300 e incremento 300; la ficha inicia en 300 y el catálogo dice `Agregar 300 piezas`. Muestra precio por pieza y el importe del mínimo, conservando la etiqueta fiscal existente. En el fixture sintético a 5.66 por pieza: 300 piezas = 1,698.00 sin IVA. **Esto no confirma que sea la presentación real.**

La variante por paquete/caja solo admite contenido confirmado de 300 piezas, mínimo/incremento 1 y la declaración existente de precio y stock expresados en esa unidad. No se convierten existencias ni precio automáticamente y no se activó esta variante para el catálogo real.

## Causa y alcance

La referencia 176 no estaba incluida entre las que requieren una presentación confirmada, por lo que heredaba mínimo/incremento 1. Ahora utiliza la misma validación compartida en agregado, actualización y confirmación final. Una cantidad inválida se señala sin corregirla silenciosamente; se puede editar después de confirmar la regla o eliminar con cantidad cero.

Los cambios de presentación visual son condicionales exclusivamente a este SKU/ID. No cambian IVA, flete, facturación, esquema Prisma, datos demo ni las reglas de otras referencias. Los otros SKU pendientes permanecen bloqueados en la regresión.

Archivos de aplicación:

- `lib/sales.ts`: identidad 176 y exigencia de configuración compatible.
- `components/public/nine-foot-sale-price.tsx`: precio/unidad/importe mínimo específico de esta referencia.
- `components/public/add-to-cart-form.tsx`: modo solo cotización y etiqueta explícita de agregado.
- `components/public/product-card.tsx`: conexión de la presentación específica y cotización sin cantidad prefijada.
- `app/(public)/producto/[slug]/page.tsx`: misma presentación en la ficha.

Pruebas:

- `scripts/sheet-176.test.ts`: regla desconocida, regla por pieza, mínimos erróneos anteriores, paquete y otros SKU pendientes.
- `scripts/sheet-176-integration.cjs`: navegador y servidor reales contra SQLite aislado; incluye validación final, corrección/eliminación y stock.
- `scripts/qa-add-to-cart.cjs`: opción `--sheet-176-only` para ejecutar solo este caso.

## Verificación local

```powershell
node scripts/qa-add-to-cart.cjs --sheet-176-only
$env:DEMO_MODE='true'
$env:DATABASE_URL=''
$env:AUTH_SECRET='local-176-qa'
npx tsx --test scripts/sheet-176.test.ts scripts/purchase-policy.test.ts scripts/catalog.test.ts scripts/category-images.test.ts scripts/product-order.test.ts
npm run lint
npm run build
```

El runner crea una base SQLite y un cliente Prisma separados bajo `node_modules/.cache/cart-qa`, fuerza la conexión local y bloquea solicitudes externas desde el navegador. No carga conexiones de Azure ni cambia `.env`. Utiliza dos pedidos **sintéticos locales** para confirmar cantidades válidas; cero pedidos reales, transferencias o facturas. No ejecuta seeds ni migraciones sobre bases existentes.

Evidencia: `output/sheet-176/results.json`, `catalog-piece.png` y `detail-piece-mobile.png`. Las presentaciones del fixture no se escriben en producción ni se incluyen como configuración comercial aprobada.

El commit base existente es `9d19fb0` (publicación anterior); **no incluye este ajuste**. Este trabajo permanece local, sin nuevo commit, push ni despliegue. Antes de publicar, confirmar la presentación comercial o conservar el modo solo cotización.
