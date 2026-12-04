-- Online booking page (switch-on feature).
-- Each business gets a private link /book/<booking_token>. Customers ask for
-- a job there; the request waits for the owner to book it in or decline it.
-- Nothing goes in the diary until the owner books it.
ALTER TABLE public.tenants ADD COLUMN IF NOT EXISTS booking_enabled BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE public.tenants ADD COLUMN IF NOT EXISTS booking_token TEXT UNIQUE DEFAULT replace(gen_random_uuid()::text, '-', '');
UPDATE public.tenants SET booking_token = replace(gen_random_uuid()::text, '-', '') WHERE booking_token IS NULL;

CREATE TABLE IF NOT EXISTS public.booking_requests (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id       UUID NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  name            TEXT NOT NULL,
  phone           TEXT,
  email           TEXT,
  address         TEXT,
  request         TEXT NOT NULL,
  preferred_date  DATE,
  arrival_window  TEXT CHECK (arrival_window IS NULL OR arrival_window IN ('morning', 'afternoon')),
  status          TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'booked', 'declined')),
  job_id          UUID REFERENCES public.jobs(id) ON DELETE SET NULL,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_booking_requests_tenant ON public.booking_requests (tenant_id, status, created_at DESC);

ALTER TABLE public.booking_requests ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Office reads booking requests" ON public.booking_requests;
CREATE POLICY "Office reads booking requests" ON public.booking_requests
  FOR SELECT USING (public.is_office(tenant_id));
DROP POLICY IF EXISTS "Office updates booking requests" ON public.booking_requests;
CREATE POLICY "Office updates booking requests" ON public.booking_requests
  FOR UPDATE USING (public.is_office(tenant_id)) WITH CHECK (public.is_office(tenant_id));
-- Inserts come only from the public booking API (service role).
