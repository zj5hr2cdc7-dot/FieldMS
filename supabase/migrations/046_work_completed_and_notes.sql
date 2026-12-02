-- ============================================================
-- 046: Work completed + job notes (the job's diary)
--
-- jobs.work_completed: what was actually done, written by the tech on
-- site. It is what the office copies onto the invoice. The existing jobs
-- UPDATE policy already lets the assigned tech (and office) write it.
--
-- job_notes: short dated notes against a job (like ServiceM8's Diary).
-- Anyone who can see the job can read and add notes; you can delete
-- your own, office can delete any.
--
-- Safe to re-run.
-- ============================================================

ALTER TABLE public.jobs ADD COLUMN IF NOT EXISTS work_completed TEXT;

CREATE TABLE IF NOT EXISTS public.job_notes (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id  UUID NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  job_id     UUID NOT NULL REFERENCES public.jobs(id) ON DELETE CASCADE,
  author_id  UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  body       TEXT NOT NULL CHECK (length(trim(body)) BETWEEN 1 AND 4000),
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_job_notes_job ON public.job_notes (job_id, created_at DESC);

ALTER TABLE public.job_notes ENABLE ROW LEVEL SECURITY;

-- The jobs subquery runs under the jobs table's own RLS, so a tech only
-- reaches notes on jobs they can see.
DROP POLICY IF EXISTS "Members read notes on visible jobs" ON public.job_notes;
CREATE POLICY "Members read notes on visible jobs" ON public.job_notes
  FOR SELECT USING (public.is_member(tenant_id) AND EXISTS (SELECT 1 FROM public.jobs j WHERE j.id = job_id));

DROP POLICY IF EXISTS "Members add notes on visible jobs" ON public.job_notes;
CREATE POLICY "Members add notes on visible jobs" ON public.job_notes
  FOR INSERT WITH CHECK (
    public.is_member(tenant_id)
    AND author_id = auth.uid()
    AND EXISTS (SELECT 1 FROM public.jobs j WHERE j.id = job_id AND j.tenant_id = job_notes.tenant_id)
  );

DROP POLICY IF EXISTS "Authors or office delete notes" ON public.job_notes;
CREATE POLICY "Authors or office delete notes" ON public.job_notes
  FOR DELETE USING (author_id = auth.uid() OR public.is_office(tenant_id));
