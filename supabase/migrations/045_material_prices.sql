-- ============================================================
-- 045: Your buy price for each material
--
-- Kept apart from tenant_materials on purpose: the crew can read the
-- material list (names, codes, folders) but must never see what the
-- business pays. Only owner and managers can read or change prices.
--
-- unit_cost is ex GST, per the item's unit. supplier and price_date say
-- where the figure came from, so a stale price is obvious.
--
-- Safe to re-run.
-- ============================================================

CREATE TABLE IF NOT EXISTS public.tenant_material_prices (
  material_id UUID PRIMARY KEY REFERENCES public.tenant_materials(id) ON DELETE CASCADE,
  tenant_id   UUID NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  unit_cost   NUMERIC(12,4) NOT NULL CHECK (unit_cost >= 0),
  supplier    TEXT,
  price_date  DATE NOT NULL DEFAULT CURRENT_DATE,
  updated_at  TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_tenant_material_prices_tenant ON public.tenant_material_prices (tenant_id);

ALTER TABLE public.tenant_material_prices ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Office manages material prices" ON public.tenant_material_prices;
CREATE POLICY "Office manages material prices" ON public.tenant_material_prices
  FOR ALL USING (public.is_office(tenant_id)) WITH CHECK (public.is_office(tenant_id));
