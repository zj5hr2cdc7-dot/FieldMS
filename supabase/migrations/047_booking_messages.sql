-- ============================================================
-- 047: Booking confirmations, day-before reminders, arrival windows
--
-- jobs.arrival_window   'morning' | 'afternoon' when the customer is
--                       given a window instead of a set time.
-- reminder_log kinds    'booking' (confirmation sent when the job is
--                       booked) and 'visit' (reminder the day before).
-- tenant_reminder_settings.visit_reminders
--                       on by default; a workspace with no settings row
--                       is treated as on.
--
-- Safe to re-run.
-- ============================================================

ALTER TABLE public.jobs ADD COLUMN IF NOT EXISTS arrival_window TEXT;
ALTER TABLE public.jobs DROP CONSTRAINT IF EXISTS jobs_arrival_window_check;
ALTER TABLE public.jobs ADD CONSTRAINT jobs_arrival_window_check
  CHECK (arrival_window IS NULL OR arrival_window IN ('morning', 'afternoon'));

ALTER TABLE public.reminder_log DROP CONSTRAINT IF EXISTS reminder_log_kind_check;
ALTER TABLE public.reminder_log ADD CONSTRAINT reminder_log_kind_check
  CHECK (kind IN ('quote', 'invoice', 'testing_digest', 'welcome', 'trial', 'booking', 'visit'));

ALTER TABLE public.tenant_reminder_settings
  ADD COLUMN IF NOT EXISTS visit_reminders BOOLEAN NOT NULL DEFAULT TRUE;
