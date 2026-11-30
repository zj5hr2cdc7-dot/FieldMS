/**
 * support@fieldms.com.au, forwarded.
 *
 * fieldms.com.au receives mail through Resend. Resend calls the same webhook
 * as supplier bills (/api/inbound/email), and anything addressed to a support
 * address is forwarded here to OWNER_EMAIL, the owner's own inbox, with
 * Reply-To set to the customer, so pressing Reply answers them directly.
 *
 * The message is untrusted, so it is only ever forwarded: nothing in it is
 * acted on, and the original HTML is passed through to the owner's mail
 * client, which is where it would have been read anyway.
 */
import { Resend } from 'resend'
import { OWNER_EMAIL } from '@/lib/business'

/** Addresses that go to the owner. hello@ and contact@ catch the obvious guesses. */
const SUPPORT_LOCAL_PARTS = ['support', 'hello', 'contact', 'help', 'admin', 'jack']
export const SUPPORT_DOMAIN = 'fieldms.com.au'

export function isSupportAddress(addresses: string[]): boolean {
  return addresses.some((raw) => {
    const addr = (raw.match(/<([^>]+)>/)?.[1] ?? raw).trim().toLowerCase()
    const [local, domain] = addr.split('@')
    return domain === SUPPORT_DOMAIN && SUPPORT_LOCAL_PARTS.includes(local)
  })
}

const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024

export async function forwardSupportEmail(emailId: string): Promise<string> {
  const key = process.env.RESEND_RECEIVING_KEY || process.env.RESEND_API_KEY
  if (!key) throw new Error('No Resend key for reading received email')
  const resend = new Resend(key)

  const { data: email, error } = await resend.emails.receiving.get(emailId)
  if (error || !email) throw new Error(`Could not read the support email: ${error?.message ?? 'not found'}`)

  // Attachments come as short-lived download links; re-attach the small ones.
  const attachments: { filename: string; content: Buffer }[] = []
  let skipped = 0
  const { data: list } = await resend.emails.receiving.attachments.list({ emailId })
  for (const a of list?.data ?? []) {
    if (a.size > MAX_ATTACHMENT_BYTES || attachments.length >= 5) {
      skipped += 1
      continue
    }
    const res = await fetch(a.download_url)
    if (!res.ok) {
      skipped += 1
      continue
    }
    attachments.push({ filename: a.filename ?? 'attachment', content: Buffer.from(await res.arrayBuffer()) })
  }

  const sender = email.reply_to?.[0] || email.from
  const note =
    `Sent to ${email.to.join(', ')} by ${email.from}. Reply to answer them directly.` +
    (skipped ? ` ${skipped} attachment${skipped === 1 ? ' was' : 's were'} too large to forward; see Resend.` : '')

  const configured = process.env.RESEND_FROM_EMAIL ?? `notifications@${SUPPORT_DOMAIN}`
  const fromAddress = configured.includes('<') ? configured.split('<')[1].replace('>', '') : configured

  const { error: sendError } = await new Resend(process.env.RESEND_API_KEY || key).emails.send({
    from: `FieldMS support <${fromAddress}>`,
    to: process.env.SUPPORT_FORWARD_TO || OWNER_EMAIL,
    replyTo: sender,
    subject: `[Support] ${email.subject || '(no subject)'}`,
    text: `${note}\n\n${email.text ?? '(This message has no plain-text version; see the HTML.)'}`,
    html: email.html
      ? `<p style="font:13px system-ui;color:#475569;border-bottom:1px solid #E2E8F0;padding-bottom:8px">${escapeHtml(note)}</p>${email.html}`
      : undefined,
    attachments: attachments.length ? attachments : undefined,
  })
  if (sendError) throw new Error(`Could not forward the support email: ${sendError.message}`)
  return 'forwarded to support inbox'
}

function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}
