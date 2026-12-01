import type { QuoteIntake } from "./intake";

function pageCount(intake: QuoteIntake): number {
  return new Set([...intake.pages, ...intake.customPages.map((page) => page.trim()).filter(Boolean)]).size;
}

export type PricingRule = {
  service: string;
  itemKey: string;
  label: string;
  amountCents: number;
  perUnit: "once" | "page" | "language";
};

export type SuggestedLine = { label: string; amountCents: number; quantity: number };

export function suggestLines(intake: QuoteIntake, rules: PricingRule[]): SuggestedLine[] {
  const lines: SuggestedLine[] = [];
  const matching = rules.filter((rule) => rule.service === intake.service || rule.service === "*");
  for (const rule of matching) {
    if (rule.amountCents <= 0) continue;
    if (rule.itemKey === "base" && rule.service !== intake.service) continue;
    if (rule.itemKey === "page" && pageCount(intake) === 0) continue;
    if (rule.itemKey === "language" && intake.languages.length === 0) continue;
    if (rule.itemKey === "booking" && !intake.booking) continue;
    if (rule.itemKey === "dashboard" && !intake.dashboard) continue;
    if (rule.itemKey === "payments" && !intake.payments) continue;
    if (rule.itemKey === "sms" && !intake.sms) continue;
    if (rule.itemKey === "oauth" && !intake.oauth) continue;
    if (rule.itemKey === "logo" && !intake.logoArt && intake.service !== "Logo + Graphic Design") continue;
    if (rule.itemKey === "custom" && intake.customFunction.trim().length < 12) continue;
    const quantity =
      rule.perUnit === "page" ? pageCount(intake) : rule.perUnit === "language" ? intake.languages.length : 1;
    if (quantity <= 0) continue;
    lines.push({ label: rule.label, amountCents: rule.amountCents, quantity });
  }
  if (intake.customFunction.trim().length >= 12 && !lines.some((line) => line.label === "Custom function")) {
    lines.push({ label: "Custom function — manual scope", amountCents: 0, quantity: 1 });
  }
  return lines;
}

export function suggestedTotalCents(lines: SuggestedLine[]): number {
  return lines.reduce((sum, line) => sum + line.amountCents * line.quantity, 0);
}
