"use client";

import Link from "next/link";
import { useEffect, useLayoutEffect, useRef, useTransition } from "react";
import { useRouter } from "next/navigation";
import { addToCartAction } from "@/lib/actions/cart";
import { publishCartFeedback } from "@/components/public/cart-feedback";

let anchorLocks = 0;
let originalAnchor = "";

function lockScrollAnchoring() {
  if (anchorLocks++ === 0) {
    originalAnchor = document.documentElement.style.overflowAnchor;
    document.documentElement.style.overflowAnchor = "none";
  }
  let released = false;
  return () => {
    if (released) return;
    released = true;
    if (--anchorLocks === 0) document.documentElement.style.overflowAnchor = originalAnchor;
  };
}

export function AddToCartForm({ productId, detail = false, quoteHref, policy = { minimum: 1, increment: 1, unit: "pieza", piecesPerPackage: null, blocked: false, message: "" } }: {
  productId: string;
  detail?: boolean;
  quoteHref?: string;
  policy?: { minimum: number; increment: number; unit: string; piecesPerPackage: number | null; blocked: boolean; message: string; quotationOnly?: boolean; catalogButtonLabel?: string };
}) {
  const router = useRouter();
  const inFlight = useRef(false);
  const [isPending, startTransition] = useTransition();
  const viewport = useRef<{ x: number; y: number; userScrolled: boolean } | null>(null);
  const releaseViewport = useRef<(() => void) | null>(null);

  useEffect(() => () => releaseViewport.current?.(), []);
  useLayoutEffect(() => {
    if (isPending || !viewport.current) return;
    const saved = viewport.current;
    if (!saved.userScrolled) window.scrollTo({ left: saved.x, top: saved.y, behavior: "instant" });
    releaseViewport.current?.();
    releaseViewport.current = null;
    viewport.current = null;
  }, [isPending]);

  if (policy.quotationOnly) return <div className={detail ? "mt-5 space-y-3" : "space-y-2"}>
    <p className="text-xs text-amber-900">{policy.message}</p>
    <Link href={quoteHref || "/cotizacion-rapida"} className="public-btn-outline w-full">Solicitar cotización</Link>
  </div>;

  return (
    <form
      className={detail ? "mt-5 grid gap-3 md:grid-cols-[140px_1fr]" : "w-full"}
      onSubmit={(event) => {
        event.preventDefault();
        if (inFlight.current || isPending) return;
        const data = new FormData(event.currentTarget);
        inFlight.current = true;
        viewport.current = { x: window.scrollX, y: window.scrollY, userScrolled: false };
        const onScrollIntent = () => { if (viewport.current) viewport.current.userScrolled = true; };
        const onKey = (event: KeyboardEvent) => {
          if (event.target instanceof HTMLElement && event.target.closest("input, textarea, select")) return;
          if (["ArrowUp", "ArrowDown", "PageUp", "PageDown", "Home", "End", " "].includes(event.key)) onScrollIntent();
        };
        const unlockAnchor = lockScrollAnchoring();
        window.addEventListener("wheel", onScrollIntent, { passive: true });
        window.addEventListener("touchmove", onScrollIntent, { passive: true });
        window.addEventListener("keydown", onKey);
        releaseViewport.current = () => {
          unlockAnchor();
          window.removeEventListener("wheel", onScrollIntent);
          window.removeEventListener("touchmove", onScrollIntent);
          window.removeEventListener("keydown", onKey);
        };
        publishCartFeedback(null);
        startTransition(async () => {
          try {
            const result = await addToCartAction(data);
            if (!result.success) {
              publishCartFeedback({ success: false, message: result.error });
              return;
            }
            publishCartFeedback({ success: true, message: "Agregado al carrito" });
            // Refresh Server Components (including the header), without navigation or a document reload.
            router.refresh();
          } catch {
            publishCartFeedback({ success: false, message: "No se pudo confirmar el agregado. Revisa tu conexión y el carrito antes de reintentar." });
          } finally {
            inFlight.current = false;
          }
        });
      }}
    >
      <input type="hidden" name="productId" value={productId} />
      {detail ? (
        <div>
          <label className="mb-2 block text-[12px] font-bold uppercase tracking-[0.12em] text-slate-600">
            Cantidad
            <input type="number" name="quantity" min={policy.minimum} step={policy.increment} defaultValue={policy.minimum} disabled={policy.blocked} required className="public-input mt-2" />
          </label>
        </div>
      ) : <input type="hidden" name="quantity" value={policy.minimum} />}
      <div className={detail ? "grid gap-2 md:grid-cols-2" : undefined}>
        <button
          type="submit"
          disabled={!productId || isPending || policy.blocked}
          aria-busy={isPending}
          className={`public-btn w-full disabled:cursor-wait disabled:opacity-60 ${detail ? "" : "min-h-[36px] px-2.5 py-2 text-[12px]"}`}
        >
          {isPending ? "Agregando..." : detail ? "Agregar al carrito" : policy.catalogButtonLabel || "Agregar"}
        </button>
        {quoteHref ? <Link href={quoteHref} className="public-btn-outline w-full">Solicitar cotización</Link> : null}
      </div>
      <p className={detail ? "text-xs text-slate-600 md:col-span-2" : "mt-1 text-[11px] text-slate-600"}>
        {policy.blocked ? policy.message : `Por ${policy.unit}${policy.piecesPerPackage ? ` (${policy.piecesPerPackage} piezas por ${policy.unit})` : ""}. Mínimo ${policy.minimum}; múltiplos de ${policy.increment}.`}
      </p>
    </form>
  );
}
