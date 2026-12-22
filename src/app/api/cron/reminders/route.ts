import { NextResponse } from "next/server";
import { claimNotification, crmClient } from "@/lib/crm/db";
import { portalEmailAllowed } from "@/lib/crm/portal-account";
import { sendPlainEmail } from "@/lib/invoice-email-server";
import { listPlatformSites, platformConfigured } from "@/lib/platform/client";

function authorized(request: Request) {
  const secret = process.env.CRON_SECRET?.trim();
  if (!secret) return false;
  const header = request.headers.get("authorization") ?? "";
  return header === `Bearer ${secret}`;
}

export async function GET(request: Request) {
  if (!authorized(request)) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }

  const supabase = crmClient();
  const today = new Date().toISOString().slice(0, 10);
  let sent = 0;

  const { data: followUps } = await supabase
    .from("opportunities")
    .select("id, title, clients(email, display_name)")
    .eq("stage", "quote_sent")
    .lte("follow_up_on", today)
    .is("archived_at", null);

  for (const row of followUps ?? []) {
    const client = (row as { clients?: { email?: string; display_name?: string } }).clients;
    const email = client?.email?.trim();
    if (!email) continue;
    const claimed = await claimNotification("quote-follow-up", row.id);
    if (!claimed) continue;
    try {
      await sendPlainEmail({
        to: email,
        subject: `Following up on ${row.title}`,
        text: `Hi ${client?.display_name || "there"},\n\nWe are following up on your quote. Reply to this email if you have questions.\n\nOver Drive`,
      });
      sent += 1;
    } catch (error) {
      await supabase.from("notification_sends").delete().eq("kind", "quote-follow-up").eq("entity_key", row.id);
      console.error(error);
    }
  }

  const { data: overdue } = await supabase
    .from("invoices")
    .select("id, document_number, orders(opportunities(clients(email, display_name)))")
    .eq("kind", "final")
    .eq("status", "overdue");

  for (const row of overdue ?? []) {
    const client = (
      row as {
        orders?: { opportunities?: { clients?: { email?: string; display_name?: string } } };
      }
    ).orders?.opportunities?.clients;
    const email = client?.email?.trim();
    if (!email) continue;
    if (!(await portalEmailAllowed(email, "invoice"))) continue;
    const week = today.slice(0, 7);
    const key = `${row.id}:${week}`;
    const claimed = await claimNotification("final-overdue", key);
    if (!claimed) continue;
    try {
      await sendPlainEmail({
        to: email,
        subject: `Invoice ${row.document_number} is overdue`,
        text: `Hi ${client?.display_name || "there"},\n\nInvoice ${row.document_number} is still outstanding. Reply if you need a new payment link.\n\nOver Drive`,
      });
      sent += 1;
    } catch (error) {
      await supabase.from("notification_sends").delete().eq("kind", "final-overdue").eq("entity_key", key);
      console.error(error);
    }
  }

  const { data: missing } = await supabase
    .from("onboarding_items")
    .select("id, label, due_on, projects(name, orders(opportunities(clients(email, display_name))))")
    .eq("required", true)
    .in("state", ["not_requested", "requested", "in_progress"])
    .not("due_on", "is", null)
    .lte("due_on", today);

  for (const row of missing ?? []) {
    const client = (
      row as {
        projects?: {
          name?: string;
          orders?: { opportunities?: { clients?: { email?: string; display_name?: string } } };
        };
      }
    ).projects?.orders?.opportunities?.clients;
    const email = client?.email?.trim();
    if (!email) continue;
    if (!(await portalEmailAllowed(email, "project"))) continue;
    const claimed = await claimNotification("onboarding-due", row.id);
    if (!claimed) continue;
    try {
      await sendPlainEmail({
        to: email,
        subject: "Materials still needed",
        text: `Hi ${client?.display_name || "there"},\n\nWe still need: ${row.label}. Reply when it is ready.\n\nOver Drive`,
      });
      sent += 1;
    } catch (error) {
      await supabase.from("notification_sends").delete().eq("kind", "onboarding-due").eq("entity_key", row.id);
      console.error(error);
    }
  }

  const dayAgo = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
  const threeDaysAgo = new Date(Date.now() - 72 * 60 * 60 * 1000).toISOString();
  const { data: drafts } = await supabase
    .from("opportunities")
    .select("id, title, locale, updated_at, clients(email, display_name)")
    .eq("lifecycle", "draft")
    .lte("updated_at", dayAgo)
    .is("archived_at", null);

  for (const row of drafts ?? []) {
    const client = (row as { clients?: { email?: string; display_name?: string } | Array<{ email?: string; display_name?: string }> }).clients;
    const person = Array.isArray(client) ? client[0] : client;
    const email = person?.email?.trim();
    if (!email) continue;
    const stalled = String(row.updated_at) <= threeDaysAgo;
    const kind = stalled ? "quote-draft-72" : "quote-draft-24";
    const claimed = await claimNotification(kind, row.id);
    if (!claimed) continue;
    const spanish = row.locale === "es";
    try {
      await sendPlainEmail({
        to: email,
        subject: spanish ? "Tu cotización sigue en borrador" : "Your quote draft is still open",
        text: spanish
          ? `Hola ${person?.display_name || ""}. ${row.title} sigue guardado. Entra para terminarlo.`
          : `Hi ${person?.display_name || "there"}. ${row.title} is still a draft. Sign in to finish it.`,
      });
      sent += 1;
    } catch (error) {
      await supabase.from("notification_sends").delete().eq("kind", kind).eq("entity_key", row.id);
      console.error(error);
    }
  }

  const { data: expired } = await supabase
    .from("quote_versions")
    .select("id, opportunity_id, expires_on, opportunities(id, stage, locale, title, profile_id, clients(email, display_name))")
    .lt("expires_on", today)
    .not("expires_on", "is", null);

  for (const row of expired ?? []) {
    const opportunity = Array.isArray(row.opportunities) ? row.opportunities[0] : row.opportunities;
    if (!opportunity || opportunity.stage !== "quote_sent") continue;
    const claimed = await claimNotification("quote-expired", String(opportunity.id));
    if (!claimed) continue;
    await supabase.from("opportunities").update({ stage: "closed_lost", lifecycle: "expired" }).eq("id", opportunity.id);
    await supabase.from("opportunity_stage_events").insert({
      opportunity_id: opportunity.id,
      actor: "cron",
      from_stage: "quote_sent",
      to_stage: "closed_lost",
      reason: "Quote expired. Send a new quote from the editor.",
    });
    const client = Array.isArray(opportunity.clients) ? opportunity.clients[0] : opportunity.clients;
    const email = client?.email?.trim();
    if (!email) continue;
    const spanish = opportunity.locale === "es";
    try {
      await sendPlainEmail({
        to: email,
        subject: spanish ? "La cotización venció" : "The quote expired",
        text: spanish
          ? `La cotización de ${opportunity.title} venció. Pídenos una nueva.`
          : `The quote for ${opportunity.title} expired. Ask us to send a new one.`,
      });
      sent += 1;
    } catch (error) {
      console.error(error);
    }
  }

  const platform = await remindPlatformSites();
  sent += platform.sent;

  return NextResponse.json({ sent, sms: "off", platform });
}

const DAY_MS = 24 * 60 * 60 * 1000;

function formatCents(cents: number, currency: string) {
  return new Intl.NumberFormat("en-US", { style: "currency", currency: currency.toUpperCase() }).format(cents / 100);
}

/** Renewal notices (3 days ahead) and weekly past-due notices for client sites on the Overdrive platform. */
async function remindPlatformSites() {
  const result = { sent: 0, renewalsDue: 0, pastDue: [] as string[], error: undefined as string | undefined };
  if (!platformConfigured()) return result;

  let rows: Awaited<ReturnType<typeof listPlatformSites>>;
  try {
    rows = await listPlatformSites();
  } catch (error) {
    console.error(error);
    result.error = error instanceof Error ? error.message : "Platform API unavailable";
    return result;
  }

  const now = Date.now();
  const week = Math.floor(now / (7 * DAY_MS));
  for (const { site, subscription, billing } of rows) {
    if (!subscription) continue;
    if (billing === "past_due") result.pastDue.push(site.siteId);
    const email = site.ownerEmail?.trim();
    if (!email || !(await portalEmailAllowed(email, "invoice"))) continue;

    const amount = formatCents(subscription.amountCents, subscription.currency);
    const end = subscription.currentPeriodEnd ? Date.parse(subscription.currentPeriodEnd) : Number.NaN;
    const renewing =
      ["active", "trialing"].includes(subscription.status) &&
      !subscription.cancelAtPeriodEnd &&
      end > now &&
      end - now <= 3 * DAY_MS;

    let kind: string | null = null;
    let key = "";
    let subject = "";
    let text = "";
    if (renewing && subscription.currentPeriodEnd) {
      result.renewalsDue += 1;
      const date = new Date(end).toLocaleDateString("en-US", { month: "long", day: "numeric" });
      kind = "site-renewal-due";
      key = `${site.siteId}:${subscription.currentPeriodEnd.slice(0, 10)}`;
      subject = `Your ${site.name} website plan renews ${date}`;
      text =
        subscription.billing === "stripe"
          ? `Hi ${site.ownerName || "there"},\n\nYour ${subscription.plan || "website"} plan for ${site.name} renews on ${date}. The card on file will be charged ${amount}.\n\nReply to this email if anything has changed.\n\nOver Drive`
          : `Hi ${site.ownerName || "there"},\n\nYour ${subscription.plan || "website"} plan for ${site.name} (${amount}) is due on ${date}. Reply to this email to arrange payment.\n\nOver Drive`;
    } else if (billing === "past_due") {
      kind = "site-past-due";
      key = `${site.siteId}:${week}`;
      subject = `Payment needed for the ${site.name} website`;
      text = `Hi ${site.ownerName || "there"},\n\nWe could not collect the ${amount} payment for your ${site.name} website plan. Reply to this email and we will send a new payment link so the site stays online.\n\nOver Drive`;
    }
    if (!kind) continue;

    const claimed = await claimNotification(kind, key);
    if (!claimed) continue;
    try {
      await sendPlainEmail({ to: email, subject, text });
      result.sent += 1;
    } catch (error) {
      await crmClient().from("notification_sends").delete().eq("kind", kind).eq("entity_key", key);
      console.error(error);
    }
  }
  return result;
}
