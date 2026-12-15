-- Call-out / quote fee: the business's usual fee (null = not used) and the
-- fee on a booked job. Ex GST.
ALTER TABLE public.tenants ADD COLUMN IF NOT EXISTS callout_fee NUMERIC(10,2);
ALTER TABLE public.jobs ADD COLUMN IF NOT EXISTS callout_fee NUMERIC(10,2);
-- Buy price of each quoted material at the time of quoting, so a quote can
-- warn when supplier prices have moved since it was sent.
ALTER TABLE public.estimate_items ADD COLUMN IF NOT EXISTS buy_cost NUMERIC(12,4);
