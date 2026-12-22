export type ClientFormData = {
  clientName: string;
  companyName: string;
  email: string;
  emails: string[];
  phone: string;
  phones: string[];
  url: string;
  profileImage: string;
  addressLine1: string;
  addressLine2: string;
  city: string;
  state: string;
  zipCode: string;
};

export const EMPTY_CLIENT_FORM: ClientFormData = {
  clientName: "",
  companyName: "",
  email: "",
  emails: [],
  phone: "",
  phones: [],
  url: "",
  profileImage: "",
  addressLine1: "",
  addressLine2: "",
  city: "",
  state: "",
  zipCode: "",
};

export function extraContactValues(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.map((item) => String(item ?? "").trim()).filter(Boolean);
}

export function savedContactFields(form: Pick<ClientFormData, "email" | "emails" | "phone" | "phones">) {
  const emails = [form.email, ...form.emails].map((value) => value.trim()).filter(Boolean);
  const phones = [form.phone, ...form.phones].map((value) => value.trim()).filter(Boolean);
  return {
    email: emails[0] ?? "",
    emails: emails.slice(1),
    phone: phones[0] ?? "",
    phones: phones.slice(1),
  };
}

export type ClientAddressFields = Pick<
  ClientFormData,
  "addressLine1" | "addressLine2" | "city" | "state" | "zipCode"
>;

export function formatClientAddress(
  address: Partial<ClientAddressFields>
): string {
  const line1 = address.addressLine1?.trim() ?? "";
  const line2 = address.addressLine2?.trim() ?? "";
  const city = address.city?.trim() ?? "";
  const state = address.state?.trim() ?? "";
  const zipCode = address.zipCode?.trim() ?? "";

  const cityStateZip = [city, [state, zipCode].filter(Boolean).join(" ")]
    .filter(Boolean)
    .join(", ");

  return [line1, line2, cityStateZip].filter(Boolean).join("\n");
}

export function hasClientAddress(address: Partial<ClientAddressFields>): boolean {
  return Boolean(formatClientAddress(address));
}

export function formatBudget(value: string): string {
  const cleaned = value.replace(/[^\d.]/g, "");
  if (!cleaned) return "";
  const dot = cleaned.indexOf(".");
  const wholeDigits = (dot === -1 ? cleaned : cleaned.slice(0, dot)).replace(/^0+(?=\d)/, "").slice(0, 7);
  const fraction = dot === -1 ? "" : cleaned.slice(dot + 1).replace(/\D/g, "").slice(0, 2);
  const whole = (wholeDigits || "0").replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return dot === -1 ? `$${whole}` : `$${whole}.${fraction}`;
}

export function displayBudget(value: string): string {
  const trimmed = value.trim();
  if (!trimmed) return "";
  const numeric = trimmed.replace(/[$,]/g, "");
  return /^\d+(\.\d{0,2})?$/.test(numeric) ? formatBudget(trimmed) : trimmed;
}

export function externalReferenceHref(value: string): string {
  const text = value.trim();
  if (!text) return "";
  if (/^https?:\/\//i.test(text)) return text;
  if (/^[\w.-]+\.[a-z]{2,}(?:[/?#][^\s]*)?$/i.test(text)) return `https://${text}`;
  return "";
}

export function formatPhoneNumber(value: string): string {
  let digits = value.replace(/\D/g, "");
  if (digits.length === 11 && digits.startsWith("1")) {
    digits = digits.slice(1);
  }
  digits = digits.slice(0, 10);

  if (digits.length === 0) return "";
  if (digits.length <= 3) return `(${digits}`;
  if (digits.length <= 6) return `(${digits.slice(0, 3)}) ${digits.slice(3)}`;
  return `(${digits.slice(0, 3)}) ${digits.slice(3, 6)}-${digits.slice(6)}`;
}
