import { getSupabaseAdmin } from "@/lib/storage/supabaseDatabaseStore";
import { addBusinessDays } from "@/lib/crm/pipeline-map";
import { sendPlainEmail } from "@/lib/invoice-email-server";

const EXTRA_ROUND_CENTS = 2500;

function client() {
  const supabase = getSupabaseAdmin();
  if (!supabase) throw new Error("Supabase is not configured.");
  return supabase;
}

const EXTRA_READINESS = [
  ["project_gmail", "Project Gmail", true],
  ["service_accounts", "Client-owned service accounts", true],
  ["business_email", "Business email", false],
  ["approver", "Approvals contact", true],
] as const;

const MILESTONES = ["Kickoff", "Build", "Review", "Launch"];

export async function ensureProjectReadiness(orderId: string) {
  const supabase = client();
  const { data: project } = await supabase
    .from("projects")
    .select("id")
    .eq("order_id", orderId)
    .maybeSingle();
  if (!project) return;
  const { data: existing } = await supabase
    .from("onboarding_items")
    .select("item_key")
    .eq("project_id", project.id);
  const keys = new Set((existing ?? []).map((row) => String(row.item_key)));
  for (const [itemKey, label, required] of EXTRA_READINESS) {
    if (keys.has(itemKey)) continue;
    await supabase.from("onboarding_items").insert({
      project_id: project.id,
      item_key: itemKey,
      label,
      required,
      state: "not_requested",
    });
  }
  const { count } = await supabase
    .from("milestones")
    .select("id", { count: "exact", head: true })
    .eq("project_id", project.id);
  if (!count) {
    await supabase.from("milestones").insert(
      MILESTONES.map((title, index) => ({
        project_id: project.id,
        title,
        state: index === 0 ? "in_progress" : "pending",
      }))
    );
  }
}

export async function maybeStartDevelopment(projectId: string) {
  const supabase = client();
  const { data: project } = await supabase
    .from("projects")
    .select("id, stage, order_id, orders(opportunity_id, status, agreements(status), invoices(kind, status))")
    .eq("id", projectId)
    .maybeSingle();
  if (!project || project.stage === "cancelled") return;
  const order = Array.isArray(project.orders) ? project.orders[0] : project.orders;
  const opportunityId = order?.opportunity_id ? String(order.opportunity_id) : "";
  const agreement = Array.isArray(order?.agreements) ? order.agreements[0] : order?.agreements;
  const invoices = order?.invoices ?? [];
  const deposit = invoices.find((invoice) => invoice.kind === "deposit");
  const depositPaid = !deposit || deposit.status === "paid" || order?.status === "active";
  if (!depositPaid || agreement?.status !== "accepted" || !opportunityId) return;
  const { data: opportunity } = await supabase
    .from("opportunities")
    .select("intake")
    .eq("id", opportunityId)
    .maybeSingle();
  const intake = opportunity?.intake as Record<string, unknown> | null;
  if (intake && Object.keys(intake).length > 0) {
    const { data: stack } = await supabase
      .from("stack_requirements")
      .select("id")
      .eq("opportunity_id", opportunityId)
      .not("acknowledged_at", "is", null)
      .limit(1);
    if (!stack?.length) return;
  }
  const { data: items } = await supabase
    .from("onboarding_items")
    .select("required, state")
    .eq("project_id", projectId);
  const required = (items ?? []).filter((item) => item.required);
  if (required.length === 0 || required.some((item) => item.state !== "complete")) return;
  const { data: holidays } = await supabase.from("holidays").select("observed_on");
  const start = new Date();
  const earliest = addBusinessDays(start, 3, (holidays ?? []).map((row) => String(row.observed_on)));
  const latest = addBusinessDays(start, 5, (holidays ?? []).map((row) => String(row.observed_on)));
  await supabase
    .from("projects")
    .update({
      stage: "development",
      next_action: `Expected between ${earliest} and ${latest}`,
      next_action_due: latest,
    })
    .eq("id", projectId)
    .in("stage", ["awaiting_onboarding", "ready_for_kickoff", "scheduled", "design"]);
  await supabase.from("opportunities").update({ lifecycle: "in_development" }).eq("id", opportunityId);
}

export async function postProjectMessage(input: {
  opportunityId: string;
  senderRole: "client" | "team";
  senderLabel: string;
  body: string;
  locale?: string;
}) {
  const text = input.body.trim().slice(0, 4000);
  if (text.length < 2) throw new Error("Write a message first.");
  const supabase = client();
  const hourAgo = new Date(Date.now() - 60 * 60 * 1000).toISOString();
  const { count } = await supabase
    .from("project_messages")
    .select("id", { count: "exact", head: true })
    .eq("opportunity_id", input.opportunityId)
    .gte("created_at", hourAgo);
  if ((count ?? 0) >= 8) throw new Error("Message limit reached for this hour.");
  const { data: order } = await supabase
    .from("orders")
    .select("id, projects(id)")
    .eq("opportunity_id", input.opportunityId)
    .maybeSingle();
  const linked = Array.isArray(order?.projects) ? order.projects[0] : order?.projects;
  const { error } = await supabase.from("project_messages").insert({
    opportunity_id: input.opportunityId,
    project_id: linked?.id ?? null,
    sender_role: input.senderRole,
    sender_label: input.senderLabel,
    body: text,
  });
  if (error) throw new Error(error.message);
  const { data: opportunity } = await supabase
    .from("opportunities")
    .select("title, owner_profile_id, locale, clients(email, display_name)")
    .eq("id", input.opportunityId)
    .maybeSingle();
  const clientRow = Array.isArray(opportunity?.clients) ? opportunity.clients[0] : opportunity?.clients;
  const spanish = (input.locale ?? opportunity?.locale) === "es";
  const owner = String(opportunity?.owner_profile_id ?? "");
  const to = input.senderRole === "client"
    ? owner.includes("@")
      ? owner
      : ""
    : String(clientRow?.email ?? "");
  if (to) {
    await sendPlainEmail({
      to,
      subject: spanish ? `Mensaje sobre ${opportunity?.title ?? "el proyecto"}` : `Message on ${opportunity?.title ?? "the project"}`,
      text: `${input.senderLabel}:\n${text}`,
    }).catch(() => undefined);
  }
}

export async function requestClientRevision(input: {
  projectId: string;
  portalUserId: string;
  title: string;
  kind: "included" | "defect";
}) {
  const supabase = client();
  const { data: membership } = await supabase
    .from("portal_memberships")
    .select("project_id, projects(id, rounds_used, revision_allowance, order_id, profile_id)")
    .eq("project_id", input.projectId)
    .eq("portal_user_id", input.portalUserId)
    .limit(1);
  const row = membership?.[0];
  const project = Array.isArray(row?.projects) ? row.projects[0] : row?.projects;
  if (!project) throw new Error("Project not found.");
  const used = Number(project.rounds_used ?? 0);
  const allowance = Number(project.revision_allowance ?? 3);
  let kind: "included" | "defect" | "extra" = input.kind === "defect" ? "defect" : "included";
  if (kind === "included" && used >= allowance) {
    const { data: paid } = await supabase
      .from("invoices")
      .select("id")
      .eq("order_id", project.order_id)
      .eq("kind", "revision")
      .eq("status", "paid");
    const { count } = await supabase
      .from("revision_rounds")
      .select("id", { count: "exact", head: true })
      .eq("project_id", input.projectId)
      .eq("kind", "extra");
    if ((paid?.length ?? 0) <= (count ?? 0)) {
      const { data: open } = await supabase
        .from("invoices")
        .select("id")
        .eq("order_id", project.order_id)
        .eq("kind", "revision")
        .in("status", ["issued", "partial"])
        .limit(1);
      if (open?.[0]) {
        return { invoiceId: String(open[0].id), needsPayment: true };
      }
      const { data: number } = await supabase.rpc("crm_next_document_number", { p_prefix: "REV" });
      const { data: invoice, error } = await supabase
        .from("invoices")
        .insert({
          order_id: project.order_id,
          profile_id: project.profile_id,
          kind: "revision",
          status: "issued",
          total_cents: EXTRA_ROUND_CENTS,
          currency: "usd",
          document_number: String(number ?? `REV-${Date.now()}`),
        })
        .select("id")
        .single();
      if (error || !invoice) throw new Error(error?.message ?? "Could not create the revision invoice.");
      await supabase.from("invoice_lines").insert({
        invoice_id: invoice.id,
        description: "Additional revision round",
        quantity: 1,
        unit_price_cents: EXTRA_ROUND_CENTS,
      });
      return { invoiceId: String(invoice.id), needsPayment: true };
    }
    kind = "extra";
  }
  const { data, error } = await supabase
    .from("revision_rounds")
    .insert({
      project_id: input.projectId,
      kind,
      state: "submitted",
      title: input.title.trim().slice(0, 180),
    })
    .select("id")
    .single();
  if (error || !data) throw new Error(error?.message ?? "Could not save the revision.");
  return { id: String(data.id), needsPayment: false };
}

export function offeredSlots(now = new Date()): string[] {
  const slots: string[] = [];
  const cursor = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  while (slots.length < 8) {
    cursor.setUTCDate(cursor.getUTCDate() + 1);
    const day = cursor.getUTCDay();
    if (day === 0 || day === 6) continue;
    slots.push(new Date(Date.UTC(cursor.getUTCFullYear(), cursor.getUTCMonth(), cursor.getUTCDate(), 15, 0, 0)).toISOString());
    if (slots.length < 8) {
      slots.push(new Date(Date.UTC(cursor.getUTCFullYear(), cursor.getUTCMonth(), cursor.getUTCDate(), 19, 0, 0)).toISOString());
    }
  }
  return slots;
}
