import { readFile } from "fs/promises";
import path from "path";
import nodemailer from "nodemailer";
import {
  listSmtpMailboxCandidates,
  resendEmailAllowed,
  resolveSmtpConfig,
} from "@/lib/integration-settings";
import {
  type SmtpMailboxConfig,
  gmailAppPasswordSetupError,
  overdriveFromAddress,
  overdriveReplyToEmail,
  prefersGmailClientOutbound,
  resolveResendFromAddress,
} from "@/lib/overdrive-email";
import { Resend } from "resend";
import type { DraftState } from "@/lib/drafts";
import {
  generateInvoiceEmailHtml,
  generateInvoicePlainText,
} from "@/lib/invoice-email-html";
import { buildInvoicePdfAttachment } from "@/lib/invoice-email-attachment";
import { buildInvoicePaymentLink } from "@/lib/stripe-checkout";

function getPublicAppUrl(): string {
  if (process.env.NEXT_PUBLIC_APP_URL?.trim()) {
    return process.env.NEXT_PUBLIC_APP_URL.trim().replace(/\/$/, "");
  }
  if (process.env.VERCEL_URL?.trim()) {
    return `https://${process.env.VERCEL_URL.trim()}`;
  }
  return "http://localhost:3000";
}

export async function loadServerLogoDataUrl(): Promise<string | undefined> {
  try {
    const buffer = await readFile(
      path.join(process.cwd(), "public", "overdrive-logo.png")
    );
    return `data:image/png;base64,${buffer.toString("base64")}`;
  } catch {
    return undefined;
  }
}

export function getHostedLogoUrl(): string {
  return `${getPublicAppUrl()}/overdrive-logo.png`;
}

export function buildInvoiceEmailSubject(state: DraftState): string {
  return `${state.docType} ${state.client.documentNumber} — ${(state.client.projectName ?? "").trim() || "Over Drive OS"}`;
}

export async function buildInvoiceEmailBodies(
  state: DraftState,
  to: string,
  logoUrl?: string,
  existingPaymentUrl?: string | null
): Promise<{
  html: string;
  plainText: string;
  paymentUrl: string | null;
  pdfAttachment: Awaited<ReturnType<typeof buildInvoicePdfAttachment>>;
  subject: string;
}> {
  const subject = buildInvoiceEmailSubject(state);
  const paymentUrl =
    state.docType === "Invoice"
      ? existingPaymentUrl !== undefined
        ? existingPaymentUrl
        : buildInvoicePaymentLink(state, to)
      : null;
  const pdfAttachment = await buildInvoicePdfAttachment(state);
  const logo = logoUrl ?? getHostedLogoUrl();
  const html = generateInvoiceEmailHtml(state, {
    logoUrl: logo,
    paymentUrl,
  });
  const plainText = generateInvoicePlainText(state, {
    paymentUrl,
    pdfAttachmentFilename: pdfAttachment.filename,
  });

  return {
    html,
    plainText,
    paymentUrl,
    pdfAttachment,
    subject,
  };
}

export function hasSmtpConfig(): boolean {
  return Boolean(
    process.env.SMTP_HOST &&
      process.env.SMTP_USER &&
      process.env.SMTP_PASS
  );
}

export function hasResendConfig(): boolean {
  return Boolean(process.env.RESEND_API_KEY);
}

export function hasEmailConfig(): boolean {
  return hasSmtpConfig() || hasResendConfig();
}

function getFromAddress(): string {
  return overdriveFromAddress(process.env.SMTP_USER);
}

function isResendTestModeError(message: string): boolean {
  return (
    message.includes("only send testing emails") ||
    message.includes("domain is not verified")
  );
}

function isSmtpAuthFailure(message: string): boolean {
  return /535|5\.7\.8|authentication failed|invalid login|auth/i.test(message);
}

function resendApiKeyAvailable(): boolean {
  return Boolean(process.env.RESEND_API_KEY?.trim());
}

export function formatEmailDeliveryError(
  message: string,
  options?: { smtpConfigured?: boolean }
): string {
  if (isSmtpAuthFailure(message)) {
    return `SMTP sign-in failed for overdriveteam.i7@gmail.com. Add a Google App Password to SMTP_PASS in .env.local or Admin → Settings → Integrations → Email.`;
  }
  if (isResendTestModeError(message) || /resend cannot send/i.test(message)) {
    if (options?.smtpConfigured || prefersGmailClientOutbound()) {
      return gmailAppPasswordSetupError();
    }
    return gmailAppPasswordSetupError();
  }
  return message;
}

async function sendInvoiceViaResendWithHandling(state: DraftState, to: string): Promise<void> {
  try {
    await sendInvoiceViaResend(state, to);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Failed to send email";
    if (isResendTestModeError(message)) {
      throw new Error(formatEmailDeliveryError(message));
    }
    throw error;
  }
}

export async function emailDeliveryEnabled(): Promise<boolean> {
  const candidates = await listSmtpMailboxCandidates();
  if (candidates.length > 0) return true;
  if (prefersGmailClientOutbound()) return false;
  return resendEmailAllowed();
}

function fromAddressFor(user: string): string {
  return overdriveFromAddress(user);
}

export async function sendPlainEmail(input: {
  to: string;
  subject: string;
  text: string;
}): Promise<void> {
  const html = `<p>${input.text.replace(/</g, "&lt;").replace(/\n/g, "<br>")}</p>`;
  const smtpCandidates = await listSmtpMailboxCandidates();
  let lastSmtpError = "";
  for (const smtp of smtpCandidates) {
    try {
      const transporter = nodemailer.createTransport({
        host: smtp.host,
        port: smtp.port,
        secure: smtp.secure,
        auth: { user: smtp.user, pass: smtp.pass },
        tls: { minVersion: "TLSv1.2" },
        requireTLS: !smtp.secure,
      });
      await transporter.sendMail({
        from: fromAddressFor(smtp.user),
        to: input.to,
        subject: input.subject,
        html,
        text: input.text,
      });
      return;
    } catch (error) {
      lastSmtpError = error instanceof Error ? error.message : "Failed to send email";
      if (!isSmtpAuthFailure(lastSmtpError)) {
        throw new Error(formatEmailDeliveryError(lastSmtpError, { smtpConfigured: true }));
      }
    }
  }
  if (smtpCandidates.length > 0) {
    throw new Error(
      formatEmailDeliveryError(lastSmtpError || "SMTP authentication failed.", {
        smtpConfigured: true,
      })
    );
  }
  if (prefersGmailClientOutbound()) {
    throw new Error(gmailAppPasswordSetupError());
  }
  if (!resendApiKeyAvailable() && !(await resendEmailAllowed())) {
    throw new Error("Email is not configured.");
  }
  const resend = new Resend(process.env.RESEND_API_KEY!);
  const { error } = await resend.emails.send({
    from: resolveResendFromAddress(),
    replyTo: overdriveReplyToEmail(),
    to: [input.to],
    subject: input.subject,
    html,
    text: input.text,
  });
  if (error) {
    throw new Error(
      formatEmailDeliveryError(error.message || "Failed to send email", {
        smtpConfigured: false,
      })
    );
  }
}

async function sendInvoiceViaSmtpConfig(
  state: DraftState,
  to: string,
  smtp: SmtpMailboxConfig
): Promise<void> {
  const logo = await loadServerLogoDataUrl();
  const { html, plainText, subject, pdfAttachment } =
    await buildInvoiceEmailBodies(state, to, logo ?? getHostedLogoUrl());

  const transporter = nodemailer.createTransport({
    host: smtp.host,
    port: smtp.port,
    secure: smtp.secure,
    auth: { user: smtp.user, pass: smtp.pass },
    tls: { minVersion: "TLSv1.2" },
    requireTLS: !smtp.secure,
  });

  await transporter.sendMail({
    from: fromAddressFor(smtp.user),
    to,
    subject,
    html,
    text: plainText,
    attachments: [
      {
        filename: pdfAttachment.filename,
        content: pdfAttachment.content,
        contentType: "application/pdf",
        contentDisposition: "attachment",
      },
    ],
    headers: {
      "Color-Scheme": "light",
      "X-Color-Scheme": "light",
    },
  });
}

export async function sendInvoiceEmail(
  state: DraftState,
  to: string
): Promise<void> {
  const smtpCandidates = await listSmtpMailboxCandidates();
  let lastSmtpError = "";
  for (const smtp of smtpCandidates) {
    try {
      await sendInvoiceViaSmtpConfig(state, to, smtp);
      return;
    } catch (error) {
      lastSmtpError = error instanceof Error ? error.message : "Failed to send email";
      if (!isSmtpAuthFailure(lastSmtpError)) {
        throw new Error(formatEmailDeliveryError(lastSmtpError, { smtpConfigured: true }));
      }
    }
  }

  if (smtpCandidates.length > 0) {
    throw new Error(
      formatEmailDeliveryError(lastSmtpError || "SMTP authentication failed.", {
        smtpConfigured: true,
      })
    );
  }

  if (prefersGmailClientOutbound()) {
    throw new Error(gmailAppPasswordSetupError());
  }

  if (await resendEmailAllowed()) {
    await sendInvoiceViaResendWithHandling(state, to);
    return;
  }

  throw new Error(gmailAppPasswordSetupError());
}

export async function sendInvoiceViaResend(
  state: DraftState,
  to: string
): Promise<void> {
  const resend = new Resend(process.env.RESEND_API_KEY!);
  const logo = await loadServerLogoDataUrl();
  const { html, plainText, subject, pdfAttachment } =
    await buildInvoiceEmailBodies(state, to, logo ?? getHostedLogoUrl());

  const from = resolveResendFromAddress();
  const { error } = await resend.emails.send({
    from,
    to: [to],
    replyTo: overdriveReplyToEmail(),
    subject,
    html,
    text: plainText,
    attachments: [
      {
        filename: pdfAttachment.filename,
        content: pdfAttachment.content,
        contentType: "application/pdf",
      },
    ],
  });

  if (error) {
    throw new Error(error.message || "Failed to send email");
  }
}

export async function sendInvoiceViaSmtp(
  state: DraftState,
  to: string
): Promise<void> {
  const smtp = await resolveSmtpConfig();
  if (!smtp) throw new Error("Email is not configured.");
  await sendInvoiceViaSmtpConfig(state, to, smtp);
}
