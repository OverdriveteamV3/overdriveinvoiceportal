import { getAdminSessionProfile } from "@/lib/admin-auth-server";
import { findAdminProfileById, listAdminProfiles } from "@/lib/admin-profiles";
import { crmClient } from "@/lib/crm/db";
import { getPortalAccount } from "@/lib/crm/portal-account";
import { listTeamMembers } from "@/lib/team-members";
import { getSupabaseUrl } from "@/lib/supabase/env";
import {
  ASSET_BUCKET,
  DEFAULT_FOLDERS,
  PREVIEW_BUCKET,
  ROLE_DEFAULTS,
  SIGNED_URL_SECONDS,
  TRASH_DAYS,
  UPLOAD_RATE_LIMIT,
  UPLOAD_URL_SECONDS,
  VERSION_KEEP,
  categoryForMime,
  type FileCategory,
  type LinkVisibility,
  type StorageEntityType,
  type StorageRole,
} from "@/lib/storage-cloud/constants";
import { canEditQuota, canManageAccount, type AccountScope, type Assignment, type StorageActor } from "@/lib/storage-cloud/access";
import { checkMagic } from "@/lib/storage-cloud/magic";
import { displayNameOf, extensionOf, isUuid, objectPath, resolveMime, scopeForAccount } from "@/lib/storage-cloud/paths";

type AccountRow = {
  id: string;
  scope_type: AccountScope["scopeType"];
  account_role: StorageRole;
  owner_profile_id: string | null;
  owner_portal_user_id: string | null;
  owner_opportunity_id: string | null;
  client_id: string | null;
  quota_bytes: number | null;
  used_bytes: number;
  reserved_bytes: number;
  max_file_size_bytes: number;
  allowed_mime_types: string[] | null;
  warning_threshold: number | null;
  is_suspended: boolean;
  display_name: string;
  updated_at: string;
};

export class StorageError extends Error {
  status: number;
  code: string;
  constructor(code: string, status = 400) {
    super(code);
    this.code = code;
    this.status = status;
  }
}

function db() {
  return crmClient();
}

function mapRpc(error: { message?: string } | null): never {
  const message = error?.message ?? "storage_error";
  if (message.includes("quota exceeded")) throw new StorageError("quota_exceeded", 409);
  if (message.includes("suspended")) throw new StorageError("suspended", 403);
  if (message.includes("file too large")) throw new StorageError("file_too_large", 413);
  if (message.includes("circular folder")) throw new StorageError("circular_folder", 400);
  throw new StorageError("storage_error", 500);
}

function raiseStorage(error: { code?: string; message?: string } | null) {
  if (!error) return;
  const missing =
    error.code === "PGRST205" ||
    error.code === "42P01" ||
    error.code === "42883" ||
    /schema cache|does not exist|Could not find the function/i.test(error.message ?? "");
  if (missing) throw new StorageError("storage_unavailable", 503);
  mapRpc(error);
}

function accountScope(row: AccountRow): AccountScope {
  return {
    scopeType: row.scope_type,
    ownerProfileId: row.owner_profile_id,
    ownerPortalUserId: row.owner_portal_user_id,
    ownerOpportunityId: row.owner_opportunity_id,
    clientId: row.client_id,
  };
}

export async function readActor(audience: string | null): Promise<StorageActor | null> {
  const admin = await getAdminSessionProfile();
  if (admin && audience !== "portal") {
    if (admin.role === "master") {
      return {
        kind: "master",
        profileId: admin.profileId,
        staffRole: "master",
        portalUserId: null,
        clientId: null,
      };
    }
    const stored = await findAdminProfileById(admin.profileId);
    const email = stored?.email?.trim().toLowerCase() ?? "";
    const members = email ? await listTeamMembers() : [];
    const member = members.find((item) => item.email.trim().toLowerCase() === email);
    const staffRole = member?.role === "admin" || member?.role === "tech" ? member.role : "agent";
    return {
      kind: "staff",
      profileId: admin.profileId,
      staffRole,
      portalUserId: null,
      clientId: null,
    };
  }
  const portal = await getPortalAccount();
  if (!portal?.clientId) return null;
  return {
    kind: "customer",
    profileId: portal.id,
    staffRole: "agent",
    portalUserId: portal.id,
    clientId: portal.clientId,
  };
}

async function assignmentFor(actor: StorageActor): Promise<Assignment> {
  if (actor.kind !== "staff" || actor.staffRole !== "agent") {
    return { opportunityIds: [], clientIds: [] };
  }
  const supabase = db();
  const [{ data: owned }, { data: assigned }] = await Promise.all([
    supabase.from("opportunities").select("id, client_id").eq("owner_profile_id", actor.profileId),
    supabase.from("activities").select("opportunity_id").eq("assignee_profile_id", actor.profileId),
  ]);
  const opportunityIds = new Set<string>();
  const clientIds = new Set<string>();
  for (const row of owned ?? []) {
    if (row.id) opportunityIds.add(row.id);
    if (row.client_id) clientIds.add(row.client_id);
  }
  const extra = (assigned ?? []).map((row) => row.opportunity_id).filter((id): id is string => Boolean(id));
  if (extra.length) {
    const { data: jobs } = await supabase.from("opportunities").select("id, client_id").in("id", extra);
    for (const row of jobs ?? []) {
      opportunityIds.add(row.id);
      if (row.client_id) clientIds.add(row.client_id);
    }
  }
  return { opportunityIds: [...opportunityIds], clientIds: [...clientIds] };
}

async function roleDefault(role: StorageRole) {
  const { data, error } = await db().from("storage_role_defaults").select("*").eq("role", role).maybeSingle();
  raiseStorage(error);
  if (!data) return { ...ROLE_DEFAULTS[role], warning: 75 };
  return {
    quotaBytes: data.quota_bytes as number | null,
    maxFileBytes: Number(data.max_file_size_bytes),
    mime: (data.allowed_mime_types as string[]) ?? ROLE_DEFAULTS[role].mime,
    warning: Number(data.warning_threshold ?? 75),
  };
}

async function insertDefaultFolders(accountId: string, actorId: string) {
  const rows = DEFAULT_FOLDERS.map((name) => ({
    storage_account_id: accountId,
    name,
    created_by: actorId,
  }));
  const { error } = await db().from("storage_folders").insert(rows);
  if (error && error.code !== "23505") raiseStorage(error);
}

export async function ensurePlatformAccount(): Promise<AccountRow> {
  const supabase = db();
  const { data: existing, error: existingError } = await supabase
    .from("storage_accounts")
    .select("*")
    .eq("scope_type", "platform")
    .maybeSingle();
  raiseStorage(existingError);
  if (existing) return existing as AccountRow;
  const defaults = await roleDefault("master");
  const { data, error } = await supabase
    .from("storage_accounts")
    .insert({
      scope_type: "platform",
      account_role: "master",
      quota_bytes: null,
      max_file_size_bytes: defaults.maxFileBytes,
      allowed_mime_types: defaults.mime,
      display_name: "Master Admin",
    })
    .select("*")
    .single();
  if (error?.code === "23505") return ensurePlatformAccount();
  raiseStorage(error);
  if (!data) throw new StorageError("storage_error", 500);
  await insertDefaultFolders(data.id, "master");
  return data as AccountRow;
}

export async function ensureStaffAccount(actor: StorageActor): Promise<AccountRow> {
  if (actor.kind === "master") return ensurePlatformAccount();
  const role: StorageRole = actor.staffRole === "admin" || actor.staffRole === "tech" ? actor.staffRole : "agent";
  const supabase = db();
  const { data: existing, error: existingError } = await supabase
    .from("storage_accounts")
    .select("*")
    .eq("scope_type", "staff")
    .eq("owner_profile_id", actor.profileId)
    .maybeSingle();
  raiseStorage(existingError);
  if (existing) return existing as AccountRow;
  const defaults = await roleDefault(role);
  const { data, error } = await supabase
    .from("storage_accounts")
    .insert({
      scope_type: "staff",
      account_role: role,
      owner_profile_id: actor.profileId,
      quota_bytes: defaults.quotaBytes,
      max_file_size_bytes: defaults.maxFileBytes,
      allowed_mime_types: defaults.mime,
      warning_threshold: defaults.warning,
      display_name: actor.profileId,
    })
    .select("*")
    .single();
  if (error?.code === "23505") return ensureStaffAccount(actor);
  raiseStorage(error);
  if (!data) throw new StorageError("storage_error", 500);
  await insertDefaultFolders(data.id, actor.profileId);
  return data as AccountRow;
}

export async function ensureCustomerAccount(clientId: string, portalUserId: string | null): Promise<AccountRow> {
  const supabase = db();
  const { data: existing, error: existingError } = await supabase
    .from("storage_accounts")
    .select("*")
    .eq("scope_type", "customer")
    .eq("client_id", clientId)
    .maybeSingle();
  raiseStorage(existingError);
  if (existing) {
    if (portalUserId && !existing.owner_portal_user_id) {
      await supabase.from("storage_accounts").update({ owner_portal_user_id: portalUserId }).eq("id", existing.id);
    }
    return existing as AccountRow;
  }
  const defaults = await roleDefault("customer");
  const { data: client } = await supabase.from("clients").select("display_name, company_name").eq("id", clientId).maybeSingle();
  const { data, error } = await supabase
    .from("storage_accounts")
    .insert({
      scope_type: "customer",
      account_role: "customer",
      client_id: clientId,
      owner_portal_user_id: portalUserId,
      quota_bytes: defaults.quotaBytes,
      max_file_size_bytes: defaults.maxFileBytes,
      allowed_mime_types: defaults.mime,
      warning_threshold: defaults.warning,
      display_name: client?.company_name || client?.display_name || "Customer",
    })
    .select("*")
    .single();
  if (error?.code === "23505") return ensureCustomerAccount(clientId, portalUserId);
  raiseStorage(error);
  if (!data) throw new StorageError("storage_error", 500);
  await insertDefaultFolders(data.id, portalUserId ?? clientId);
  return data as AccountRow;
}

export async function ensureLeadAccount(opportunityId: string): Promise<AccountRow> {
  const supabase = db();
  const { data: existing, error: existingError } = await supabase
    .from("storage_accounts")
    .select("*")
    .eq("scope_type", "lead")
    .eq("owner_opportunity_id", opportunityId)
    .maybeSingle();
  raiseStorage(existingError);
  if (existing) return existing as AccountRow;
  const { data: job } = await supabase.from("opportunities").select("id, title").eq("id", opportunityId).maybeSingle();
  if (!job) throw new StorageError("not_found", 404);
  const defaults = await roleDefault("lead");
  const { data, error } = await supabase
    .from("storage_accounts")
    .insert({
      scope_type: "lead",
      account_role: "lead",
      owner_opportunity_id: opportunityId,
      quota_bytes: defaults.quotaBytes,
      max_file_size_bytes: defaults.maxFileBytes,
      allowed_mime_types: defaults.mime,
      warning_threshold: defaults.warning,
      display_name: job.title || "Lead",
    })
    .select("*")
    .single();
  if (error?.code === "23505") return ensureLeadAccount(opportunityId);
  raiseStorage(error);
  if (!data) throw new StorageError("storage_error", 500);
  await insertDefaultFolders(data.id, opportunityId);
  return data as AccountRow;
}

async function loadAccount(id: string): Promise<AccountRow> {
  const { data, error } = await db().from("storage_accounts").select("*").eq("id", id).maybeSingle();
  raiseStorage(error);
  if (!data) throw new StorageError("not_found", 404);
  return data as AccountRow;
}

async function assertAccount(actor: StorageActor, account: AccountRow) {
  const allowed = canManageAccount(actor, accountScope(account), await assignmentFor(actor));
  if (!allowed) throw new StorageError("forbidden", 403);
}

async function logAction(input: {
  actor: string;
  accountId?: string | null;
  fileId?: string | null;
  action: string;
  previous?: unknown;
  next?: unknown;
  metadata?: Record<string, unknown>;
}) {
  await db().from("storage_activity_logs").insert({
    actor_user_id: input.actor,
    storage_account_id: input.accountId ?? null,
    file_id: input.fileId ?? null,
    action: input.action,
    previous_value: input.previous ?? null,
    new_value: input.next ?? null,
    metadata: input.metadata ?? {},
  });
}

export async function myAccount(actor: StorageActor): Promise<AccountRow> {
  if (actor.kind === "customer" && actor.clientId) {
    return ensureCustomerAccount(actor.clientId, actor.portalUserId);
  }
  return ensureStaffAccount(actor);
}

function exactIlike(value: string) {
  return value.replace(/[%_\\]/g, "\\$&");
}

async function resolveCustomerId(entityId: string): Promise<string> {
  const supabase = db();
  if (isUuid(entityId)) {
    const { data, error } = await supabase.from("clients").select("id").eq("id", entityId).maybeSingle();
    raiseStorage(error);
    if (!data) throw new StorageError("not_found", 404);
    return data.id as string;
  }
  const linked = await supabase.from("clients").select("id").eq("legacy_record_id", entityId).maybeSingle();
  raiseStorage(linked.error);
  if (linked.data) return linked.data.id as string;

  const record = await supabase.from("storage_records").select("data").eq("id", entityId).eq("bin_id", "clients").maybeSingle();
  raiseStorage(record.error);
  const fields = (record.data?.data ?? {}) as Record<string, unknown>;
  const email = String(fields.email ?? "").trim().toLowerCase();
  const company = String(fields.companyName ?? "").trim();
  const name = String(fields.clientName ?? "").trim();
  let matches: Array<{ id: string; created_at: string }> = [];
  if (email) {
    const found = await supabase.from("clients").select("id, created_at, email").ilike("email", exactIlike(email));
    raiseStorage(found.error);
    matches = (found.data ?? []).filter((row) => String(row.email ?? "").trim().toLowerCase() === email);
  }
  if (!matches.length && (company || name)) {
    const found = await supabase
      .from("clients")
      .select("id, created_at")
      .ilike(company ? "company_name" : "display_name", exactIlike(company || name));
    raiseStorage(found.error);
    matches = found.data ?? [];
  }
  if (!matches.length) throw new StorageError("not_found", 404);
  let chosen = matches[0];
  if (matches.length > 1) {
    const portal = await supabase.from("portal_users").select("client_id").in("client_id", matches.map((row) => row.id));
    raiseStorage(portal.error);
    const portalIds = new Set((portal.data ?? []).map((row) => row.client_id as string));
    const pool = matches.filter((row) => portalIds.has(row.id));
    const ranked = (pool.length ? pool : matches).slice().sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)));
    chosen = ranked[0];
  }
  const claimed = await supabase
    .from("clients")
    .update({ legacy_record_id: entityId })
    .eq("id", chosen.id)
    .is("legacy_record_id", null)
    .select("id");
  if (claimed.error && claimed.error.code !== "23505") raiseStorage(claimed.error);
  return chosen.id;
}

async function resolveEntityAccount(actor: StorageActor, entityType: StorageEntityType, entityId: string) {
  if (entityType === "lead") {
    if (!isUuid(entityId)) throw new StorageError("not_found", 404);
    const account = await ensureLeadAccount(entityId);
    await assertAccount(actor, account);
    return { account, entityId };
  }
  if (entityType === "customer") {
    const clientId = await resolveCustomerId(entityId);
    const account = await ensureCustomerAccount(clientId, null);
    await assertAccount(actor, account);
    return { account, entityId: clientId };
  }
  throw new StorageError("unsupported_entity", 400);
}

function allowedMime(account: AccountRow, mime: string): boolean {
  if (mime === "image/heic" || mime === "image/heif") return true;
  const list = account.allowed_mime_types ?? ROLE_DEFAULTS[account.account_role].mime;
  return list.includes(mime);
}

export async function initUpload(input: {
  actor: StorageActor;
  filename: string;
  size: number;
  browserMime: string;
  accountId?: string | null;
  entityType?: StorageEntityType | null;
  entityId?: string | null;
  folderId?: string | null;
  visibility?: LinkVisibility;
  idempotencyKey: string;
  replaceFileId?: string | null;
}) {
  const mime = resolveMime(input.filename, input.browserMime);
  if (!mime) throw new StorageError("unsupported_type", 415);
  if (!Number.isFinite(input.size) || input.size <= 0) throw new StorageError("file_too_large", 413);
  const actorKey = input.actor.portalUserId ?? input.actor.profileId;
  const since = new Date(Date.now() - 60_000).toISOString();
  const { count, error: rateError } = await db()
    .from("storage_upload_sessions")
    .select("id", { count: "exact", head: true })
    .eq("requested_by", actorKey)
    .gte("created_at", since);
  raiseStorage(rateError);
  if ((count ?? 0) >= UPLOAD_RATE_LIMIT) throw new StorageError("rate_limited", 429);

  const { data: prior } = await db()
    .from("storage_upload_sessions")
    .select("*")
    .eq("requested_by", actorKey)
    .eq("idempotency_key", input.idempotencyKey)
    .maybeSingle();
  if (prior?.status === "completed" && prior.file_id) {
    return { sessionId: prior.id as string, fileId: prior.file_id as string, alreadyDone: true as const };
  }
  if (prior?.status === "pending" && new Date(prior.expires_at).getTime() > Date.now()) {
    const { data: again } = await db()
      .storage.from(ASSET_BUCKET)
      .createSignedUploadUrl(prior.object_path, { upsert: false });
    if (!again) throw new StorageError("storage_error", 500);
    return {
      sessionId: prior.id as string,
      alreadyDone: false as const,
      bucket: prior.bucket_name as string,
      path: prior.object_path as string,
      signedUrl: again.signedUrl,
      token: again.token,
    };
  }

  let account: AccountRow;
  let entityId: string | null = null;
  if (input.entityType && input.entityId) {
    const resolved = await resolveEntityAccount(input.actor, input.entityType, input.entityId);
    account = resolved.account;
    entityId = resolved.entityId;
  } else if (input.accountId) {
    account = await loadAccount(input.accountId);
    await assertAccount(input.actor, account);
  } else {
    account = await myAccount(input.actor);
  }
  if (input.actor.kind === "customer" && input.visibility && input.visibility !== "customer_visible") {
    throw new StorageError("forbidden", 403);
  }
  if (!allowedMime(account, mime)) throw new StorageError("unsupported_type", 415);

  const { error: reserveError } = await db().rpc("storage_reserve_bytes", {
    p_account_id: account.id,
    p_bytes: input.size,
  });
  if (reserveError) mapRpc(reserveError);

  const fileId = input.replaceFileId && isUuid(input.replaceFileId) ? input.replaceFileId : crypto.randomUUID();
  const versionId = crypto.randomUUID();
  const path = objectPath(scopeForAccount(account.scope_type), account.id, fileId, versionId);
  const { data: signed, error: signError } = await db()
    .storage.from(ASSET_BUCKET)
    .createSignedUploadUrl(path, { upsert: false });
  if (signError || !signed) {
    await db().rpc("storage_release_bytes", { p_account_id: account.id, p_bytes: input.size });
    throw new StorageError("storage_error", 500);
  }
  const visibility = input.actor.kind === "customer" ? "customer_visible" : (input.visibility ?? "internal");
  const { data: session, error } = await db()
    .from("storage_upload_sessions")
    .insert({
      storage_account_id: account.id,
      requested_by: actorKey,
      idempotency_key: input.idempotencyKey,
      expected_size_bytes: input.size,
      reserved_bytes: input.size,
      expected_mime_type: mime,
      object_path: path,
      bucket_name: ASSET_BUCKET,
      folder_id: input.folderId,
      replace_file_id: input.replaceFileId ?? null,
      entity_type: input.entityType ?? null,
      entity_id: entityId,
      visibility,
      original_filename: displayNameOf(input.filename),
      expires_at: new Date(Date.now() + UPLOAD_URL_SECONDS * 1000).toISOString(),
    })
    .select("id")
    .single();
  if (error || !session) {
    await db().rpc("storage_release_bytes", { p_account_id: account.id, p_bytes: input.size });
    throw new StorageError("storage_error", 500);
  }
  return {
    sessionId: session.id as string,
    alreadyDone: false as const,
    bucket: ASSET_BUCKET,
    path,
    signedUrl: signed.signedUrl,
    token: signed.token,
  };
}

async function readHead(bucket: string, path: string): Promise<Uint8Array> {
  const root = getSupabaseUrl();
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (!root || !key) throw new StorageError("storage_error", 500);
  const encoded = path.split("/").map(encodeURIComponent).join("/");
  const response = await fetch(`${root}/storage/v1/object/${bucket}/${encoded}`, {
    headers: { Authorization: `Bearer ${key}`, apikey: key, Range: "bytes=0-8191" },
  });
  if (!response.ok && response.status !== 206) throw new StorageError("missing_object", 409);
  return new Uint8Array(await response.arrayBuffer());
}

async function objectSize(bucket: string, path: string): Promise<number> {
  const { data, error } = await db().storage.from(bucket).info(path);
  if (error || !data) throw new StorageError("missing_object", 409);
  const size = Number((data as { size?: number }).size ?? 0);
  if (!Number.isFinite(size) || size < 0) throw new StorageError("missing_object", 409);
  return size;
}

export async function finalizeUpload(actor: StorageActor, sessionId: string) {
  const supabase = db();
  const { data: session } = await supabase.from("storage_upload_sessions").select("*").eq("id", sessionId).maybeSingle();
  if (!session) throw new StorageError("not_found", 404);
  const actorKey = actor.portalUserId ?? actor.profileId;
  if (session.requested_by !== actorKey && actor.kind !== "master") throw new StorageError("forbidden", 403);
  if (session.status === "completed" && session.file_id) return { fileId: session.file_id as string, duplicate: true };
  if (session.status !== "pending") throw new StorageError("session_closed", 409);
  if (new Date(session.expires_at).getTime() < Date.now()) {
    await cancelSession(actor, sessionId);
    throw new StorageError("session_expired", 409);
  }
  const account = await loadAccount(session.storage_account_id);
  await assertAccount(actor, account);
  const actual = await objectSize(session.bucket_name, session.object_path);
  const head = await readHead(session.bucket_name, session.object_path);
  const svg = session.expected_mime_type === "image/svg+xml" ? new TextDecoder().decode(head) : undefined;
  const magic = checkMagic(session.expected_mime_type, head, svg);
  if (!magic.ok || actual !== Number(session.expected_size_bytes)) {
    await supabase.storage.from(session.bucket_name).remove([session.object_path]);
    await supabase.rpc("storage_release_bytes", {
      p_account_id: account.id,
      p_bytes: session.reserved_bytes,
    });
    await supabase.from("storage_upload_sessions").update({ status: "failed", completed_at: new Date().toISOString() }).eq("id", sessionId);
    await logAction({
      actor: actorKey,
      accountId: account.id,
      action: "upload_rejected",
      metadata: { reason: magic.ok ? "size_mismatch" : magic.reason },
    });
    throw new StorageError(magic.ok ? "size_mismatch" : "unsupported_type", 422);
  }
  const { error: commitError } = await supabase.rpc("storage_commit_bytes", {
    p_account_id: account.id,
    p_reserved: session.reserved_bytes,
    p_actual: actual,
  });
  if (commitError) {
    await supabase.storage.from(session.bucket_name).remove([session.object_path]);
    await supabase.rpc("storage_release_bytes", { p_account_id: account.id, p_bytes: session.reserved_bytes });
    mapRpc(commitError);
  }
  const parts = String(session.object_path).split("/");
  const versionId = parts[parts.length - 1];
  const fileId = session.replace_file_id || parts[parts.length - 2];
  const category = categoryForMime(session.expected_mime_type) as FileCategory;
  if (session.replace_file_id) {
    const { data: existing } = await supabase.from("storage_files").select("id, storage_account_id").eq("id", fileId).maybeSingle();
    if (!existing || existing.storage_account_id !== account.id) throw new StorageError("not_found", 404);
    const { count } = await supabase
      .from("storage_file_versions")
      .select("id", { count: "exact", head: true })
      .eq("file_id", fileId);
    const versionNumber = (count ?? 0) + 1;
    const { data: version, error } = await supabase
      .from("storage_file_versions")
      .insert({
        id: versionId,
        file_id: fileId,
        version_number: versionNumber,
        bucket_name: session.bucket_name,
        object_path: session.object_path,
        mime_type: session.expected_mime_type,
        extension: extensionOf(session.original_filename),
        size_bytes: actual,
        uploaded_by: actorKey,
        validation_status: "accepted",
      })
      .select("id")
      .single();
    if (error || !version) {
      await supabase.storage.from(session.bucket_name).remove([session.object_path]);
      await supabase.rpc("storage_release_used_bytes", { p_account_id: account.id, p_bytes: actual });
      throw new StorageError("storage_error", 500);
    }
    await supabase.from("storage_files").update({ current_version_id: version.id, status: "ready" }).eq("id", fileId);
    await enqueuePreview(fileId, version.id);
    await trimVersions(fileId);
  } else {
    const { error: fileError } = await supabase.from("storage_files").insert({
      id: fileId,
      storage_account_id: account.id,
      folder_id: session.folder_id ?? (await folderIdForCategory(account.id, category)),
      uploaded_by: actorKey,
      original_filename: session.original_filename,
      display_name: session.original_filename,
      category,
      status: "pending",
    });
    if (fileError) {
      await discardCommittedUpload(supabase, account.id, session.bucket_name, session.object_path, actual, fileId);
      throw new StorageError("storage_error", 500);
    }
    const { data: version, error } = await supabase
      .from("storage_file_versions")
      .insert({
        id: versionId,
        file_id: fileId,
        version_number: 1,
        bucket_name: session.bucket_name,
        object_path: session.object_path,
        mime_type: session.expected_mime_type,
        extension: extensionOf(session.original_filename),
        size_bytes: actual,
        uploaded_by: actorKey,
        validation_status: "accepted",
      })
      .select("id")
      .single();
    if (error || !version) {
      await discardCommittedUpload(supabase, account.id, session.bucket_name, session.object_path, actual, fileId);
      throw new StorageError("storage_error", 500);
    }
    await supabase.from("storage_files").update({ current_version_id: version.id, status: "ready" }).eq("id", fileId);
    await enqueuePreview(fileId, version.id);
  }
  if (session.entity_type && session.entity_id) {
    await createLink(actor, {
      fileId,
      entityType: session.entity_type,
      entityId: session.entity_id,
      visibility: session.visibility,
    });
  }
  await supabase
    .from("storage_upload_sessions")
    .update({ status: "completed", file_id: fileId, completed_at: new Date().toISOString() })
    .eq("id", sessionId);
  await logAction({ actor: actorKey, accountId: account.id, fileId, action: "upload", metadata: { bytes: actual } });
  await notifyQuota(account.id);
  return { fileId, duplicate: false };
}

async function discardCommittedUpload(
  supabase: ReturnType<typeof db>,
  accountId: string,
  bucket: string,
  path: string,
  actual: number,
  fileId: string,
) {
  await supabase.from("storage_files").delete().eq("id", fileId);
  await supabase.storage.from(bucket).remove([path]);
  await supabase.rpc("storage_release_used_bytes", { p_account_id: accountId, p_bytes: actual });
}

async function enqueuePreview(fileId: string, versionId: string) {
  await db().from("storage_jobs").insert({ kind: "preview", file_id: fileId, file_version_id: versionId });
}

async function trimVersions(fileId: string) {
  const { data } = await db()
    .from("storage_file_versions")
    .select("id, version_number")
    .eq("file_id", fileId)
    .order("version_number", { ascending: false });
  const extra = (data ?? []).slice(VERSION_KEEP);
  if (!extra.length) return;
  await db().from("storage_jobs").insert(
    extra.map((row) => ({ kind: "purge", file_id: fileId, file_version_id: row.id }))
  );
}

export async function cancelSession(actor: StorageActor, sessionId: string) {
  const supabase = db();
  const { data: session } = await supabase.from("storage_upload_sessions").select("*").eq("id", sessionId).maybeSingle();
  if (!session) throw new StorageError("not_found", 404);
  const actorKey = actor.portalUserId ?? actor.profileId;
  if (session.requested_by !== actorKey && actor.kind !== "master") throw new StorageError("forbidden", 403);
  if (session.status === "completed") return { ok: true };
  if (session.status === "pending" || session.status === "expired") {
    await supabase.storage.from(session.bucket_name).remove([session.object_path]);
    await supabase.rpc("storage_release_bytes", {
      p_account_id: session.storage_account_id,
      p_bytes: session.reserved_bytes,
    });
    await supabase
      .from("storage_upload_sessions")
      .update({ status: "cancelled", completed_at: new Date().toISOString() })
      .eq("id", sessionId);
  }
  return { ok: true };
}

async function notifyQuota(accountId: string) {
  const account = await loadAccount(accountId);
  if (account.quota_bytes === null || account.quota_bytes <= 0) return;
  const ratio = account.used_bytes / account.quota_bytes;
  const threshold = ratio >= 1 ? 100 : ratio >= 0.9 ? 90 : ratio >= 0.75 ? 75 : 0;
  if (!threshold) return;
  const key = `storage-quota-${threshold}:${account.id}`;
  const { error } = await db().from("notification_sends").insert({ kind: `storage-quota-${threshold}`, entity_key: account.id });
  if (error) return;
  const { sendPlainEmail } = await import("@/lib/invoice-email-server");
  const { data: settings } = await db().from("master_account").select("email").eq("id", "master").maybeSingle();
  const email = settings?.email?.trim();
  if (!email) return;
  await sendPlainEmail({
    to: email,
    subject: `Storage is at ${threshold}% for ${account.display_name || account.account_role}`,
    text: `${account.display_name || "A storage account"} is using ${threshold}% or more of its allowance.`,
  }).catch(() => undefined);
  void key;
}

export async function publicAccount(row: AccountRow) {
  const quota = row.quota_bytes;
  return {
    id: row.id,
    scopeType: row.scope_type,
    role: row.account_role,
    name: row.display_name,
    quotaBytes: quota,
    usedBytes: Number(row.used_bytes),
    reservedBytes: Number(row.reserved_bytes),
    maxFileBytes: Number(row.max_file_size_bytes),
    suspended: row.is_suspended,
    unlimited: quota === null,
    percent: quota === null || quota <= 0 ? null : Math.round((Number(row.used_bytes) / quota) * 100),
  };
}

export async function usageFor(actor: StorageActor) {
  const account = await myAccount(actor);
  const { count, error } = await db()
    .from("storage_files")
    .select("id", { count: "exact", head: true })
    .eq("storage_account_id", account.id)
    .eq("status", "ready");
  raiseStorage(error);
  return { account: await publicAccount(account), fileCount: count ?? 0 };
}

function linkColumn(entityType: string): string | null {
  if (entityType === "lead") return "opportunity_id";
  if (entityType === "customer") return "client_id";
  if (entityType === "project") return "project_id";
  if (entityType === "invoice") return "invoice_id";
  if (entityType === "user") return "portal_user_id";
  return null;
}

export async function listFiles(actor: StorageActor, query: URLSearchParams) {
  const supabase = db();
  const limit = Math.min(100, Math.max(1, Number(query.get("limit") ?? 40)));
  const offset = Math.max(0, Number(query.get("offset") ?? 0));
  const folderId = query.get("folderId");
  const status = query.get("status");
  const category = query.get("category");
  const q = query.get("q")?.trim();
  const accountId = query.get("accountId");
  const entityType = query.get("entityType");
  const entityId = query.get("entityId");
  let ids: string[] | null = null;
  if (entityType && entityId) {
    const column = linkColumn(entityType);
    if (!column) throw new StorageError("unsupported_entity", 400);
    let target = entityId;
    if (entityType === "customer" && !isUuid(entityId)) {
      const resolved = await resolveEntityAccount(actor, "customer", entityId);
      target = resolved.entityId;
    } else if (entityType === "lead") {
      await resolveEntityAccount(actor, "lead", entityId);
    }
    const { data: links, error: linkError } = await supabase.from("storage_file_links").select("file_id, visibility").eq(column, target);
    raiseStorage(linkError);
    ids = [];
    for (const link of links ?? []) {
      if (actor.kind === "customer" && link.visibility !== "customer_visible") continue;
      ids.push(link.file_id);
    }
  }
  let request = supabase.from("storage_files").select("*", { count: "exact" });
  if (ids) request = request.in("id", ids.length ? ids : ["00000000-0000-0000-0000-000000000000"]);
  if (accountId) {
    const account = await loadAccount(accountId);
    await assertAccount(actor, account);
    request = request.eq("storage_account_id", accountId);
  } else if (!ids) {
    if (actor.kind === "master") {
      // platform-wide listing
    } else if (actor.kind === "customer") {
      const account = await myAccount(actor);
      request = request.eq("storage_account_id", account.id);
    } else if (actor.staffRole === "admin" || actor.staffRole === "tech") {
      const { data: accounts } = await supabase.from("storage_accounts").select("id").neq("scope_type", "platform");
      const own = await myAccount(actor);
      const allowed = [...(accounts ?? []).map((row) => row.id as string), own.id];
      request = request.in("storage_account_id", allowed);
    } else {
      const own = await myAccount(actor);
      const assigned = await assignmentFor(actor);
      const { data: leads } = assigned.opportunityIds.length
        ? await supabase.from("storage_accounts").select("id").in("owner_opportunity_id", assigned.opportunityIds)
        : { data: [] };
      const { data: customers } = assigned.clientIds.length
        ? await supabase.from("storage_accounts").select("id").in("client_id", assigned.clientIds)
        : { data: [] };
      const allowed = [own.id, ...(leads ?? []).map((row) => row.id as string), ...(customers ?? []).map((row) => row.id as string)];
      request = request.in("storage_account_id", allowed);
    }
  }
  if (query.get("view") === "trash") request = request.eq("status", "trashed");
  else if (query.get("view") === "favorites") request = request.eq("is_favorite", true).eq("status", "ready");
  else if (status) request = request.eq("status", status);
  else request = request.eq("status", "ready");
  await shelveUnfiled(accountId ? [accountId] : actor.kind === "master" ? null : [(await myAccount(actor)).id]);
  if (folderId) request = request.eq("folder_id", folderId);
  if (category) request = request.eq("category", category);
  if (q) request = request.ilike("display_name", `%${q.replace(/[%_]/g, "")}%`);
  const sort = query.get("sort") === "name" ? "display_name" : "created_at";
  const { data, count, error } = await request.order(sort, { ascending: sort === "display_name" }).range(offset, offset + limit - 1);
  raiseStorage(error);
  const files = await hydrateFiles(data ?? []);
  return { files, total: count ?? files.length };
}

const FOLDER_BY_CATEGORY: Record<FileCategory, string> = {
  image: "Images",
  document: "Documents",
  spreadsheet: "Documents",
  branding: "Files",
  other: "Files",
};

async function folderIdForCategory(accountId: string, category: FileCategory) {
  const { data } = await db()
    .from("storage_folders")
    .select("id")
    .eq("storage_account_id", accountId)
    .eq("name", FOLDER_BY_CATEGORY[category])
    .is("parent_folder_id", null)
    .is("deleted_at", null)
    .maybeSingle();
  return (data?.id as string | undefined) ?? null;
}

async function shelveUnfiled(accountIds: string[] | null) {
  let request = db()
    .from("storage_files")
    .select("id, storage_account_id, category")
    .is("folder_id", null)
    .in("status", ["ready", "trashed"])
    .limit(200);
  if (accountIds) {
    if (!accountIds.length) return;
    request = request.in("storage_account_id", accountIds);
  }
  const { data, error } = await request;
  raiseStorage(error);
  const loose = data ?? [];
  if (!loose.length) return;
  const ids = [...new Set(loose.map((row) => row.storage_account_id as string))];
  const { data: folders, error: folderError } = await db()
    .from("storage_folders")
    .select("id, storage_account_id, name")
    .in("storage_account_id", ids)
    .is("parent_folder_id", null)
    .is("deleted_at", null);
  raiseStorage(folderError);
  await Promise.all(
    loose.map((file) => {
      const name = FOLDER_BY_CATEGORY[(file.category as FileCategory) ?? "other"] ?? "Files";
      const folder = (folders ?? []).find((item) => item.storage_account_id === file.storage_account_id && item.name === name);
      if (!folder) return Promise.resolve();
      return db().from("storage_files").update({ folder_id: folder.id }).eq("id", file.id);
    }),
  );
}

const CARD_PREVIEW_MIME = new Set(["image/jpeg", "image/png", "image/webp", "image/gif"]);

async function hydrateFiles(rows: Array<Record<string, unknown>>) {
  if (!rows.length) return [];
  const versionIds = rows.map((row) => row.current_version_id).filter((id): id is string => typeof id === "string");
  const accountIds = [...new Set(rows.map((row) => String(row.storage_account_id)))];
  const supabase = db();
  const [{ data: versions }, { data: previews }, { data: accounts }, { data: links }] = await Promise.all([
    versionIds.length
      ? supabase.from("storage_file_versions").select("id, mime_type, size_bytes, extension, version_number, bucket_name, object_path").in("id", versionIds)
      : Promise.resolve({ data: [] }),
    versionIds.length
      ? supabase.from("storage_file_previews").select("file_version_id, status, preview_type, bucket_name, object_path").in("file_version_id", versionIds).eq("status", "ready")
      : Promise.resolve({ data: [] }),
    supabase.from("storage_accounts").select("id, display_name, account_role, scope_type").in("id", accountIds),
    supabase.from("storage_file_links").select("file_id, entity_type, visibility").in("file_id", rows.map((row) => row.id as string)),
  ]);
  const files = rows.map((row) => {
    const version = (versions ?? []).find((item) => item.id === row.current_version_id);
    const account = (accounts ?? []).find((item) => item.id === row.storage_account_id);
    const fileLinks = (links ?? []).filter((item) => item.file_id === row.id);
    const thumb = (previews ?? []).find((item) => item.file_version_id === row.current_version_id && item.preview_type === "thumbnail");
    const previewSource = thumb ?? (version && CARD_PREVIEW_MIME.has(version.mime_type) ? version : null);
    return {
      id: row.id,
      name: row.display_name,
      originalFilename: row.original_filename,
      description: row.description,
      category: row.category,
      status: row.status,
      favorite: row.is_favorite,
      folderId: row.folder_id,
      accountId: row.storage_account_id,
      accountName: account?.display_name ?? "",
      accountRole: account?.account_role ?? "",
      uploadedBy: row.uploaded_by,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      purgeAfter: row.purge_after,
      mime: version?.mime_type ?? "",
      sizeBytes: Number(version?.size_bytes ?? 0),
      extension: version?.extension ?? "",
      version: version?.version_number ?? 1,
      hasThumbnail: Boolean(thumb),
      links: fileLinks.length,
      visibility: fileLinks[0]?.visibility ?? "internal",
      previewBucket: previewSource?.bucket_name as string | undefined,
      previewPath: previewSource?.object_path as string | undefined,
    };
  });
  return Promise.all(
    files.map(async (file) => {
      const { previewBucket, previewPath, ...rest } = file;
      if (!previewBucket || !previewPath) return { ...rest, previewUrl: null as string | null };
      const signed = await supabase.storage.from(previewBucket).createSignedUrl(previewPath, SIGNED_URL_SECONDS);
      return { ...rest, previewUrl: signed.data?.signedUrl ?? null };
    }),
  );
}

async function loadReadableFile(actor: StorageActor, fileId: string) {
  const { data } = await db().from("storage_files").select("*").eq("id", fileId).maybeSingle();
  if (!data) throw new StorageError("not_found", 404);
  const account = await loadAccount(data.storage_account_id);
  const { data: links } = await db().from("storage_file_links").select("visibility").eq("file_id", fileId);
  const visibilities = (links ?? []).map((link) => link.visibility as string);
  const assignment = await assignmentFor(actor);
  if (actor.kind === "customer") {
    const ownsAccount = canManageAccount(actor, accountScope(account), assignment);
    const shared = visibilities.includes("customer_visible");
    const internalOnly = visibilities.includes("internal") && !shared;
    const ownUpload = data.uploaded_by === actor.portalUserId;
    if (internalOnly && !ownUpload) throw new StorageError("forbidden", 403);
    if (!ownsAccount && !shared) throw new StorageError("forbidden", 403);
  } else if (!canManageAccount(actor, accountScope(account), assignment)) {
    throw new StorageError("forbidden", 403);
  }
  return { file: data, account };
}

export async function signedDownload(actor: StorageActor, fileId: string, preview = false) {
  const { file } = await loadReadableFile(actor, fileId);
  if (!file.current_version_id) throw new StorageError("not_found", 404);
  if (file.status === "trashed" || file.status === "deleted" || file.status === "quarantined") {
    throw new StorageError("forbidden", 403);
  }
  const { data: version } = await db().from("storage_file_versions").select("*").eq("id", file.current_version_id).maybeSingle();
  if (!version) throw new StorageError("not_found", 404);
  let bucket = version.bucket_name as string;
  let path = version.object_path as string;
  if (preview) {
    const { data: thumb } = await db()
      .from("storage_file_previews")
      .select("*")
      .eq("file_version_id", version.id)
      .eq("preview_type", "thumbnail")
      .eq("status", "ready")
      .maybeSingle();
    if (!thumb) {
      return { url: null as string | null, mime: version.mime_type as string, name: file.display_name as string };
    }
    bucket = thumb.bucket_name;
    path = thumb.object_path;
  }
  if (!preview && version.mime_type === "image/svg+xml") {
    return signedDownload(actor, fileId, true);
  }
  const { data, error } = await db().storage.from(bucket).createSignedUrl(path, SIGNED_URL_SECONDS);
  raiseStorage(error);
  if (!data) throw new StorageError("storage_error", 500);
  if (!preview) {
    await logAction({
      actor: actor.portalUserId ?? actor.profileId,
      accountId: file.storage_account_id,
      fileId,
      action: "download",
    });
  }
  return { url: data.signedUrl, mime: version.mime_type as string, name: file.display_name as string };
}

export async function updateFile(actor: StorageActor, fileId: string, patch: {
  displayName?: string;
  description?: string | null;
  favorite?: boolean;
  folderId?: string | null;
}) {
  const { file, account } = await loadReadableFile(actor, fileId);
  await assertAccount(actor, account);
  const next: Record<string, unknown> = {};
  if (typeof patch.displayName === "string") next.display_name = displayNameOf(patch.displayName);
  if (patch.description !== undefined) next.description = patch.description;
  if (typeof patch.favorite === "boolean") next.is_favorite = patch.favorite;
  if (patch.folderId !== undefined) next.folder_id = patch.folderId;
  const { error } = await db().from("storage_files").update(next).eq("id", fileId);
  if (error) throw new StorageError("storage_error", 500);
  await logAction({
    actor: actor.portalUserId ?? actor.profileId,
    accountId: account.id,
    fileId,
    action: "update",
    previous: { name: file.display_name },
    next,
  });
  return { ok: true };
}

export async function trashFile(actor: StorageActor, fileId: string) {
  const { account } = await loadReadableFile(actor, fileId);
  await assertAccount(actor, account);
  const { count } = await db().from("storage_file_links").select("id", { count: "exact", head: true }).eq("file_id", fileId);
  const purgeAfter = new Date(Date.now() + TRASH_DAYS * 24 * 60 * 60 * 1000).toISOString();
  await db().from("storage_files").update({ status: "trashed", deleted_at: new Date().toISOString(), purge_after: purgeAfter }).eq("id", fileId);
  await logAction({ actor: actor.portalUserId ?? actor.profileId, accountId: account.id, fileId, action: "trash" });
  return { ok: true, links: count ?? 0 };
}

export async function restoreFile(actor: StorageActor, fileId: string) {
  const { account } = await loadReadableFile(actor, fileId);
  await assertAccount(actor, account);
  await db().from("storage_files").update({ status: "ready", deleted_at: null, purge_after: null }).eq("id", fileId);
  await logAction({ actor: actor.portalUserId ?? actor.profileId, accountId: account.id, fileId, action: "restore" });
  return { ok: true };
}

export async function purgeFile(actor: StorageActor, fileId: string) {
  if (actor.kind !== "master" && actor.staffRole !== "admin") throw new StorageError("forbidden", 403);
  const { account } = await loadReadableFile(actor, fileId);
  await assertAccount(actor, account);
  await db().from("storage_files").update({ status: "purging" }).eq("id", fileId);
  await db().from("storage_jobs").insert({ kind: "purge", file_id: fileId });
  await logAction({ actor: actor.profileId, accountId: account.id, fileId, action: "purge_requested" });
  return { ok: true };
}

export async function createLink(actor: StorageActor, input: {
  fileId: string;
  entityType: string;
  entityId: string;
  visibility: string;
}) {
  const { account } = await loadReadableFile(actor, input.fileId);
  await assertAccount(actor, account);
  const column = linkColumn(input.entityType);
  if (!column || !isUuid(input.entityId)) throw new StorageError("unsupported_entity", 400);
  const visibility = LINK_OK.has(input.visibility) ? input.visibility : "internal";
  if (actor.kind === "customer") throw new StorageError("forbidden", 403);
  const row: Record<string, string> = {
    file_id: input.fileId,
    entity_type: input.entityType,
    visibility,
    linked_by: actor.profileId,
    [column]: input.entityId,
  };
  const { error } = await db().from("storage_file_links").insert(row);
  if (error && !String(error.message).includes("duplicate")) throw new StorageError("storage_error", 500);
  await logAction({ actor: actor.profileId, accountId: account.id, fileId: input.fileId, action: "link", metadata: { entityType: input.entityType } });
  return { ok: true };
}

const LINK_OK = new Set(["internal", "customer_visible", "restricted"]);

export async function removeLink(actor: StorageActor, linkId: string) {
  if (actor.kind === "customer") throw new StorageError("forbidden", 403);
  const { data } = await db().from("storage_file_links").select("*").eq("id", linkId).maybeSingle();
  if (!data) throw new StorageError("not_found", 404);
  await loadReadableFile(actor, data.file_id);
  await db().from("storage_file_links").delete().eq("id", linkId);
  await logAction({ actor: actor.profileId, fileId: data.file_id, action: "unlink" });
  return { ok: true };
}

export async function getFile(actor: StorageActor, fileId: string) {
  await loadReadableFile(actor, fileId);
  const { data } = await db().from("storage_files").select("*").eq("id", fileId).maybeSingle();
  const [file] = await hydrateFiles(data ? [data] : []);
  if (!file) throw new StorageError("not_found", 404);
  return { file };
}

export async function listFolders(actor: StorageActor, accountId: string) {
  const account = accountId ? await loadAccount(accountId) : await myAccount(actor);
  await assertAccount(actor, account);
  const { data } = await db()
    .from("storage_folders")
    .select("id, name, parent_folder_id")
    .eq("storage_account_id", account.id)
    .is("deleted_at", null)
    .order("name");
  return { accountId: account.id, folders: data ?? [] };
}

export async function createFolder(actor: StorageActor, input: { accountId?: string; parentId?: string | null; name: string }) {
  const account = input.accountId ? await loadAccount(input.accountId) : await myAccount(actor);
  await assertAccount(actor, account);
  const name = input.name.trim().slice(0, 80);
  if (!name) throw new StorageError("invalid_name", 400);
  const { data, error } = await db()
    .from("storage_folders")
    .insert({
      storage_account_id: account.id,
      parent_folder_id: input.parentId ?? null,
      name,
      created_by: actor.profileId,
    })
    .select("id, name, parent_folder_id")
    .single();
  if (error) mapRpc(error);
  return data;
}

export async function updateFolder(actor: StorageActor, folderId: string, patch: { name?: string; parentId?: string | null }) {
  const { data: folder } = await db().from("storage_folders").select("*").eq("id", folderId).maybeSingle();
  if (!folder) throw new StorageError("not_found", 404);
  const account = await loadAccount(folder.storage_account_id);
  await assertAccount(actor, account);
  const next: Record<string, unknown> = {};
  if (typeof patch.name === "string") next.name = patch.name.trim().slice(0, 80);
  if (patch.parentId !== undefined) next.parent_folder_id = patch.parentId;
  const { error } = await db().from("storage_folders").update(next).eq("id", folderId);
  if (error) mapRpc(error);
  return { ok: true };
}

export async function deleteFolder(actor: StorageActor, folderId: string) {
  const { data: folder } = await db().from("storage_folders").select("*").eq("id", folderId).maybeSingle();
  if (!folder) throw new StorageError("not_found", 404);
  const account = await loadAccount(folder.storage_account_id);
  await assertAccount(actor, account);
  await db().from("storage_files").update({ folder_id: folder.parent_folder_id }).eq("folder_id", folderId);
  await db().from("storage_folders").update({ deleted_at: new Date().toISOString() }).eq("id", folderId);
  return { ok: true };
}

export function assertQuotaEditor(actor: StorageActor) {
  if (!canEditQuota(actor)) throw new StorageError("forbidden", 403);
}

export async function adminOverview(actor: StorageActor) {
  assertQuotaEditor(actor);
  const supabase = db();
  const [accountsResult, categoriesResult, settingsResult, metricsResult, failedResult, pendingResult] =
    await Promise.all([
      supabase.from("storage_accounts").select("*"),
      supabase.rpc("storage_usage_by_category"),
      supabase.from("storage_settings").select("*").eq("id", "default").maybeSingle(),
      supabase.from("storage_daily_metrics").select("*").is("storage_account_id", null).order("snapshot_date", { ascending: true }).limit(400),
      supabase.from("storage_upload_sessions").select("id", { count: "exact", head: true }).eq("status", "failed"),
      supabase.from("storage_upload_sessions").select("id", { count: "exact", head: true }).eq("status", "pending"),
    ]);
  for (const result of [accountsResult, categoriesResult, settingsResult, metricsResult, failedResult, pendingResult]) {
    raiseStorage(result.error);
  }
  const accounts = accountsResult.data;
  const categories = categoriesResult.data;
  const settings = settingsResult.data;
  const metrics = metricsResult.data;
  const failed = failedResult.count;
  const pending = pendingResult.count;
  const rows = (accounts ?? []) as AccountRow[];
  const used = rows.reduce((sum, row) => sum + Number(row.used_bytes), 0);
  const reserved = rows.reduce((sum, row) => sum + Number(row.reserved_bytes), 0);
  const allocated = rows.reduce((sum, row) => sum + (row.quota_bytes ?? 0), 0);
  const allowance = settings?.allowance_bytes === null || settings?.allowance_bytes === undefined ? null : Number(settings.allowance_bytes);
  const { count: fileCount, error: fileError } = await supabase.from("storage_files").select("id", { count: "exact", head: true }).in("status", ["ready", "trashed"]);
  raiseStorage(fileError);
  const { data: trash, error: trashError } = await supabase.from("storage_files").select("id, current_version_id").eq("status", "trashed");
  raiseStorage(trashError);
  const byRole = ["lead", "customer", "agent", "admin", "master"].map((role) => ({
    role,
    bytes: rows.filter((row) => row.account_role === role).reduce((sum, row) => sum + Number(row.used_bytes), 0),
  }));
  const top = [...rows]
    .sort((a, b) => Number(b.used_bytes) - Number(a.used_bytes))
    .slice(0, 8)
    .map((row) => ({
      id: row.id,
      name: row.display_name || row.account_role,
      role: row.account_role,
      usedBytes: Number(row.used_bytes),
      quotaBytes: row.quota_bytes,
      percent: row.quota_bytes ? Math.round((Number(row.used_bytes) / Number(row.quota_bytes)) * 100) : null,
    }));
  const approaching = rows.filter((row) => row.quota_bytes && Number(row.used_bytes) / Number(row.quota_bytes) >= 0.75 && Number(row.used_bytes) < Number(row.quota_bytes)).length;
  const over = rows.filter((row) => row.quota_bytes && Number(row.used_bytes) > Number(row.quota_bytes)).length;
  return {
    usedBytes: used,
    reservedBytes: reserved,
    allocatedBytes: allocated,
    allowanceBytes: allowance,
    overageCentsPerGb: settings?.overage_cents_per_gb ?? null,
    fileCount: fileCount ?? 0,
    accountCount: rows.length,
    trashCount: trash?.length ?? 0,
    masterBytes: rows.filter((row) => row.scope_type === "platform").reduce((sum, row) => sum + Number(row.used_bytes), 0),
    categories: categories ?? [],
    byRole,
    top,
    approaching,
    over,
    failedUploads: failed,
    pendingUploads: pending,
    metrics: metrics ?? [],
    reconcile: {
      at: settings?.last_reconcile_at ?? null,
      status: settings?.last_reconcile_status ?? "idle",
      inspected: Number(settings?.last_reconcile_inspected ?? 0),
      discrepancies: Number(settings?.last_reconcile_discrepancies ?? 0),
      resolved: Number(settings?.last_reconcile_resolved ?? 0),
      error: settings?.last_reconcile_error ?? "",
    },
    estimate: allowance !== null && settings?.overage_cents_per_gb && used > allowance
      ? Math.round(((used - allowance) / 1_000_000_000) * Number(settings.overage_cents_per_gb))
      : 0,
  };
}

async function avatarUrlsForAccounts(rows: AccountRow[]) {
  const urls = new Map<string, string>();
  const clientIds = rows.map((row) => row.client_id).filter((id): id is string => Boolean(id));
  if (!clientIds.length) return urls;
  const { data, error } = await db()
    .from("portal_users")
    .select("client_id, avatar_url, avatar_content_type, avatar_updated_at")
    .in("client_id", clientIds);
  raiseStorage(error);
  for (const row of rows) {
    if (!row.client_id) continue;
    const matches = (data ?? []).filter((user) => user.client_id === row.client_id);
    const custom = matches.find((user) => typeof user.avatar_content_type === "string" && user.avatar_content_type);
    if (custom) {
      const version = typeof custom.avatar_updated_at === "string" ? encodeURIComponent(custom.avatar_updated_at) : "1";
      urls.set(row.id, `/api/admin/storage/accounts/${row.id}/avatar?v=${version}`);
      continue;
    }
    const remote = matches.find((user) => typeof user.avatar_url === "string" && user.avatar_url.startsWith("https://"));
    if (remote && typeof remote.avatar_url === "string") urls.set(row.id, remote.avatar_url);
  }
  return urls;
}

export async function listStorageAccounts(actor: StorageActor) {
  assertQuotaEditor(actor);
  const { data, error } = await db().from("storage_accounts").select("*").order("used_bytes", { ascending: false });
  raiseStorage(error);
  const rows = (data ?? []) as AccountRow[];
  const avatars = await avatarUrlsForAccounts(rows);
  return {
    accounts: await Promise.all(
      rows.map(async (row) => ({ ...(await publicAccount(row)), avatarUrl: avatars.get(row.id) ?? null })),
    ),
  };
}

export async function accountAvatar(actor: StorageActor, accountId: string) {
  const account = await loadAccount(accountId);
  await assertAccount(actor, account);
  if (!account.client_id) throw new StorageError("not_found", 404);
  const { data, error } = await db()
    .from("portal_users")
    .select("avatar_bytes, avatar_content_type")
    .eq("client_id", account.client_id)
    .not("avatar_content_type", "is", null)
    .limit(1);
  raiseStorage(error);
  return data?.[0] ?? null;
}

export async function updateQuota(actor: StorageActor, accountId: string, input: {
  quotaMb?: number | null;
  maxFileMb?: number;
  mimeTypes?: string[];
  warning?: number;
  suspended?: boolean;
  reason?: string;
}) {
  assertQuotaEditor(actor);
  const account = await loadAccount(accountId);
  if (account.scope_type === "platform") {
    const nextMax = input.maxFileMb ? Math.round(input.maxFileMb * 1_000_000) : account.max_file_size_bytes;
    await db().from("storage_accounts").update({
      quota_bytes: null,
      max_file_size_bytes: nextMax,
      allowed_mime_types: input.mimeTypes ?? account.allowed_mime_types,
      is_suspended: input.suspended ?? account.is_suspended,
    }).eq("id", accountId);
  } else {
    const quota = input.quotaMb === null || input.quotaMb === undefined ? account.quota_bytes : Math.round(input.quotaMb * 1_000_000);
    await db().from("storage_accounts").update({
      quota_bytes: quota,
      max_file_size_bytes: input.maxFileMb ? Math.round(input.maxFileMb * 1_000_000) : account.max_file_size_bytes,
      allowed_mime_types: input.mimeTypes ?? account.allowed_mime_types,
      warning_threshold: input.warning ?? account.warning_threshold,
      is_suspended: input.suspended ?? account.is_suspended,
    }).eq("id", accountId);
  }
  await db().from("storage_quota_events").insert({
    storage_account_id: accountId,
    actor_user_id: actor.profileId,
    previous_quota_bytes: account.quota_bytes,
    new_quota_bytes: account.scope_type === "platform" ? null : input.quotaMb === undefined ? account.quota_bytes : input.quotaMb === null ? null : Math.round(input.quotaMb * 1_000_000),
    previous_max_file_bytes: account.max_file_size_bytes,
    new_max_file_bytes: input.maxFileMb ? Math.round(input.maxFileMb * 1_000_000) : account.max_file_size_bytes,
    reason: input.reason ?? "",
  });
  await logAction({ actor: actor.profileId, accountId, action: "quota", previous: { quota: account.quota_bytes }, next: input });
  return { ok: true };
}

export async function storagePolicies(actor: StorageActor) {
  assertQuotaEditor(actor);
  const [rolesResult, settingsResult] = await Promise.all([
    db().from("storage_role_defaults").select("*").order("role"),
    db().from("storage_settings").select("*").eq("id", "default").maybeSingle(),
  ]);
  raiseStorage(rolesResult.error);
  raiseStorage(settingsResult.error);
  return { roles: rolesResult.data ?? [], settings: settingsResult.data };
}

export async function updatePolicies(actor: StorageActor, input: {
  allowanceGb?: number | null;
  overageCentsPerGb?: number | null;
  roles?: Array<{ role: string; quotaMb?: number | null; maxFileMb?: number; mimeTypes?: string[] }>;
}) {
  assertQuotaEditor(actor);
  if (input.allowanceGb !== undefined || input.overageCentsPerGb !== undefined) {
    await db().from("storage_settings").update({
      allowance_bytes: input.allowanceGb === null || input.allowanceGb === undefined ? null : Math.round(input.allowanceGb * 1_000_000_000),
      overage_cents_per_gb: input.overageCentsPerGb ?? null,
    }).eq("id", "default");
  }
  for (const role of input.roles ?? []) {
    if (role.role === "master") {
      await db().from("storage_role_defaults").update({
        quota_bytes: null,
        max_file_size_bytes: role.maxFileMb ? Math.round(role.maxFileMb * 1_000_000) : undefined,
        allowed_mime_types: role.mimeTypes,
        updated_by: actor.profileId,
      }).eq("role", "master");
      continue;
    }
    await db().from("storage_role_defaults").update({
      quota_bytes: role.quotaMb === null || role.quotaMb === undefined ? undefined : Math.round(role.quotaMb * 1_000_000),
      max_file_size_bytes: role.maxFileMb ? Math.round(role.maxFileMb * 1_000_000) : undefined,
      allowed_mime_types: role.mimeTypes,
      updated_by: actor.profileId,
    }).eq("role", role.role);
  }
  return storagePolicies(actor);
}

export async function listActivity(actor: StorageActor) {
  assertQuotaEditor(actor);
  const { data, error } = await db().from("storage_activity_logs").select("*").order("created_at", { ascending: false }).limit(100);
  raiseStorage(error);
  const logs = (data ?? []) as Array<{
    id: string;
    actor_user_id: string | null;
    storage_account_id: string | null;
    file_id: string | null;
    action: string;
    created_at: string;
  }>;
  const fileIds = [...new Set(logs.map((row) => row.file_id).filter((id): id is string => Boolean(id)))];
  const actorIds = [...new Set(logs.map((row) => row.actor_user_id).filter((id): id is string => Boolean(id)))];
  const portalIds = actorIds.filter((id) => isUuid(id));
  const [filesResult, profilesResult, portalResult] = await Promise.all([
    fileIds.length
      ? db().from("storage_files").select("id, display_name, status, category, storage_account_id, current_version_id").in("id", fileIds)
      : Promise.resolve({ data: [], error: null }),
    actorIds.length
      ? db().from("admin_profiles").select("id, display_name, email").in("id", actorIds)
      : Promise.resolve({ data: [], error: null }),
    portalIds.length
      ? db().from("portal_users").select("id, email, client_id").in("id", portalIds)
      : Promise.resolve({ data: [], error: null }),
  ]);
  raiseStorage(filesResult.error);
  raiseStorage(profilesResult.error);
  raiseStorage(portalResult.error);
  const files = filesResult.data ?? [];
  const versionIds = [...new Set(files.map((file) => file.current_version_id).filter((id): id is string => Boolean(id)))];
  const accountIds = [
    ...new Set([
      ...logs.map((row) => row.storage_account_id),
      ...files.map((file) => file.storage_account_id),
    ].filter((id): id is string => Boolean(id))),
  ];
  const clientIds = [...new Set((portalResult.data ?? []).map((user) => user.client_id).filter((id): id is string => Boolean(id)))];
  const [accountsResult, versionsResult, clientsResult, masterResult, ownersResult] = await Promise.all([
    accountIds.length
      ? db().from("storage_accounts").select("id, display_name, account_role").in("id", accountIds)
      : Promise.resolve({ data: [], error: null }),
    versionIds.length
      ? db().from("storage_file_versions").select("id, size_bytes").in("id", versionIds)
      : Promise.resolve({ data: [], error: null }),
    clientIds.length
      ? db().from("clients").select("id, display_name, company_name").in("id", clientIds)
      : Promise.resolve({ data: [], error: null }),
    db().from("master_account").select("id, display_name").eq("id", "master").maybeSingle(),
    actorIds.length
      ? db().from("storage_accounts").select("owner_profile_id, display_name, account_role").in("owner_profile_id", actorIds)
      : Promise.resolve({ data: [], error: null }),
  ]);
  raiseStorage(accountsResult.error);
  raiseStorage(versionsResult.error);
  raiseStorage(clientsResult.error);
  raiseStorage(masterResult.error);
  raiseStorage(ownersResult.error);
  const fileById = new Map(files.map((file) => [file.id, file]));
  const accountById = new Map((accountsResult.data ?? []).map((account) => [account.id, account]));
  const sizeByVersion = new Map((versionsResult.data ?? []).map((version) => [version.id, Number(version.size_bytes)]));
  const profileById = new Map((profilesResult.data ?? []).map((profile) => [profile.id, profile]));
  const clientById = new Map((clientsResult.data ?? []).map((client) => [client.id, client]));
  const portalById = new Map((portalResult.data ?? []).map((user) => [user.id, user]));
  const actorNames = new Map<string, string>();
  const actorRoles = new Map<string, string>();
  for (const profile of profilesResult.data ?? []) {
    if (profile.display_name) actorNames.set(profile.id, profile.display_name);
  }
  if (masterResult.data?.display_name) {
    actorNames.set(masterResult.data.id, masterResult.data.display_name);
    actorRoles.set(masterResult.data.id, "master");
  }
  for (const owner of ownersResult.data ?? []) {
    if (!owner.owner_profile_id) continue;
    if (owner.display_name && !actorNames.has(owner.owner_profile_id)) actorNames.set(owner.owner_profile_id, owner.display_name);
    if (owner.account_role && !actorRoles.has(owner.owner_profile_id)) actorRoles.set(owner.owner_profile_id, owner.account_role);
  }
  const missingActors = actorIds.filter((id) => !actorNames.has(id) && !portalById.has(id));
  if (missingActors.length) {
    const stored = await listAdminProfiles();
    for (const profile of stored) {
      if (missingActors.includes(profile.id) && profile.displayName) actorNames.set(profile.id, profile.displayName);
    }
  }
  return {
    events: logs.map((row) => {
      const file = row.file_id ? fileById.get(row.file_id) : undefined;
      const accountId = file?.storage_account_id ?? row.storage_account_id;
      const account = accountId ? accountById.get(accountId) : undefined;
      const profile = row.actor_user_id ? profileById.get(row.actor_user_id) : undefined;
      const portal = row.actor_user_id ? portalById.get(row.actor_user_id) : undefined;
      const client = portal?.client_id ? clientById.get(portal.client_id) : undefined;
      const actorName = (row.actor_user_id ? actorNames.get(row.actor_user_id) : null)
        || client?.company_name
        || client?.display_name
        || portal?.email
        || profile?.email
        || null;
      const actorRole = (row.actor_user_id ? actorRoles.get(row.actor_user_id) : null) || (portal ? "customer" : null);
      return {
        id: row.id,
        action: row.action,
        createdAt: row.created_at,
        actorName,
        actorRole,
        fileId: file?.id ?? null,
        fileName: file?.display_name ?? null,
        fileStatus: file?.status ?? null,
        category: file?.category ?? null,
        sizeBytes: file?.current_version_id ? sizeByVersion.get(file.current_version_id) ?? null : null,
        accountName: account?.display_name ?? null,
        accountRole: account?.account_role ?? null,
      };
    }),
  };
}

export async function enqueueReconcile(actor: StorageActor) {
  assertQuotaEditor(actor);
  await db().from("storage_jobs").insert({ kind: "reconcile" });
  await db().from("storage_settings").update({ last_reconcile_status: "pending" }).eq("id", "default");
  return { ok: true };
}

export { PREVIEW_BUCKET };
