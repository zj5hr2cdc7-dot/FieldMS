export const runtime = 'nodejs'

import Anthropic from '@anthropic-ai/sdk'
import { NextResponse } from 'next/server'
import { createAdminClient } from '@/utils/supabase/admin'
import { requireTenantRole } from '@/lib/authz'
import { checkRateLimit, AI_PROVENANCE_HEADERS } from '@/lib/ai-safety'

/**
 * POST { lines: [{ description, quantity }] } → { missed: [...] }
 *
 * "Anything I forgot to charge for?" Reads the job's work completed and
 * notes, compares them with the lines on the draft invoice, and lists work
 * or parts that were mentioned but are not charged. It only suggests: the
 * owner taps Add on anything that is right. Owner only, as invoicing is.
 */
const MODEL = 'claude-sonnet-5-5'

const TOOL: Anthropic.Tool = {
  name: 'report_missed',
  description: 'Report work or materials mentioned on the job that are not on the invoice.',
  input_schema: {
    type: 'object',
    properties: {
      missed: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            description: { type: 'string', description: 'Short invoice line, e.g. "Double GPO" or "Smoke alarm (240V, interconnected)"' },
            quantity: { type: 'number' },
            why: { type: 'string', description: 'Very short: where it was mentioned, e.g. "Work completed says 3 GPOs, invoice has 2"' },
          },
          required: ['description', 'quantity', 'why'],
        },
      },
    },
    required: ['missed'],
  },
}

export async function POST(request: Request, { params }: { params: Promise<{ jobId: string }> }) {
  const { jobId } = await params
  const admin = createAdminClient()
  const { data: job } = await admin.from('jobs').select('tenant_id, title, description, work_completed').eq('id', jobId).maybeSingle()
  if (!job) return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  const authz = await requireTenantRole(job.tenant_id, ['owner'])
  if (!authz.ok) return NextResponse.json({ error: authz.error }, { status: authz.status })

  if (!process.env.ANTHROPIC_API_KEY) return NextResponse.json({ missed: [], note: 'Not available right now.' })
  const limited = checkRateLimit(authz.userId)
  if (!limited.ok) return NextResponse.json({ error: 'Too many checks. Try again in a minute.' }, { status: 429 })

  const body = await request.json().catch(() => ({}))
  const lines = (Array.isArray(body?.lines) ? body.lines : [])
    .slice(0, 80)
    .map((l: { description?: unknown; quantity?: unknown }) => `${Number(l.quantity) || 0} × ${String(l.description ?? '').slice(0, 120)}`)

  const { data: notes } = await admin.from('job_notes').select('body').eq('job_id', jobId).order('created_at').limit(40)
  const said = [
    `Job: ${job.title}`,
    job.description ? `Booking notes: ${job.description}` : '',
    job.work_completed ? `Work completed: ${job.work_completed}` : '',
    ...(notes ?? []).map((n) => `Note: ${n.body}`),
  ].filter(Boolean).join('\n').slice(0, 8000)
  if (!job.work_completed && !(notes ?? []).length) return NextResponse.json({ missed: [] })

  const client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY })
  try {
    const res = await client.messages.create({
      model: MODEL,
      max_tokens: 1200,
      tools: [TOOL],
      tool_choice: { type: 'auto' },
      system: `You check an Australian electrician's invoice before it is sent. Compare what the electrician wrote about the job with the invoice lines. List only parts or work clearly mentioned in their words that are missing from the invoice, or where the invoice has fewer than they said. Labour is charged as one line; never suggest extra labour. Do not invent anything, do not price anything, and return an empty list if nothing is missing. Always answer by calling ${TOOL.name} exactly once.`,
      messages: [{ role: 'user', content: `What the electrician wrote:\n${said}\n\nInvoice lines:\n${lines.join('\n') || '(none)'}` }],
    })
    const call = res.content.find((c) => c.type === 'tool_use') as Anthropic.ToolUseBlock | undefined
    const missed = ((call?.input as { missed?: { description: string; quantity: number; why: string }[] })?.missed ?? [])
      .filter((m) => m && m.description)
      .slice(0, 10)
      .map((m) => ({ description: String(m.description).slice(0, 120), quantity: Math.max(1, Number(m.quantity) || 1), why: String(m.why ?? '').slice(0, 160) }))
    return NextResponse.json({ missed }, { headers: AI_PROVENANCE_HEADERS })
  } catch {
    return NextResponse.json({ error: 'Could not check right now.' }, { status: 502 })
  }
}
