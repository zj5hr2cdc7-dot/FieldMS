export const runtime = 'nodejs'

import Anthropic from '@anthropic-ai/sdk'
import { NextResponse } from 'next/server'
import { requireTenantRole } from '@/lib/authz'
import { checkRateLimit, AI_PROVENANCE_HEADERS } from '@/lib/ai-safety'

/**
 * POST { tenantId, text } → booking fields pulled out of what the owner
 * said, e.g. "Sarah Jones, 12 Beach Rd Burleigh, Tuesday morning, two
 * downlights in the kitchen, 0412 345 678". Only fills the form; the owner
 * checks it and taps Save.
 */
const TOOL: Anthropic.Tool = {
  name: 'fill_booking',
  description: 'Fill the new job form from what the electrician said.',
  input_schema: {
    type: 'object',
    properties: {
      customer_name: { type: 'string' },
      phone: { type: 'string', description: 'Australian mobile or landline, digits as spoken' },
      email: { type: 'string' },
      address: { type: 'string' },
      job: { type: 'string', description: 'Short job title, e.g. "Install 2 downlights"' },
      notes: { type: 'string', description: 'Anything else worth keeping' },
      date: { type: 'string', description: 'YYYY-MM-DD, worked out from today if they said a day like "Tuesday" or "tomorrow"' },
      slot: { type: 'string', enum: ['morning', 'afternoon', 'time', 'any'] },
      time: { type: 'string', description: 'HH:MM 24h, only if a time was said' },
    },
  },
}

export async function POST(request: Request) {
  const body = await request.json().catch(() => ({}))
  const authz = await requireTenantRole(String(body?.tenantId ?? ''), ['owner', 'manager'])
  if (!authz.ok) return NextResponse.json({ error: authz.error }, { status: authz.status })
  const text = String(body?.text ?? '').trim().slice(0, 1500)
  if (!text) return NextResponse.json({ error: 'Say the job first.' }, { status: 400 })
  if (!process.env.ANTHROPIC_API_KEY) return NextResponse.json({ error: 'Not available right now.' }, { status: 503 })
  const limited = checkRateLimit(authz.userId)
  if (!limited.ok) return NextResponse.json({ error: 'Too many tries. Wait a minute.' }, { status: 429 })

  const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Australia/Brisbane' })
  const weekday = new Date().toLocaleDateString('en-AU', { timeZone: 'Australia/Brisbane', weekday: 'long' })
  const client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY })
  try {
    const res = await client.messages.create({
      model: 'claude-sonnet-5-5',
      max_tokens: 600,
      tools: [TOOL],
      tool_choice: { type: 'auto' },
      system: `An Australian electrician is booking a job by voice. Today is ${weekday} ${today} (Brisbane). Pull out only what they actually said; leave anything not said empty. "Tuesday" means the next Tuesday after today. Always answer by calling ${TOOL.name} once.`,
      messages: [{ role: 'user', content: text }],
    })
    const call = res.content.find((c) => c.type === 'tool_use') as Anthropic.ToolUseBlock | undefined
    const out = (call?.input ?? {}) as Record<string, string>
    if (out.date && !/^\d{4}-\d{2}-\d{2}$/.test(out.date)) delete out.date
    if (out.time && !/^\d{2}:\d{2}$/.test(out.time)) delete out.time
    return NextResponse.json({ fields: out }, { headers: AI_PROVENANCE_HEADERS })
  } catch {
    return NextResponse.json({ error: 'Could not read that. Try again or type it.' }, { status: 502 })
  }
}
