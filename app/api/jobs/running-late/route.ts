import { NextResponse } from 'next/server'
import { createAdminClient } from '@/utils/supabase/admin'
import { requireTenantMember } from '@/lib/authz'
import { deliverToCustomer, anyDelivered } from '@/lib/notifications'

export const runtime = 'nodejs'

/**
 * POST { tenantId, jobIds, minutes } → texts each of those customers that
 * you're running behind. In the business's name. Skips jobs with no phone
 * or email, and any job that isn't this business's.
 */
export async function POST(request: Request) {
  const body = await request.json().catch(() => ({}))
  const tenantId = String(body?.tenantId ?? '')
  const authz = await requireTenantMember(tenantId)
  if (!authz.ok) return NextResponse.json({ error: authz.error }, { status: authz.status })
  const minutes = Math.min(240, Math.max(5, Math.round(Number(body?.minutes) || 30)))
  const ids = (Array.isArray(body?.jobIds) ? body.jobIds : []).map(String).slice(0, 20)
  if (!ids.length) return NextResponse.json({ sent: 0, skipped: 0 })

  const admin = createAdminClient()
  const [{ data: jobs }, { data: tenant }, { data: branding }] = await Promise.all([
    admin.from('jobs').select('id, title, customer_name, customer_phone, customer_email').eq('tenant_id', tenantId).in('id', ids),
    admin.from('tenants').select('name, phone').eq('id', tenantId).single(),
    admin.from('tenant_branding').select('trading_name').eq('tenant_id', tenantId).maybeSingle(),
  ])
  const business = branding?.trading_name || tenant?.name || 'Your electrician'
  const late = minutes >= 60 ? `${Math.round(minutes / 60 * 2) / 2} hour${minutes >= 90 ? 's' : ''}` : `${minutes} minutes`

  let sent = 0
  let skipped = 0
  for (const j of jobs ?? []) {
    if (!j.customer_phone && !j.customer_email) { skipped++; continue }
    const first = (j.customer_name ?? '').trim().split(/\s+/)[0]
    const text = `Hi${first ? ' ' + first : ''}, ${business} is running about ${late} behind today. Sorry for the wait, we'll be there as soon as we can.${tenant?.phone ? ` Questions? Call ${tenant.phone}.` : ''}`
    try {
      const out = await deliverToCustomer({
        tenantId, businessName: business, customerPhone: j.customer_phone, customerEmail: j.customer_email,
        subject: `${business} is running a little late`, text, html: `<p>${text.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</p>`,
      })
      if (anyDelivered(out)) sent++
      else skipped++
    } catch { skipped++ }
  }
  return NextResponse.json({ sent, skipped })
}
