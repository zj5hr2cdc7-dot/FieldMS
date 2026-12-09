-- ============================================================
-- 057 · SWMS and JSEA on jobs
--
-- safety_docs     one SWMS or JSEA for a job: high-risk work, job steps
--                 with hazards / risk before / controls / risk after, PPE,
--                 site checks, emergency info (all in data jsonb)
-- safety_signons  everyone who read and signed it, with their signature
--
-- Anyone on the team can start and sign one. A signed document can still
-- take more sign-ons (a worker arriving later) but its content is locked.
-- ============================================================
CREATE TABLE IF NOT EXISTS public.safety_docs (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     UUID NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  job_id        UUID REFERENCES public.jobs(id) ON DELETE SET NULL,
  kind          TEXT NOT NULL CHECK (kind IN ('swms', 'jsea')),
  status        TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'signed')),
  title         TEXT NOT NULL DEFAULT '',
  data          JSONB NOT NULL DEFAULT '{}'::jsonb,
  doc_number    TEXT,
  public_token  TEXT NOT NULL UNIQUE DEFAULT replace(gen_random_uuid()::text, '-', ''),
  created_by    UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  completed_at  TIMESTAMPTZ,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_safety_docs_job ON public.safety_docs (job_id);
CREATE INDEX IF NOT EXISTS idx_safety_docs_tenant ON public.safety_docs (tenant_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.safety_signons (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  doc_id     UUID NOT NULL REFERENCES public.safety_docs(id) ON DELETE CASCADE,
  tenant_id  UUID NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  user_id    UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  name       TEXT NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 80),
  role       TEXT NOT NULL DEFAULT 'worker' CHECK (role IN ('worker', 'supervisor')),
  signature  TEXT NOT NULL,
  signed_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_safety_signons_doc ON public.safety_signons (doc_id);

ALTER TABLE public.safety_docs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.safety_signons ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Team reads safety docs" ON public.safety_docs;
CREATE POLICY "Team reads safety docs" ON public.safety_docs FOR SELECT USING (public.is_member(tenant_id));
DROP POLICY IF EXISTS "Team starts safety docs" ON public.safety_docs;
CREATE POLICY "Team starts safety docs" ON public.safety_docs FOR INSERT WITH CHECK (public.is_member(tenant_id) AND created_by = auth.uid());
DROP POLICY IF EXISTS "Team edits draft safety docs" ON public.safety_docs;
CREATE POLICY "Team edits draft safety docs" ON public.safety_docs FOR UPDATE
  USING (public.is_member(tenant_id) AND (status = 'draft' OR public.is_office(tenant_id)))
  WITH CHECK (public.is_member(tenant_id));
DROP POLICY IF EXISTS "Office deletes safety docs" ON public.safety_docs;
CREATE POLICY "Office deletes safety docs" ON public.safety_docs FOR DELETE USING (public.is_office(tenant_id));

DROP POLICY IF EXISTS "Team reads sign-ons" ON public.safety_signons;
CREATE POLICY "Team reads sign-ons" ON public.safety_signons FOR SELECT USING (public.is_member(tenant_id));
DROP POLICY IF EXISTS "Team signs on" ON public.safety_signons;
CREATE POLICY "Team signs on" ON public.safety_signons FOR INSERT WITH CHECK (
  public.is_member(tenant_id)
  AND EXISTS (SELECT 1 FROM public.safety_docs d WHERE d.id = doc_id AND d.tenant_id = safety_signons.tenant_id)
);
DROP POLICY IF EXISTS "Office removes sign-ons" ON public.safety_signons;
CREATE POLICY "Office removes sign-ons" ON public.safety_signons FOR DELETE USING (public.is_office(tenant_id));
