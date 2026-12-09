-- Saved SWMS / JSEA templates: a business saves a finished one and starts
-- the next similar job from it. Office manages; everyone can use them.
CREATE TABLE IF NOT EXISTS public.safety_templates (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id  UUID NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  kind       TEXT NOT NULL CHECK (kind IN ('swms', 'jsea')),
  name       TEXT NOT NULL CHECK (length(trim(name)) BETWEEN 2 AND 80),
  data       JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_safety_templates_tenant ON public.safety_templates (tenant_id);
ALTER TABLE public.safety_templates ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Team reads safety templates" ON public.safety_templates;
CREATE POLICY "Team reads safety templates" ON public.safety_templates FOR SELECT USING (public.is_member(tenant_id));
DROP POLICY IF EXISTS "Office manages safety templates" ON public.safety_templates;
CREATE POLICY "Office manages safety templates" ON public.safety_templates FOR ALL USING (public.is_office(tenant_id)) WITH CHECK (public.is_office(tenant_id));
