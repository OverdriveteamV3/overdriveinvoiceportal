-- Allow rich text, the text format TextEdit and WordPad save.

UPDATE public.storage_role_defaults
SET allowed_mime_types = allowed_mime_types || ARRAY['application/rtf']::text[]
WHERE NOT ('application/rtf' = ANY(allowed_mime_types));

UPDATE public.storage_accounts
SET allowed_mime_types = allowed_mime_types || ARRAY['application/rtf']::text[]
WHERE allowed_mime_types IS NOT NULL
  AND NOT ('application/rtf' = ANY(allowed_mime_types));
