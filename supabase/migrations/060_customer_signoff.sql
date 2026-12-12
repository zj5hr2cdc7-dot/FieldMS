-- Customer sign-off when a job is completed (signed on the tradie's phone).
ALTER TABLE public.jobs ADD COLUMN IF NOT EXISTS customer_signoff_name TEXT;
ALTER TABLE public.jobs ADD COLUMN IF NOT EXISTS customer_signature TEXT;
ALTER TABLE public.jobs ADD COLUMN IF NOT EXISTS customer_signed_at TIMESTAMPTZ;
-- Hours on site confirmed at Review and finish; Get paid prices labour from it.
ALTER TABLE public.jobs ADD COLUMN IF NOT EXISTS labour_hours NUMERIC(6,2);
