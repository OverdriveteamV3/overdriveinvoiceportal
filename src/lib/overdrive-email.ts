/** Public contact / ImprovMX forward address. */
export const OVERDRIVE_ADMIN_EMAIL = "admin@overdriveio.com";

/** Gmail account used to send client invoices and quotes. */
export const OVERDRIVE_CLIENT_SEND_EMAIL = "overdriveteam.i7@gmail.com";

export const OVERDRIVE_CLIENT_SEND_FROM = `Over Drive OS <${OVERDRIVE_CLIENT_SEND_EMAIL}>`;

export const OVERDRIVE_EMAIL_FROM = OVERDRIVE_CLIENT_SEND_FROM;

/** Hostinger mailbox SMTP when you have a real mailbox (not ImprovMX forward-only). */
export const HOSTINGER_SMTP_DEFAULTS = {
  host: "smtp.hostinger.com",
  port: 465,
  secure: true,
  user: OVERDRIVE_ADMIN_EMAIL,
} as const;

/** Gmail SMTP — Google App Password required. */
export const GMAIL_SMTP_DEFAULTS = {
  host: "smtp.gmail.com",
  port: 587,
  secure: false,
  user: OVERDRIVE_CLIENT_SEND_EMAIL,
} as const;

export const IMPROVMX_HELP_URL = "https://app.improvmx.com/domains/overdriveio.com/dns";

function isGmailMailbox(user: string): boolean {
  const lower = user.toLowerCase();
  return lower.endsWith("@gmail.com") || lower.endsWith("@googlemail.com");
}

export function smtpDefaultsForUser(user: string, host?: string) {
  const normalizedHost = host?.toLowerCase() ?? "";
  if (
    isGmailMailbox(user) ||
    normalizedHost.includes("gmail.com") ||
    normalizedHost.includes("googlemail.com")
  ) {
    return GMAIL_SMTP_DEFAULTS;
  }
  return HOSTINGER_SMTP_DEFAULTS;
}

export type SmtpMailboxConfig = {
  host: string;
  port: number;
  secure: boolean;
  user: string;
  pass: string;
};

export function normalizeSmtpUser(user: string): string {
  const trimmed = user.trim();
  if (!trimmed || trimmed.includes("@")) return trimmed || OVERDRIVE_ADMIN_EMAIL;
  return OVERDRIVE_ADMIN_EMAIL;
}

export function buildSmtpConfig(input: {
  host?: string;
  port?: string | number;
  secure?: boolean | string;
  user?: string;
  pass: string;
}): SmtpMailboxConfig {
  const userInput =
    input.user?.trim() ||
    process.env.SMTP_USER?.trim() ||
    GMAIL_SMTP_DEFAULTS.user ||
    HOSTINGER_SMTP_DEFAULTS.user;
  const user = isGmailMailbox(userInput) ? userInput : normalizeSmtpUser(userInput);
  const defaults = smtpDefaultsForUser(user, input.host?.trim());
  let host = (input.host?.trim() || defaults.host).trim();
  if (isGmailMailbox(user) && host.includes("hostinger")) {
    host = GMAIL_SMTP_DEFAULTS.host;
  }
  const portRaw = input.port;
  const port =
    portRaw === undefined || portRaw === "" || portRaw === null
      ? host === GMAIL_SMTP_DEFAULTS.host
        ? GMAIL_SMTP_DEFAULTS.port
        : defaults.port
      : Number(portRaw);
  const secureExplicit =
    input.secure === false || String(input.secure).toLowerCase() === "false"
      ? false
      : input.secure === true || String(input.secure).toLowerCase() === "true"
        ? true
        : undefined;
  const secure =
    secureExplicit ??
    (port === 465 ? true : host === GMAIL_SMTP_DEFAULTS.host ? false : defaults.secure);
  return {
    host,
    port: Number.isFinite(port) && port > 0 ? port : defaults.port,
    secure,
    user,
    pass: input.pass,
  };
}

export function overdriveFromAddress(mailboxUser?: string): string {
  const fromEnv = process.env.EMAIL_FROM?.trim();
  if (fromEnv) return fromEnv;
  const envUser = process.env.SMTP_USER?.trim();
  if (envUser && isGmailMailbox(envUser)) {
    return `Over Drive OS <${envUser}>`;
  }
  if (mailboxUser?.trim() && isGmailMailbox(mailboxUser)) {
    return `Over Drive OS <${mailboxUser.trim()}>`;
  }
  if (mailboxUser?.trim() && mailboxUser.includes("@")) {
    return `Over Drive OS <${mailboxUser.trim()}>`;
  }
  return OVERDRIVE_CLIENT_SEND_FROM;
}

/** Verified Resend sender (e.g. bookings@mail.overdriveio.com). Falls back to admin@ for SMTP. */
export function resolveResendFromAddress(): string {
  const configured = process.env.RESEND_FROM?.trim();
  if (configured) return configured;
  return overdriveFromAddress();
}

export function overdriveReplyToEmail(): string {
  const from = overdriveFromAddress();
  const match = from.match(/<([^>]+)>/);
  return match?.[1]?.trim() || OVERDRIVE_CLIENT_SEND_EMAIL;
}

export function prefersGmailClientOutbound(): boolean {
  const user = (process.env.SMTP_USER ?? "").toLowerCase();
  const from = (process.env.EMAIL_FROM ?? "").toLowerCase();
  return (
    user.includes("@gmail.com") ||
    from.includes("@gmail.com") ||
    from.includes(OVERDRIVE_CLIENT_SEND_EMAIL)
  );
}

export function gmailAppPasswordSetupError(): string {
  return `SMTP_PASS is missing or invalid. At myaccount.google.com/apppasswords create an App Password for ${OVERDRIVE_CLIENT_SEND_EMAIL}, set SMTP_PASS in .env.local (16 characters, no quotes), restart the dev server, or save it under Admin → Settings → Integrations → Email.`;
}