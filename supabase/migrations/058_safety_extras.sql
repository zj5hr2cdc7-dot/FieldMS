-- ============================================================
-- 058 · Pre-start rule, bank details, tickets, incidents, tool register
-- ============================================================
ALTER TABLE public.tenants ADD COLUMN IF NOT EXISTS jsea_required BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE public.tenants ADD COLUMN IF NOT EXISTS bank_account_name TEXT;
ALTER TABLE public.tenants ADD COLUMN IF NOT EXISTS bank_bsb TEXT;
ALTER TABLE public.tenants ADD COLUMN IF NOT EXISTS bank_account_number TEXT;
ALTER TABLE public.tenants ADD COLUMN IF NOT EXISTS payid TEXT;
ALTER TABLE public.tenant_reminder_settings ADD COLUMN IF NOT EXISTS weekly_summary BOOLEAN NOT NULL DEFAULT false;

-- Licences and tickets for each person (electrical licence, white card, EWP, first aid…)
CREATE TABLE IF NOT EXISTS public.staff_tickets (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   UUID NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  user_id     UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  person_name TEXT NOT NULL,
  kind        TEXT NOT NULL,
  number      TEXT,
  expires_on  DATE,
  created_by  UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_staff_tickets_tenant ON public.staff_tickets (tenant_id, expires_on);

-- Incidents, near misses and hazards reported from site
CREATE TABLE IF NOT EXISTS public.incidents (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id       UUID NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  job_id          UUID REFERENCES public.jobs(id) ON DELETE SET NULL,
  reported_by     UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  reporter_name   TEXT,
  kind            TEXT NOT NULL CHECK (kind IN ('incident', 'near_miss', 'hazard')),
  happened_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  location        TEXT,
  what_happened   TEXT NOT NULL,
  injury          BOOLEAN NOT NULL DEFAULT false,
  injured_person  TEXT,
  treatment       TEXT,
  action_taken    TEXT,
  notifiable      BOOLEAN NOT NULL DEFAULT false,
  status          TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed')),
  follow_up       TEXT,
  closed_at       TIMESTAMPTZ,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_incidents_tenant ON public.incidents (tenant_id, created_at DESC);

-- The business's own tools, leads, ladders and testers
CREATE TABLE IF NOT EXISTS public.tool_register (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id        UUID NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  name             TEXT NOT NULL,
  kind             TEXT NOT NULL DEFAULT 'tool' CHECK (kind IN ('tool', 'lead', 'ladder', 'tester', 'other')),
  serial           TEXT,
  held_by          TEXT,
  test_due         DATE,
  calibration_due  DATE,
  notes            TEXT,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_tool_register_tenant ON public.tool_register (tenant_id);

ALTER TABLE public.staff_tickets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.incidents ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tool_register ENABLE ROW LEVEL SECURITY;

-- Tickets: everyone sees the team's; you add your own, the office manages all.
DROP POLICY IF EXISTS "Team reads tickets" ON public.staff_tickets;
CREATE POLICY "Team reads tickets" ON public.staff_tickets FOR SELECT USING (public.is_member(tenant_id));
DROP POLICY IF EXISTS "Add own tickets" ON public.staff_tickets;
CREATE POLICY "Add own tickets" ON public.staff_tickets FOR INSERT WITH CHECK (public.is_member(tenant_id) AND (user_id = auth.uid() OR public.is_office(tenant_id)));
DROP POLICY IF EXISTS "Edit own tickets" ON public.staff_tickets;
CREATE POLICY "Edit own tickets" ON public.staff_tickets FOR UPDATE USING (public.is_member(tenant_id) AND (user_id = auth.uid() OR public.is_office(tenant_id)));
DROP POLICY IF EXISTS "Remove own tickets" ON public.staff_tickets;
CREATE POLICY "Remove own tickets" ON public.staff_tickets FOR DELETE USING (public.is_member(tenant_id) AND (user_id = auth.uid() OR public.is_office(tenant_id)));

-- Incidents: anyone reports; the office sees and closes them; you see your own.
DROP POLICY IF EXISTS "Report incidents" ON public.incidents;
CREATE POLICY "Report incidents" ON public.incidents FOR INSERT WITH CHECK (public.is_member(tenant_id) AND reported_by = auth.uid());
DROP POLICY IF EXISTS "Read incidents" ON public.incidents;
CREATE POLICY "Read incidents" ON public.incidents FOR SELECT USING (public.is_office(tenant_id) OR (public.is_member(tenant_id) AND reported_by = auth.uid()));
DROP POLICY IF EXISTS "Office manages incidents" ON public.incidents;
CREATE POLICY "Office manages incidents" ON public.incidents FOR UPDATE USING (public.is_office(tenant_id));

-- Tool register: everyone sees it; the office keeps it.
DROP POLICY IF EXISTS "Team reads tools" ON public.tool_register;
CREATE POLICY "Team reads tools" ON public.tool_register FOR SELECT USING (public.is_member(tenant_id));
DROP POLICY IF EXISTS "Office manages tools" ON public.tool_register;
CREATE POLICY "Office manages tools" ON public.tool_register FOR ALL USING (public.is_office(tenant_id)) WITH CHECK (public.is_office(tenant_id));

ALTER TABLE public.reminder_log DROP CONSTRAINT IF EXISTS reminder_log_kind_check;
ALTER TABLE public.reminder_log ADD CONSTRAINT reminder_log_kind_check
  CHECK (kind IN ('quote', 'invoice', 'testing_digest', 'welcome', 'trial', 'booking', 'visit', 'rebook', 'ticket', 'tool', 'incident', 'weekly'));
