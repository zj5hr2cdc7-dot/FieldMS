-- ============================================================
-- 042: signup and first-week improvements
--
-- reminder_log also records FieldMS's own emails to workspace owners
-- (lib/lifecycle-emails.ts): 'welcome' (step 0) and 'trial' (steps 7, 2, 0
-- = days left), with entity_id = the tenant id, so each goes once.
--
-- Safe to re-run.
-- ============================================================

ALTER TABLE public.reminder_log DROP CONSTRAINT IF EXISTS reminder_log_kind_check;
ALTER TABLE public.reminder_log ADD CONSTRAINT reminder_log_kind_check
  CHECK (kind IN ('quote', 'invoice', 'testing_digest', 'welcome', 'trial'));
