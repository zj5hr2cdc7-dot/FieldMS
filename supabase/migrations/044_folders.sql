-- ============================================================
-- 044: Folders for materials and for site photos
--
--   material_folders     groups on the business's material list
--                        ("Switchboard", "Lighting", "Data"). The owner or a
--                        manager creates, renames and deletes them and files
--                        items; the crew browses by folder on site.
--   job_photo_folders    folders inside one job's photos ("Before",
--                        "Switchboard", "After"). Anyone who can see the job
--                        can add, rename and remove them, and file photos.
--
-- Deleting a folder never deletes what is in it: items and photos just go
-- back to unsorted (ON DELETE SET NULL).
--
-- Safe to re-run.
-- ============================================================

-- ── Material folders ───────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.material_folders (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id  UUID NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  name       TEXT NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 60),
  sort_order INT NOT NULL DEFAULT 0,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_material_folders_name ON public.material_folders (tenant_id, lower(trim(name)));

ALTER TABLE public.tenant_materials
  ADD COLUMN IF NOT EXISTS folder_id UUID REFERENCES public.material_folders(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_tenant_materials_folder ON public.tenant_materials (folder_id);

ALTER TABLE public.material_folders ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Members read material folders" ON public.material_folders;
CREATE POLICY "Members read material folders" ON public.material_folders
  FOR SELECT USING (public.is_member(tenant_id));

DROP POLICY IF EXISTS "Office manages material folders" ON public.material_folders;
CREATE POLICY "Office manages material folders" ON public.material_folders
  FOR ALL USING (public.is_office(tenant_id)) WITH CHECK (public.is_office(tenant_id));

-- ── Job photo folders ──────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.job_photo_folders (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id  UUID NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  job_id     UUID NOT NULL REFERENCES public.jobs(id) ON DELETE CASCADE,
  name       TEXT NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 60),
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_job_photo_folders_name ON public.job_photo_folders (job_id, lower(trim(name)));

ALTER TABLE public.job_photos
  ADD COLUMN IF NOT EXISTS folder_id UUID REFERENCES public.job_photo_folders(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_job_photos_folder ON public.job_photos (folder_id);

ALTER TABLE public.job_photo_folders ENABLE ROW LEVEL SECURITY;

-- The jobs subquery runs under the jobs table's own RLS: a technician only
-- sees and manages folders on jobs they can see.
DROP POLICY IF EXISTS "Members use photo folders on visible jobs" ON public.job_photo_folders;
CREATE POLICY "Members use photo folders on visible jobs" ON public.job_photo_folders
  FOR ALL
  USING (public.is_member(tenant_id) AND EXISTS (SELECT 1 FROM public.jobs j WHERE j.id = job_id))
  WITH CHECK (
    public.is_member(tenant_id)
    AND EXISTS (SELECT 1 FROM public.jobs j WHERE j.id = job_id AND j.tenant_id = job_photo_folders.tenant_id)
  );
