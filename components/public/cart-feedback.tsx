"use client";

import Link from "next/link";
import { useEffect, useState } from "react";

const eventName = "acavike:cart-feedback";
type Feedback = { success: boolean; message: string } | null;

export function publishCartFeedback(feedback: Feedback) {
  window.dispatchEvent(new CustomEvent(eventName, { detail: feedback }));
}

export function CartFeedback() {
  const [feedback, setFeedback] = useState<Feedback>(null);
  useEffect(() => {
    const receive = (event: Event) => setFeedback((event as CustomEvent<Feedback>).detail);
    window.addEventListener(eventName, receive);
    return () => window.removeEventListener(eventName, receive);
  }, []);

  return (
    <div data-cart-feedback className="fixed bottom-4 left-4 right-4 z-50 sm:left-auto sm:w-[360px]">
      <div role="status" aria-live="polite" aria-atomic="true">
        {feedback?.success ? <Notice feedback={feedback} dismiss={() => setFeedback(null)} /> : null}
      </div>
      <div role="alert" aria-atomic="true">
        {feedback && !feedback.success ? <Notice feedback={feedback} dismiss={() => setFeedback(null)} /> : null}
      </div>
    </div>
  );
}

function Notice({ feedback, dismiss }: { feedback: NonNullable<Feedback>; dismiss: () => void }) {
  return (
    <div className={`rounded-xl border bg-white p-4 text-sm text-slate-900 shadow-lg ${feedback.success ? "border-green-600" : "border-red-600"}`}>
      <div className="flex items-start justify-between gap-3">
        <p>{feedback.message}</p>
        <button type="button" onClick={dismiss} className="shrink-0 font-semibold text-primary underline">Cerrar</button>
      </div>
      {feedback.success ? <Link href="/carrito" className="mt-2 inline-block font-semibold text-primary underline">Ver carrito</Link> : null}
    </div>
  );
}
