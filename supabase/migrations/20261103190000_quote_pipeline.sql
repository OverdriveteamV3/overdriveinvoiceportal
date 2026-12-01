-- Quote intake lives on the existing opportunity until a quote is accepted.

ALTER TABLE public.opportunities
  ADD COLUMN IF NOT EXISTS portal_user_id text,
  ADD COLUMN IF NOT EXISTS lifecycle text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS intake jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS intake_step integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS content_ready boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS locale text NOT NULL DEFAULT 'en';

CREATE INDEX IF NOT EXISTS opportunities_portal_user_idx
  ON public.opportunities (portal_user_id)
  WHERE portal_user_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS opportunities_lifecycle_idx
  ON public.opportunities (lifecycle);

ALTER TABLE public.payments DROP CONSTRAINT IF EXISTS payments_provider_check;
ALTER TABLE public.payments
  ADD CONSTRAINT payments_provider_check
  CHECK (provider IN ('stripe', 'manual', 'zelle', 'cashapp', 'paypal', 'venmo'));

ALTER TABLE public.invoices DROP CONSTRAINT IF EXISTS invoices_kind_check;
ALTER TABLE public.invoices
  ADD CONSTRAINT invoices_kind_check
  CHECK (kind IN ('deposit', 'milestone', 'final', 'change', 'revision'));

CREATE TABLE IF NOT EXISTS public.intake_assets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  opportunity_id uuid NOT NULL REFERENCES public.opportunities (id) ON DELETE CASCADE,
  kind text NOT NULL DEFAULT 'other',
  storage_path text NOT NULL,
  mime text NOT NULL DEFAULT '',
  size_bytes bigint NOT NULL DEFAULT 0 CHECK (size_bytes >= 0),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS intake_assets_opportunity_idx
  ON public.intake_assets (opportunity_id);

CREATE TABLE IF NOT EXISTS public.stack_requirements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  opportunity_id uuid NOT NULL REFERENCES public.opportunities (id) ON DELETE CASCADE,
  service_key text NOT NULL,
  owner text NOT NULL DEFAULT 'client',
  est_cost text NOT NULL DEFAULT '',
  notes text NOT NULL DEFAULT '',
  acknowledged_by text NOT NULL DEFAULT '',
  acknowledged_at timestamptz,
  UNIQUE (opportunity_id, service_key)
);

CREATE TABLE IF NOT EXISTS public.pricing_rules (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  service text NOT NULL DEFAULT '*',
  item_key text NOT NULL,
  label text NOT NULL,
  amount_cents bigint NOT NULL DEFAULT 0 CHECK (amount_cents >= 0),
  per_unit text NOT NULL DEFAULT 'once' CHECK (per_unit IN ('once', 'page', 'language')),
  UNIQUE (service, item_key)
);

INSERT INTO public.pricing_rules (service, item_key, label, amount_cents, per_unit)
VALUES
  ('Website Development', 'base', 'Website', 0, 'once'),
  ('App', 'base', 'App', 0, 'once'),
  ('Software', 'base', 'Software', 0, 'once'),
  ('Logo + Graphic Design', 'base', 'Logo and graphics', 0, 'once'),
  ('*', 'page', 'Page', 0, 'page'),
  ('*', 'language', 'Translation language', 0, 'language'),
  ('*', 'booking', 'Appointment booking', 0, 'once'),
  ('*', 'dashboard', 'Custom dashboard', 0, 'once'),
  ('*', 'payments', 'Payments', 0, 'once'),
  ('*', 'sms', 'SMS', 0, 'once'),
  ('*', 'oauth', 'Sign-in', 0, 'once'),
  ('*', 'logo', 'Logo and artwork', 0, 'once'),
  ('*', 'custom', 'Custom function', 0, 'once')
ON CONFLICT (service, item_key) DO NOTHING;

CREATE TABLE IF NOT EXISTS public.project_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  opportunity_id uuid NOT NULL REFERENCES public.opportunities (id) ON DELETE CASCADE,
  project_id uuid REFERENCES public.projects (id) ON DELETE SET NULL,
  sender_role text NOT NULL CHECK (sender_role IN ('client', 'team')),
  sender_label text NOT NULL DEFAULT '',
  body text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  read_at timestamptz
);

CREATE INDEX IF NOT EXISTS project_messages_opportunity_idx
  ON public.project_messages (opportunity_id, created_at);

CREATE TABLE IF NOT EXISTS public.appointments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  opportunity_id uuid NOT NULL REFERENCES public.opportunities (id) ON DELETE CASCADE,
  starts_at timestamptz NOT NULL,
  kind text NOT NULL DEFAULT 'verification',
  status text NOT NULL DEFAULT 'requested'
    CHECK (status IN ('offered', 'requested', 'confirmed', 'completed', 'cancelled')),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.holidays (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  observed_on date NOT NULL UNIQUE,
  label text NOT NULL DEFAULT ''
);

ALTER TABLE public.intake_assets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.stack_requirements ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pricing_rules ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.project_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.appointments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.holidays ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.revision_rounds DROP CONSTRAINT IF EXISTS revision_rounds_kind_check;
ALTER TABLE public.revision_rounds
  ADD CONSTRAINT revision_rounds_kind_check
  CHECK (kind IN ('included', 'defect', 'extra'));

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE
  public.intake_assets,
  public.stack_requirements,
  public.pricing_rules,
  public.project_messages,
  public.appointments,
  public.holidays
TO service_role;

CREATE OR REPLACE FUNCTION public.crm_record_manual_payment(
  p_invoice_id uuid,
  p_amount_cents bigint,
  p_method text,
  p_received_on date,
  p_reference text,
  p_note text,
  p_actor text
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_invoice public.invoices%ROWTYPE;
  v_payment_id uuid;
  v_open bigint;
  v_provider text;
BEGIN
  IF p_amount_cents <= 0 OR length(trim(p_method)) = 0 OR length(trim(p_reference)) = 0 OR length(trim(p_note)) = 0 THEN
    RAISE EXCEPTION 'Method, amount, date, reference, and note are required';
  END IF;

  SELECT * INTO v_invoice FROM public.invoices WHERE id = p_invoice_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Invoice not found';
  END IF;
  IF v_invoice.status IN ('draft', 'void') THEN
    RAISE EXCEPTION 'Issue the invoice before recording a payment';
  END IF;

  v_provider := CASE
    WHEN lower(trim(p_method)) IN ('zelle', 'cashapp', 'paypal', 'venmo', 'stripe') THEN lower(trim(p_method))
    ELSE 'manual'
  END;

  INSERT INTO public.payments (
    profile_id, provider, amount_cents, currency, status, method, reference, note, received_on, recorded_by
  ) VALUES (
    v_invoice.profile_id, v_provider, p_amount_cents, v_invoice.currency, 'succeeded',
    p_method, p_reference, p_note, p_received_on, p_actor
  )
  RETURNING id INTO v_payment_id;

  v_open := v_invoice.total_cents - public.crm_invoice_allocated(p_invoice_id);
  IF v_open > 0 THEN
    PERFORM public.crm_allocate_payment(v_payment_id, p_invoice_id, least(p_amount_cents, v_open));
  END IF;

  INSERT INTO public.audit_events (actor, action, entity_type, entity_id, summary)
  VALUES (
    p_actor, 'manual_payment', 'payment', v_payment_id::text,
    jsonb_build_object('invoiceId', p_invoice_id, 'amountCents', p_amount_cents, 'reference', p_reference)
  );

  RETURN v_payment_id;
END;
$$;
