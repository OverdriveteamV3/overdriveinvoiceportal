import type { DomainCheck } from "@/lib/quote/domain-check";

export const QUOTE_SERVICES = [
  "Website Development",
  "App",
  "Software",
  "Logo + Graphic Design",
  "Other",
] as const;

export const CONTACT_METHODS = ["Email", "Phone", "FaceTime", "Text"] as const;

export type Mailbox = { address: string; type: "mailbox" | "alias" | "forwarding" };
export type ReferenceLink = { url: string; note: string };
export type TeamMember = { name: string; role: string; bio: string };
export type QuoteMaterials = {
  ownLogo: boolean;
  logoName: string;
  fileNames: string[];
  fileIds?: string[];
  needLogo: boolean;
  needArtwork: boolean;
  ownContent: boolean;
  other: boolean;
  otherNote: string;
};

export type QuoteIntake = {
  name: string;
  email: string;
  phone: string;
  company: string;
  preferredContact: string;
  service: string;
  projectName: string;
  description: string;
  heardAbout: string;
  heardAboutDetail: string;
  goals: string;
  website: string;
  timeline: string;
  budget: string;
  launchDate: string;
  projectGmail: string;
  gmailConfirmed: boolean;
  ownsDomain: "" | "yes" | "no";
  domain: string;
  registrar: string;
  helpBuyDomain: boolean;
  preferredDomains: string[];
  domainChecks: DomainCheck[];
  preferredEmails: string[];
  needsBusinessEmail: boolean;
  mailboxes: Mailbox[];
  responsive: { mobile: boolean; tablet: boolean; desktop: boolean };
  languages: string[];
  policies: string[];
  booking: boolean;
  dashboard: boolean;
  forms: string[];
  customFormCount: number;
  logoArt: boolean;
  payments: boolean;
  paymentMode: string;
  processor: string;
  sms: boolean;
  oauth: boolean;
  oauthProviders: string[];
  reviews: boolean;
  customFunction: string;
  palette: [string, string, string, string];
  references: ReferenceLink[];
  pages: string[];
  customPages: string[];
  business: {
    companyName: string;
    tagline: string;
    about: string;
    bio: string;
    history: string;
    mission: string;
    vision: string;
    values: string[];
    founder: string;
    team: TeamMember[];
    location: string;
    contact: string;
    years: string;
    later: boolean;
  };
  materials: QuoteMaterials;
  policyAccepted: boolean;
  typedName: string;
};

export const PAGE_CHOICES = [
  "Home",
  "About",
  "Services",
  "Portfolio",
  "Pricing",
  "Contact",
  "Blog",
  "FAQ",
  "Shop",
  "Login/Account",
  "Booking",
  "Policies",
];

export function emptyIntake(seed?: Partial<QuoteIntake>): QuoteIntake {
  return {
    name: seed?.name ?? "",
    email: seed?.email ?? "",
    phone: "",
    company: "",
    preferredContact: "Email",
    service: seed?.service ?? "",
    projectName: "",
    description: "",
    heardAbout: "",
    heardAboutDetail: "",
    goals: "",
    website: "",
    timeline: "",
    budget: "",
    launchDate: "",
    projectGmail: "",
    gmailConfirmed: false,
    ownsDomain: "",
    domain: "",
    registrar: "",
    helpBuyDomain: false,
    preferredDomains: ["", "", ""],
    domainChecks: [],
    preferredEmails: ["", "", ""],
    needsBusinessEmail: false,
    mailboxes: [{ address: "", type: "mailbox" }],
    responsive: { mobile: true, tablet: true, desktop: true },
    languages: [],
    policies: [],
    booking: false,
    dashboard: false,
    forms: [],
    customFormCount: 0,
    logoArt: false,
    payments: false,
    paymentMode: "",
    processor: "",
    sms: false,
    oauth: false,
    oauthProviders: [],
    reviews: false,
    customFunction: "",
    palette: ["#151f24", "#0780f7", "#f4f6f8", "#ffffff"],
    references: [{ url: "", note: "" }],
    pages: ["Home"],
    customPages: [],
    business: {
      companyName: "",
      tagline: "",
      about: "",
      bio: "",
      history: "",
      mission: "",
      vision: "",
      values: [],
      founder: "",
      team: [],
      location: "",
      contact: "",
      years: "",
      later: false,
    },
    materials: {
      ownLogo: false,
      logoName: "",
      fileNames: [],
      fileIds: [],
      needLogo: false,
      needArtwork: false,
      ownContent: false,
      other: false,
      otherNote: "",
    },
    policyAccepted: false,
    typedName: "",
  };
}

export function logoOnly(service: string): boolean {
  return service === "Logo + Graphic Design";
}

export function visibleSteps(service: string): number[] {
  return logoOnly(service) ? [0, 3, 5, 6] : [0, 2, 3, 5, 6];
}

export function stepError(intake: QuoteIntake, step: number): string {
  if (step === 0) {
    if (!intake.name.trim() || !intake.email.includes("@") || !intake.service || !intake.projectName.trim()) {
      return "Add your name, email, service, and project name.";
    }
    if (intake.description.trim().length < 8) return "Describe what you want to build.";
    if (intake.launchDate) {
      const today = new Date().toISOString().slice(0, 10);
      if (intake.launchDate < today) return "The target launch date cannot be in the past.";
    }
  }
  if (step === 2 && !logoOnly(intake.service)) {
    if (!intake.ownsDomain) return "Say whether you already own a domain.";
    if (intake.ownsDomain === "yes" && !intake.domain.trim()) return "Add the domain you own.";
  }
  if (step === 3 && intake.customFunction.trim().length > 0 && intake.customFunction.trim().length < 12) {
    return "Describe the custom function in a little more detail.";
  }
  if (step === 6) {
    if (!intake.policyAccepted) return "Accept the onboarding policy to submit.";
    if (intake.typedName.trim().length < 3) return "Type your full name to acknowledge the policy.";
  }
  return "";
}

export function mergeIntake(current: QuoteIntake, patch: Partial<QuoteIntake>): QuoteIntake {
  return {
    ...current,
    ...patch,
    responsive: { ...current.responsive, ...patch.responsive },
    business: { ...current.business, ...patch.business },
    materials: { ...current.materials, ...patch.materials },
    email: current.email || patch.email || "",
  };
}

/** Keeps the latest check per domain, newest first, capped so the intake JSON stays small. */
export function mergeDomainChecks(current: DomainCheck[] | undefined, next: DomainCheck[]): DomainCheck[] {
  const byDomain = new Map<string, DomainCheck>();
  for (const check of [...next, ...(current ?? [])]) {
    if (!byDomain.has(check.domain)) byDomain.set(check.domain, check);
  }
  return [...byDomain.values()].slice(0, 20);
}

export function pageCount(intake: QuoteIntake): number {
  return new Set([...intake.pages, ...intake.customPages.map((page) => page.trim()).filter(Boolean)]).size;
}

export function needsManualReview(intake: QuoteIntake): boolean {
  return intake.customFunction.trim().length >= 12;
}

function detailText(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

export function quoteFormDetails(value: unknown): { label: string; value: string }[] {
  if (!value || typeof value !== "object") return [];
  const record = value as Record<string, unknown>;
  const quoteForm = "projectName" in record || "preferredDomains" in record || "materials" in record;
  if (!quoteForm) return [];
  const intake = value as Partial<QuoteIntake>;
  const rows: { label: string; value: string }[] = [];
  const add = (label: string, raw: unknown) => {
    rows.push({ label, value: detailText(raw) || "—" });
  };
  const choice = (label: string, raw: unknown) => {
    rows.push({ label, value: raw === true ? "Yes" : "No" });
  };
  add("Name", intake.name);
  add("Email", intake.email);
  add("Phone", intake.phone);
  add("Service", intake.service);
  add("Project", intake.projectName);
  add("How they heard about us", intake.heardAbout);
  add("Description", intake.description);
  add("Prefers", intake.preferredContact);
  add("Timeline", intake.timeline);
  add("Budget", intake.budget);
  add("Target launch", intake.launchDate);
  add("Goals", intake.goals);
  add("Website", intake.website);
  rows.push({
    label: "Owns a domain",
    value: intake.ownsDomain === "yes" ? "Yes" : intake.ownsDomain === "no" ? "No" : "—",
  });
  add("Domain", intake.domain);
  const domains = Array.isArray(intake.preferredDomains) ? intake.preferredDomains : ["", "", ""];
  for (let index = 0; index < Math.max(domains.length, 3); index += 1) {
    add(`Preferred .com ${index + 1}`, domains[index]);
  }
  const emails = Array.isArray(intake.preferredEmails) ? intake.preferredEmails : ["", "", ""];
  for (let index = 0; index < Math.max(emails.length, 3); index += 1) {
    add(`Preferred email ${index + 1}`, emails[index]);
  }
  choice("Booking", intake.booking);
  choice("Dashboard", intake.dashboard);
  choice("Payments", intake.payments);
  choice("SMS", intake.sms);
  add("Custom function", intake.customFunction);
  const references = (Array.isArray(intake.references) ? intake.references : [])
    .map((item) => detailText(item?.url))
    .filter(Boolean);
  rows.push({ label: "Website references", value: references.join("\n") || "—" });
  const business = intake.business && typeof intake.business === "object" ? intake.business : undefined;
  choice("Business content later", business?.later);
  add("Company", business?.companyName);
  add("About", business?.about);
  const materials = intake.materials && typeof intake.materials === "object" ? intake.materials : undefined;
  choice("Has own logo", materials?.ownLogo);
  const files = (Array.isArray(materials?.fileNames) ? materials.fileNames : [])
    .map((name) => detailText(name))
    .filter(Boolean);
  rows.push({ label: "Uploaded files", value: files.join("\n") || detailText(materials?.logoName) || "—" });
  choice("Needs a logo", materials?.needLogo);
  choice("Needs artwork", materials?.needArtwork);
  choice("Has own content", materials?.ownContent);
  choice("Other materials", materials?.other);
  add("Other materials note", materials?.otherNote);
  rows.push({ label: "Onboarding policy", value: intake.policyAccepted ? "Accepted" : "—" });
  add("Signed name", intake.typedName);
  return rows;
}
