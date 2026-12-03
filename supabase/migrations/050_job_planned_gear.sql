-- ============================================================
-- 050: Planned gear on a job (from the quote, or added at booking)
--
-- job_planned_items: what gear the job was quoted/booked with. The crew
-- see it on the job (labels and quantities only, never prices) and what
-- they use is compared against it, so extras stand out.
--
-- estimate_items.material_id / is_material: quote lines that are gear.
-- When a quote is linked to a job (accepted, or converted), its gear lines
-- are copied to job_planned_items automatically (triggers below), once.
--
-- Safe to re-run.
-- ============================================================

ALTER TABLE public.estimate_items ADD COLUMN IF NOT EXISTS material_id UUID REFERENCES public.tenant_materials(id) ON DELETE SET NULL;
ALTER TABLE public.estimate_items ADD COLUMN IF NOT EXISTS is_material BOOLEAN NOT NULL DEFAULT FALSE;

CREATE TABLE IF NOT EXISTS public.job_planned_items (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   UUID NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  job_id      UUID NOT NULL REFERENCES public.jobs(id) ON DELETE CASCADE,
  material_id UUID REFERENCES public.tenant_materials(id) ON DELETE SET NULL,
  label       TEXT NOT NULL CHECK (length(trim(label)) BETWEEN 1 AND 300),
  quantity    NUMERIC(12,2) NOT NULL CHECK (quantity > 0),
  source      TEXT NOT NULL DEFAULT 'booking' CHECK (source IN ('quote', 'booking')),
  estimate_id UUID REFERENCES public.estimates(id) ON DELETE SET NULL,
  created_by  UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at  TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_job_planned_items_job ON public.job_planned_items (job_id);

ALTER TABLE public.job_planned_items ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Members read planned gear on visible jobs" ON public.job_planned_items;
CREATE POLICY "Members read planned gear on visible jobs" ON public.job_planned_items
  FOR SELECT USING (public.is_member(tenant_id) AND EXISTS (SELECT 1 FROM public.jobs j WHERE j.id = job_id));

DROP POLICY IF EXISTS "Office manages planned gear" ON public.job_planned_items;
CREATE POLICY "Office manages planned gear" ON public.job_planned_items
  FOR ALL USING (public.is_office(tenant_id))
  WITH CHECK (public.is_office(tenant_id) AND EXISTS (SELECT 1 FROM public.jobs j WHERE j.id = job_id AND j.tenant_id = job_planned_items.tenant_id));

-- Copy a quote's gear lines onto its job, once per quote.
CREATE OR REPLACE FUNCTION public.fieldms_copy_quote_gear(p_estimate UUID, p_job UUID)
RETURNS VOID
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF p_job IS NULL OR EXISTS (SELECT 1 FROM public.job_planned_items WHERE estimate_id = p_estimate) THEN
    RETURN;
  END IF;
  INSERT INTO public.job_planned_items (tenant_id, job_id, material_id, label, quantity, source, estimate_id)
  SELECT j.tenant_id, p_job, ei.material_id, ei.name, ei.quantity, 'quote', p_estimate
  FROM public.estimate_items ei
  JOIN public.jobs j ON j.id = p_job
  WHERE ei.estimate_id = p_estimate AND ei.is_material AND ei.quantity > 0;
END;
$$;

CREATE OR REPLACE FUNCTION public.fieldms_estimate_linked()
RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NEW.job_id IS NOT NULL AND (TG_OP = 'INSERT' OR OLD.job_id IS DISTINCT FROM NEW.job_id) THEN
    PERFORM public.fieldms_copy_quote_gear(NEW.id, NEW.job_id);
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS fieldms_estimate_linked ON public.estimates;
CREATE TRIGGER fieldms_estimate_linked
  AFTER INSERT OR UPDATE OF job_id ON public.estimates
  FOR EACH ROW EXECUTE FUNCTION public.fieldms_estimate_linked();

-- A quote created already linked to a job gets its lines after the quote
-- row, so copy each gear line as it arrives.
CREATE OR REPLACE FUNCTION public.fieldms_estimate_item_added()
RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_job UUID;
BEGIN
  IF NOT NEW.is_material OR NEW.quantity <= 0 THEN RETURN NEW; END IF;
  SELECT job_id INTO v_job FROM public.estimates WHERE id = NEW.estimate_id;
  IF v_job IS NULL THEN RETURN NEW; END IF;
  INSERT INTO public.job_planned_items (tenant_id, job_id, material_id, label, quantity, source, estimate_id)
  SELECT j.tenant_id, v_job, NEW.material_id, NEW.name, NEW.quantity, 'quote', NEW.estimate_id
  FROM public.jobs j WHERE j.id = v_job;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS fieldms_estimate_item_added ON public.estimate_items;
CREATE TRIGGER fieldms_estimate_item_added
  AFTER INSERT ON public.estimate_items
  FOR EACH ROW EXECUTE FUNCTION public.fieldms_estimate_item_added();
