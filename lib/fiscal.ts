import { z } from "zod";
import catalog from "@/data/sat-cfdi.json";

export const fiscalCatalog = catalog;
export type FiscalData = { rfc: string; legalName: string; postalCode: string; regime: string; usage: string; confirmed: boolean };
const active = (entry: { from: string | null; until: string | null }, date: string) => (!entry.from || entry.from <= date) && (!entry.until || entry.until >= date);
export function allowedFiscalUses(rfc: string, regime: string, receiptType = "I", date = new Date().toISOString().slice(0, 10)) {
  const kind = rfc.trim().length === 12 ? "moral" : "physical";
  return catalog.uses.filter(use => active(use, date) && use[kind] && use.regimes.includes(regime) && (receiptType === "P" ? use.code === "CP01" : receiptType === "N" ? use.code === "CN01" : receiptType === "T" ? use.code === "S01" : !["CP01", "CN01"].includes(use.code)));
}
export const fiscalSchema = z.object({
  rfc: z.string().trim().toUpperCase().regex(/^[A-ZÑ&]{3,4}\d{6}[A-Z0-9]{3}$/, "Escribe un RFC con estructura válida."),
  legalName: z.string().trim().min(2, "Escribe el nombre o razón social fiscal.").max(250),
  postalCode: z.string().regex(/^\d{5}$/, "Escribe el código postal fiscal de 5 dígitos."),
  regime: z.string().min(1, "Selecciona el régimen fiscal."),
  usage: z.string().min(1, "Selecciona y confirma el uso del CFDI."),
  confirmed: z.boolean().refine(value => value, "Confirma tus datos fiscales."),
}).superRefine((value, ctx) => {
  const date = new Date().toISOString().slice(0, 10);
  const regime = catalog.regimes.find(item => item.code === value.regime && active(item, date));
  if (!regime || !(value.rfc.length === 12 ? regime.moral : regime.physical)) ctx.addIssue({ code: "custom", path: ["regime"], message: "El régimen no corresponde al tipo de persona del RFC." });
  if (!allowedFiscalUses(value.rfc, value.regime, "I", date).some(use => use.code === value.usage)) ctx.addIssue({ code: "custom", path: ["usage"], message: "El uso no es compatible con el régimen, la persona o un comprobante de ingreso." });
});
