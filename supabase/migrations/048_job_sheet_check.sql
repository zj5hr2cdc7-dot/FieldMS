-- ============================================================
-- 048: The office checks a job sheet before it is invoiced
--
-- A job the crew completes waits for the owner or a manager to check
-- the job sheet (work completed, photos, materials, notes) and confirm
-- it. Only then can the owner send the invoice.
--
--   sheet_confirmed_at / sheet_confirmed_by   set when the office confirms.
--
-- Guard: only office (owner/manager) can set or change the confirmation.
-- Reopening a job (status back from completed) clears it, so a changed
-- job sheet is checked again.
--
-- Safe to re-run.
-- ============================================================

ALTER TABLE public.jobs ADD COLUMN IF NOT EXISTS sheet_confirmed_at TIMESTAMP WITH TIME ZONE;
ALTER TABLE public.jobs ADD COLUMN IF NOT EXISTS sheet_confirmed_by UUID REFERENCES auth.users(id) ON DELETE SET NULL;

CREATE OR REPLACE FUNCTION public.fieldms_guard_sheet_confirm()
RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  -- Reopened: the sheet needs checking again.
  IF OLD.status = 'completed' AND NEW.status IS DISTINCT FROM 'completed' THEN
    NEW.sheet_confirmed_at := NULL;
    NEW.sheet_confirmed_by := NULL;
    RETURN NEW;
  END IF;
  IF current_user IN ('postgres', 'service_role', 'supabase_admin') THEN
    RETURN NEW;
  END IF;
  IF (NEW.sheet_confirmed_at IS DISTINCT FROM OLD.sheet_confirmed_at
      OR NEW.sheet_confirmed_by IS DISTINCT FROM OLD.sheet_confirmed_by)
     AND NOT public.is_office(NEW.tenant_id) THEN
    RAISE EXCEPTION 'Only the owner or a manager can confirm a job sheet.' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS fieldms_guard_sheet_confirm ON public.jobs;
CREATE TRIGGER fieldms_guard_sheet_confirm
  BEFORE UPDATE ON public.jobs
  FOR EACH ROW EXECUTE FUNCTION public.fieldms_guard_sheet_confirm();

-- Jobs already completed before this change are treated as checked, so
-- nothing old suddenly blocks an invoice.
UPDATE public.jobs SET sheet_confirmed_at = COALESCE(updated_at, NOW())
WHERE status = 'completed' AND sheet_confirmed_at IS NULL;
