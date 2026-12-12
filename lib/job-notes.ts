import { createClient } from '@/utils/supabase/client'

// Work completed + job notes (migration 046).

export interface JobNote {
  id: string
  job_id: string
  author_id: string | null
  body: string
  created_at: string
  author_name?: string | null
}

export async function listNotes(jobId: string): Promise<JobNote[]> {
  const supabase = createClient()
  const { data, error } = await supabase
    .from('job_notes')
    .select('id, job_id, author_id, body, created_at')
    .eq('job_id', jobId)
    .order('created_at', { ascending: false })
  if (error) throw error
  const notes = (data ?? []) as JobNote[]
  const ids = [...new Set(notes.map((n) => n.author_id).filter(Boolean))] as string[]
  if (ids.length) {
    const { data: people } = await supabase.from('profiles').select('id, full_name, email').in('id', ids)
    const names = new Map((people ?? []).map((p: { id: string; full_name: string | null; email: string | null }) => [p.id, p.full_name || p.email]))
    for (const n of notes) n.author_name = n.author_id ? names.get(n.author_id) ?? null : null
  }
  return notes
}

export async function addNote(tenantId: string, jobId: string, userId: string, body: string): Promise<void> {
  const text = body.trim()
  if (!text) return
  const { error } = await createClient()
    .from('job_notes')
    .insert({ tenant_id: tenantId, job_id: jobId, author_id: userId, body: text })
  if (error) throw error
}

export async function deleteNote(noteId: string): Promise<void> {
  const { error } = await createClient().from('job_notes').delete().eq('id', noteId)
  if (error) throw error
}

export async function saveWorkCompleted(jobId: string, text: string): Promise<void> {
  const { error } = await createClient()
    .from('jobs')
    .update({ work_completed: text.trim() || null })
    .eq('id', jobId)
  if (error) throw error
}

/** Office only (enforced in the database): the job sheet is right. */
export async function confirmJobSheet(jobId: string, userId: string, workCompleted?: string): Promise<void> {
  const patch: Record<string, unknown> = { sheet_confirmed_at: new Date().toISOString(), sheet_confirmed_by: userId }
  if (workCompleted !== undefined) patch.work_completed = workCompleted.trim() || null
  const { error } = await createClient().from('jobs').update(patch).eq('id', jobId)
  if (error) throw error
}

/** Review and finish: what was done, hours on site, and the customer's sign-off. */
export async function saveCheckout(jobId: string, input: { work: string; labourHours: number | null; signoffName?: string | null; signature?: string | null }): Promise<void> {
  const patch: Record<string, unknown> = { work_completed: input.work.trim() || null, labour_hours: input.labourHours }
  if (input.signature) {
    patch.customer_signoff_name = input.signoffName?.trim() || null
    patch.customer_signature = input.signature
    patch.customer_signed_at = new Date().toISOString()
  }
  const { error } = await createClient().from('jobs').update(patch).eq('id', jobId)
  if (error) throw error
}
