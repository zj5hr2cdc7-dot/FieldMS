import { NextResponse } from 'next/server'
import { createAdminClient } from '@/utils/supabase/admin'
import { requireJobAccess } from '@/lib/authz'

export const runtime = 'nodejs'

/**
 * Extra work (variations) from site.
 *   GET  → this job's variations (no prices for the crew)
 *   POST { description, priceExGst?, signName?, signature? }
 *
 * The owner or a manager sets the price; with the customer's signature the
 * variation is approved on the spot and goes on the invoice. The crew can
 * record extra work and get it signed, but never sees or sets a price: the
 * office prices it before invoicing.
 */
export async function GET(_req: Request, { params }: { params: Promise<{ jobId: string }> }) {
  const { jobId } = await params
  const authz = await requireJobAccess(jobId)
  if (!authz.ok) return NextResponse.json({ error: authz.error }, { status: authz.status })
  const office = authz.role === 'owner' || authz.role === 'manager'
  const { data } = await createAdminClient().from('job_variations')
    .select('id, variation_number, description, total_ex_gst, status, approved_by_name, approved_at, customer_signature, invoiced_at, created_at')
    .eq('job_id', jobId).order('variation_number')
  const rows = (data ?? []).map((v) => ({ ...v, total_ex_gst: office ? Number(v.total_ex_gst) : null, priced: Number(v.total_ex_gst) > 0 }))
  return NextResponse.json({ variations: rows, office })
}

export async function POST(request: Request, { params }: { params: Promise<{ jobId: string }> }) {
  const { jobId } = await params
  const authz = await requireJobAccess(jobId)
  if (!authz.ok) return NextResponse.json({ error: authz.error }, { status: authz.status })
  const office = authz.role === 'owner' || authz.role === 'manager'
  const body = await request.json().catch(() => ({}))
  const description = String(body?.description ?? '').trim().slice(0, 1000)
  if (!description) return NextResponse.json({ error: 'Say what the extra work is.' }, { status: 400 })
  const price = office ? Math.max(0, Math.round((Number(body?.priceExGst) || 0) * 100) / 100) : 0
  const signature = typeof body?.signature === 'string' && body.signature.startsWith('data:image/') ? body.signature.slice(0, 400_000) : null
  const signName = String(body?.signName ?? '').trim().slice(0, 80) || null

  const admin = createAdminClient()
  const { data: job } = await admin.from('jobs').select('tenant_id').eq('id', jobId).single()
  if (!job) return NextResponse.json({ error: 'Job not found' }, { status: 404 })
  const { data: last } = await admin.from('job_variations').select('variation_number').eq('job_id', jobId).order('variation_number', { ascending: false }).limit(1).maybeSingle()
  const approved = Boolean(signature && price > 0)
  const { data, error } = await admin.from('job_variations').insert({
    tenant_id: job.tenant_id,
    job_id: jobId,
    variation_number: (last?.variation_number ?? 0) + 1,
    description,
    labour_cost: price,
    material_cost: 0,
    markup_percent: 0,
    total_ex_gst: price,
    status: approved ? 'approved' : 'pending',
    approved_by_name: signature ? signName : null,
    approved_at: signature ? new Date().toISOString() : null,
    customer_signature: signature,
    created_by: authz.userId,
  }).select('id, variation_number').single()
  if (error) return NextResponse.json({ error: 'Could not save it. Try again.' }, { status: 500 })
  await admin.from('billing_audit_events').insert({
    tenant_id: job.tenant_id, job_id: jobId, event_type: 'variation_added', amount: price,
    meta: { variation_number: data.variation_number, description, signed: Boolean(signature), from: 'site' },
  })
  return NextResponse.json({ ok: true, id: data.id, approved })
}
