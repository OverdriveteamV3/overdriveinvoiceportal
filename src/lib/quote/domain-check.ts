import {
  CheckDomainAvailabilityCommand,
  GetDomainSuggestionsCommand,
  ListPricesCommand,
  Route53DomainsClient,
} from "@aws-sdk/client-route-53-domains";

export type DomainStatus = "available" | "unavailable" | "unknown";

export type DomainCheck = {
  domain: string;
  status: DomainStatus;
  source: "route53" | "rdap" | "none";
  priceUsd: number | null;
  renewalUsd: number | null;
  checkedAt: string;
};

export const DEFAULT_TLDS = ["com", "net", "org"] as const;

const LABEL = /^(?!-)[a-z0-9-]{1,63}(?<!-)$/;
const TLD = /^[a-z]{2,24}(\.[a-z]{2,24})?$/;
const DAY_MS = 24 * 60 * 60 * 1000;

/** Splits user input like "https://www.Tacos-NYC.com/menu" into label "tacos-nyc" and tld "com". */
export function parseDomainInput(input: string): { label: string; tld: string | null } | null {
  const cleaned = input
    .trim()
    .toLowerCase()
    .replace(/^[a-z]+:\/\//, "")
    .replace(/^www\./, "")
    .split(/[/?#\s]/)[0]!
    .replace(/\.+$/, "");
  if (!cleaned) return null;
  const dot = cleaned.indexOf(".");
  const label = dot === -1 ? cleaned : cleaned.slice(0, dot);
  const tld = dot === -1 ? null : cleaned.slice(dot + 1);
  if (!LABEL.test(label)) return null;
  if (tld !== null && !TLD.test(tld)) return null;
  return { label, tld };
}

let client: Route53DomainsClient | null = null;

function route53(): Route53DomainsClient | null {
  const accessKeyId = process.env.OD_AWS_ACCESS_KEY_ID?.trim();
  const secretAccessKey = process.env.OD_AWS_SECRET_ACCESS_KEY?.trim();
  if (!accessKeyId || !secretAccessKey) return null;
  // Route 53 Domains only exists in us-east-1.
  client ??= new Route53DomainsClient({ region: "us-east-1", credentials: { accessKeyId, secretAccessKey } });
  return client;
}

async function route53Availability(domain: string): Promise<DomainStatus | null> {
  const r53 = route53();
  if (!r53) return null;
  try {
    const result = await r53.send(new CheckDomainAvailabilityCommand({ DomainName: domain }), {
      abortSignal: AbortSignal.timeout(4000),
    });
    switch (result.Availability) {
      case "AVAILABLE":
      case "AVAILABLE_PREORDER":
        return "available";
      case "UNAVAILABLE":
      case "UNAVAILABLE_PREMIUM":
      case "UNAVAILABLE_RESTRICTED":
      case "RESERVED":
        return "unavailable";
      default:
        return null;
    }
  } catch {
    return null;
  }
}

let rdapBootstrap: { at: number; services: Map<string, string> } | null = null;

async function rdapBaseFor(tld: string): Promise<string | null> {
  const top = tld.split(".").pop()!;
  if (top === "com" || top === "net") return `https://rdap.verisign.com/${top}/v1/`;
  if (!rdapBootstrap || Date.now() - rdapBootstrap.at > DAY_MS) {
    try {
      const response = await fetch("https://data.iana.org/rdap/dns.json", { signal: AbortSignal.timeout(4000) });
      const body = (await response.json()) as { services: [string[], string[]][] };
      const services = new Map<string, string>();
      for (const [tlds, urls] of body.services) {
        const url = urls.find((u) => u.startsWith("https://")) ?? urls[0];
        if (url) for (const t of tlds) services.set(t, url.endsWith("/") ? url : `${url}/`);
      }
      rdapBootstrap = { at: Date.now(), services };
    } catch {
      return null;
    }
  }
  return rdapBootstrap.services.get(top) ?? null;
}

async function rdapAvailability(domain: string, tld: string): Promise<DomainStatus | null> {
  const base = await rdapBaseFor(tld);
  if (!base) return null;
  try {
    const response = await fetch(`${base}domain/${encodeURIComponent(domain)}`, {
      headers: { accept: "application/rdap+json" },
      signal: AbortSignal.timeout(4000),
    });
    if (response.status === 404) return "available";
    if (response.ok) return "unavailable";
    return null;
  } catch {
    return null;
  }
}

const priceCache = new Map<string, { at: number; registration: number | null; renewal: number | null }>();

async function priceFor(tld: string): Promise<{ registration: number | null; renewal: number | null }> {
  const cached = priceCache.get(tld);
  if (cached && Date.now() - cached.at < DAY_MS) return cached;
  const r53 = route53();
  let entry = { at: Date.now(), registration: null as number | null, renewal: null as number | null };
  if (r53) {
    try {
      const result = await r53.send(new ListPricesCommand({ Tld: tld }), { abortSignal: AbortSignal.timeout(4000) });
      const price = result.Prices?.find((p) => p.Name === tld) ?? result.Prices?.[0];
      entry = {
        at: Date.now(),
        registration: price?.RegistrationPrice?.Price ?? null,
        renewal: price?.RenewalPrice?.Price ?? null,
      };
    } catch {
      // Prices are a nice-to-have; availability still works without them.
    }
  }
  priceCache.set(tld, entry);
  return entry;
}

export async function checkDomain(label: string, tld: string): Promise<DomainCheck> {
  const domain = `${label}.${tld}`;
  const [fromRoute53, price] = await Promise.all([route53Availability(domain), priceFor(tld)]);
  let status: DomainStatus = "unknown";
  let source: DomainCheck["source"] = "none";
  if (fromRoute53) {
    status = fromRoute53;
    source = "route53";
  } else {
    const fromRdap = await rdapAvailability(domain, tld);
    if (fromRdap) {
      status = fromRdap;
      source = "rdap";
    }
  }
  return {
    domain,
    status,
    source,
    priceUsd: price.registration,
    renewalUsd: price.renewal,
    checkedAt: new Date().toISOString(),
  };
}

/** Alternatives for a taken name: Route 53 suggestions first, otherwise common variants checked over RDAP. */
export async function suggestDomains(label: string, tld: string, limit = 4): Promise<DomainCheck[]> {
  const r53 = route53();
  if (r53) {
    try {
      const result = await r53.send(
        new GetDomainSuggestionsCommand({ DomainName: `${label}.${tld}`, SuggestionCount: limit, OnlyAvailable: true }),
        { abortSignal: AbortSignal.timeout(4000) },
      );
      const names = (result.SuggestionsList ?? []).map((s) => s.DomainName).filter((d): d is string => Boolean(d));
      if (names.length) {
        return Promise.all(
          names.slice(0, limit).map(async (domain) => {
            const dot = domain.indexOf(".");
            const price = await priceFor(domain.slice(dot + 1));
            return {
              domain,
              status: "available" as const,
              source: "route53" as const,
              priceUsd: price.registration,
              renewalUsd: price.renewal,
              checkedAt: new Date().toISOString(),
            };
          }),
        );
      }
    } catch {
      // Fall through to generated variants.
    }
  }
  const variants = [
    [`get${label}`, tld],
    [`${label}hq`, tld],
    [`the${label}`, tld],
    [label, tld === "com" ? "co" : "com"],
    [`${label}online`, tld],
  ].filter(([l]) => LABEL.test(l!));
  const checks = await Promise.all(variants.map(([l, t]) => checkDomain(l!, t!)));
  return checks.filter((c) => c.status === "available").slice(0, limit);
}
