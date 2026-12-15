import { NextResponse } from 'next/server'
import { createAdminClient } from '@/utils/supabase/admin'
import { captureBaselineSafely, captureQuoteBaseline } from '@/lib/job-costing-server'
import { findDeposit, raiseDeposit } from '@/lib/deposits'

async function getEstimateByToken(token: string) {
  const admin = createAdminClient()
  const { data: estimate } = await admin
    .from('estimates')
    .select('*, estimate_items(id, name, quantity, unit_price, total)')
    .eq('public_token', token)
    .single()
  return estimate
}

export async function GET(
  request: Request,
  { params }: { params: Promise<{ token: string }> }
) {
  const { token } = await params
  const admin = createAdminClient()

  const estimate = await getEstimateByToken(token)
  if (!estimate) {
    return NextResponse.json({ error: 'Quote not found' }, { status: 404 })
  }

  const { data: business } = await admin
    .from('tenants')
    .select('name, logo_url, abn, phone, website, gst_registered, deposits_enabled')
    .eq('id', estimate.business_id)
    .single()

  // Audit: record that the customer opened the quote
  await admin.from('estimate_approval_events').insert({
    estimate_id: estimate.id,
    event_type: 'viewed',
    user_agent: request.headers.get('user-agent'),
  })

  // Why choose us: licence, reviews and photos of their work, chosen by the owner.
  const [{ data: brand }, { data: extra }, { data: shots }] = await Promise.all([
    admin.from('tenant_branding').select('electrical_license, license_number').eq('tenant_id', estimate.business_id).maybeSingle(),
    admin.from('tenants').select('google_reviews_url').eq('id', estimate.business_id).single(),
    admin.storage.from('branding').list(`${estimate.business_id}/showcase`, { limit: 6, sortBy: { column: 'created_at', order: 'desc' } }),
  ])
  const showcasePaths = (shots ?? []).filter((f) => f.name && !f.name.startsWith('.')).map((f) => `${estimate.business_id}/showcase/${f.name}`)
  const { data: signedShots } = showcasePaths.length
    ? await admin.storage.from('branding').createSignedUrls(showcasePaths, 3600)
    : { data: [] as { signedUrl: string }[] }
  const trust = {
    licence: brand?.electrical_license || brand?.license_number || null,
    reviews_url: extra?.google_reviews_url || null,
    photos: (signedShots ?? []).map((s) => s.signedUrl).filter(Boolean),
  }

  const total = Number(estimate.total)
  // Deposits only show when the business has the feature turned on.
  const depositPercent = business?.deposits_enabled ? Number(estimate.deposit_percent) || 0 : 0
  const deposit = depositPercent > 0 && estimate.approved_at ? await findDeposit(admin, estimate.job_id) : null

  return NextResponse.json({
    quote: {
      customer_name: estimate.customer_name,
      status: estimate.status,
      total,
      deposit_percent: depositPercent,
      deposit_amount: Math.round(total * depositPercent) / 100,
      deposit_token: deposit && !deposit.paid ? deposit.token : null,
      deposit_paid: Boolean(deposit?.paid),
      approved_at: estimate.approved_at,
      declined_at: estimate.declined_at,
      approval_name: estimate.approval_name,
      created_at: estimate.created_at,
      items: (estimate.estimate_items || []).map((item: { id: string; name: string; quantity: unknown; unit_price: unknown; total: unknown }) => ({
        id: item.id,
        name: item.name,
        quantity: Number(item.quantity),
        unit_price: Number(item.unit_price),
        total: Number(item.total),
      })),
    },
    business: business ? { ...business, deposits_enabled: undefined } : null,
    trust,
  })
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ token: string }> }
) {
  const { token } = await params
  const admin = createAdminClient()

  const body = await request.json().catch(() => null)
  const action = body?.action as 'approve' | 'decline' | undefined
  const actorName = typeof body?.name === 'string' ? body.name.trim() : ''
  const note = typeof body?.note === 'string' ? body.note.trim() : null

  if (!action || !['approve', 'decline'].includes(action)) {
    return NextResponse.json({ error: 'Invalid action' }, { status: 400 })
  }
  if (action === 'approve' && !actorName) {
    return NextResponse.json({ error: 'Please type your name to approve the quote.' }, { status: 400 })
  }

  const estimate = await getEstimateByToken(token)
  if (!estimate) {
    return NextResponse.json({ error: 'Quote not found' }, { status: 404 })
  }
  if (estimate.approved_at || estimate.declined_at) {
    return NextResponse.json({ error: 'This quote has already been responded to.' }, { status: 409 })
  }

  const now = new Date().toISOString()
  const updates =
    action === 'approve'
      ? { status: 'accepted', approved_at: now, approval_name: actorName, approval_note: note }
      : { status: 'declined', declined_at: now, approval_name: actorName || null, approval_note: note }

  const { error } = await admin.from('estimates').update(updates).eq('id', estimate.id)
  if (error) {
    return NextResponse.json({ error: 'Failed to update quote' }, { status: 500 })
  }

  await admin.from('estimate_approval_events').insert({
    estimate_id: estimate.id,
    event_type: action === 'approve' ? 'approved' : 'declined',
    actor_name: actorName || null,
    note,
    user_agent: request.headers.get('user-agent'),
  })

  // An accepted quote that isn't on a job yet becomes one, booked to the
  // owner with no date ("No date" on Today) so they can schedule it. The
  // quote's gear lines follow it onto the job (migration 050 trigger).
  if (action === 'approve' && !estimate.job_id) {
    try {
      const { data: owner } = await admin
        .from('tenant_members').select('user_id').eq('tenant_id', estimate.business_id).eq('role', 'owner').limit(1).maybeSingle()
      const { data: items } = await admin.from('estimate_items').select('name, quantity').eq('estimate_id', estimate.id)
      const lines = (items ?? []).filter((i) => !String(i.name).startsWith('Notes:'))
      const first = lines[0]?.name ? String(lines[0].name).split(/[,(]/)[0].trim().slice(0, 80) : 'Quoted work'
      const est = estimate as typeof estimate & { customer_email?: string | null; customer_phone?: string | null }
      if (owner?.user_id) {
        const { data: job } = await admin.from('jobs').insert({
          tenant_id: estimate.business_id,
          title: first,
          description: lines.map((i) => `${i.quantity} x ${i.name}`).join('\n') || null,
          status: 'open',
          priority: 'medium',
          created_by: owner.user_id,
          assigned_to: owner.user_id,
          customer_name: estimate.customer_name,
          customer_email: est.customer_email ?? null,
          customer_phone: est.customer_phone ?? null,
        }).select('id').single()
        if (job?.id) {
          await admin.from('estimates').update({ job_id: job.id }).eq('id', estimate.id)
          estimate.job_id = job.id
        }
      }
    } catch (err) {
      console.error('Could not create a job from the accepted quote:', err)
    }
  }

  // On approval, if this quote is linked to a job, seed the job's billing:
  // set the quoted value (ex GST) and log it on the job billing timeline.
  if (action === 'approve' && estimate.job_id) {
    const total = Number(estimate.total)
    // The job's own rate: 0 for a business not registered for GST (038).
    // Hard-coding 10 knocked 9.1% off the quoted value of every such job.
    const { data: linkedJob } = await admin.from('jobs').select('gst_rate').eq('id', estimate.job_id).maybeSingle()
    const gstRate = Number(linkedJob?.gst_rate ?? 10)
    const quoteExGst = Math.round((total / (1 + gstRate / 100)) * 100) / 100
    await admin.from('jobs').update({ quote_total: quoteExGst }).eq('id', estimate.job_id)
    await admin.from('billing_audit_events').insert({
      tenant_id: estimate.business_id,
      job_id: estimate.job_id,
      event_type: 'quote_approved',
      actor_name: actorName || null,
      amount: total,
      meta: { estimate_id: estimate.id, via: 'customer_portal' },
    })

    // Freeze what the job was quoted at, now, before anyone edits a billing
    // line. Without this the Profitability tab has nothing to compare the
    // actuals against. Never allowed to fail the approval.
    await captureBaselineSafely('quote', () =>
      captureQuoteBaseline(admin, {
        tenantId: estimate.business_id,
        jobId: estimate.job_id as string,
        estimateId: estimate.id,
        revenueExGst: quoteExGst,
      })
    )
  }

  // A deposit on the quote becomes a deposit invoice the customer can pay
  // right now from the quote page. Never allowed to fail the approval.
  let depositToken: string | null = null
  if (action === 'approve') {
    try {
      const dep = await raiseDeposit(admin, estimate)
      depositToken = dep && !dep.paid ? dep.token : null
    } catch (err) {
      console.error('Could not raise the deposit invoice:', err)
    }
  }

  return NextResponse.json({ ok: true, status: updates.status, depositToken })
}
