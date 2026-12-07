/**
 * Server-only: equipment packs (migration 056).
 *
 * A pack is a ready-made price list: categories, sub-categories, product
 * codes, brand/model descriptions and simple names. FieldMS publishes packs
 * from a curated account's price list and can sell them (price_cents > 0).
 * Installing one copies it into a business's own price list, filed into
 * the same categories. Their own items are never overwritten.
 */
import { createAdminClient } from '@/utils/supabase/admin'

type Admin = ReturnType<typeof createAdminClient>
const squash = (s: string) => s.toLowerCase().replace(/[\s\-_./]+/g, '')

export async function isPlatformAdmin(admin: Admin, userId: string): Promise<boolean> {
  const { data } = await admin.from('platform_admins').select('user_id').eq('user_id', userId).maybeSingle()
  return Boolean(data)
}

export interface PackSummary {
  id: string
  slug: string
  name: string
  description: string | null
  price_cents: number
  published: boolean
  item_count: number
  has_guide_prices: boolean
  categories: { name: string; subs: string[]; n: number }[]
  owned: boolean
  installed_at: string | null
  items_added: number
}

/** Category outline of a pack: what a buyer sees before they buy. */
async function outline(admin: Admin, packIds: string[]) {
  if (!packIds.length) return new Map<string, PackSummary['categories']>()
  const { data } = await admin.from('equipment_pack_items').select('pack_id, category, sub_category').in('pack_id', packIds).limit(20000)
  const out = new Map<string, Map<string, { subs: Set<string>; n: number }>>()
  for (const r of data ?? []) {
    const p = out.get(r.pack_id) ?? new Map()
    const c = p.get(r.category) ?? { subs: new Set<string>(), n: 0 }
    if (r.sub_category) c.subs.add(r.sub_category)
    c.n++
    p.set(r.category, c)
    out.set(r.pack_id, p)
  }
  return new Map([...out.entries()].map(([id, cats]) => [id, [...cats.entries()]
    .map(([name, c]) => ({ name, subs: [...c.subs].sort(), n: c.n }))
    .sort((a, b) => a.name.localeCompare(b.name))]))
}

export async function listPacks(admin: Admin, tenantId: string, includeDrafts: boolean): Promise<PackSummary[]> {
  let q = admin.from('equipment_packs').select('id, slug, name, description, price_cents, published, item_count, has_guide_prices').order('name')
  if (!includeDrafts) q = q.eq('published', true)
  const [{ data: packs }, { data: mine }] = await Promise.all([
    q,
    admin.from('tenant_equipment_packs').select('pack_id, purchased_at, installed_at, items_added').eq('tenant_id', tenantId),
  ])
  const own = new Map((mine ?? []).map((m) => [m.pack_id, m]))
  const cats = await outline(admin, (packs ?? []).map((p) => p.id))
  return (packs ?? []).map((p) => {
    const o = own.get(p.id)
    return {
      ...p,
      categories: cats.get(p.id) ?? [],
      owned: p.price_cents === 0 || Boolean(o?.purchased_at),
      installed_at: o?.installed_at ?? null,
      items_added: o?.items_added ?? 0,
    } as PackSummary
  })
}

/** A few items from each sub-category, so a buyer can see what's in it. */
export async function previewPack(admin: Admin, packId: string, full: boolean) {
  const { data } = await admin
    .from('equipment_pack_items')
    .select('category, sub_category, code, description, simple_name')
    .eq('pack_id', packId)
    .order('sort')
    .limit(5000)
  const rows = data ?? []
  if (full) return { items: rows, total: rows.length }
  const seen = new Map<string, number>()
  const items = rows.filter((r) => {
    const k = `${r.category}::${r.sub_category ?? ''}`
    const n = seen.get(k) ?? 0
    seen.set(k, n + 1)
    return n < 3
  })
  return { items, total: rows.length }
}

/** Publish (or update) a pack from a business's price list, as filed in its categories. */
export async function publishFromTenant(admin: Admin, input: {
  sourceTenantId: string
  slug: string
  name: string
  description: string | null
  priceCents: number
  includeGuidePrices: boolean
  published: boolean
}): Promise<{ id: string; items: number }> {
  const [{ data: materials }, { data: folders }, { data: prices }] = await Promise.all([
    admin.from('tenant_materials').select('id, code, description, simple_name, unit, folder_id').eq('tenant_id', input.sourceTenantId).limit(5000),
    admin.from('material_folders').select('id, name, parent_id').eq('tenant_id', input.sourceTenantId),
    input.includeGuidePrices
      ? admin.from('tenant_material_prices').select('material_id, unit_cost').eq('tenant_id', input.sourceTenantId)
      : Promise.resolve({ data: [] as { material_id: string; unit_cost: number }[] }),
  ])
  const byId = new Map((folders ?? []).map((f) => [f.id, f]))
  const price = new Map((prices ?? []).map((p) => [p.material_id, Number(p.unit_cost)]))
  const rows = (materials ?? []).map((m) => {
    const f = m.folder_id ? byId.get(m.folder_id) : undefined
    const parent = f?.parent_id ? byId.get(f.parent_id) : undefined
    return {
      category: parent?.name ?? f?.name ?? 'Other',
      sub_category: parent ? f?.name ?? null : null,
      code: m.code,
      description: m.description,
      simple_name: m.simple_name,
      unit: m.unit || 'each',
      guide_price: input.includeGuidePrices ? price.get(m.id) ?? null : null,
    }
  }).sort((a, b) => `${a.category} ${a.sub_category ?? ''} ${a.description}`.localeCompare(`${b.category} ${b.sub_category ?? ''} ${b.description}`))
  if (!rows.length) throw new Error('That price list is empty.')

  const { data: pack, error } = await admin.from('equipment_packs').upsert({
    slug: input.slug,
    name: input.name,
    description: input.description,
    price_cents: input.priceCents,
    published: input.published,
    has_guide_prices: input.includeGuidePrices,
    item_count: rows.length,
    source_tenant_id: input.sourceTenantId,
    updated_at: new Date().toISOString(),
  }, { onConflict: 'slug' }).select('id').single()
  if (error || !pack) throw error ?? new Error('Could not save the pack')

  await admin.from('equipment_pack_items').delete().eq('pack_id', pack.id)
  for (let i = 0; i < rows.length; i += 500) {
    const { error: e2 } = await admin.from('equipment_pack_items').insert(rows.slice(i, i + 500).map((r, j) => ({ ...r, pack_id: pack.id, sort: i + j })))
    if (e2) throw e2
  }
  return { id: pack.id, items: rows.length }
}

/**
 * Adds a pack to a business's price list, filed into the pack's categories.
 * Items they already have (same code, or same description) are left alone,
 * apart from being filed if they weren't sorted. Guide prices only fill
 * items with no price of their own.
 */
export async function installPack(admin: Admin, tenantId: string, packId: string, userId: string | null): Promise<{ added: number; filed: number }> {
  const [{ data: pack }, { data: items }, { data: materials }, { data: folders }, { data: prices }] = await Promise.all([
    admin.from('equipment_packs').select('id, has_guide_prices').eq('id', packId).single(),
    admin.from('equipment_pack_items').select('*').eq('pack_id', packId).order('sort').limit(5000),
    admin.from('tenant_materials').select('id, code, description, folder_id').eq('tenant_id', tenantId).limit(5000),
    admin.from('material_folders').select('id, name, parent_id').eq('tenant_id', tenantId),
    admin.from('tenant_material_prices').select('material_id').eq('tenant_id', tenantId),
  ])
  if (!pack) throw new Error('Pack not found')

  const fkey = (parent: string | null, name: string) => `${parent ?? ''}::${name.trim().toLowerCase()}`
  const folderBy = new Map((folders ?? []).map((f) => [fkey(f.parent_id, f.name), f.id as string]))
  const ensure = async (name: string, parent: string | null) => {
    const k = fkey(parent, name)
    const hit = folderBy.get(k)
    if (hit) return hit
    const { data, error } = await admin.from('material_folders').insert({ tenant_id: tenantId, name: name.trim().slice(0, 60), parent_id: parent }).select('id').single()
    if (error || !data) throw error ?? new Error('Could not make a category')
    folderBy.set(k, data.id)
    return data.id as string
  }
  const byCode = new Map((materials ?? []).filter((m) => m.code).map((m) => [squash(m.code as string), m]))
  const byDesc = new Map((materials ?? []).map((m) => [m.description.trim().toLowerCase(), m]))
  const priced = new Set((prices ?? []).map((p) => p.material_id))

  let added = 0
  let filed = 0
  for (const it of items ?? []) {
    const cat = await ensure(it.category, null)
    const folder = it.sub_category ? await ensure(it.sub_category, cat) : cat
    const have = (it.code && byCode.get(squash(it.code))) || byDesc.get(String(it.description).trim().toLowerCase())
    let materialId: string
    if (have) {
      materialId = have.id
      if (!have.folder_id) { await admin.from('tenant_materials').update({ folder_id: folder }).eq('id', have.id); filed++ }
    } else {
      const { data, error } = await admin.from('tenant_materials').insert({
        tenant_id: tenantId, created_by: userId, code: it.code, description: it.description,
        simple_name: it.simple_name, unit: it.unit || 'each', folder_id: folder,
      }).select('id').single()
      if (error || !data) continue
      materialId = data.id
      added++
    }
    if (pack.has_guide_prices && it.guide_price != null && !priced.has(materialId)) {
      await admin.from('tenant_material_prices').insert({
        material_id: materialId, tenant_id: tenantId, unit_cost: Number(it.guide_price), supplier: 'Guide price (pack)',
      })
      priced.add(materialId)
    }
  }
  await admin.from('tenant_equipment_packs').upsert({
    tenant_id: tenantId, pack_id: packId, installed_at: new Date().toISOString(), items_added: added,
  }, { onConflict: 'tenant_id,pack_id' })
  return { added, filed }
}
