// Earlier jobs at the same address, so whoever turns up can see what was
// done there last time. No money: just dates, what the job was, and the
// work completed note.
import { createClient } from '@/utils/supabase/client'

export interface PastJob {
  id: string
  title: string
  done: string | null
  work_completed: string | null
}

export async function pastJobsAt(tenantId: string, address: string | null, excludeJobId: string): Promise<PastJob[]> {
  const first = (address ?? '').split(',')[0].trim()
  if (first.length < 4) return []
  const { data } = await createClient()
    .from('jobs')
    .select('id, title, due_date, updated_at, work_completed')
    .eq('tenant_id', tenantId)
    .eq('status', 'completed')
    .neq('id', excludeJobId)
    .ilike('customer_address', `${first.replace(/[%_]/g, '')}%`)
    .order('updated_at', { ascending: false })
    .limit(5)
  return (data ?? []).map((j) => ({ id: j.id, title: j.title, done: j.due_date ?? j.updated_at ?? null, work_completed: j.work_completed ?? null }))
}
