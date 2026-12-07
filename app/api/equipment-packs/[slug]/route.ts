import { NextResponse } from 'next/server'
import { createAdminClient } from '@/utils/supabase/admin'
import { requireTenantMember } from '@/lib/authz'
import { isPlatformAdmin, previewPack } from '@/lib/equipment-packs'

export const runtime = 'nodejs'

/** GET ?tenant=<id> → what's in a pack. A sample per sub-category until it's owned. */
export async function GET(request: Request, { params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params
  const tenantId = new URL(request.url).searchParams.get('tenant') ?? ''
  const authz = await requireTenantMember(tenantId)
  if (!authz.ok) return NextResponse.json({ error: authz.error }, { status: authz.status })
  const admin = createAdminClient()
  const isAdmin = await isPlatformAdmin(admin, authz.userId)
  const { data: pack } = await admin.from('equipment_packs').select('id, published, price_cents').eq('slug', slug).maybeSingle()
  if (!pack || (!pack.published && !isAdmin)) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  const { data: own } = await admin.from('tenant_equipment_packs').select('purchased_at').eq('tenant_id', tenantId).eq('pack_id', pack.id).maybeSingle()
  const full = isAdmin || pack.price_cents === 0 || Boolean(own?.purchased_at)
  return NextResponse.json({ ...(await previewPack(admin, pack.id, full)), full })
}
