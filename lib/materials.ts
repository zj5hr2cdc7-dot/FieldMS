/**
 * The business's own material list, simple names, and materials used on
 * jobs (migration 043). Browser-side; RLS decides who may do what.
 *
 * A material shows as its simple name when it has one ("Double power point,
 * white") with the code underneath ("CLIPSAL 2025-WE"), and as its
 * description otherwise. Search matches all three, so the crew can type
 * either "double" or "2025".
 */
import { createClient } from '@/utils/supabase/client'

export interface TenantMaterial {
  id: string
  tenant_id: string
  code: string | null
  description: string
  simple_name: string | null
  unit: string
  folder_id: string | null
  created_at: string
}

export interface MaterialFolder {
  id: string
  tenant_id: string
  name: string
  sort_order: number
  parent_id?: string | null
}

export interface NameRequest {
  id: string
  tenant_id: string
  material_id: string
  proposed_name: string
  requested_by: string
  status: 'pending' | 'approved' | 'rejected'
  final_name: string | null
  created_at: string
}

export interface MaterialUsed {
  id: string
  job_id: string
  material_id: string | null
  label: string
  code: string | null
  quantity: number
  unit: string
  added_by: string | null
  created_at: string
}

export const displayName = (m: Pick<TenantMaterial, 'simple_name' | 'description'>) => m.simple_name?.trim() || m.description

/** Strip spaces and case so "2025 WE" finds "2025-WE" and "2025we". */
const squash = (s: string) => s.toLowerCase().replace(/[\s\-_./]+/g, '')

export function matches(m: TenantMaterial, query: string): boolean {
  const q = query.trim().toLowerCase()
  if (!q) return true
  const words = q.split(/\s+/)
  const hay = `${m.simple_name ?? ''} ${m.description} ${m.code ?? ''}`.toLowerCase()
  if (words.every((w) => hay.includes(w))) return true
  return m.code ? squash(m.code).includes(squash(q)) : false
}

/** Named items first (they are what the crew knows), then alphabetical. */
export function sortMaterials(list: TenantMaterial[]): TenantMaterial[] {
  return [...list].sort((a, b) => {
    if (!!a.simple_name !== !!b.simple_name) return a.simple_name ? -1 : 1
    return displayName(a).localeCompare(displayName(b))
  })
}

export async function listMaterials(tenantId: string): Promise<TenantMaterial[]> {
  const { data, error } = await createClient()
    .from('tenant_materials')
    .select('id, tenant_id, code, description, simple_name, unit, folder_id, created_at')
    .eq('tenant_id', tenantId)
    .limit(2000)
  if (error) throw error
  return sortMaterials((data ?? []) as TenantMaterial[])
}

export async function addMaterial(
  tenantId: string,
  userId: string,
  input: { code?: string | null; description: string; unit?: string },
): Promise<TenantMaterial> {
  const supabase = createClient()
  const code = input.code?.trim() || null
  const { data, error } = await supabase
    .from('tenant_materials')
    .insert({ tenant_id: tenantId, created_by: userId, code, description: input.description.trim(), unit: input.unit ?? 'each' })
    .select('id, tenant_id, code, description, simple_name, unit, folder_id, created_at')
    .single()
  if (!error) return data as TenantMaterial
  // Someone already added this code: use theirs.
  if (error.code === '23505' && code) {
    const existing = (await listMaterials(tenantId)).find((m) => m.code && squash(m.code) === squash(code))
    if (existing) return existing
  }
  throw error
}

/** Office only (the database refuses anyone else). */
export async function setSimpleName(materialId: string, name: string | null): Promise<void> {
  const { error } = await createClient()
    .from('tenant_materials')
    .update({ simple_name: name?.trim() ? name.trim().slice(0, 80) : null })
    .eq('id', materialId)
  if (error) throw error
}

export async function updateMaterial(materialId: string, patch: { code?: string | null; description?: string }): Promise<void> {
  const { error } = await createClient().from('tenant_materials').update(patch).eq('id', materialId)
  if (error) throw error
}

export async function deleteMaterial(materialId: string): Promise<void> {
  const { error } = await createClient().from('tenant_materials').delete().eq('id', materialId)
  if (error) throw error
}

/** Suggest a simple name. Replaces this person's earlier open suggestion for the item. */
export async function suggestName(tenantId: string, userId: string, materialId: string, name: string): Promise<void> {
  const supabase = createClient()
  await supabase.from('material_name_requests').delete().eq('material_id', materialId).eq('requested_by', userId).eq('status', 'pending')
  const { error } = await supabase
    .from('material_name_requests')
    .insert({ tenant_id: tenantId, material_id: materialId, requested_by: userId, proposed_name: name.trim().slice(0, 80) })
  if (error) throw error
}

/** Pending suggestions: office sees everyone's, others see their own. */
export async function listPendingRequests(tenantId: string): Promise<NameRequest[]> {
  const { data, error } = await createClient()
    .from('material_name_requests')
    .select('id, tenant_id, material_id, proposed_name, requested_by, status, final_name, created_at')
    .eq('tenant_id', tenantId)
    .eq('status', 'pending')
    .order('created_at', { ascending: true })
  if (error) throw error
  return (data ?? []) as NameRequest[]
}

export async function countPendingRequests(tenantId: string): Promise<number> {
  const { count, error } = await createClient()
    .from('material_name_requests')
    .select('id', { count: 'exact', head: true })
    .eq('tenant_id', tenantId)
    .eq('status', 'pending')
  return error ? 0 : (count ?? 0)
}

export async function decideName(requestId: string, approve: boolean, finalName?: string): Promise<void> {
  const { error } = await createClient().rpc('decide_material_name', {
    p_request: requestId,
    p_approve: approve,
    p_final_name: finalName?.trim() || null,
  })
  if (error) throw error
}

// ── Materials used on a job ───────────────────────────────────

export async function listUsed(jobId: string): Promise<MaterialUsed[]> {
  const { data, error } = await createClient()
    .from('job_materials_used')
    .select('id, job_id, material_id, label, code, quantity, unit, added_by, created_at')
    .eq('job_id', jobId)
    .order('created_at', { ascending: true })
  if (error) throw error
  return ((data ?? []) as MaterialUsed[]).map((r) => ({ ...r, quantity: Number(r.quantity) }))
}

export async function addUsed(
  tenantId: string,
  jobId: string,
  userId: string,
  material: TenantMaterial,
  quantity: number,
): Promise<void> {
  const { error } = await createClient().from('job_materials_used').insert({
    tenant_id: tenantId,
    job_id: jobId,
    material_id: material.id,
    label: displayName(material),
    code: material.code,
    quantity,
    unit: material.unit,
    added_by: userId,
  })
  if (error) throw error
}

export async function setUsedQuantity(id: string, quantity: number): Promise<void> {
  const { error } = await createClient().from('job_materials_used').update({ quantity }).eq('id', id)
  if (error) throw error
}

export async function removeUsed(id: string): Promise<void> {
  const { error } = await createClient().from('job_materials_used').delete().eq('id', id)
  if (error) throw error
}

// ── Folders (migration 044): office manages, everyone browses ─────────

export async function listFolders(tenantId: string): Promise<MaterialFolder[]> {
  const { data, error } = await createClient()
    .from('material_folders')
    .select('id, tenant_id, name, sort_order, parent_id')
    .eq('tenant_id', tenantId)
    .order('sort_order')
    .order('name')
  if (error) throw error
  return (data ?? []) as MaterialFolder[]
}

export async function createFolder(tenantId: string, name: string, parentId: string | null = null): Promise<MaterialFolder> {
  const { data, error } = await createClient()
    .from('material_folders')
    .insert({ tenant_id: tenantId, name: name.trim().slice(0, 60), parent_id: parentId })
    .select('id, tenant_id, name, sort_order, parent_id')
    .single()
  if (error) {
    if (error.code === '23505') throw new Error(`There is already a folder called "${name.trim()}"`)
    throw error
  }
  return data as MaterialFolder
}

export async function renameFolder(folderId: string, name: string): Promise<void> {
  const { error } = await createClient().from('material_folders').update({ name: name.trim().slice(0, 60) }).eq('id', folderId)
  if (error) {
    if (error.code === '23505') throw new Error(`There is already a folder called "${name.trim()}"`)
    throw error
  }
}

/** Items in the folder go back to unsorted; nothing is deleted. */
export async function deleteFolder(folderId: string): Promise<void> {
  const { error } = await createClient().from('material_folders').delete().eq('id', folderId)
  if (error) throw error
}

export async function setMaterialFolder(materialId: string, folderId: string | null): Promise<void> {
  const { error } = await createClient().from('tenant_materials').update({ folder_id: folderId }).eq('id', materialId)
  if (error) throw error
}

// ── Buy prices (migration 045): office only, never shown to the crew ──

export interface MaterialPrice {
  material_id: string
  unit_cost: number
  supplier: string | null
  price_date: string
}

/** Returns an empty map for anyone who is not office (RLS hides the rows). */
export async function listPrices(tenantId: string): Promise<Map<string, MaterialPrice>> {
  const { data, error } = await createClient()
    .from('tenant_material_prices')
    .select('material_id, unit_cost, supplier, price_date')
    .eq('tenant_id', tenantId)
  if (error) return new Map()
  return new Map(((data ?? []) as MaterialPrice[]).map((p) => [p.material_id, { ...p, unit_cost: Number(p.unit_cost) }]))
}

export async function setPrice(tenantId: string, materialId: string, unitCost: number | null, supplier?: string | null): Promise<void> {
  const supabase = createClient()
  if (unitCost === null) {
    const { error } = await supabase.from('tenant_material_prices').delete().eq('material_id', materialId)
    if (error) throw error
    return
  }
  const { error } = await supabase.from('tenant_material_prices').upsert(
    {
      material_id: materialId,
      tenant_id: tenantId,
      unit_cost: Math.round(unitCost * 10000) / 10000,
      supplier: supplier ?? null,
      price_date: new Date().toISOString().slice(0, 10),
      updated_at: new Date().toISOString(),
    },
    { onConflict: 'material_id' },
  )
  if (error) throw error
}

/**
 * Files every item into a category and sub-category (see equipment-sort).
 * Creates the folders it needs, moves the items, then removes the old
 * folders that end up empty. Returns how many items were moved.
 */
export async function sortIntoCategories(tenantId: string): Promise<number> {
  const { sortItem } = await import('@/lib/equipment-sort')
  const supabase = createClient()
  const [materials, folders] = await Promise.all([listMaterials(tenantId), listFolders(tenantId)])
  const key = (parent: string | null, name: string) => `${parent ?? ''}::${name.trim().toLowerCase()}`
  const byKey = new Map(folders.map((f) => [key(f.parent_id ?? null, f.name), f]))
  const ensure = async (name: string, parent: string | null) => {
    const k = key(parent, name)
    const hit = byKey.get(k)
    if (hit) return hit
    const f = await createFolder(tenantId, name, parent)
    byKey.set(k, f)
    return f
  }

  let moved = 0
  const used = new Set<string>()
  for (const m of materials) {
    const [cat, sub] = sortItem(m.description, m.code)
    const top = await ensure(cat, null)
    const child = await ensure(sub, top.id)
    used.add(top.id); used.add(child.id)
    if (m.folder_id !== child.id) {
      const { error } = await supabase.from('tenant_materials').update({ folder_id: child.id }).eq('id', m.id)
      if (error) throw error
      moved++
    }
  }
  // Old folders nothing lives in any more.
  const all = await listFolders(tenantId)
  const empty = all.filter((f) => !used.has(f.id) && !all.some((c) => c.parent_id === f.id && used.has(c.id)))
  for (const f of empty) await supabase.from('material_folders').delete().eq('id', f.id)
  return moved
}
