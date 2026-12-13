-- Variations signed on site: the customer's signature, and whether it has
-- been put on an invoice yet (so it is never charged twice).
ALTER TABLE public.job_variations ADD COLUMN IF NOT EXISTS customer_signature TEXT;
ALTER TABLE public.job_variations ADD COLUMN IF NOT EXISTS invoiced_at TIMESTAMPTZ;
