-- Branding becomes Files. Other, Projects, and Spreadsheets are retired.
-- Spreadsheet files move into Documents. Everything else moves into Files.

UPDATE public.storage_folders
SET name = 'Files'
WHERE parent_folder_id IS NULL
  AND deleted_at IS NULL
  AND lower(name) = 'branding';

UPDATE public.storage_files AS file
SET folder_id = destination.id
FROM public.storage_folders AS source
JOIN public.storage_folders AS destination
  ON destination.storage_account_id = source.storage_account_id
 AND destination.parent_folder_id IS NULL
 AND destination.deleted_at IS NULL
 AND lower(destination.name) = CASE
   WHEN lower(source.name) = 'spreadsheets' THEN 'documents'
   ELSE 'files'
 END
WHERE file.folder_id = source.id
  AND source.parent_folder_id IS NULL
  AND source.deleted_at IS NULL
  AND lower(source.name) IN ('other', 'projects', 'spreadsheets');

UPDATE public.storage_folders
SET deleted_at = now()
WHERE parent_folder_id IS NULL
  AND deleted_at IS NULL
  AND lower(name) IN ('other', 'projects', 'spreadsheets');
