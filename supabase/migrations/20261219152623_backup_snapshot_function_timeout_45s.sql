-- Allow the existing consistent backup snapshot RPC time to finish.
-- Preserve the function body, grants, search_path and short lock timeout.
-- This exact migration version is already applied to the live database.
ALTER FUNCTION public.superadmin_backup_start() SET statement_timeout TO '45s';
NOTIFY pgrst, 'reload schema';
