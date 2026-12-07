-- Categories and sub-categories on the material list: a folder can sit
-- inside another (Clipsal Iconic > Switches). One level deep is all the UI
-- uses. Names only need to be unique inside their parent.
ALTER TABLE public.material_folders
  ADD COLUMN IF NOT EXISTS parent_id UUID REFERENCES public.material_folders(id) ON DELETE CASCADE;
DROP INDEX IF EXISTS public.uq_material_folders_name;
CREATE UNIQUE INDEX IF NOT EXISTS uq_material_folders_name ON public.material_folders
  (tenant_id, coalesce(parent_id, '00000000-0000-0000-0000-000000000000'::uuid), lower(trim(name)));
CREATE INDEX IF NOT EXISTS idx_material_folders_parent ON public.material_folders (parent_id);
