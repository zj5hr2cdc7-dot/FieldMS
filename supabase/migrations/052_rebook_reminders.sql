-- Yearly smoke alarm check reminder: a switch-on feature. 11 months after a
-- smoke alarm job is finished, the customer gets a text that the next yearly
-- check is due. Off until the owner turns it on in Features.
ALTER TABLE public.tenant_reminder_settings
  ADD COLUMN IF NOT EXISTS rebook_reminders BOOLEAN NOT NULL DEFAULT FALSE;

ALTER TABLE public.reminder_log DROP CONSTRAINT IF EXISTS reminder_log_kind_check;
ALTER TABLE public.reminder_log ADD CONSTRAINT reminder_log_kind_check
  CHECK (kind IN ('quote', 'invoice', 'testing_digest', 'welcome', 'trial', 'booking', 'visit', 'rebook'));
