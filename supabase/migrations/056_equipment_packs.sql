-- ============================================================
-- 056 · Equipment packs
--
-- A ready-made price list a business adds in one tap: categories,
-- sub-categories, product codes, brands/models and simple names.
-- FieldMS publishes packs (from a curated account's price list) and can sell
-- them: price_cents 0 means included free.
--
--   equipment_packs          one per pack (published or draft)
--   equipment_pack_items     the items, with their category and sub-category
--   tenant_equipment_packs   which businesses own / have installed which pack
--   platform_admins          FieldMS staff who may publish packs
--
-- Packs never carry anyone's trade prices unless the publisher chose to
-- include guide prices. All writes go through the server (service role).
-- ============================================================

CREATE TABLE IF NOT EXISTS public.platform_admins (
  user_id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE public.platform_admins ENABLE ROW LEVEL SECURITY;  -- no policies: server only

CREATE TABLE IF NOT EXISTS public.equipment_packs (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  slug          TEXT NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9-]{3,60}$'),
  name          TEXT NOT NULL CHECK (length(trim(name)) BETWEEN 2 AND 80),
  description   TEXT,
  trade         TEXT NOT NULL DEFAULT 'electrical',
  price_cents   INT NOT NULL DEFAULT 0 CHECK (price_cents >= 0),
  published     BOOLEAN NOT NULL DEFAULT false,
  has_guide_prices BOOLEAN NOT NULL DEFAULT false,
  item_count    INT NOT NULL DEFAULT 0,
  source_tenant_id UUID REFERENCES public.tenants(id) ON DELETE SET NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.equipment_pack_items (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  pack_id       UUID NOT NULL REFERENCES public.equipment_packs(id) ON DELETE CASCADE,
  category      TEXT NOT NULL,
  sub_category  TEXT,
  code          TEXT,
  description   TEXT NOT NULL,
  simple_name   TEXT,
  unit          TEXT NOT NULL DEFAULT 'each',
  guide_price   NUMERIC(12,4),
  sort          INT NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_equipment_pack_items_pack ON public.equipment_pack_items (pack_id, sort);

CREATE TABLE IF NOT EXISTS public.tenant_equipment_packs (
  tenant_id     UUID NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  pack_id       UUID NOT NULL REFERENCES public.equipment_packs(id) ON DELETE CASCADE,
  purchased_at  TIMESTAMPTZ,
  stripe_session_id TEXT,
  installed_at  TIMESTAMPTZ,
  items_added   INT NOT NULL DEFAULT 0,
  PRIMARY KEY (tenant_id, pack_id)
);

ALTER TABLE public.equipment_packs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.equipment_pack_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tenant_equipment_packs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Anyone signed in reads published packs" ON public.equipment_packs;
CREATE POLICY "Anyone signed in reads published packs" ON public.equipment_packs
  FOR SELECT USING (published AND auth.uid() IS NOT NULL);

-- Item lists are read through the server, so buyers can preview a pack
-- without being able to copy a paid one wholesale.

DROP POLICY IF EXISTS "Members read their packs" ON public.tenant_equipment_packs;
CREATE POLICY "Members read their packs" ON public.tenant_equipment_packs
  FOR SELECT USING (public.is_member(tenant_id));
