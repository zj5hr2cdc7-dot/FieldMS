-- Files on a job (PDFs, plans, builder's paperwork), next to the photos.
-- Stored in the private form-attachments bucket under <tenant>/<job>/.
CREATE TABLE IF NOT EXISTS public.job_attachments (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   UUID NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  job_id      UUID NOT NULL REFERENCES public.jobs(id) ON DELETE CASCADE,
  file_path   TEXT NOT NULL,
  file_name   TEXT NOT NULL,
  mime_type   TEXT,
  size_bytes  BIGINT,
  uploaded_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_job_attachments_job ON public.job_attachments (job_id);
ALTER TABLE public.job_attachments ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Team reads job files" ON public.job_attachments;
CREATE POLICY "Team reads job files" ON public.job_attachments FOR SELECT USING (public.is_member(tenant_id));
DROP POLICY IF EXISTS "Team adds job files" ON public.job_attachments;
CREATE POLICY "Team adds job files" ON public.job_attachments FOR INSERT WITH CHECK (public.is_member(tenant_id) AND uploaded_by = auth.uid());
DROP POLICY IF EXISTS "Remove own or office" ON public.job_attachments;
CREATE POLICY "Remove own or office" ON public.job_attachments FOR DELETE USING (public.is_member(tenant_id) AND (uploaded_by = auth.uid() OR public.is_office(tenant_id)));
