"use client";
import { useRef, useTransition } from "react";
import { useRouter } from "next/navigation";
import { zodResolver } from "@hookform/resolvers/zod";
import { useForm, type FieldPath } from "react-hook-form";
import type { z } from "zod";
import { submitCheckoutAction } from "@/lib/actions/commerce";
import { checkoutSchema } from "@/lib/validators";
import { allowedFiscalUses, fiscalCatalog } from "@/lib/fiscal";
import { DELIVERY_METHODS, isPickup, resolveShipping, type ShippingRule } from "@/lib/checkout-policy";
import { formatCurrency } from "@/lib/utils";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { Button } from "@/components/ui/button";
import { CsfUploadPending } from "@/components/auth/csf-upload-pending";

type Values = z.infer<typeof checkoutSchema>;
export function CheckoutForm({ defaultValues, isAuthenticated = false, checkoutKey, amounts, shippingRules = [], forceShippingQuote = false, pickup = {}, blocked = false }: {
  defaultValues?: Partial<Values>; isAuthenticated?: boolean; checkoutKey: string;
  amounts: { net: number; tax: number; total: number }; shippingRules?: ShippingRule[]; forceShippingQuote?: boolean;
  pickup?: { address?: string; hours?: string; instructions?: string }; blocked?: boolean;
}) {
  const router = useRouter();
  const lock = useRef(false);
  const [pending, startTransition] = useTransition();
  const form = useForm<Values>({ resolver: zodResolver(checkoutSchema), defaultValues: {
    name: "", companyName: "", email: "", phone: "", address: "", rfc: "", postalCode: "", municipality: "", state: "",
    deliveryMethod: "Entrega local", notes: "", createAccount: false, password: "", checkoutKey, billingRequested: false,
    fiscal: { rfc: "", legalName: "", postalCode: "", regime: "", usage: "", confirmed: false }, ...defaultValues,
  } });
  const method = form.watch("deliveryMethod");
  const billing = form.watch("billingRequested");
  const createAccount = form.watch("createAccount");
  const fiscal = form.watch("fiscal");
  const shipping = forceShippingQuote && !isPickup(method) ? { amount: null } : resolveShipping(method, form.watch("postalCode"), shippingRules);
  function field(name: FieldPath<Values>, label: string, type = "text") {
    const error = form.getFieldState(name, form.formState).error;
    return <label className="block text-sm font-medium" key={name}>{label}
      <Input type={type} {...form.register(name)} aria-invalid={Boolean(error)} className="mt-2" />
      {error ? <span className="mt-1 block text-xs text-red-700">{error.message}</span> : null}
    </label>;
  }
  return (
    <form noValidate onSubmit={form.handleSubmit(values => {
      if (lock.current) return;
      lock.current = true;
      form.clearErrors("root");
      startTransition(async () => {
        try {
          const result = await submitCheckoutAction(values);
          if (!result.success) { form.setError("root", { message: result.error }); return; }
          router.push(`/checkout?orden=${encodeURIComponent(result.orderNumber)}`);
          router.refresh();
        } catch { form.setError("root", { message: "No se pudo confirmar la solicitud. Reintenta sin cambiar de sesión." }); }
        finally { lock.current = false; }
      });
    })} className="grid min-w-0 gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
      <div className="space-y-6">
        {form.formState.errors.root ? <p role="alert" className="rounded-xl bg-red-50 p-4 text-red-800">{form.formState.errors.root.message}</p> : null}
        <fieldset className="grid gap-4 rounded-xl border p-5 sm:grid-cols-2">
          <legend className="px-2 font-semibold">Datos de contacto</legend>
          {field("name", "Nombre de contacto *")}{field("email", "Correo *", "email")}
          {field("phone", "Teléfono *", "tel")}{field("companyName", "Empresa (opcional)")}
        </fieldset>
        <fieldset className="space-y-4 rounded-xl border p-5">
          <legend className="px-2 font-semibold">Método de entrega</legend>
          <label className="block text-sm">Método de entrega<Select className="mt-2" {...form.register("deliveryMethod")}>{DELIVERY_METHODS.map(value => <option key={value}>{value}</option>)}</Select></label>
          {isPickup(method) ? <div className="rounded-lg bg-blue-50 p-4 text-sm">
            <p>Recolección: $0.00 MXN</p>
            {pickup.address ? <p>{pickup.address}</p> : <p>Ubicación de retiro pendiente de confirmar por el equipo comercial.</p>}
            {pickup.hours ? <p>{pickup.hours}</p> : null}{pickup.instructions ? <p>{pickup.instructions}</p> : null}
          </div> : <div className="grid gap-4 sm:grid-cols-2">
            {field("address", "Dirección de entrega *")}{field("postalCode", "Código postal de entrega *")}
            {field("municipality", "Municipio *")}{field("state", "Estado *")}
            {shipping.amount === null ? <p className="text-sm text-amber-900 sm:col-span-2">Envío por cotizar. El costo de envío será confirmado por nuestro equipo antes de solicitar el pago.</p> : null}
          </div>}
        </fieldset>
        <fieldset className="space-y-4 rounded-xl border p-5">
          <legend className="px-2 font-semibold">Datos de facturación</legend>
          <label className="flex items-center gap-3"><input type="checkbox" {...form.register("billingRequested")} />Solicitar factura</label>
          {billing ? <div className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">{field("fiscal.rfc", "RFC *")}{field("fiscal.legalName", "Nombre o razón social fiscal *")}{field("fiscal.postalCode", "CP fiscal *")}</div>
            <label className="block text-sm">Régimen fiscal *<Select className="mt-2" {...form.register("fiscal.regime")}><option value="">Selecciona</option>{fiscalCatalog.regimes.map(value => <option value={value.code} key={value.code}>{value.code} — {value.name}</option>)}</Select></label>
            <label className="block text-sm">Uso del CFDI *<Select className="mt-2" {...form.register("fiscal.usage")}><option value="">Selecciona y confirma</option>{allowedFiscalUses(fiscal.rfc, fiscal.regime).map(value => <option value={value.code} key={value.code}>{value.code} — {value.name}</option>)}</Select></label>
            <p className="text-xs text-red-700">{form.formState.errors.fiscal?.regime?.message || form.formState.errors.fiscal?.usage?.message || form.formState.errors.fiscal?.confirmed?.message}</p>
            <label className="flex items-start gap-3 text-sm"><input type="checkbox" {...form.register("fiscal.confirmed")} />Confirmo que estos son los datos fiscales para este pedido.</label>
            <CsfUploadPending />
            <p className="text-xs text-slate-600">La CSF es opcional. Puedes solicitar factura mediante captura manual; no se emite ni timbra automáticamente.</p>
          </div> : null}
        </fieldset>
        <label className="block text-sm font-medium">Notas del pedido<Textarea className="mt-2" {...form.register("notes")} /></label>
        {isAuthenticated ? <p className="text-sm">El pedido quedará asociado a tu cuenta.</p> : <div className="space-y-4">
          <label className="flex items-start gap-3 text-sm"><input type="checkbox" {...form.register("createAccount")} />Crear cuenta para consultar mis pedidos después del checkout</label>
          {createAccount ? field("password", "Contraseña *", "password") : null}
        </div>}
      </div>
      <div className="h-fit space-y-4 rounded-xl border bg-slate-50 p-5">
        <h2 className="text-xl font-semibold">Resumen</h2>
        <p>Mercancía sin IVA: <strong>{formatCurrency(amounts.net)}</strong></p>
        <p>IVA: <strong>{formatCurrency(amounts.tax)}</strong></p>
        <p>Mercancía con IVA: <strong>{formatCurrency(amounts.total)}</strong></p>
        <p>Envío: <strong>{shipping.amount === null ? "Envío por cotizar" : formatCurrency(shipping.amount)}</strong></p>
        <p className="border-t pt-3 font-bold">{shipping.amount === null ? `Importe provisional de mercancía: ${formatCurrency(amounts.total)}` : `Total con envío: ${formatCurrency(amounts.total + shipping.amount)}`}</p>
        <p className="text-xs text-slate-600">Los datos bancarios y la referencia de pago estarán disponibles una vez generado tu pedido y confirmado el importe total.</p>
        <Button type="submit" fullWidth disabled={pending || blocked}>{pending ? "Confirmando..." : shipping.amount === null ? "Solicitar pedido y cotización de envío" : "Confirmar pedido"}</Button>
      </div>
    </form>
  );
}
