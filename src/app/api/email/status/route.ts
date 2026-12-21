import { NextResponse } from "next/server";
import { getAdminSessionProfile } from "@/lib/admin-auth-server";
import {
  OVERDRIVE_CLIENT_SEND_EMAIL,
  gmailAppPasswordSetupError,
  prefersGmailClientOutbound,
} from "@/lib/overdrive-email";
import { listSmtpMailboxCandidates } from "@/lib/integration-settings";

export async function GET() {
  const profile = await getAdminSessionProfile();
  if (!profile) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }

  const candidates = await listSmtpMailboxCandidates();
  const gmail = prefersGmailClientOutbound();
  const ready = candidates.length > 0;

  return NextResponse.json({
    ready,
    gmail,
    sendAs: OVERDRIVE_CLIENT_SEND_EMAIL,
    hint: ready ? null : gmail ? gmailAppPasswordSetupError() : "Email is not configured.",
  });
}