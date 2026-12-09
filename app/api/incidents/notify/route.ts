import { NextResponse } from 'next/server'
import { createAdminClient } from '@/utils/supabase/admin'
import { requireTenantMember } from '@/lib/authz'
import { ownerContacts, sender } from '@/lib/reminders'

export const runtime = 'nodejs'

/** POST { incidentId } → emails the owner straight away about a new report. */
export async function POST(request: Request) {
  const body = await request.json().catch(() => ({}))
  const admin = createAdminClient()
  const { data: inc } = await admin.from('incidents').select('*').eq('id', String(body?.incidentId ?? '')).maybeSingle()
  if (!inc) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  const authz = await requireTenantMember(inc.tenant_id)
  if (!authz.ok || inc.reported_by !== authz.userId) return NextResponse.json({ error: 'Forbidden' }, { status: 403 })

  const send = sender()
  const to = (await ownerContacts(admin, [inc.tenant_id])).get(inc.tenant_id)?.[0]
  if (!send || !to) return NextResponse.json({ sent: false })
  const kind = { incident: 'Incident', near_miss: 'Near miss', hazard: 'Hazard' }[inc.kind as string] ?? 'Report'
  const site = process.env.NEXT_PUBLIC_SITE_URL || 'https://fieldms.com.au'
  const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;')
  const lines = [
    `${kind} reported by ${inc.reporter_name || 'a crew member'}`,
    `When: ${new Date(inc.happened_at).toLocaleString('en-AU', { timeZone: 'Australia/Brisbane' })}`,
    inc.location ? `Where: ${inc.location}` : '',
    `What happened: ${inc.what_happened}`,
    inc.injury ? `Injury: ${inc.injured_person || 'yes'}. Treatment: ${inc.treatment || 'not given'}` : 'No injury reported',
    inc.action_taken ? `Action taken: ${inc.action_taken}` : '',
    inc.notifiable ? 'Marked as possibly NOTIFIABLE to the regulator. Serious incidents must be reported to WHSQ (1300 362 128) immediately, and the site preserved.' : '',
  ].filter(Boolean)
  try {
    await send({
      fromName: 'FieldMS', to,
      subject: `${inc.injury || inc.notifiable ? 'URGENT: ' : ''}${kind} reported on site`,
      text: `${lines.join('\n')}\n\nOpen it: ${site}/field/register?tab=incidents`,
      html: `${lines.map((l) => `<p>${esc(l)}</p>`).join('')}<p><a href="${site}/field/register?tab=incidents">Open it in FieldMS</a></p>`,
    })
    return NextResponse.json({ sent: true })
  } catch {
    return NextResponse.json({ sent: false })
  }
}
