-- ============================================================
-- 043: Simple names for materials, and materials used on site
--
-- Product codes ("CLIPSAL 2025-WE", "HPM XL777") are how wholesalers and
-- invoices name things; "double power point, white" is how a sparky does.
--
--   tenant_materials         the business's own material list. Each item
--                            keeps its code and description, plus an
--                            optional simple_name the crew searches by.
--   material_name_requests   a crew member suggests a simple name; the
--                            owner or a manager approves (optionally
--                            reworded) or rejects it. Only approved names
--                            reach tenant_materials.simple_name.
--   job_materials_used       what was used on a job, recorded from the
--                            field app. No prices: the office prices it
--                            when invoicing (job_billing_items stays
--                            owner-only, as migration 024 set it).
--
-- Who can do what:
--   Everyone in the workspace reads the material list and can add an item
--   (code + description). Only office (owner/manager) can set or change a
--   simple name directly; a trigger enforces that whatever the client sends.
--   Anyone can suggest a name; they see their own suggestions; office sees
--   all of them and decides via decide_material_name().
--   Materials used: anyone who can see the job can record and remove their
--   own lines; office manages all.
--
-- Safe to re-run.
-- ============================================================

CREATE TABLE IF NOT EXISTS public.tenant_materials (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id         UUID NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  code              TEXT,
  description       TEXT NOT NULL,
  simple_name       TEXT,
  unit              TEXT NOT NULL DEFAULT 'each',
  master_product_id UUID REFERENCES public.master_products(id) ON DELETE SET NULL,
  created_by        UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at        TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
  updated_at        TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
  CONSTRAINT tenant_materials_description_not_blank CHECK (length(trim(description)) > 0),
  CONSTRAINT tenant_materials_simple_name_len CHECK (simple_name IS NULL OR length(trim(simple_name)) BETWEEN 1 AND 80)
);

-- One row per code per business (codes compared without case or spaces).
CREATE UNIQUE INDEX IF NOT EXISTS uq_tenant_materials_code
  ON public.tenant_materials (tenant_id, lower(regexp_replace(code, '\s+', '', 'g')))
  WHERE code IS NOT NULL AND length(trim(code)) > 0;
CREATE INDEX IF NOT EXISTS idx_tenant_materials_tenant ON public.tenant_materials (tenant_id);

CREATE TABLE IF NOT EXISTS public.material_name_requests (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     UUID NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  material_id   UUID NOT NULL REFERENCES public.tenant_materials(id) ON DELETE CASCADE,
  proposed_name TEXT NOT NULL CHECK (length(trim(proposed_name)) BETWEEN 1 AND 80),
  requested_by  UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  status        TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  final_name    TEXT,
  decided_by    UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  decided_at    TIMESTAMP WITH TIME ZONE,
  created_at    TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);

-- One open suggestion per person per item: suggesting again replaces it.
CREATE UNIQUE INDEX IF NOT EXISTS uq_material_name_requests_open
  ON public.material_name_requests (material_id, requested_by) WHERE status = 'pending';
CREATE INDEX IF NOT EXISTS idx_material_name_requests_tenant
  ON public.material_name_requests (tenant_id, status, created_at DESC);

CREATE TABLE IF NOT EXISTS public.job_materials_used (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   UUID NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  job_id      UUID NOT NULL REFERENCES public.jobs(id) ON DELETE CASCADE,
  material_id UUID REFERENCES public.tenant_materials(id) ON DELETE SET NULL,
  -- Frozen at the time it was added, so renaming later never rewrites history.
  label       TEXT NOT NULL,
  code        TEXT,
  quantity    NUMERIC(12,3) NOT NULL DEFAULT 1 CHECK (quantity > 0),
  unit        TEXT NOT NULL DEFAULT 'each',
  added_by    UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at  TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_job_materials_used_job ON public.job_materials_used (job_id, created_at);

-- ── Only office may set a simple name directly ─────────────────
CREATE OR REPLACE FUNCTION public.fieldms_guard_simple_name()
RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF current_user IN ('postgres', 'service_role', 'supabase_admin') THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'INSERT' AND NEW.simple_name IS NOT NULL AND NOT public.is_office(NEW.tenant_id) THEN
    RAISE EXCEPTION 'Only the owner or a manager can set a simple name. Suggest one instead.' USING ERRCODE = '42501';
  END IF;
  IF TG_OP = 'UPDATE' AND NEW.simple_name IS DISTINCT FROM OLD.simple_name AND NOT public.is_office(NEW.tenant_id) THEN
    RAISE EXCEPTION 'Only the owner or a manager can change a simple name. Suggest one instead.' USING ERRCODE = '42501';
  END IF;
  NEW.updated_at := NOW();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS fieldms_guard_simple_name ON public.tenant_materials;
CREATE TRIGGER fieldms_guard_simple_name
  BEFORE INSERT OR UPDATE ON public.tenant_materials
  FOR EACH ROW EXECUTE FUNCTION public.fieldms_guard_simple_name();

-- ── Approve or reject a suggestion (office only) ───────────────
CREATE OR REPLACE FUNCTION public.decide_material_name(p_request UUID, p_approve BOOLEAN, p_final_name TEXT DEFAULT NULL)
RETURNS VOID
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  req public.material_name_requests%ROWTYPE;
  chosen TEXT;
BEGIN
  SELECT * INTO req FROM public.material_name_requests WHERE id = p_request FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Suggestion not found' USING ERRCODE = 'P0002';
  END IF;
  IF NOT public.is_office(req.tenant_id) THEN
    RAISE EXCEPTION 'Only the owner or a manager can approve names' USING ERRCODE = '42501';
  END IF;
  IF req.status <> 'pending' THEN
    RETURN;
  END IF;

  IF p_approve THEN
    chosen := left(trim(coalesce(nullif(trim(p_final_name), ''), req.proposed_name)), 80);
    UPDATE public.tenant_materials SET simple_name = chosen, updated_at = NOW() WHERE id = req.material_id;
    UPDATE public.material_name_requests
       SET status = 'approved', final_name = chosen, decided_by = auth.uid(), decided_at = NOW()
     WHERE id = req.id;
    -- Other open suggestions for the same item are settled by this decision.
    UPDATE public.material_name_requests
       SET status = 'rejected', decided_by = auth.uid(), decided_at = NOW()
     WHERE material_id = req.material_id AND status = 'pending' AND id <> req.id;
  ELSE
    UPDATE public.material_name_requests
       SET status = 'rejected', decided_by = auth.uid(), decided_at = NOW()
     WHERE id = req.id;
  END IF;
END;
$$;
GRANT EXECUTE ON FUNCTION public.decide_material_name(UUID, BOOLEAN, TEXT) TO authenticated;

-- ── Row level security ─────────────────────────────────────────
ALTER TABLE public.tenant_materials       ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.material_name_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.job_materials_used     ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Members read materials" ON public.tenant_materials;
CREATE POLICY "Members read materials" ON public.tenant_materials
  FOR SELECT USING (public.is_member(tenant_id));

DROP POLICY IF EXISTS "Members add materials" ON public.tenant_materials;
CREATE POLICY "Members add materials" ON public.tenant_materials
  FOR INSERT WITH CHECK (public.is_member(tenant_id) AND created_by = auth.uid());

DROP POLICY IF EXISTS "Office edits materials" ON public.tenant_materials;
CREATE POLICY "Office edits materials" ON public.tenant_materials
  FOR UPDATE USING (public.is_office(tenant_id)) WITH CHECK (public.is_office(tenant_id));

DROP POLICY IF EXISTS "Office deletes materials" ON public.tenant_materials;
CREATE POLICY "Office deletes materials" ON public.tenant_materials
  FOR DELETE USING (public.is_office(tenant_id));

DROP POLICY IF EXISTS "Read own or office reads all name requests" ON public.material_name_requests;
CREATE POLICY "Read own or office reads all name requests" ON public.material_name_requests
  FOR SELECT USING (public.is_member(tenant_id) AND (requested_by = auth.uid() OR public.is_office(tenant_id)));

DROP POLICY IF EXISTS "Members suggest names" ON public.material_name_requests;
CREATE POLICY "Members suggest names" ON public.material_name_requests
  FOR INSERT WITH CHECK (
    public.is_member(tenant_id) AND requested_by = auth.uid() AND status = 'pending'
    AND EXISTS (SELECT 1 FROM public.tenant_materials m WHERE m.id = material_id AND m.tenant_id = material_name_requests.tenant_id)
  );

-- A crew member may withdraw (delete) their own pending suggestion to replace it.
DROP POLICY IF EXISTS "Withdraw own pending suggestion" ON public.material_name_requests;
CREATE POLICY "Withdraw own pending suggestion" ON public.material_name_requests
  FOR DELETE USING (requested_by = auth.uid() AND status = 'pending');

-- Decisions go through decide_material_name(); no direct UPDATE policy.

DROP POLICY IF EXISTS "Office manages materials used" ON public.job_materials_used;
CREATE POLICY "Office manages materials used" ON public.job_materials_used
  FOR ALL USING (public.is_office(tenant_id)) WITH CHECK (public.is_office(tenant_id));

-- The jobs subquery runs under the jobs table's own RLS, so a technician
-- can only record materials on jobs they are allowed to see.
DROP POLICY IF EXISTS "Crew read materials on visible jobs" ON public.job_materials_used;
CREATE POLICY "Crew read materials on visible jobs" ON public.job_materials_used
  FOR SELECT USING (public.is_member(tenant_id) AND EXISTS (SELECT 1 FROM public.jobs j WHERE j.id = job_id));

DROP POLICY IF EXISTS "Crew record materials on visible jobs" ON public.job_materials_used;
CREATE POLICY "Crew record materials on visible jobs" ON public.job_materials_used
  FOR INSERT WITH CHECK (
    public.is_member(tenant_id) AND added_by = auth.uid()
    AND EXISTS (SELECT 1 FROM public.jobs j WHERE j.id = job_id AND j.tenant_id = job_materials_used.tenant_id)
  );

DROP POLICY IF EXISTS "Crew change own lines" ON public.job_materials_used;
CREATE POLICY "Crew change own lines" ON public.job_materials_used
  FOR UPDATE USING (added_by = auth.uid()) WITH CHECK (added_by = auth.uid());

DROP POLICY IF EXISTS "Crew remove own lines" ON public.job_materials_used;
CREATE POLICY "Crew remove own lines" ON public.job_materials_used
  FOR DELETE USING (added_by = auth.uid());
