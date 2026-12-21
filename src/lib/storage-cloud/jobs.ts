import { crmClient } from "@/lib/crm/db";
import { ASSET_BUCKET, PREVIEW_BUCKET } from "@/lib/storage-cloud/constants";
import { previewPath } from "@/lib/storage-cloud/paths";

function db() {
  return crmClient();
}

async function expireSessions() {
  const supabase = db();
  const now = new Date().toISOString();
  const { data } = await supabase
    .from("storage_upload_sessions")
    .select("*")
    .eq("status", "pending")
    .lt("expires_at", now)
    .limit(40);
  for (const session of data ?? []) {
    await supabase.storage.from(session.bucket_name).remove([session.object_path]);
    await supabase.rpc("storage_release_bytes", {
      p_account_id: session.storage_account_id,
      p_bytes: session.reserved_bytes,
    });
    await supabase.from("storage_upload_sessions").update({ status: "expired", completed_at: now }).eq("id", session.id);
  }
  return data?.length ?? 0;
}

async function makePreview(job: { id: string; file_version_id: string | null; attempts: number }) {
  const supabase = db();
  if (!job.file_version_id) {
    await supabase.from("storage_jobs").update({ status: "failed", last_error: "missing version", attempts: job.attempts + 1 }).eq("id", job.id);
    return;
  }
  const { data: version } = await supabase.from("storage_file_versions").select("*").eq("id", job.file_version_id).maybeSingle();
  if (!version) {
    await supabase.from("storage_jobs").update({ status: "failed", last_error: "missing version", attempts: job.attempts + 1 }).eq("id", job.id);
    return;
  }
  const mime = String(version.mime_type);
  const image = mime === "image/jpeg" || mime === "image/png" || mime === "image/webp" || mime === "image/gif" || mime === "image/heic" || mime === "image/heif";
  if (!image) {
    await supabase.from("storage_file_previews").insert({
      file_version_id: version.id,
      bucket_name: PREVIEW_BUCKET,
      object_path: previewPath(version.object_path, "thumbnail"),
      size_bytes: 0,
      preview_type: "thumbnail",
      status: "skipped",
    });
    await supabase.from("storage_jobs").update({ status: "done", attempts: job.attempts + 1, last_error: mime === "application/pdf" ? "preview_unavailable" : "" }).eq("id", job.id);
    return;
  }
  const { data: account } = await supabase.from("storage_files").select("storage_account_id").eq("id", version.file_id).maybeSingle();
  const downloaded = await supabase.storage.from(version.bucket_name).download(version.object_path);
  if (downloaded.error || !downloaded.data || !account) {
    await supabase.from("storage_jobs").update({ status: "failed", last_error: "download_failed", attempts: job.attempts + 1 }).eq("id", job.id);
    return;
  }
  const sharp = (await import("sharp")).default;
  const source = Buffer.from(await downloaded.data.arrayBuffer());
  let thumb: Buffer;
  let medium: Buffer;
  try {
    thumb = await sharp(source, { limitInputPixels: 20_000_000 }).rotate().resize(160, 160, { fit: "inside", withoutEnlargement: true }).webp().toBuffer();
    medium = await sharp(source, { limitInputPixels: 20_000_000 }).rotate().resize(320, 320, { fit: "inside", withoutEnlargement: true }).webp().toBuffer();
  } catch {
    await supabase.from("storage_jobs").update({ status: "failed", last_error: "preview_decode_failed", attempts: job.attempts + 1 }).eq("id", job.id);
    return;
  }
  const bytes = thumb.length + medium.length;
  const reserved = await supabase.rpc("storage_reserve_bytes", { p_account_id: account.storage_account_id, p_bytes: bytes });
  if (reserved.error) {
    await supabase.from("storage_jobs").update({ status: "done", last_error: "skipped_quota", attempts: job.attempts + 1 }).eq("id", job.id);
    return;
  }
  const thumbPath = previewPath(version.object_path, "thumbnail");
  const mediumPath = previewPath(version.object_path, "medium");
  const up1 = await supabase.storage.from(PREVIEW_BUCKET).upload(thumbPath, thumb, { contentType: "image/webp", upsert: false });
  const up2 = await supabase.storage.from(PREVIEW_BUCKET).upload(mediumPath, medium, { contentType: "image/webp", upsert: false });
  if (up1.error || up2.error) {
    await supabase.rpc("storage_release_bytes", { p_account_id: account.storage_account_id, p_bytes: bytes });
    await supabase.from("storage_jobs").update({ status: "failed", last_error: "preview_upload_failed", attempts: job.attempts + 1 }).eq("id", job.id);
    return;
  }
  await supabase.rpc("storage_commit_bytes", { p_account_id: account.storage_account_id, p_reserved: bytes, p_actual: bytes });
  await supabase.from("storage_file_previews").insert([
    { file_version_id: version.id, bucket_name: PREVIEW_BUCKET, object_path: thumbPath, size_bytes: thumb.length, preview_type: "thumbnail", status: "ready" },
    { file_version_id: version.id, bucket_name: PREVIEW_BUCKET, object_path: mediumPath, size_bytes: medium.length, preview_type: "medium", status: "ready" },
  ]);
  await supabase.from("storage_jobs").update({ status: "done", attempts: job.attempts + 1, last_error: "" }).eq("id", job.id);
}

async function purgeJob(job: { id: string; file_id: string | null; file_version_id: string | null; attempts: number }) {
  const supabase = db();
  if (!job.file_id) {
    await supabase.from("storage_jobs").update({ status: "failed", last_error: "missing file" }).eq("id", job.id);
    return;
  }
  const { data: file } = await supabase.from("storage_files").select("*").eq("id", job.file_id).maybeSingle();
  if (!file) {
    await supabase.from("storage_jobs").update({ status: "done" }).eq("id", job.id);
    return;
  }
  const versionQuery = supabase.from("storage_file_versions").select("*").eq("file_id", file.id);
  const { data: versions } = job.file_version_id && file.status !== "purging"
    ? await versionQuery.eq("id", job.file_version_id)
    : await versionQuery;
  const versionIds = (versions ?? []).map((row) => row.id as string);
  const { data: previews } = versionIds.length
    ? await supabase.from("storage_file_previews").select("*").in("file_version_id", versionIds)
    : { data: [] };
  const assetPaths = (versions ?? []).map((row) => row.object_path as string);
  const previewPaths = (previews ?? []).map((row) => row.object_path as string);
  const removedAssets = assetPaths.length ? await supabase.storage.from(ASSET_BUCKET).remove(assetPaths) : { error: null };
  const removedPreviews = previewPaths.length ? await supabase.storage.from(PREVIEW_BUCKET).remove(previewPaths) : { error: null };
  if (removedAssets.error || removedPreviews.error) {
    await supabase.from("storage_jobs").update({ status: "failed", last_error: "delete_failed", attempts: job.attempts + 1 }).eq("id", job.id);
    return;
  }
  const bytes = (versions ?? []).reduce((sum, row) => sum + Number(row.size_bytes), 0) + (previews ?? []).reduce((sum, row) => sum + Number(row.size_bytes), 0);
  await supabase.rpc("storage_release_used_bytes", { p_account_id: file.storage_account_id, p_bytes: bytes });
  if (versionIds.length) await supabase.from("storage_file_versions").delete().in("id", versionIds);
  if (file.status === "purging" || file.status === "trashed") {
    await supabase.from("storage_file_links").delete().eq("file_id", file.id);
    await supabase.from("storage_files").update({ status: "deleted", current_version_id: null }).eq("id", file.id);
  }
  await supabase.from("storage_jobs").update({ status: "done", attempts: job.attempts + 1, last_error: "" }).eq("id", job.id);
}

async function reconcile() {
  const supabase = db();
  const { data: accounts } = await supabase.from("storage_accounts").select("id, used_bytes").limit(100);
  let inspected = 0;
  let discrepancies = 0;
  let resolved = 0;
  for (const account of accounts ?? []) {
    inspected += 1;
    const { data: files } = await supabase.from("storage_files").select("id").eq("storage_account_id", account.id).neq("status", "deleted");
    const ids = (files ?? []).map((row) => row.id as string);
    const { data: versions } = ids.length
      ? await supabase.from("storage_file_versions").select("size_bytes").in("file_id", ids)
      : { data: [] };
    const actual = (versions ?? []).reduce((sum, row) => sum + Number(row.size_bytes), 0);
    if (actual !== Number(account.used_bytes)) {
      discrepancies += 1;
      const { error } = await supabase.from("storage_accounts").update({ used_bytes: actual }).eq("id", account.id);
      if (!error) resolved += 1;
    }
  }
  const today = new Date().toISOString().slice(0, 10);
  const { data: existing } = await supabase
    .from("storage_daily_metrics")
    .select("id")
    .eq("snapshot_date", today)
    .is("storage_account_id", null)
    .maybeSingle();
  if (!existing) {
    const total = (accounts ?? []).reduce((sum, row) => sum + Number(row.used_bytes), 0);
    await supabase.from("storage_daily_metrics").insert({
      snapshot_date: today,
      storage_account_id: null,
      total_bytes: total,
      active_bytes: total,
      file_count: inspected,
    });
  }
  await supabase.from("storage_settings").update({
    last_reconcile_at: new Date().toISOString(),
    last_reconcile_status: "done",
    last_reconcile_inspected: inspected,
    last_reconcile_discrepancies: discrepancies,
    last_reconcile_resolved: resolved,
    last_reconcile_error: "",
  }).eq("id", "default");
}

async function queueDueTrash() {
  const supabase = db();
  const { data } = await supabase
    .from("storage_files")
    .select("id")
    .eq("status", "trashed")
    .lte("purge_after", new Date().toISOString())
    .limit(20);
  for (const file of data ?? []) {
    await supabase.from("storage_files").update({ status: "purging" }).eq("id", file.id);
    await supabase.from("storage_jobs").insert({ kind: "purge", file_id: file.id });
  }
}

export async function runStorageJobs() {
  const expired = await expireSessions();
  await queueDueTrash();
  const supabase = db();
  const { data: jobs } = await supabase
    .from("storage_jobs")
    .select("*")
    .eq("status", "pending")
    .lte("run_after", new Date().toISOString())
    .order("created_at", { ascending: true })
    .limit(8);
  for (const job of jobs ?? []) {
    await supabase.from("storage_jobs").update({ status: "running" }).eq("id", job.id);
    try {
      if (job.kind === "preview") await makePreview(job);
      else if (job.kind === "purge") await purgeJob(job);
      else if (job.kind === "reconcile") {
        await reconcile();
        await supabase.from("storage_jobs").update({ status: "done" }).eq("id", job.id);
      } else {
        await supabase.from("storage_jobs").update({ status: "done" }).eq("id", job.id);
      }
    } catch (error) {
      await supabase.from("storage_jobs").update({
        status: "failed",
        attempts: Number(job.attempts ?? 0) + 1,
        last_error: error instanceof Error ? error.message.slice(0, 300) : "failed",
      }).eq("id", job.id);
    }
  }
  return { expired, jobs: jobs?.length ?? 0 };
}
