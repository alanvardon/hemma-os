-- Plan 206, stage 2 — delete save receipts after 90 days.
--
-- Every save through the sync_* functions leaves a receipt in
-- private.sync_operation_receipts. A device that never got the answer can then
-- repeat the save and get the same answer again. Until now nothing deleted the
-- receipts, so the table only grew.
--
-- This migration only creates the function. Nothing is deleted until the owner
-- schedules it by hand in production, as with private.purge_bank_inbox().
--
-- Why 90 days: a repeat normally comes within seconds, or when the device is
-- online again. 90 days also covers a device that has been put away for months.
--
-- Why it is safe (every case is tested in sync_receipt_purge_test.sql): no
-- request changes data a second time when its receipt is gone.
--   * New row, change, delete, settle, reopen, delete of a loan part, undone
--     bank change: refused, because the row's revision has moved on or its id is
--     on the deletion list ('sync-tombstones-v1' in public.tool_state). That
--     list must therefore never be purged.
--   * Import and bank change: answered 'applied', and nothing is changed.
--
-- BEFORE SCHEDULING: the app version that ignores revisions a save can't have
-- produced itself must be live. When its receipt is gone, a repeated import or
-- bank change is answered with today's revision instead of the original one. An
-- older app takes that number as the base for its next save, and would then
-- overwrite what the partner changed in the meantime without asking.
--
-- Schedule, every night at 03:20 UTC (needs pg_cron, see
-- supabase/functions/policy-rate-notify/README.md):
--   select cron.schedule('purge-sync-receipts', '20 3 * * *',
--     $$select private.purge_sync_receipts()$$);
--
-- Check after the first night. The status should be 'succeeded', and the oldest
-- receipt less than 91 days old:
--   select status, return_message, start_time from cron.job_run_details
--     where jobid = (select jobid from cron.job where jobname = 'purge-sync-receipts')
--     order by start_time desc limit 1;
--   select min(created_at) from private.sync_operation_receipts;
--
-- Unschedule:
--   select cron.unschedule('purge-sync-receipts');
--
-- No index on created_at: one nightly scan of this small table is cheap, while
-- an index would add work to every save.

create function private.purge_sync_receipts()
returns void
language plpgsql
security definer
set search_path to ''
as $$
begin
  delete from private.sync_operation_receipts
   where created_at < pg_catalog.now() - interval '90 days';
end;
$$;

alter function private.purge_sync_receipts() owner to postgres;
revoke all on function private.purge_sync_receipts() from public, anon, authenticated, service_role;
