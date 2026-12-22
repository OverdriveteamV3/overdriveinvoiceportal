/**
 * Server-side client for the Overdrive platform admin API (overdrive-api on Elastic Beanstalk).
 * Never import this from client components: it uses the platform admin token.
 */

export type PlatformBuildStatus = "intake" | "design" | "build" | "review" | "live" | "paused";
export type PlatformVertical = "food" | "salon" | "retail" | "services" | "other";
export type PlatformBillingBadge =
  | "none"
  | "incomplete"
  | "trialing"
  | "active"
  | "due_soon"
  | "past_due"
  | "canceled";

export type PlatformSite = {
  siteId: string;
  name: string;
  vertical: PlatformVertical;
  domain: string;
  ownerName: string;
  ownerEmail: string;
  ownerPhone: string;
  crmClientId: string | null;
  buildStatus: PlatformBuildStatus;
  timezone: string;
  currency: string;
  orderPrefix: string;
  taxRate: number;
  lastApiCallAt?: string;
  createdAt: string;
  updatedAt: string;
};

export type PlatformSubscription = {
  siteId: string;
  plan: string;
  amountCents: number;
  currency: string;
  interval: "month" | "year";
  status: "none" | "incomplete" | "trialing" | "active" | "past_due" | "canceled" | "unpaid";
  currentPeriodEnd: string | null;
  cancelAtPeriodEnd: boolean;
  stripeCustomerId: string | null;
  stripeSubscriptionId: string | null;
  billing: "stripe" | "manual";
  lastPaymentAt: string | null;
  lastPaymentFailedAt: string | null;
  updatedAt: string;
};

export type PlatformStats = {
  windowDays: number;
  orders: number;
  revenueCents: number;
  openOrders: number;
  bookings: number;
  newMessages: number;
  /** Counted in the site's own timezone. */
  today?: { orders: number; ordersDone: number; revenueCents: number; bookings: number; bookingsDone: number };
};

export type PlatformSiteRow = {
  site: PlatformSite;
  subscription: PlatformSubscription | null;
  billing: PlatformBillingBadge;
  stats?: PlatformStats;
};

export class PlatformError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly details?: unknown,
  ) {
    super(message);
  }
}

export function platformConfigured(): boolean {
  return Boolean(process.env.PLATFORM_API_URL?.trim() && process.env.PLATFORM_ADMIN_TOKEN?.trim());
}

export async function platformFetch<T>(
  path: string,
  init: { method?: string; body?: unknown } = {},
): Promise<T> {
  const base = process.env.PLATFORM_API_URL?.trim().replace(/\/+$/, "");
  const token = process.env.PLATFORM_ADMIN_TOKEN?.trim();
  if (!base || !token) {
    throw new PlatformError(503, "The platform API is not configured (PLATFORM_API_URL / PLATFORM_ADMIN_TOKEN).");
  }
  const response = await fetch(`${base}/v1/admin${path}`, {
    method: init.method ?? "GET",
    headers: {
      authorization: `Bearer ${token}`,
      ...(init.body !== undefined ? { "content-type": "application/json" } : {}),
    },
    body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
    cache: "no-store",
    signal: AbortSignal.timeout(15000),
  });
  const json = (await response.json().catch(() => ({}))) as T & { error?: string; details?: unknown };
  if (!response.ok) {
    throw new PlatformError(response.status, json.error ?? `Platform API error ${response.status}`, json.details);
  }
  return json;
}

export async function listPlatformSites(withStats = false): Promise<PlatformSiteRow[]> {
  const { sites } = await platformFetch<{ sites: PlatformSiteRow[] }>(`/sites${withStats ? "?stats=1" : ""}`);
  return sites;
}
