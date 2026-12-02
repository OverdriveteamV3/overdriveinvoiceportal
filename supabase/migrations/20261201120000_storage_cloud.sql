-- Storage Cloud. Additive. Existing crm_files, storage_records, and admin_profiles stay as they are.

CREATE TABLE public.storage_settings (
  id text PRIMARY KEY DEFAULT 'default' CHECK (id = 'default'),
  allowance_bytes bigint CHECK (allowance_bytes IS NULL OR allowance_bytes >= 0),
  overage_cents_per_gb integer CHECK (overage_cents_per_gb IS NULL OR overage_cents_per_gb >= 0),
  allowance_warning_percent integer NOT NULL DEFAULT 75 CHECK (allowance_warning_percent BETWEEN 1 AND 100),
  version_retention integer NOT NULL DEFAULT 5 CHECK (version_retention BETWEEN 1 AND 50),
  trash_days integer NOT NULL DEFAULT 30 CHECK (trash_days BETWEEN 1 AND 365),
  preview_row_limit integer NOT NULL DEFAULT 200 CHECK (preview_row_limit BETWEEN 1 AND 1000),
  last_reconcile_at timestamptz,
  last_reconcile_status text NOT NULL DEFAULT 'idle',
  last_reconcile_inspected bigint NOT NULL DEFAULT 0,
  last_reconcile_discrepancies bigint NOT NULL DEFAULT 0,
  last_reconcile_resolved bigint NOT NULL DEFAULT 0,
  last_reconcile_error text NOT NULL DEFAULT '',
  updated_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO public.storage_settings (id) VALUES ('default');

CREATE TABLE public.storage_role_defaults (
  role text PRIMARY KEY CHECK (role IN ('lead', 'customer', 'agent', 'admin', 'tech', 'master')),
  quota_bytes bigint CHECK (quota_bytes IS NULL OR quota_bytes >= 0),
  max_file_size_bytes bigint NOT NULL CHECK (max_file_size_bytes > 0),
  allowed_mime_types text[] NOT NULL,
  warning_threshold integer NOT NULL DEFAULT 75 CHECK (warning_threshold BETWEEN 1 AND 100),
  updated_by text,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.storage_accounts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  scope_type text NOT NULL CHECK (scope_type IN ('platform', 'staff', 'customer', 'lead')),
  account_role text NOT NULL CHECK (account_role IN ('lead', 'customer', 'agent', 'admin', 'tech', 'master')),
  owner_profile_id text,
  owner_portal_user_id uuid REFERENCES public.portal_users (id) ON DELETE SET NULL,
  owner_opportunity_id uuid REFERENCES public.opportunities (id) ON DELETE CASCADE,
  client_id uuid REFERENCES public.clients (id) ON DELETE CASCADE,
  quota_bytes bigint CHECK (quota_bytes IS NULL OR quota_bytes >= 0),
  used_bytes bigint NOT NULL DEFAULT 0 CHECK (used_bytes >= 0),
  reserved_bytes bigint NOT NULL DEFAULT 0 CHECK (reserved_bytes >= 0),
  max_file_size_bytes bigint NOT NULL CHECK (max_file_size_bytes > 0),
  allowed_mime_types text[],
  warning_threshold integer CHECK (warning_threshold IS NULL OR warning_threshold BETWEEN 1 AND 100),
  is_suspended boolean NOT NULL DEFAULT false,
  display_name text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT storage_accounts_owner_chk CHECK (
    (
      scope_type = 'platform'
      AND account_role = 'master'
      AND owner_profile_id IS NULL
      AND owner_portal_user_id IS NULL
      AND owner_opportunity_id IS NULL
      AND client_id IS NULL
      AND quota_bytes IS NULL
    )
    OR (
      scope_type = 'staff'
      AND owner_profile_id IS NOT NULL
      AND owner_portal_user_id IS NULL
      AND owner_opportunity_id IS NULL
      AND client_id IS NULL
      AND quota_bytes IS NOT NULL
      AND account_role IN ('agent', 'admin', 'tech')
    )
    OR (
      scope_type = 'customer'
      AND client_id IS NOT NULL
      AND owner_profile_id IS NULL
      AND owner_opportunity_id IS NULL
      AND quota_bytes IS NOT NULL
      AND account_role = 'customer'
    )
    OR (
      scope_type = 'lead'
      AND owner_opportunity_id IS NOT NULL
      AND owner_profile_id IS NULL
      AND owner_portal_user_id IS NULL
      AND client_id IS NULL
      AND quota_bytes IS NOT NULL
      AND account_role = 'lead'
    )
  )
);

CREATE UNIQUE INDEX storage_accounts_platform_key
  ON public.storage_accounts (scope_type) WHERE scope_type = 'platform';
CREATE UNIQUE INDEX storage_accounts_staff_key
  ON public.storage_accounts (owner_profile_id) WHERE scope_type = 'staff';
CREATE UNIQUE INDEX storage_accounts_customer_key
  ON public.storage_accounts (client_id) WHERE scope_type = 'customer';
CREATE UNIQUE INDEX storage_accounts_lead_key
  ON public.storage_accounts (owner_opportunity_id) WHERE scope_type = 'lead';
CREATE INDEX storage_accounts_used_idx ON public.storage_accounts (used_bytes DESC);

CREATE TABLE public.storage_folders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  storage_account_id uuid NOT NULL REFERENCES public.storage_accounts (id) ON DELETE CASCADE,
  parent_folder_id uuid REFERENCES public.storage_folders (id) ON DELETE CASCADE,
  name text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 80),
  created_by text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz
);

CREATE UNIQUE INDEX storage_folders_name_key
  ON public.storage_folders (storage_account_id, parent_folder_id, lower(name))
  NULLS NOT DISTINCT
  WHERE deleted_at IS NULL;
CREATE INDEX storage_folders_account_idx ON public.storage_folders (storage_account_id, deleted_at);

CREATE TABLE public.storage_files (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  storage_account_id uuid NOT NULL REFERENCES public.storage_accounts (id) ON DELETE CASCADE,
  folder_id uuid REFERENCES public.storage_folders (id) ON DELETE SET NULL,
  uploaded_by text,
  original_filename text NOT NULL,
  display_name text NOT NULL,
  description text,
  category text NOT NULL CHECK (category IN ('image', 'document', 'spreadsheet', 'branding', 'other')),
  current_version_id uuid,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN (
    'pending', 'processing', 'ready', 'quarantined', 'failed', 'trashed', 'purging', 'deleted'
  )),
  is_favorite boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz,
  purge_after timestamptz
);

CREATE INDEX storage_files_account_idx ON public.storage_files (storage_account_id, status, created_at DESC);
CREATE INDEX storage_files_folder_idx ON public.storage_files (folder_id);
CREATE INDEX storage_files_category_idx ON public.storage_files (category, status);
CREATE INDEX storage_files_deleted_idx ON public.storage_files (deleted_at);
CREATE INDEX storage_files_purge_idx ON public.storage_files (purge_after) WHERE status = 'trashed';

CREATE TABLE public.storage_file_versions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  file_id uuid NOT NULL REFERENCES public.storage_files (id) ON DELETE CASCADE,
  version_number integer NOT NULL CHECK (version_number > 0),
  bucket_name text NOT NULL,
  object_path text NOT NULL UNIQUE,
  mime_type text NOT NULL,
  extension text NOT NULL DEFAULT '',
  size_bytes bigint NOT NULL CHECK (size_bytes >= 0),
  checksum text,
  uploaded_by text,
  validation_status text NOT NULL DEFAULT 'pending' CHECK (validation_status IN ('pending', 'accepted', 'rejected')),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (file_id, version_number)
);

ALTER TABLE public.storage_files
  ADD CONSTRAINT storage_files_current_version_fkey
  FOREIGN KEY (current_version_id) REFERENCES public.storage_file_versions (id) ON DELETE SET NULL;

CREATE INDEX storage_file_versions_file_idx ON public.storage_file_versions (file_id, version_number DESC);

CREATE TABLE public.storage_file_previews (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  file_version_id uuid NOT NULL REFERENCES public.storage_file_versions (id) ON DELETE CASCADE,
  bucket_name text NOT NULL,
  object_path text NOT NULL UNIQUE,
  size_bytes bigint NOT NULL DEFAULT 0 CHECK (size_bytes >= 0),
  preview_type text NOT NULL CHECK (preview_type IN ('thumbnail', 'medium')),
  width integer,
  height integer,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'ready', 'failed', 'skipped')),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX storage_file_previews_version_idx ON public.storage_file_previews (file_version_id);

CREATE TABLE public.storage_file_links (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  file_id uuid NOT NULL REFERENCES public.storage_files (id) ON DELETE CASCADE,
  entity_type text NOT NULL CHECK (entity_type IN ('lead', 'customer', 'project', 'invoice', 'user')),
  opportunity_id uuid REFERENCES public.opportunities (id) ON DELETE CASCADE,
  client_id uuid REFERENCES public.clients (id) ON DELETE CASCADE,
  project_id uuid REFERENCES public.projects (id) ON DELETE CASCADE,
  invoice_id uuid REFERENCES public.invoices (id) ON DELETE CASCADE,
  portal_user_id uuid REFERENCES public.portal_users (id) ON DELETE CASCADE,
  visibility text NOT NULL DEFAULT 'internal' CHECK (visibility IN ('internal', 'customer_visible', 'restricted')),
  linked_by text,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT storage_file_links_target_chk CHECK (
    (entity_type = 'lead' AND opportunity_id IS NOT NULL AND client_id IS NULL AND project_id IS NULL AND invoice_id IS NULL AND portal_user_id IS NULL)
    OR (entity_type = 'customer' AND client_id IS NOT NULL AND opportunity_id IS NULL AND project_id IS NULL AND invoice_id IS NULL AND portal_user_id IS NULL)
    OR (entity_type = 'project' AND project_id IS NOT NULL AND opportunity_id IS NULL AND client_id IS NULL AND invoice_id IS NULL AND portal_user_id IS NULL)
    OR (entity_type = 'invoice' AND invoice_id IS NOT NULL AND opportunity_id IS NULL AND client_id IS NULL AND project_id IS NULL AND portal_user_id IS NULL)
    OR (entity_type = 'user' AND portal_user_id IS NOT NULL AND opportunity_id IS NULL AND client_id IS NULL AND project_id IS NULL AND invoice_id IS NULL)
  )
);

CREATE UNIQUE INDEX storage_file_links_lead_key ON public.storage_file_links (file_id, opportunity_id) WHERE opportunity_id IS NOT NULL;
CREATE UNIQUE INDEX storage_file_links_customer_key ON public.storage_file_links (file_id, client_id) WHERE client_id IS NOT NULL;
CREATE UNIQUE INDEX storage_file_links_project_key ON public.storage_file_links (file_id, project_id) WHERE project_id IS NOT NULL;
CREATE UNIQUE INDEX storage_file_links_invoice_key ON public.storage_file_links (file_id, invoice_id) WHERE invoice_id IS NOT NULL;
CREATE UNIQUE INDEX storage_file_links_user_key ON public.storage_file_links (file_id, portal_user_id) WHERE portal_user_id IS NOT NULL;
CREATE INDEX storage_file_links_opportunity_idx ON public.storage_file_links (opportunity_id);
CREATE INDEX storage_file_links_client_idx ON public.storage_file_links (client_id);

CREATE TABLE public.storage_upload_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  storage_account_id uuid NOT NULL REFERENCES public.storage_accounts (id) ON DELETE CASCADE,
  requested_by text NOT NULL,
  idempotency_key text NOT NULL,
  expected_size_bytes bigint NOT NULL CHECK (expected_size_bytes > 0),
  reserved_bytes bigint NOT NULL CHECK (reserved_bytes >= 0),
  expected_mime_type text NOT NULL,
  object_path text NOT NULL UNIQUE,
  bucket_name text NOT NULL,
  file_id uuid REFERENCES public.storage_files (id) ON DELETE SET NULL,
  folder_id uuid,
  replace_file_id uuid,
  entity_type text,
  entity_id uuid,
  visibility text NOT NULL DEFAULT 'internal',
  original_filename text NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'completed', 'cancelled', 'expired', 'failed')),
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz,
  UNIQUE (requested_by, idempotency_key)
);

CREATE INDEX storage_upload_sessions_status_idx ON public.storage_upload_sessions (status, expires_at);

CREATE TABLE public.storage_activity_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_user_id text,
  storage_account_id uuid,
  file_id uuid,
  action text NOT NULL,
  previous_value jsonb,
  new_value jsonb,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX storage_activity_logs_created_idx ON public.storage_activity_logs (created_at DESC);
CREATE INDEX storage_activity_logs_account_idx ON public.storage_activity_logs (storage_account_id, created_at DESC);
CREATE INDEX storage_activity_logs_file_idx ON public.storage_activity_logs (file_id, created_at DESC);

CREATE TABLE public.storage_daily_metrics (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  snapshot_date date NOT NULL,
  storage_account_id uuid REFERENCES public.storage_accounts (id) ON DELETE CASCADE,
  total_bytes bigint NOT NULL DEFAULT 0,
  active_bytes bigint NOT NULL DEFAULT 0,
  trash_bytes bigint NOT NULL DEFAULT 0,
  preview_bytes bigint NOT NULL DEFAULT 0,
  version_bytes bigint NOT NULL DEFAULT 0,
  file_count bigint NOT NULL DEFAULT 0,
  upload_count bigint NOT NULL DEFAULT 0,
  download_count bigint NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT storage_daily_metrics_day_key UNIQUE NULLS NOT DISTINCT (snapshot_date, storage_account_id)
);

CREATE INDEX storage_daily_metrics_date_idx ON public.storage_daily_metrics (snapshot_date);

CREATE TABLE public.storage_jobs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind text NOT NULL CHECK (kind IN ('preview', 'purge', 'reconcile', 'expire_session')),
  file_id uuid,
  file_version_id uuid,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'running', 'done', 'failed')),
  attempts integer NOT NULL DEFAULT 0,
  last_error text NOT NULL DEFAULT '',
  run_after timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX storage_jobs_pending_idx ON public.storage_jobs (status, run_after);

CREATE TABLE public.storage_quota_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  storage_account_id uuid NOT NULL REFERENCES public.storage_accounts (id) ON DELETE CASCADE,
  actor_user_id text,
  previous_quota_bytes bigint,
  new_quota_bytes bigint,
  previous_max_file_bytes bigint,
  new_max_file_bytes bigint,
  reason text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX storage_quota_events_account_idx ON public.storage_quota_events (storage_account_id, created_at DESC);

CREATE OR REPLACE FUNCTION public.storage_folders_guard()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  parent public.storage_folders%ROWTYPE;
  walk uuid;
  depth integer := 0;
BEGIN
  IF NEW.parent_folder_id IS NULL THEN
    RETURN NEW;
  END IF;
  IF NEW.parent_folder_id = NEW.id THEN
    RAISE EXCEPTION 'circular folder';
  END IF;
  SELECT * INTO parent FROM public.storage_folders WHERE id = NEW.parent_folder_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'missing parent folder';
  END IF;
  IF parent.storage_account_id <> NEW.storage_account_id THEN
    RAISE EXCEPTION 'folder account mismatch';
  END IF;
  walk := NEW.parent_folder_id;
  WHILE walk IS NOT NULL LOOP
    IF walk = NEW.id THEN
      RAISE EXCEPTION 'circular folder';
    END IF;
    depth := depth + 1;
    IF depth > 40 THEN
      RAISE EXCEPTION 'circular folder';
    END IF;
    SELECT parent_folder_id INTO walk FROM public.storage_folders WHERE id = walk;
  END LOOP;
  RETURN NEW;
END;
$$;

CREATE TRIGGER storage_folders_guard_trg
  BEFORE INSERT OR UPDATE ON public.storage_folders
  FOR EACH ROW
  EXECUTE FUNCTION public.storage_folders_guard();

CREATE TRIGGER storage_accounts_set_updated_at
  BEFORE UPDATE ON public.storage_accounts
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

CREATE TRIGGER storage_folders_set_updated_at
  BEFORE UPDATE ON public.storage_folders
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

CREATE TRIGGER storage_files_set_updated_at
  BEFORE UPDATE ON public.storage_files
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

CREATE OR REPLACE FUNCTION public.storage_reserve_bytes(
  p_account_id uuid,
  p_bytes bigint
) RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  acc public.storage_accounts%ROWTYPE;
BEGIN
  IF p_bytes IS NULL OR p_bytes <= 0 THEN
    RAISE EXCEPTION 'file too large';
  END IF;
  SELECT * INTO acc FROM public.storage_accounts WHERE id = p_account_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'account not found';
  END IF;
  IF acc.is_suspended THEN
    RAISE EXCEPTION 'suspended';
  END IF;
  IF p_bytes > acc.max_file_size_bytes THEN
    RAISE EXCEPTION 'file too large';
  END IF;
  IF acc.quota_bytes IS NOT NULL AND acc.used_bytes + acc.reserved_bytes + p_bytes > acc.quota_bytes THEN
    RAISE EXCEPTION 'quota exceeded';
  END IF;
  UPDATE public.storage_accounts
    SET reserved_bytes = reserved_bytes + p_bytes
    WHERE id = p_account_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.storage_release_bytes(
  p_account_id uuid,
  p_bytes bigint
) RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF p_bytes IS NULL OR p_bytes < 0 THEN
    RAISE EXCEPTION 'file too large';
  END IF;
  UPDATE public.storage_accounts
    SET reserved_bytes = GREATEST(0, reserved_bytes - p_bytes)
    WHERE id = p_account_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.storage_commit_bytes(
  p_account_id uuid,
  p_reserved bigint,
  p_actual bigint
) RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  acc public.storage_accounts%ROWTYPE;
  next_used bigint;
BEGIN
  IF p_reserved < 0 OR p_actual < 0 THEN
    RAISE EXCEPTION 'file too large';
  END IF;
  SELECT * INTO acc FROM public.storage_accounts WHERE id = p_account_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'account not found';
  END IF;
  next_used := acc.used_bytes + p_actual;
  IF acc.quota_bytes IS NOT NULL AND next_used + GREATEST(0, acc.reserved_bytes - p_reserved) > acc.quota_bytes THEN
    RAISE EXCEPTION 'quota exceeded';
  END IF;
  UPDATE public.storage_accounts
    SET reserved_bytes = GREATEST(0, reserved_bytes - p_reserved),
        used_bytes = next_used
    WHERE id = p_account_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.storage_release_used_bytes(
  p_account_id uuid,
  p_bytes bigint
) RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF p_bytes IS NULL OR p_bytes < 0 THEN
    RAISE EXCEPTION 'file too large';
  END IF;
  UPDATE public.storage_accounts
    SET used_bytes = GREATEST(0, used_bytes - p_bytes)
    WHERE id = p_account_id;
END;
$$;

REVOKE ALL ON FUNCTION public.storage_reserve_bytes(uuid, bigint) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.storage_release_bytes(uuid, bigint) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.storage_commit_bytes(uuid, bigint, bigint) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.storage_release_used_bytes(uuid, bigint) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.storage_reserve_bytes(uuid, bigint) TO service_role;
GRANT EXECUTE ON FUNCTION public.storage_release_bytes(uuid, bigint) TO service_role;
GRANT EXECUTE ON FUNCTION public.storage_commit_bytes(uuid, bigint, bigint) TO service_role;
GRANT EXECUTE ON FUNCTION public.storage_release_used_bytes(uuid, bigint) TO service_role;

INSERT INTO public.storage_role_defaults (role, quota_bytes, max_file_size_bytes, allowed_mime_types) VALUES
  ('lead', 50000000, 10000000, ARRAY[
    'image/jpeg','image/png','image/webp','image/gif','image/svg+xml','image/x-icon','image/vnd.microsoft.icon',
    'application/pdf','application/msword','application/vnd.openxmlformats-officedocument.wordprocessingml.document','text/plain','application/rtf',
    'text/csv','application/vnd.ms-excel','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  ]),
  ('customer', 250000000, 25000000, ARRAY[
    'image/jpeg','image/png','image/webp','image/gif','image/svg+xml','image/x-icon','image/vnd.microsoft.icon',
    'application/pdf','application/msword','application/vnd.openxmlformats-officedocument.wordprocessingml.document','text/plain','application/rtf',
    'text/csv','application/vnd.ms-excel','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  ]),
  ('agent', 500000000, 25000000, ARRAY[
    'image/jpeg','image/png','image/webp','image/gif','image/svg+xml','image/x-icon','image/vnd.microsoft.icon',
    'application/pdf','application/msword','application/vnd.openxmlformats-officedocument.wordprocessingml.document','text/plain','application/rtf',
    'text/csv','application/vnd.ms-excel','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  ]),
  ('admin', 1000000000, 50000000, ARRAY[
    'image/jpeg','image/png','image/webp','image/gif','image/svg+xml','image/x-icon','image/vnd.microsoft.icon',
    'application/pdf','application/msword','application/vnd.openxmlformats-officedocument.wordprocessingml.document','text/plain','application/rtf',
    'text/csv','application/vnd.ms-excel','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  ]),
  ('tech', 1000000000, 50000000, ARRAY[
    'image/jpeg','image/png','image/webp','image/gif','image/svg+xml','image/x-icon','image/vnd.microsoft.icon',
    'application/pdf','application/msword','application/vnd.openxmlformats-officedocument.wordprocessingml.document','text/plain','application/rtf',
    'text/csv','application/vnd.ms-excel','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  ]),
  ('master', NULL, 50000000, ARRAY[
    'image/jpeg','image/png','image/webp','image/gif','image/svg+xml','image/x-icon','image/vnd.microsoft.icon',
    'application/pdf','application/msword','application/vnd.openxmlformats-officedocument.wordprocessingml.document','text/plain','application/rtf',
    'text/csv','application/vnd.ms-excel','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  ]);

INSERT INTO storage.buckets (id, name, public, file_size_limit)
VALUES
  ('overdrive-assets', 'overdrive-assets', false, 50000000),
  ('overdrive-previews', 'overdrive-previews', false, 5000000)
ON CONFLICT (id) DO UPDATE SET public = false;

ALTER TABLE public.storage_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.storage_role_defaults ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.storage_accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.storage_folders ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.storage_files ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.storage_file_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.storage_file_previews ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.storage_file_links ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.storage_upload_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.storage_activity_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.storage_daily_metrics ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.storage_jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.storage_quota_events ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION public.storage_usage_by_category()
RETURNS TABLE (category text, bytes bigint, files bigint)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT f.category, COALESCE(SUM(v.size_bytes), 0)::bigint, COUNT(DISTINCT f.id)::bigint
  FROM public.storage_files f
  JOIN public.storage_file_versions v ON v.id = f.current_version_id
  WHERE f.status IN ('ready', 'trashed', 'processing', 'purging')
  GROUP BY f.category;
$$;

REVOKE ALL ON FUNCTION public.storage_usage_by_category() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.storage_usage_by_category() TO service_role;

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE
  public.storage_settings,
  public.storage_role_defaults,
  public.storage_accounts,
  public.storage_folders,
  public.storage_files,
  public.storage_file_versions,
  public.storage_file_previews,
  public.storage_file_links,
  public.storage_upload_sessions,
  public.storage_activity_logs,
  public.storage_daily_metrics,
  public.storage_jobs,
  public.storage_quota_events
TO service_role;
