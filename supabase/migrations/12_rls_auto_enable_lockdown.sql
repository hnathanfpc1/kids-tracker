-- 12: lock down public.rls_auto_enable().
-- It is the Supabase-created function behind the `ensure_rls` event trigger (it turns on row level security for
-- every new table in `public`). Nothing in the app calls it. It had no explicit grants, so the default let
-- PUBLIC, and with it anon and signed-in users, run it through /rest/v1/rpc/rls_auto_enable (outside an event
-- trigger it fails, so this was a warning, not a leak). Event triggers do not check EXECUTE when they fire,
-- so the trigger keeps working. The function and the trigger are left in place.
-- Safe to re-run. No data is read or changed.
-- (Row level security on kt_backup.app_users_20261121 and kt_backup.functions_20261121 was already done by 11.)
revoke execute on function public.rls_auto_enable() from public;
revoke execute on function public.rls_auto_enable() from anon, authenticated;
grant execute on function public.rls_auto_enable() to service_role;
