-- Private link for the customer's job card (/job-card/<token>).
ALTER TABLE public.jobs ADD COLUMN IF NOT EXISTS card_token TEXT UNIQUE DEFAULT replace(gen_random_uuid()::text, '-', '');
UPDATE public.jobs SET card_token = replace(gen_random_uuid()::text, '-', '') WHERE card_token IS NULL;
