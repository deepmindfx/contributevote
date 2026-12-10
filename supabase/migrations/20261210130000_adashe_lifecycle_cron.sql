-- Migration: 20261210130000_adashe_lifecycle_cron.sql
-- Purpose: Run the Adashe lifecycle sweep (deferred payout retries, reminders, overdue
--          flagging, proposal expiry) every 5 minutes directly inside Postgres, so a
--          deferred payout never depends on the edge-function scheduler being healthy.
--          service_process_adashe_lifecycle() takes a non-blocking advisory lock, so it is
--          safe if the edge function calls it at the same moment.

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'collectipay-adashe-lifecycle') THEN
    PERFORM cron.unschedule('collectipay-adashe-lifecycle');
  END IF;
  PERFORM cron.schedule(
    'collectipay-adashe-lifecycle',
    '*/5 * * * *',
    $job$SELECT public.service_process_adashe_lifecycle()$job$
  );
END
$$;
