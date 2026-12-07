-- 11: turn on row level security (no policies) for the two kt_backup tables the Supabase advisor flagged.
-- The kt_backup schema is not exposed to the API and anon/authenticated have no grants on these tables, so this
-- changes no behavior: it only closes the advisor warning. Safe to re-run. No data is read or changed.
alter table if exists kt_backup.app_users_20261121 enable row level security;
alter table if exists kt_backup.functions_20261121 enable row level security;
