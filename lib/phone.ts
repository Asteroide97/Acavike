export function normalizeMexicanPhone(value: string) {
  if (!/^[+\d\s().-]+$/.test(value.trim())) return null;
  let digits = value.replace(/\D/g, "");
  if (digits.length === 13 && digits.startsWith("521")) digits = digits.slice(3);
  else if (digits.length === 12 && digits.startsWith("52")) digits = digits.slice(2);
  if (!/^[2-9]\d{9}$/.test(digits) || /^(\d)\1{9}$/.test(digits) || ["1234567890", "9876543210"].includes(digits)) return null;
  return `+52${digits}`;
}
