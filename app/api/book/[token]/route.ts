import { NextResponse } from 'next/server'
import { createAdminClient } from '@/utils/supabase/admin'
import { ownerContacts, sender } from '@/lib/reminders'

export const runtime = 'nodejs'

/**
 * Public online booking (switch-on feature).
 *   GET  → the business's name, logo and phone for the booking page
 *   POST → a booking request, which waits for the owner to book it in
 *
 * The long random token in the link is what makes it the right business;
 * the page shows nothing unless the owner has switched the feature on.
 */
const clean = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '')
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

async function businessFor(token: string) {
  if (!/^[a-f0-9]{20,64}$/i.test(token)) return null
  const admin = createAdminClient()
  const { data } = await admin
    .from('tenants')
    .select('id, name, logo_url, phone, booking_enabled')
    .eq('booking_token', token)
    .maybeSingle()
  if (!data?.booking_enabled) return null
  const { data: branding } = await admin.from('tenant_branding').select('trading_name').eq('tenant_id', data.id).maybeSingle()
  return { id: data.id as string, name: (branding?.trading_name || data.name) as string, logo_url: data.logo_url as string | null, phone: data.phone as string | null }
}

export async function GET(_req: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params
  const biz = await businessFor(token)
  if (!biz) return NextResponse.json({ error: 'This booking page is not available.' }, { status: 404 })
  return NextResponse.json({ business: { name: biz.name, logo_url: biz.logo_url, phone: biz.phone } })
}

export async function POST(request: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params
  const biz = await businessFor(token)
  if (!biz) return NextResponse.json({ error: 'This booking page is not available.' }, { status: 404 })

  const body = await request.json().catch(() => ({}))
  if (clean(body?.website, 100)) return NextResponse.json({ ok: true }) // bots fill the hidden field
  const name = clean(body?.name, 120)
  const phone = clean(body?.phone, 40)
  const email = clean(body?.email, 160)
  const address = clean(body?.address, 240)
  const req = clean(body?.request, 1500)
  const date = /^\d{4}-\d{2}-\d{2}$/.test(String(body?.date ?? '')) ? String(body.date) : null
  const win = body?.window === 'morning' || body?.window === 'afternoon' ? body.window : null
  if (!name || !req || (!phone && !email)) {
    return NextResponse.json({ error: 'Please add your name, what you need, and a phone number or email.' }, { status: 400 })
  }

  const admin = createAdminClient()
  // A simple flood limit: 30 requests a day per business.
  const since = new Date(Date.now() - 86_400_000).toISOString()
  const { count } = await admin.from('booking_requests').select('id', { count: 'exact', head: true }).eq('tenant_id', biz.id).gte('created_at', since)
  if ((count ?? 0) >= 30) return NextResponse.json({ error: 'Too many requests today. Please call instead.' }, { status: 429 })

  const { error } = await admin.from('booking_requests').insert({
    tenant_id: biz.id, name, phone: phone || null, email: email || null, address: address || null,
    request: req, preferred_date: date, arrival_window: win,
  })
  if (error) return NextResponse.json({ error: 'Could not send your request. Please try again.' }, { status: 500 })

  // Let the owner know straight away. Never fails the customer's request.
  try {
    const send = sender()
    const to = (await ownerContacts(admin, [biz.id])).get(biz.id)?.[0]
    if (send && to) {
      const when = date ? new Date(date + 'T12:00:00').toLocaleDateString('en-AU', { weekday: 'long', day: 'numeric', month: 'long' }) + (win ? `, ${win}` : '') : 'any time'
      const site = process.env.NEXT_PUBLIC_SITE_URL || 'https://fieldms.com.au'
      const text = `New booking request from ${name}\n\n${req}\n\nWhen: ${when}\n${address ? `Where: ${address}\n` : ''}${phone ? `Phone: ${phone}\n` : ''}${email ? `Email: ${email}\n` : ''}\nBook it in: ${site}/field`
      await send({
        fromName: 'FieldMS',
        to,
        replyTo: email || null,
        subject: `New booking request: ${name}`,
        text,
        html: `<p><b>New booking request from ${esc(name)}</b></p><p>${esc(req).replace(/\n/g, '<br>')}</p><p>When: ${esc(when)}<br>${address ? `Where: ${esc(address)}<br>` : ''}${phone ? `Phone: ${esc(phone)}<br>` : ''}${email ? `Email: ${esc(email)}` : ''}</p><p><a href="${site}/field">Open FieldMS to book it in</a></p>`,
      })
    }
  } catch { /* the request is saved; the owner sees it on their home screen */ }

  return NextResponse.json({ ok: true })
}
