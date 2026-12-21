import Link from "next/link";
import {
  OVERDRIVE_CLIENT_SEND_EMAIL,
  OVERDRIVE_CLIENT_SEND_FROM,
} from "@/lib/overdrive-email";

export default function EmailSetupNotice() {
  return (
    <div className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-950">
      <p className="font-semibold">Send client mail from {OVERDRIVE_CLIENT_SEND_EMAIL}</p>
      <p className="mt-1 text-amber-900/90">
        Client invoices and quotes go out from this Gmail account. Add a{" "}
        <a
          href="https://myaccount.google.com/apppasswords"
          target="_blank"
          rel="noopener noreferrer"
          className="font-semibold underline"
        >
          Google App Password
        </a>{" "}
        and set <span className="font-mono">SMTP_PASS</span> in the environment or Admin →
        Settings → Integrations.
      </p>
      <ol className="mt-3 list-decimal space-y-1.5 pl-5 text-xs text-amber-900/90">
        <li>
          <span className="font-mono">SMTP_HOST=smtp.gmail.com</span>,{" "}
          <span className="font-mono">SMTP_PORT=587</span>,{" "}
          <span className="font-mono">SMTP_SECURE=false</span>
        </li>
        <li>
          <span className="font-mono">SMTP_USER={OVERDRIVE_CLIENT_SEND_EMAIL}</span>
        </li>
        <li>
          <span className="font-mono">EMAIL_FROM={OVERDRIVE_CLIENT_SEND_FROM}</span>
        </li>
        <li>Restart the dev server after updating env vars.</li>
      </ol>
      <p className="mt-3 text-xs text-amber-800/90">
        See{" "}
        <Link href="/admin/settings" className="font-semibold underline">
          Settings → Integrations
        </Link>
        .
      </p>
    </div>
  );
}