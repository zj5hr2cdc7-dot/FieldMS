import { NextResponse } from 'next/server'
import { runReminders } from '@/lib/reminders'
import { runLifecycleEmails } from '@/lib/lifecycle-emails'
import { runVisitReminders } from '@/lib/booking-messages'
import { runRebookReminders } from '@/lib/rebook'
import { runExpiryReminders, runWeeklySummary } from '@/lib/team-reminders'

export const runtime = 'nodejs'
export const maxDuration = 60

/**
 * GET /api/cron/reminders — the daily reminder run (see lib/reminders.ts),
 * plus welcome and trial-ending emails to owners (lib/lifecycle-emails.ts).
 *
 * Called by Vercel Cron (vercel.json), which sends
 * "Authorization: Bearer <CRON_SECRET>" automatically when CRON_SECRET is
 * set in the project. Also accepts x-cron-secret like /api/pricing/refresh.
 * Fails closed: no CRON_SECRET configured means nobody can run it.
 */
export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET
  const bearer = request.headers.get('authorization')
  const header = request.headers.get('x-cron-secret')
  if (!secret || (bearer !== `Bearer ${secret}` && header !== secret)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  const result = await runReminders()
  // Welcome and trial-ending emails to workspace owners. Its own try, so a
  // failure there never stops customer reminders (or the reverse).
  let lifecycle: Awaited<ReturnType<typeof runLifecycleEmails>> | { error: string }
  try {
    lifecycle = await runLifecycleEmails()
  } catch (err) {
    lifecycle = { error: err instanceof Error ? err.message : String(err) }
  }
  // Customers booked for tomorrow get a reminder. Its own try as well.
  let visits: Awaited<ReturnType<typeof runVisitReminders>> | { error: string }
  try {
    visits = await runVisitReminders()
  } catch (err) {
    visits = { error: err instanceof Error ? err.message : String(err) }
  }
  // Yearly smoke alarm check reminders (switch-on feature). Its own try.
  let rebook: Awaited<ReturnType<typeof runRebookReminders>> | { error: string }
  try {
    rebook = await runRebookReminders()
  } catch (err) {
    rebook = { error: err instanceof Error ? err.message : String(err) }
  }
  // Licences, tickets and tools due, and the Friday money summary. Own tries.
  const expiry = await runExpiryReminders().catch((err) => ({ error: err instanceof Error ? err.message : String(err) }))
  const weekly = await runWeeklySummary().catch((err) => ({ error: err instanceof Error ? err.message : String(err) }))
  return NextResponse.json({ ...result, lifecycle, visits, rebook, expiry, weekly })
}
