/* eslint-disable @typescript-eslint/no-require-imports -- Test-only PostgreSQL filter compatibility for isolated SQLite. */
if (process.env.ACAVIKE_CART_QA_CLIENT && process.env.DATABASE_URL?.startsWith('file:') && process.env.DATABASE_URL.includes('/cart-qa/')) {
  const { PrismaClient } = require(process.env.ACAVIKE_CART_QA_CLIENT);
  // SQLite's contains is case insensitive by default; only PostgreSQL accepts mode: insensitive.
  function sqliteWhere(value) {
    if (!value || typeof value !== 'object') return;
    if (value.mode === 'insensitive') delete value.mode;
    for (const item of Object.values(value)) sqliteWhere(item);
  }
  global.prismaGlobal = new PrismaClient().$extends({ query: { $allModels: { $allOperations({ args, query }) {
    sqliteWhere(args.where);
    return query(args);
  } } } });
}
