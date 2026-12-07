import { NextResponse } from 'next/server'
import { createAdminClient } from '@/utils/supabase/admin'
import { requireTenantMember } from '@/lib/authz'
import { isPlatformAdmin, listPacks } from '@/lib/equipment-packs'

export const runtime = 'nodejs'

/** GET ?tenant=<id> → the packs this business can add, and whether the caller can publish. */
export async function GET(request: Request) {
  const tenantId = new URL(request.url).searchParams.get('tenant') ?? ''
  const authz = await requireTenantMember(tenantId)
  if (!authz.ok) return NextResponse.json({ error: authz.error }, { status: authz.status })
  const admin = createAdminClient()
  const isAdmin = await isPlatformAdmin(admin, authz.userId)
  const packs = await listPacks(admin, tenantId, isAdmin)
  return NextResponse.json({ packs, isAdmin })
}
