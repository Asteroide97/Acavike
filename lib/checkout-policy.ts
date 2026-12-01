export const DELIVERY_METHODS = ["Entrega local", "Paquetería", "Recolección en almacén"] as const;
export const isPickup = (method: string) => method === DELIVERY_METHODS[2];
export type ShippingRule = { method: string; postalCodes: string[]; amount: string; verified: boolean };
export function moneyCents(value: string | number) {
  const text = String(value);
  if (!/^\d+(?:\.\d{1,2})?$/.test(text)) throw new Error("Importe no válido.");
  const [whole, fraction = ""] = text.split(".");
  const result = Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
  if (!Number.isSafeInteger(result) || result > 9999999999) throw new Error("Importe fuera de rango.");
  return result;
}
export function merchandiseAmounts(gross: number) {
  const tax = Math.round(gross * 16 / 116);
  return { gross: gross / 100, tax: tax / 100, net: (gross - tax) / 100 };
}
export function parseShippingRules(raw: string | undefined): ShippingRule[] {
  try { const data: unknown = JSON.parse(raw || "[]"); if (!Array.isArray(data)) return [];
    return data.filter((rule): rule is ShippingRule => Boolean(rule && typeof rule === "object" && rule.verified === true && DELIVERY_METHODS.includes(rule.method) && Array.isArray(rule.postalCodes) && rule.postalCodes.length && rule.postalCodes.every((code: unknown) => typeof code === "string" && /^\d{5}$/.test(code)) && typeof rule.amount === "string" && /^\d+(?:\.\d{1,2})?$/.test(rule.amount)));
  } catch { return []; }
}
export function resolveShipping(method: string, postalCode: string, rules: ShippingRule[]) {
  if (isPickup(method)) return { status: "CONFIRMED" as const, amount: 0 };
  const matches = rules.filter(rule => rule.verified && rule.method === method && rule.postalCodes.includes(postalCode));
  if (matches.length !== 1) return { status: "PENDING" as const, amount: null };
  try { return { status: "CONFIRMED" as const, amount: moneyCents(matches[0].amount) / 100 }; } catch { return { status: "PENDING" as const, amount: null }; }
}
export function validBankDetails(bank: { bankName: string; beneficiary: string; clabe: string }, verified: boolean) {
  if (!verified || !bank.bankName.trim() || !bank.beneficiary.trim() || /demo/i.test(bank.bankName + bank.beneficiary) || !/^\d{18}$/.test(bank.clabe) || /^(\d)\1{17}$/.test(bank.clabe)) return false;
  const sum = bank.clabe.slice(0, 17).split("").reduce((total, value, index) => total + Number(value) * [3, 7, 1][index % 3] % 10, 0);
  return (10 - sum % 10) % 10 === Number(bank.clabe[17]);
}
