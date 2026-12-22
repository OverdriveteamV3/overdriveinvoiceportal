import nodemailer from "nodemailer";
import { MASTER_PROFILE_ID } from "@/lib/admin-auth-constants";
import {
  buildSmtpConfig,
  HOSTINGER_SMTP_DEFAULTS,
  OVERDRIVE_CLIENT_SEND_EMAIL,
  prefersGmailClientOutbound,
  type SmtpMailboxConfig,
} from "@/lib/overdrive-email";
import { getStorageBackend } from "@/lib/storage/databaseStore";
import { deleteRecord, getRecordById, upsertRecord } from "@/lib/storage/internalDatabase";
import {
  getStorageBackendLabel,
  isCloudStorageBackend,
  type StorageBackend,
} from "@/lib/storage/storageBackend";

const KIND = "integration-settings";

export type IntegrationService = "storage" | "email" | "stripe";

type StoredEmail = {
  cleared: boolean;
  host: string;
  port: string;
  secure: boolean;
  user: string;
  pass: string;
};

type StoredStripe = {
  cleared: boolean;
  secretKey: string;
};

type StoredIntegrations = {
  storage?: { cleared: boolean };
  email?: StoredEmail;
  stripe?: StoredStripe;
};

export type IntegrationPublicView = {
  storage: {
    connected: boolean;
    cleared: boolean;
    backend: StorageBackend;
    label: string;
  };
  email: {
    connected: boolean;
    cleared: boolean;
    host: string;
    port: string;
    secure: boolean;
    user: string;
    hasPassword: boolean;
    provider: string;
  };
  stripe: {
    connected: boolean;
    cleared: boolean;
    hasKey: boolean;
  };
};

function recordId() {
  return `integration-settings-${MASTER_PROFILE_ID}`;
}

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

async function readStored(): Promise<StoredIntegrations> {
  const record = await getRecordById({ profileId: MASTER_PROFILE_ID }, recordId());
  if (!record || record.data.kind !== KIND) return {};
  const data = record.data;
  return {
    storage:
      data.storage && typeof data.storage === "object"
        ? { cleared: Boolean((data.storage as { cleared?: boolean }).cleared) }
        : undefined,
    email: readEmail(data.email),
    stripe: readStripe(data.stripe),
  };
}

function readEmail(value: unknown): StoredEmail | undefined {
  if (!value || typeof value !== "object") return undefined;
  const row = value as Partial<StoredEmail>;
  return {
    cleared: Boolean(row.cleared),
    host: text(row.host),
    port: text(row.port),
    secure: Boolean(row.secure),
    user: text(row.user),
    pass: text(row.pass),
  };
}

function readStripe(value: unknown): StoredStripe | undefined {
  if (!value || typeof value !== "object") return undefined;
  const row = value as Partial<StoredStripe>;
  return {
    cleared: Boolean(row.cleared),
    secretKey: text(row.secretKey),
  };
}

async function writeStored(next: StoredIntegrations): Promise<void> {
  await upsertRecord(
    { profileId: MASTER_PROFILE_ID },
    {
      id: recordId(),
      binId: "notes",
      label: "Integration settings",
      source: "admin-demo",
      data: { kind: KIND, ...next },
    }
  );
}

export async function verifySmtpMailbox(config: SmtpMailboxConfig): Promise<void> {
  const transporter = nodemailer.createTransport({
    host: config.host,
    port: config.port,
    secure: config.secure,
    auth: { user: config.user, pass: config.pass },
    tls: { minVersion: "TLSv1.2" },
    requireTLS: !config.secure,
  });
  try {
    await transporter.verify();
  } catch (error) {
    const raw = error instanceof Error ? error.message : "SMTP verification failed.";
    throw new Error(
      raw.includes("535") || /auth/i.test(raw)
        ? `Could not sign in to ${config.user} on ${config.host}. Use a Google App Password for ${OVERDRIVE_CLIENT_SEND_EMAIL}.`
        : raw
    );
  }
}

function smtpConfigsFromEnv(): SmtpMailboxConfig | null {
  const envPass = process.env.SMTP_PASS?.trim() ?? "";
  if (!envPass) return null;
  return buildSmtpConfig({
    host: process.env.SMTP_HOST,
    port: process.env.SMTP_PORT,
    secure: process.env.SMTP_SECURE,
    user: process.env.SMTP_USER,
    pass: envPass,
  });
}

async function smtpConfigFromIntegrations(): Promise<SmtpMailboxConfig | null> {
  const stored = await readStored();
  if (stored.email?.cleared || !stored.email?.pass) return null;
  return buildSmtpConfig({
    host: stored.email.host,
    port: stored.email.port,
    secure: stored.email.secure,
    user: stored.email.user,
    pass: stored.email.pass,
  });
}

function sameSmtpConfig(a: SmtpMailboxConfig, b: SmtpMailboxConfig): boolean {
  return a.host === b.host && a.user === b.user && a.pass === b.pass && a.port === b.port;
}

/** Hostinger / env first, then saved Integrations password if different. */
export async function listSmtpMailboxCandidates(): Promise<SmtpMailboxConfig[]> {
  const out: SmtpMailboxConfig[] = [];
  const fromEnv = smtpConfigsFromEnv();
  if (fromEnv) out.push(fromEnv);
  const fromIntegrations = await smtpConfigFromIntegrations();
  if (fromIntegrations && !out.some((row) => sameSmtpConfig(row, fromIntegrations))) {
    out.push(fromIntegrations);
  }
  return out;
}

export async function resolveSmtpConfig(): Promise<SmtpMailboxConfig | null> {
  const candidates = await listSmtpMailboxCandidates();
  return candidates[0] ?? null;
}

export async function resendEmailAllowed(): Promise<boolean> {
  if (prefersGmailClientOutbound()) return false;
  const stored = await readStored();
  if (stored.email?.cleared) return false;
  if (stored.email?.host) return false;
  return Boolean(process.env.RESEND_API_KEY?.trim());
}

export async function resolveStripeSecret(): Promise<string | null> {
  const stored = await readStored();
  if (stored.stripe?.cleared) return null;
  if (stored.stripe?.secretKey) return stored.stripe.secretKey;
  return process.env.STRIPE_SECRET_KEY?.trim() || null;
}

export async function getIntegrationPublicView(): Promise<IntegrationPublicView> {
  const stored = await readStored();
  const smtp = await resolveSmtpConfig();
  const smtpCandidates = await listSmtpMailboxCandidates();
  const resend = await resendEmailAllowed();
  const gmailOutbound = prefersGmailClientOutbound();
  const emailSendReady = smtpCandidates.length > 0 || (!gmailOutbound && resend);
  const stripeKey = await resolveStripeSecret();
  const backend = getStorageBackend();
  const storageCleared = Boolean(stored.storage?.cleared);

  const emailCleared = Boolean(stored.email?.cleared);
  const emailHost = emailCleared
    ? ""
    : stored.email?.host || process.env.SMTP_HOST?.trim() || HOSTINGER_SMTP_DEFAULTS.host;
  const emailUser = emailCleared
    ? ""
    : stored.email?.user || process.env.SMTP_USER?.trim() || OVERDRIVE_CLIENT_SEND_EMAIL;
  const emailPort = emailCleared
    ? ""
    : stored.email?.port || process.env.SMTP_PORT?.trim() || String(HOSTINGER_SMTP_DEFAULTS.port);
  const emailSecure = emailCleared
    ? false
    : stored.email
      ? stored.email.secure
      : process.env.SMTP_SECURE === "true";

  const stripeCleared = Boolean(stored.stripe?.cleared);

  return {
    storage: {
      connected: !storageCleared && isCloudStorageBackend(backend),
      cleared: storageCleared,
      backend,
      label: storageCleared ? "Not set up" : getStorageBackendLabel(backend),
    },
    email: {
      connected: emailSendReady,
      cleared: emailCleared,
      host: emailHost,
      port: emailPort,
      secure: emailSecure,
      user: emailUser,
      hasPassword: smtpCandidates.length > 0,
      provider: emailCleared
        ? ""
        : smtpCandidates.length > 0
          ? "SMTP"
          : resend && !gmailOutbound
            ? "Resend"
            : gmailOutbound
              ? "Gmail (needs App Password)"
              : "",
    },
    stripe: {
      connected: Boolean(stripeKey),
      cleared: stripeCleared,
      hasKey: Boolean(stripeKey),
    },
  };
}

export async function saveIntegrationService(
  service: IntegrationService,
  input: Record<string, unknown>
): Promise<void> {
  const stored = await readStored();
  if (service === "storage") return;

  if (service === "email") {
    const pass =
      text(input.pass) ||
      (stored.email?.cleared ? "" : stored.email?.pass || process.env.SMTP_PASS?.trim() || "");
    if (!pass) {
      throw new Error(
        `Enter the Google App Password for ${OVERDRIVE_CLIENT_SEND_EMAIL}.`
      );
    }
    const secureRaw = String(input.secure ?? "").toLowerCase();
    const config = buildSmtpConfig({
      host: text(input.host),
      port: text(input.port),
      secure:
        secureRaw === "false" || input.secure === false
          ? false
          : secureRaw === "true" || input.secure === true
            ? true
            : undefined,
      user: text(input.user),
      pass,
    });
    await verifySmtpMailbox(config);
    stored.email = {
      cleared: false,
      host: config.host,
      port: String(config.port),
      secure: config.secure,
      user: config.user,
      pass: config.pass,
    };
  }

  if (service === "stripe") {
    const secretKey =
      text(input.secretKey) ||
      (stored.stripe?.cleared ? "" : stored.stripe?.secretKey || process.env.STRIPE_SECRET_KEY?.trim() || "");
    if (!secretKey) {
      throw new Error("A Stripe secret key is required.");
    }
    stored.stripe = {
      cleared: false,
      secretKey,
    };
  }

  await writeStored(stored);
}

export async function removeIntegrationService(service: IntegrationService): Promise<void> {
  const stored = await readStored();
  if (service === "storage") stored.storage = { cleared: true };
  if (service === "email") {
    stored.email = { cleared: true, host: "", port: "", secure: false, user: "", pass: "" };
  }
  if (service === "stripe") stored.stripe = { cleared: true, secretKey: "" };
  const stillUsed =
    stored.storage?.cleared ||
    stored.email ||
    stored.stripe;
  if (!stillUsed) {
    await deleteRecord({ profileId: MASTER_PROFILE_ID }, recordId());
    return;
  }
  await writeStored(stored);
}
