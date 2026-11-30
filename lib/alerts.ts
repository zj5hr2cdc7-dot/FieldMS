/**
 * Error alerts: email the owner when something breaks in production.
 *
 * Small on purpose. There is no error service here, just Resend, which the
 * app already uses, so an alert is an email to SUPPORT_EMAIL (or ALERT_EMAIL
 * if that is set). Three things keep it from becoming noise:
 *
 *   - production only: preview builds and local dev never send
 *   - the same error is sent at most once per 15 minutes per server instance
 *   - no more than 20 alerts an hour per server instance, whatever happens
 *
 * Serverless instances do not share memory, so a burst can produce a few
 * copies of one alert from different instances. That is the trade for having
 * no database writes on the error path, which is the path least able to
 * afford one.
 *
 * Uses fetch rather than the Resend SDK so it also works from the edge
 * runtime, which instrumentation's onRequestError can be called from.
 *
 * Never throws: reporting an error must not cause another one.
 */
import { SUPPORT_EMAIL } from '@/lib/business'

const SAME_ERROR_GAP_MS = 15 * 60 * 1000
const MAX_PER_HOUR = 20

const lastSent = new Map<string, number>()
let windowStart = 0
let sentInWindow = 0

function isProduction(): boolean {
  return process.env.VERCEL_ENV === 'production'
}

function allow(key: string, now: number): boolean {
  if (now - windowStart > 60 * 60 * 1000) {
    windowStart = now
    sentInWindow = 0
  }
  if (sentInWindow >= MAX_PER_HOUR) return false
  const last = lastSent.get(key)
  if (last && now - last < SAME_ERROR_GAP_MS) return false
  lastSent.set(key, now)
  sentInWindow += 1
  // Keep the map from growing without bound on a long-lived instance.
  if (lastSent.size > 500) {
    for (const [k, t] of lastSent) if (now - t > SAME_ERROR_GAP_MS) lastSent.delete(k)
  }
  return true
}

function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

/** Strip anything that looks like a key or token before it goes into an email. */
function redact(s: string): string {
  return s
    .replace(/\b(sk|rk|pk)_(live|test)_[A-Za-z0-9]+/g, '$1_$2_[redacted]')
    .replace(/\bwhsec_[A-Za-z0-9]+/g, 'whsec_[redacted]')
    .replace(/\bre_[A-Za-z0-9_]{10,}/g, 're_[redacted]')
    .replace(/\bsk-ant-[A-Za-z0-9_-]+/g, 'sk-ant-[redacted]')
    .replace(/\beyJ[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g, '[jwt redacted]')
}

export interface AlertDetails {
  /** Where it happened, e.g. "POST /api/stripe/webhook" or "Stripe webhook". */
  where: string
  /** Anything else worth knowing: ids, event types. Never personal data. */
  context?: Record<string, string | number | boolean | null | undefined>
}

export async function reportError(err: unknown, details: AlertDetails): Promise<void> {
  try {
    if (!isProduction()) return
    const apiKey = process.env.RESEND_API_KEY
    if (!apiKey) return

    const message = redact(err instanceof Error ? err.message : String(err)).slice(0, 500)
    const name = err instanceof Error ? err.name : 'Error'
    const stack = err instanceof Error && err.stack ? redact(err.stack).split('\n').slice(0, 12).join('\n') : ''
    const digest = (err as { digest?: string } | null)?.digest

    const key = `${details.where}|${message}`
    if (!allow(key, Date.now())) return

    const configured = process.env.RESEND_FROM_EMAIL ?? 'notifications@fieldms.com.au'
    const address = configured.includes('<') ? configured.split('<')[1].replace('>', '') : configured
    const to = process.env.ALERT_EMAIL || SUPPORT_EMAIL

    const contextLines = Object.entries(details.context ?? {})
      .filter(([, v]) => v !== undefined && v !== null && v !== '')
      .map(([k, v]) => `${k}: ${redact(String(v))}`)
    if (digest) contextLines.push(`digest: ${digest} (search this in Vercel logs)`)

    const when = new Date().toLocaleString('en-AU', { timeZone: 'Australia/Brisbane' })
    const text = [
      `Something failed on fieldms.com.au at ${when} (Brisbane time).`,
      '',
      `Where: ${details.where}`,
      `Error: ${name}: ${message}`,
      ...(contextLines.length ? ['', ...contextLines] : []),
      ...(stack ? ['', stack] : []),
      '',
      'The same error will not be emailed again for 15 minutes.',
    ].join('\n')

    await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        from: `FieldMS alerts <${address}>`,
        to,
        subject: `FieldMS error: ${details.where}: ${message.slice(0, 80)}`,
        text,
        html: `<pre style="font: 13px/1.5 ui-monospace, Menlo, monospace; white-space: pre-wrap">${escapeHtml(text)}</pre>`,
      }),
    })
  } catch {
    // Swallowed on purpose: see the note at the top.
  }
}
