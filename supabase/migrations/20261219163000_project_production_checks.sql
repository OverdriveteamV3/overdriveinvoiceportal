-- Production job checklist on projects (independent of sales pipeline).

ALTER TABLE public.projects
  ADD COLUMN IF NOT EXISTS production_checks text[] NOT NULL DEFAULT '{}';