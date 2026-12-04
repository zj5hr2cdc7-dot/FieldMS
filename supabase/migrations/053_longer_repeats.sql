-- Sparky work repeats over longer gaps too: test and tag, smoke alarms,
-- maintenance visits. Adds every 3 months, every 6 months and yearly.
ALTER TABLE public.jobs DROP CONSTRAINT IF EXISTS jobs_recurrence_check;
ALTER TABLE public.jobs ADD CONSTRAINT jobs_recurrence_check
  CHECK (recurrence IN ('none', 'weekly', 'fortnightly', 'monthly', 'quarterly', 'six_monthly', 'yearly'));
