-- ============================================================
-- 049: Smoke alarm checks (Queensland: all homes by 1 Jan 2027)
--
-- One record per job: every alarm (where, type, expiry year, tested)
-- and the compliance checks (photoelectric AS 3786-2014, interconnected,
-- every bedroom, hallways, each storey). Completing it gives the job a
-- certificate page the customer can open from a link (public_token).
--
-- expires_on is the earliest alarm expiry, for a reminder later.
--
-- Safe to re-run.
-- ============================================================

CREATE TABLE IF NOT EXISTS public.smoke_alarm_checks (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     UUID NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  job_id        UUID NOT NULL UNIQUE REFERENCES public.jobs(id) ON DELETE CASCADE,
  alarms        JSONB NOT NULL DEFAULT '[]'::jsonb,
  checks        JSONB NOT NULL DEFAULT '{}'::jsonb,
  completed_at  TIMESTAMP WITH TIME ZONE,
  completed_by  UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  expires_on    DATE,
  public_token  TEXT NOT NULL UNIQUE DEFAULT replace(gen_random_uuid()::text, '-', ''),
  created_at    TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
  updated_at    TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_smoke_alarm_checks_tenant ON public.smoke_alarm_checks (tenant_id, expires_on);

ALTER TABLE public.smoke_alarm_checks ENABLE ROW LEVEL SECURITY;

-- The jobs subquery runs under jobs RLS: a tech only reaches checks on
-- jobs they can see.
DROP POLICY IF EXISTS "Members use smoke checks on visible jobs" ON public.smoke_alarm_checks;
CREATE POLICY "Members use smoke checks on visible jobs" ON public.smoke_alarm_checks
  FOR ALL
  USING (public.is_member(tenant_id) AND EXISTS (SELECT 1 FROM public.jobs j WHERE j.id = job_id))
  WITH CHECK (
    public.is_member(tenant_id)
    AND EXISTS (SELECT 1 FROM public.jobs j WHERE j.id = job_id AND j.tenant_id = smoke_alarm_checks.tenant_id)
  );
