import { NextResponse } from "next/server";
import type { DraftState } from "@/lib/drafts";
import { getAdminSessionProfile } from "@/lib/admin-auth-server";
import { gmailAppPasswordSetupError } from "@/lib/overdrive-email";
import {
  buildInvoiceEmailSubject,
  emailDeliveryEnabled,
  formatEmailDeliveryError,
  sendInvoiceEmail as sendInvoiceEmailServer,
} from "@/lib/invoice-email-server";

export async function POST(request: Request) {
  const profile = await getAdminSessionProfile();
  if (!profile) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }
  const body = await request.json();
  const state = body.state as DraftState | undefined;
  const to = typeof body.to === "string" ? body.to.trim() : "";

  if (!state?.client || !to) {
    return NextResponse.json(
      { error: "A valid invoice and recipient email are required." },
      { status: 400 }
    );
  }

  if (!(await emailDeliveryEnabled())) {
    return NextResponse.json(
      {
        error: gmailAppPasswordSetupError(),
        setupPath: "/admin/settings",
        appPasswordUrl: "https://myaccount.google.com/apppasswords",
      },
      { status: 503 }
    );
  }

  const subject = buildInvoiceEmailSubject(state);

  try {
    await sendInvoiceEmailServer(state, to);
    const { buildInvoicePaymentLink } = await import("@/lib/stripe-checkout");
    const paymentUrl =
      state.docType === "Invoice" ? buildInvoicePaymentLink(state, to) : null;
    return NextResponse.json({
      to,
      subject,
      paymentIncluded: Boolean(paymentUrl),
      docType: state.docType,
    });
  } catch (error) {
    const raw = error instanceof Error ? error.message : "Failed to send email";
    return NextResponse.json(
      {
        error: formatEmailDeliveryError(raw),
        setupPath: "/admin/settings",
      },
      { status: 502 }
    );
  }
}
