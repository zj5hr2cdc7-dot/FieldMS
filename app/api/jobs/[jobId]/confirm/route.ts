import { NextResponse } from 'next/server'
import { requireJobAccess } from '@/lib/authz'
import { sendBookingConfirmation, skipBookingMessages } from '@/lib/booking-messages'

/**
 * POST { send?: boolean }: send the customer a confirmation of their
 * booking (once per job). send:false means the owner unticked it: no
 * confirmation and no day-before reminder for this job.
 */
export async function POST(request: Request, { params }: { params: Promise<{ jobId: string }> }) {
  const { jobId } = await params
  const authz = await requireJobAccess(jobId)
  if (!authz.ok) return NextResponse.json({ error: authz.error }, { status: authz.status })
  const body = await request.json().catch(() => ({}))
  if (body?.send === false) {
    await skipBookingMessages(jobId)
    return NextResponse.json({ sent: false, message: 'Skipped' })
  }
  try {
    const result = await sendBookingConfirmation(jobId)
    return NextResponse.json({ sent: result.sent, message: result.message })
  } catch (err) {
    return NextResponse.json({ sent: false, message: err instanceof Error ? err.message : 'Could not send' }, { status: 500 })
  }
}
