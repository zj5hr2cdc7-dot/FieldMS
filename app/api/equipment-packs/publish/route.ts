import { NextResponse } from 'next/server'
import { createAdminClient } from '@/utils/supabase/admin'
import { requireTenantMember } from '@/lib/authz'
import { isPlatformAdmin, publishFromTenant } from '@/lib/equipment-packs'

export const runtime = 'nodejs'

/**
 * POST { tenantId, slug, name, description, priceDollars, includeGuidePrices, published }
 * FieldMS staff only: turns this account's price list, as sorted into
 * categories, into a pack other businesses can add.
 */
export async function POST(request: Request) {
  const body = await request.json().catch(() => ({}))
  const tenantId = String(body?.tenantId ?? '')
  const authz = await requireTenantMember(tenantId)
  if (!authz.ok) return NextResponse.json({ error: authz.error }, { status: authz.status })
  const admin = createAdminClient()
  if (!(await isPlatformAdmin(admin, authz.userId))) return NextResponse.json({ error: 'Forbidden' }, { status: 403 })

  const name = String(body?.name ?? '').trim().slice(0, 80)
  const slug = String(body?.slug || name).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60)
  const dollars = Number(body?.priceDollars ?? 0)
  if (name.length < 2 || slug.length < 3) return NextResponse.json({ error: 'Give the pack a name.' }, { status: 400 })
  if (!Number.isFinite(dollars) || dollars < 0 || dollars > 5000) return NextResponse.json({ error: 'Price must be between $0 and $5,000.' }, { status: 400 })

  try {
    const out = await publishFromTenant(admin, {
      sourceTenantId: tenantId,
      slug,
      name,
      description: String(body?.description ?? '').trim().slice(0, 600) || null,
      priceCents: Math.round(dollars * 100),
      includeGuidePrices: Boolean(body?.includeGuidePrices),
      published: Boolean(body?.published),
    })
    return NextResponse.json({ ok: true, slug, ...out })
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : 'Could not publish' }, { status: 500 })
  }
}
