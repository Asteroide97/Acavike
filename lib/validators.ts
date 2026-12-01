import { z } from "zod";
import { normalizeMexicanPhone } from "@/lib/phone";
import { DELIVERY_METHODS, isPickup } from "@/lib/checkout-policy";
import { fiscalSchema } from "@/lib/fiscal";

export const mexicanPhoneSchema = z.string().transform((value, ctx) => {
  const normalized = normalizeMexicanPhone(value);
  if (!normalized) { ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Ingresa un teléfono mexicano válido de 10 dígitos." }); return z.NEVER; }
  return normalized;
});

export const loginSchema = z.object({
  email: z.string().email("Ingresa un correo válido."),
  password: z.string().min(6, "La contraseña debe tener al menos 6 caracteres."),
});

export const registerSchema = z
  .object({
    name: z.string().trim().min(2, "Escribe tu nombre completo.").max(150),
    companyName: z.string().trim().max(200).default(""),
    email: z.string().trim().email("Ingresa un correo válido.").transform(value => value.toLowerCase()),
    phone: mexicanPhoneSchema,
    termsAccepted: z.boolean().refine(value => value, "Acepta los términos y el aviso de privacidad para crear la cuenta."),
    password: z.string().min(8, "La contraseña debe tener al menos 8 caracteres."),
    confirmPassword: z.string().min(8, "Confirma tu contraseña."),
  })
  .refine((data) => data.password === data.confirmPassword, {
    message: "Las contraseñas no coinciden.",
    path: ["confirmPassword"],
  });

export const contactSchema = z.object({
  name: z.string().min(2, "Escribe tu nombre."),
  companyName: z.string().optional(),
  email: z.string().email("Ingresa un correo válido."),
  phone: z.string().optional(),
  message: z.string().min(10, "Describe tu solicitud."),
});

export const quickQuoteSchema = z.object({
  name: z.string().min(2, "Escribe tu nombre."),
  companyName: z.string().min(2, "Escribe tu empresa."),
  email: z.string().email("Ingresa un correo válido."),
  phone: z.string().min(8, "Ingresa un teléfono válido."),
  requirements: z.string().min(10, "Describe o lista los productos que necesitas."),
  notes: z.string().optional(),
});

export const checkoutSchema = z.object({
  name: z.string().min(2, "Escribe el nombre de contacto."),
  companyName: z.string().default(""),
  email: z.string().email("Ingresa un correo válido."),
  phone: z.string().min(8, "Ingresa un teléfono válido."),
  address: z.string().default(""),
  postalCode: z.string().default(""),
  municipality: z.string().default(""),
  state: z.string().default(""),
  rfc: z.string().optional(),
  deliveryMethod: z.enum(DELIVERY_METHODS),
  checkoutKey: z.string().uuid(),
  billingRequested: z.boolean().default(false),
  fiscal: z.object({ rfc: z.string(), legalName: z.string(), postalCode: z.string(), regime: z.string(), usage: z.string(), confirmed: z.boolean() }).default({ rfc: "", legalName: "", postalCode: "", regime: "", usage: "", confirmed: false }),
  notes: z.string().optional(),
  createAccount: z.boolean().default(false),
  password: z.string().optional(),
})
  .superRefine((value, ctx) => {
    if (!isPickup(value.deliveryMethod)) {
      for (const [key, valid, message] of [
        ["address", value.address.trim().length >= 10, "Ingresa la dirección completa."],
        ["postalCode", /^\d{5}$/.test(value.postalCode), "Ingresa el CP de entrega de 5 dígitos."],
        ["municipality", value.municipality.trim().length >= 2, "Ingresa el municipio."],
        ["state", value.state.trim().length >= 2, "Ingresa el estado."],
      ] as const) if (!valid) ctx.addIssue({ code: "custom", path: [key], message });
    }
    if (value.billingRequested) {
      const result = fiscalSchema.safeParse(value.fiscal);
      if (!result.success) for (const issue of result.error.issues) ctx.addIssue({ code: "custom", path: ["fiscal", ...issue.path], message: issue.message });
    }
    if (value.createAccount && (!value.password || value.password.length < 8)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["password"],
        message: "Define una contraseña de al menos 8 caracteres.",
      });
    }
  });
