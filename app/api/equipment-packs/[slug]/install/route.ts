import { NextResponse } from 'next/server'
import { createAdminClient } from '@/utils/supabase/admin'
import { requireTenantRole } from '@/lib/authz'
import { installPack } from '@/lib/equipment-packs'
import { getStripe, appOrigin, notConfigured } from '@/lib/stripe'

export const runtime = 'nodejs'

/**
 * POST { tenantId } → adds the pack to the business's price list.
 * A paid pack they haven't bought returns { checkoutUrl } instead; the
 * Stripe webhook installs it once the payment goes through.
 */
export async function POST(request: Request, { params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params
  const body = await request.json().catch(() => ({}))
  const tenantId = String(body?.tenantId ?? '')
  const authz = await requireTenantRole(tenantId, ['owner', 'manager'])
  if (!authz.ok) return NextResponse.json({ error: authz.error }, { status: authz.status })

  const admin = createAdminClient()
  const { data: pack } = await admin.from('equipment_packs').select('id, name, published, price_cents').eq('slug', slug).maybeSingle()
  if (!pack?.published) return NextResponse.json({ error: 'This pack is not available.' }, { status: 404 })
  const { data: own } = await admin.from('tenant_equipment_packs').select('purchased_at').eq('tenant_id', tenantId).eq('pack_id', pack.id).maybeSingle()

  if (pack.price_cents > 0 && !own?.purchased_at) {
    const stripe = getStripe()
    if (!stripe) return notConfigured()
    const origin = appOrigin(request)
    const session = await stripe.checkout.sessions.create({
      mode: 'payment',
      line_items: [{
        quantity: 1,
        price_data: { currency: 'aud', unit_amount: pack.price_cents, product_data: { name: `${pack.name} (FieldMS equipment pack)` } },
      }],
      metadata: { kind: 'equipment_pack', pack_id: pack.id, tenant_id: tenantId, user_id: authz.userId },
      success_url: `${origin}/dashboard/equipment-packs?bought=${slug}`,
      cancel_url: `${origin}/dashboard/equipment-packs`,
    })
    return NextResponse.json({ checkoutUrl: session.url })
  }

  try {
    const result = await installPack(admin, tenantId, pack.id, authz.userId)
    return NextResponse.json({ ok: true, ...result })
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : 'Could not add the pack' }, { status: 500 })
  }
}
