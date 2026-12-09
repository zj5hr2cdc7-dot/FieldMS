'use client'

import { useState, useEffect, useMemo } from 'react'
import Link from 'next/link'
import { useAuthContext } from '@/context/AuthContext'
import { getJobs, createJob, updateJob, assignJobToUser, unassignJob } from '@/lib/jobs'
import { getTenantMembers } from '@/lib/auth'
import { createRecurringOccurrences } from '@/lib/schedule'
import { updateJobStatusOfflineAware } from '@/lib/offline-queue'
import { autoGenerateFormsForJob } from '@/lib/forms'
import TechnicianControls from '@/components/TechnicianControls'
import MessageCustomer from '@/components/MessageCustomer'
import type { Job, JobStatus, JobPriority, JobRecurrence, TenantMember, Profile } from '@/types/database'

type Filter = 'active' | 'done' | 'all'

const FILTERS: { key: Filter; label: string }[] = [
  { key: 'active', label: 'Active' },
  { key: 'done', label: 'Done' },
  { key: 'all', label: 'All' },
]

const STATUS_NEXT: Partial<Record<JobStatus, { label: string; next: JobStatus }>> = {
  open: { label: 'Start', next: 'in_progress' },
  in_progress: { label: 'Complete', next: 'completed' },
}

const STATUS_LABEL: Record<JobStatus, string> = {
  open: 'To do',
  in_progress: 'On now',
  completed: 'Done',
  cancelled: 'Cancelled',
}

const STATUS_DOT: Record<JobStatus, string> = {
  open: 'bg-slate-300',
  in_progress: 'bg-sky-500',
  completed: 'bg-green-500',
  cancelled: 'bg-red-400',
}

/** "Today", "Tomorrow", "Wed 4 Dec". Overdue only matters while the job is still open. */
function dueLabel(job: Job): { text: string; late: boolean } | null {
  if (!job.due_date) return null
  const d = new Date(job.due_date)
  if (Number.isNaN(d.getTime())) return null
  const day = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime()
  const diff = Math.round((day(d) - day(new Date())) / 86400000)
  const text =
    diff === 0 ? 'Today' : diff === 1 ? 'Tomorrow' : diff === -1 ? 'Yesterday'
      : d.toLocaleDateString('en-AU', { weekday: 'short', day: 'numeric', month: 'short' })
  return { text, late: diff < 0 && (job.status === 'open' || job.status === 'in_progress') }
}

function initials(name: string): string {
  return name.split(/[\s@.]+/).filter(Boolean).slice(0, 2).map((p) => p[0].toUpperCase()).join('') || '?'
}

type JobGroup = { label: string; tone?: string; jobs: Job[] }

/** Active jobs grouped like a schedule: on now, overdue, today, upcoming, no date. */
function groupJobs(list: Job[], filter: Filter): JobGroup[] {
  if (filter !== 'active') return [{ label: '', jobs: list }]
  const g: Record<string, JobGroup> = {
    now: { label: 'On now', tone: 'text-sky-700', jobs: [] },
    late: { label: 'Overdue', tone: 'text-red-600', jobs: [] },
    today: { label: 'Today', jobs: [] },
    soon: { label: 'Upcoming', jobs: [] },
    none: { label: 'No date', jobs: [] },
  }
  for (const j of list) {
    const due = dueLabel(j)
    if (j.status === 'in_progress') g.now.jobs.push(j)
    else if (!due) g.none.jobs.push(j)
    else if (due.late) g.late.jobs.push(j)
    else if (due.text === 'Today') g.today.jobs.push(j)
    else g.soon.jobs.push(j)
  }
  return Object.values(g).filter((x) => x.jobs.length > 0)
}

function ListLink({ href, title, hint, strong }: { href: string; title: string; hint?: string; strong?: boolean }) {
  return (
    <Link href={href} className="flex items-center gap-3 bg-white px-4 py-3 active:bg-slate-50">
      <span className="min-w-0 flex-1">
        <span className={`block text-sm font-semibold ${strong ? 'text-brand-dark' : 'text-slate-800'}`}>{title}</span>
        {hint && <span className="block truncate text-xs text-slate-400">{hint}</span>}
      </span>
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="shrink-0 text-slate-300" aria-hidden>
        <path d="M9 6l6 6-6 6" />
      </svg>
    </Link>
  )
}

const inputCls = 'w-full rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-sm text-slate-900 outline-none transition-colors focus:border-brand focus:ring-2 focus:ring-brand/20 placeholder:text-slate-400'

export default function JobsPage() {
  const { currentTenant, session } = useAuthContext()
  const [jobs, setJobs] = useState<Job[]>([])
  const [members, setMembers] = useState<(TenantMember & { profiles: Profile })[]>([])
  const [loading, setLoading] = useState(true)
  const [filter, setFilter] = useState<Filter>('active')
  const [search, setSearch] = useState('')
  const [showCreate, setShowCreate] = useState(false)
  const [expandedId, setExpandedId] = useState<string | null>(null)
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')
  const [advancingId, setAdvancingId] = useState<string | null>(null)
  const [trackingLinks, setTrackingLinks] = useState<Record<string, { loading: boolean; url: string | null }>>({})

  // Create form state
  const [title, setTitle] = useState('')
  const [description, setDescription] = useState('')
  const [priority, setPriority] = useState<JobPriority>('medium')
  const [estimatedHours, setEstimatedHours] = useState('')
  const [dueDate, setDueDate] = useState('')
  const [assignedTo, setAssignedTo] = useState('')
  const [customerName, setCustomerName] = useState('')
  const [customerPhone, setCustomerPhone] = useState('')
  const [customerEmail, setCustomerEmail] = useState('')
  const [customerAddress, setCustomerAddress] = useState('')
  const [showAdvanced, setShowAdvanced] = useState(false)
  const [recurrence, setRecurrence] = useState<JobRecurrence>('none')
  const [recurrenceUntil, setRecurrenceUntil] = useState('')

  const fetchAll = async () => {
    if (!currentTenant) return
    const [jobsData, membersData] = await Promise.all([
      getJobs(currentTenant.id).catch(() => [] as Job[]),
      getTenantMembers(currentTenant.id).catch(() => []),
    ])
    setJobs(jobsData)
    setMembers(membersData)
    // A one-person business: default new jobs to them. Left Unassigned they
    // never appeared in the owner's own field app ("No jobs assigned to you").
    const me = session?.user?.id
    if (membersData.length === 1 && me) {
      setAssignedTo((v) => v || me)
    }
  }

  // Dashboard "New job" links here with ?new=1: open the form straight away.
  useEffect(() => {
    if (new URLSearchParams(window.location.search).get('new') === '1') setShowCreate(true)
  }, [])

  useEffect(() => {
    fetchAll().finally(() => setLoading(false))
  }, [currentTenant])

  const filtered = useMemo(() => {
    let list =
      filter === 'active' ? jobs.filter(j => j.status === 'open' || j.status === 'in_progress')
        : filter === 'done' ? jobs.filter(j => j.status === 'completed')
          : jobs
    if (search.trim()) {
      const s = search.toLowerCase()
      list = list.filter(j =>
        j.title.toLowerCase().includes(s) ||
        j.customer_name?.toLowerCase().includes(s) ||
        j.customer_address?.toLowerCase().includes(s)
      )
    }
    if (filter === 'active') {
      const due = (j: Job) => (j.due_date ? new Date(j.due_date).getTime() : Infinity)
      list = [...list].sort((a, b) => due(a) - due(b))
    }
    return list
  }, [jobs, filter, search])

  const counts = useMemo(() => {
    const c: Record<string, number> = {
      all: jobs.length,
      active: jobs.filter(j => j.status === 'open' || j.status === 'in_progress').length,
      done: jobs.filter(j => j.status === 'completed').length,
      on_now: jobs.filter(j => j.status === 'in_progress').length,
    }
    return c
  }, [jobs])

  const clearSuccess = () => window.setTimeout(() => setSuccess(''), 3000)

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault()
    setError('')
    if (!currentTenant || !session?.user) return
    try {
      const created = await createJob(currentTenant.id, session.user.id, {
        title, description: description || undefined, priority,
        estimated_hours: estimatedHours ? parseInt(estimatedHours) : undefined,
        due_date: dueDate || undefined, assigned_to: assignedTo || undefined,
        customer_name: customerName || undefined, customer_phone: customerPhone || undefined,
        customer_email: customerEmail || undefined, customer_address: customerAddress || undefined,
        recurrence, recurrence_until: recurrenceUntil || undefined,
      })
      let occurrences = 0
      if (recurrence !== 'none' && recurrenceUntil && dueDate) {
        occurrences = await createRecurringOccurrences(created, currentTenant)
      }
      setTitle(''); setDescription(''); setPriority('medium'); setEstimatedHours('')
      setDueDate(''); setAssignedTo(''); setCustomerName(''); setCustomerPhone('')
      setCustomerEmail(''); setCustomerAddress(''); setShowCreate(false); setShowAdvanced(false)
      setRecurrence('none'); setRecurrenceUntil('')
      setSuccess(occurrences > 0 ? `Job created with ${occurrences} recurring visit(s) on working days.` : 'Job created.'); clearSuccess()
      fetchAll()
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to create job')
    }
  }

  // Google review request on completion. The server decides whether the
  // business has it switched on and makes sure a job is only asked once, so
  // this is safe to fire on every completion. Returns a note for the banner.
  const requestReview = async (jobId: string): Promise<string> => {
    try {
      const res = await fetch(`/api/jobs/${jobId}/review-request`, { method: 'POST' })
      if (!res.ok) return ''
      const { outcome } = await res.json()
      return outcome === 'sent' ? ' Review request sent to the customer.' : ''
    } catch {
      return ''
    }
  }

  const handleAdvance = async (job: Job) => {
    const advance = STATUS_NEXT[job.status]
    if (!advance) return
    setAdvancingId(job.id)
    try {
      const { queued } = await updateJobStatusOfflineAware(job.id, advance.next)
      if (queued) {
        // Optimistic local update — will sync when back online
        setJobs(prev => prev.map(j => (j.id === job.id ? { ...j, status: advance.next } : j)))
        window.dispatchEvent(new Event('fieldms-queued'))
        setSuccess(`Saved offline — "${advance.next.replace('_', ' ')}" will sync when you're back in range.`); clearSuccess()
      } else {
        // Automation: when a job completes, auto-create any templates flagged
        // "auto on job completion" (compliance certs, completion sign-offs, …)
        let autoMsg = ''
        if (advance.next === 'completed' && currentTenant && session?.user) {
          try {
            const created = await autoGenerateFormsForJob(job, currentTenant.id, session.user.id, {
              tenant: currentTenant,
              technicianName: session.profile?.full_name ?? null,
              technicianEmail: session.user.email ?? null,
            })
            if (created > 0) autoMsg = ` ${created} compliance form(s) auto-created — see Forms.`
          } catch { /* non-fatal */ }
        }
        if (advance.next === 'completed') autoMsg += await requestReview(job.id)
        setSuccess(`Job marked as ${advance.next.replace('_', ' ')}.${autoMsg}`); clearSuccess()
        fetchAll()
      }
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Update failed')
    } finally {
      setAdvancingId(null)
    }
  }

  const handleStatusChange = async (jobId: string, status: JobStatus) => {
    try {
      await updateJob(jobId, { status })
      if (status === 'completed') {
        const note = await requestReview(jobId)
        if (note) { setSuccess(note.trim()); clearSuccess() }
      }
      fetchAll()
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Update failed')
    }
  }

  const handleAssign = async (jobId: string, userId: string) => {
    try {
      await assignJobToUser(jobId, userId)
      setSuccess('Assigned.'); clearSuccess()
      fetchAll()
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to assign')
    }
  }

  const handleUnassign = async (jobId: string) => {
    try {
      await unassignJob(jobId)
      fetchAll()
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to unassign')
    }
  }

  const handleGetTracking = async (jobId: string) => {
    setTrackingLinks(p => ({ ...p, [jobId]: { loading: true, url: null } }))
    try {
      const res = await fetch(`/api/jobs/${jobId}/token`, { method: 'POST' })
      const json = await res.json()
      setTrackingLinks(p => ({ ...p, [jobId]: { loading: false, url: json.trackingUrl } }))
    } catch {
      setTrackingLinks(p => ({ ...p, [jobId]: { loading: false, url: null } }))
    }
  }

  if (loading) {
    return (
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 flex h-64 items-center justify-center">
        <div className="text-slate-400">Loading jobs…</div>
      </div>
    )
  }

  return (
    <div className="max-w-3xl mx-auto px-4 sm:px-6 py-5 sm:py-8 space-y-4">

      {/* Header */}
      <div className="flex items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl sm:text-3xl font-bold text-slate-900">Jobs</h1>
          <p className="text-slate-500 text-sm">
            {counts.active || 0} active{counts.on_now ? ` · ${counts.on_now} on now` : ''}
          </p>
        </div>
        <button
          onClick={() => { setShowCreate(true); setShowAdvanced(false) }}
          className="inline-flex items-center gap-2 rounded-xl bg-brand hover:bg-brand-dark px-4 py-3 text-sm font-semibold text-white shadow-sm transition-colors"
        >
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"><path d="M5 12h14"/><path d="M12 5v14"/></svg>
          New job
        </button>
      </div>

      {error && <div className="rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-700">{error}</div>}
      {success && <div className="rounded-lg border border-green-200 bg-green-50 p-4 text-sm text-green-700">{success}</div>}

      {/* Create form */}
      {showCreate && (
        <div className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-6 shadow-sm">
          <h2 className="text-base font-semibold text-slate-900 mb-4">New job</h2>
          <form onSubmit={handleCreate} className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-slate-600 mb-1.5">Job title *</label>
                <input value={title} onChange={e => setTitle(e.target.value)} required placeholder="e.g. Switchboard upgrade — 123 Main St" className={inputCls} />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1.5">Priority</label>
                <select value={priority} onChange={e => setPriority(e.target.value as JobPriority)} className={inputCls}>
                  <option value="low">Low</option>
                  <option value="medium">Medium</option>
                  <option value="high">High</option>
                  <option value="urgent">Urgent</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1.5">Assign to</label>
                <select value={assignedTo} onChange={e => setAssignedTo(e.target.value)} className={inputCls}>
                  <option value="">Unassigned</option>
                  {members.map(m => (
                    <option key={m.user_id} value={m.user_id}>{m.profiles?.full_name || m.profiles?.email}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1.5">Customer name</label>
                <input value={customerName} onChange={e => setCustomerName(e.target.value)} placeholder="Jane Smith" className={inputCls} />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1.5">Customer phone</label>
                <input type="tel" value={customerPhone} onChange={e => setCustomerPhone(e.target.value)} placeholder="04xx xxx xxx" className={inputCls} />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-slate-600 mb-1.5">Site address</label>
                <input value={customerAddress} onChange={e => setCustomerAddress(e.target.value)} placeholder="123 Main St, Sydney NSW 2000" className={inputCls} />
              </div>
            </div>

            {/* Advanced toggle */}
            <button type="button" onClick={() => setShowAdvanced(v => !v)} className="text-xs font-medium text-slate-500 hover:text-slate-700 flex items-center gap-1">
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={`transition-transform ${showAdvanced ? 'rotate-180' : ''}`}>
                <path d="M6 9l6 6 6-6"/>
              </svg>
              {showAdvanced ? 'Hide' : 'More options'} (description, hours, due date, email)
            </button>

            {showAdvanced && (
              <div className="grid gap-4 sm:grid-cols-2 pt-1">
                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-slate-600 mb-1.5">Description</label>
                  <textarea value={description} onChange={e => setDescription(e.target.value)} rows={3} placeholder="Job details…" className={inputCls} />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1.5">Estimated hours</label>
                  <input type="number" value={estimatedHours} onChange={e => setEstimatedHours(e.target.value)} min="0" placeholder="Hours" className={inputCls} />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1.5">Due date</label>
                  <input type="date" value={dueDate} onChange={e => setDueDate(e.target.value)} className={inputCls} />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1.5">Customer email</label>
                  <input type="email" value={customerEmail} onChange={e => setCustomerEmail(e.target.value)} placeholder="customer@example.com" className={inputCls} />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1.5">Repeats</label>
                  <select value={recurrence} onChange={e => setRecurrence(e.target.value as JobRecurrence)} className={inputCls}>
                    <option value="none">Doesn&apos;t repeat</option>
                    <option value="weekly">Weekly</option>
                    <option value="fortnightly">Fortnightly</option>
                    <option value="monthly">Monthly</option>
                    <option value="quarterly">Every 3 months</option>
                    <option value="six_monthly">Every 6 months</option>
                    <option value="yearly">Yearly</option>
                  </select>
                  {recurrence !== 'none' && (
                    <p className="mt-1 text-xs text-slate-400">Occurrences land on working days only — never on a weekend by accident.</p>
                  )}
                </div>
                {recurrence !== 'none' && (
                  <div>
                    <label className="block text-xs font-medium text-slate-600 mb-1.5">Repeat until</label>
                    <input type="date" value={recurrenceUntil} onChange={e => setRecurrenceUntil(e.target.value)} className={inputCls} />
                  </div>
                )}
              </div>
            )}

            <div className="flex gap-3 pt-1">
              <button type="submit" className="rounded-lg bg-brand hover:bg-brand-dark px-4 py-2.5 text-sm font-semibold text-white transition-colors">
                Create job
              </button>
              <button type="button" onClick={() => setShowCreate(false)} className="rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50 transition-colors">
                Cancel
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Tabs + search */}
      <div className="space-y-2">
        <div className="grid grid-cols-3 rounded-xl bg-slate-100 p-1">
          {FILTERS.map(f => (
            <button
              key={f.key}
              onClick={() => { setFilter(f.key); setExpandedId(null) }}
              className={`rounded-lg py-2 text-sm font-semibold transition-colors ${
                filter === f.key ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500'
              }`}
            >
              {f.label}
              {counts[f.key] > 0 && <span className="ml-1 text-xs font-medium text-slate-400">{counts[f.key]}</span>}
            </button>
          ))}
        </div>
        <input
          type="search"
          placeholder="Search customer, job or address"
          value={search}
          onChange={e => setSearch(e.target.value)}
          className="w-full rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm text-slate-900 outline-none focus:border-brand focus:ring-2 focus:ring-brand/20 placeholder:text-slate-400"
        />
      </div>

      {/* Job list */}
      {filtered.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-200 bg-white p-10 text-center">
          <p className="font-semibold text-slate-700">
            {search ? 'No jobs match that search' : filter === 'active' ? 'Nothing on. Nice.' : filter === 'done' ? 'No finished jobs yet' : 'No jobs yet'}
          </p>
          {!search && filter === 'active' && (
            <button onClick={() => setShowCreate(true)} className="mt-3 text-sm font-semibold text-brand-dark">+ New job</button>
          )}
        </div>
      ) : (
        <div className="space-y-5">
          {groupJobs(filtered, filter).map(group => (
            <section key={group.label}>
              {group.label && (
                <h2 className={`mb-2 px-1 text-xs font-bold uppercase tracking-wide ${group.tone ?? 'text-slate-500'}`}>
                  {group.label} <span className="font-medium text-slate-400">{group.jobs.length}</span>
                </h2>
              )}
              <div className="space-y-2">
                {group.jobs.map(job => {
                  const assignedMember = members.find(m => m.user_id === job.assigned_to)
                  const assignedName = assignedMember?.profiles?.full_name || assignedMember?.profiles?.email || null
                  const isMe = job.assigned_to === session?.user?.id
                  const tracking = trackingLinks[job.id]
                  const advance = STATUS_NEXT[job.status]
                  const isExpanded = expandedId === job.id
                  const due = dueLabel(job)
                  const urgent = job.priority === 'urgent' || job.priority === 'high'
                  const mapsUrl = job.customer_address ? `https://maps.google.com/?q=${encodeURIComponent(job.customer_address)}` : null

                  return (
                    <div key={job.id} className={`overflow-hidden rounded-2xl border bg-white shadow-sm ${isExpanded ? 'border-slate-300' : 'border-slate-200'}`}>
                      {/* The row: coloured edge = status */}
                      <button
                        onClick={() => setExpandedId(isExpanded ? null : job.id)}
                        className="flex w-full items-stretch text-left active:bg-slate-50"
                        aria-expanded={isExpanded}
                      >
                        <span className={`w-1.5 shrink-0 ${STATUS_DOT[job.status]}`} aria-hidden />
                        <span className="min-w-0 flex-1 px-4 py-3">
                          <span className="flex items-baseline justify-between gap-3">
                            <span className="truncate font-semibold text-slate-900">{job.customer_name || job.title}</span>
                            {due && (
                              <span className={`shrink-0 text-xs font-semibold ${due.late ? 'text-red-600' : 'text-slate-500'}`}>
                                {due.late ? `Overdue · ${due.text}` : due.text}
                              </span>
                            )}
                          </span>
                          {job.customer_name && <span className="block truncate text-sm text-slate-700">{job.title}</span>}
                          {job.customer_address && <span className="block truncate text-sm text-slate-400">{job.customer_address}</span>}
                          <span className="mt-2 flex items-center gap-2 text-xs">
                            <span className="font-semibold text-slate-600">{STATUS_LABEL[job.status]}</span>
                            {urgent && job.status !== 'completed' && (
                              <span className="rounded-full bg-red-50 px-2 py-0.5 font-semibold capitalize text-red-600">{job.priority}</span>
                            )}
                            <span className="ml-auto flex items-center gap-1.5 text-slate-500">
                              {assignedName ? (
                                <>
                                  <span className="flex h-6 w-6 items-center justify-center rounded-full bg-slate-800 text-[10px] font-bold text-white">{initials(assignedName)}</span>
                                  <span className="max-w-[7rem] truncate">{isMe ? 'You' : assignedName.split(' ')[0]}</span>
                                </>
                              ) : (
                                <span className="font-semibold text-amber-600">Unassigned</span>
                              )}
                            </span>
                          </span>
                        </span>
                      </button>

                      {/* Opened job */}
                      {isExpanded && (
                        <div className="space-y-4 border-t border-slate-100 p-4">
                          {/* One main action */}
                          {advance && (
                            <button
                              onClick={() => handleAdvance(job)}
                              disabled={advancingId === job.id}
                              className="w-full rounded-xl bg-brand py-3.5 text-base font-bold text-white shadow-sm active:bg-brand-dark disabled:opacity-50"
                            >
                              {advancingId === job.id ? '…' : advance.next === 'in_progress' ? 'Start job' : 'Complete job'}
                            </button>
                          )}

                          {/* Contact */}
                          {(job.customer_phone || mapsUrl) && (
                            <div className="grid grid-cols-2 gap-2">
                              {job.customer_phone && (
                                <a href={`tel:${job.customer_phone}`} className="rounded-xl border border-slate-200 py-2.5 text-center text-sm font-semibold text-slate-700 active:bg-slate-50">Call</a>
                              )}
                              {mapsUrl && (
                                <a href={mapsUrl} target="_blank" rel="noreferrer" className="rounded-xl border border-slate-200 py-2.5 text-center text-sm font-semibold text-slate-700 active:bg-slate-50">Directions</a>
                              )}
                            </div>
                          )}
                          {currentTenant && (job.customer_phone || job.customer_email) && (
                            <MessageCustomer
                              jobId={job.id}
                              tenantId={currentTenant.id}
                              customerPhone={job.customer_phone}
                              customerEmail={job.customer_email}
                              buttonClassName="w-full rounded-xl border border-slate-200 py-2.5 text-center text-sm font-semibold text-slate-700 active:bg-slate-50"
                            />
                          )}

                          {/* Description */}
                          {job.description && (
                            <p className="whitespace-pre-line rounded-xl bg-slate-50 p-3 text-sm text-slate-700">{job.description}</p>
                          )}

                          {/* Everything else, as a plain list */}
                          <div className="divide-y divide-slate-100 overflow-hidden rounded-xl border border-slate-200">
                            {job.status !== 'open' && job.status !== 'cancelled' && (
                              <ListLink href={`/dashboard/finish/${job.id}`} title="Finish job" hint="Test sheet, certificate, invoice" strong />
                            )}
                            <ListLink href={`/dashboard/jobs/${job.id}/billing`} title="Money" hint="Costs, materials, invoice" />
                            <ListLink href={`/estimates/new?job=${job.id}`} title="Quote" />
                            <ListLink href={`/field/safety?job=${job.id}`} title="Safety" hint="JSEA pre-start and SWMS" />
                            <ListLink href={`/dashboard/forms?job=${job.id}`} title="Forms" hint="Job sheet, certificates" />
                          </div>

                          {/* Settings for the job */}
                          <div className="grid grid-cols-2 gap-2">
                            <label className="block">
                              <span className="mb-1 block text-xs font-medium text-slate-500">Assigned to</span>
                              <select
                                value={job.assigned_to ?? ''}
                                onChange={e => (e.target.value ? handleAssign(job.id, e.target.value) : handleUnassign(job.id))}
                                className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm text-slate-700 outline-none focus:border-brand"
                              >
                                <option value="">Unassigned</option>
                                {members.map(m => (
                                  <option key={m.user_id} value={m.user_id}>{m.profiles?.full_name || m.profiles?.email}</option>
                                ))}
                              </select>
                            </label>
                            <label className="block">
                              <span className="mb-1 block text-xs font-medium text-slate-500">Status</span>
                              <select
                                value={job.status}
                                onChange={e => handleStatusChange(job.id, e.target.value as JobStatus)}
                                className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm text-slate-700 outline-none focus:border-brand"
                              >
                                <option value="open">To do</option>
                                <option value="in_progress">On now</option>
                                <option value="completed">Done</option>
                                <option value="cancelled">Cancelled</option>
                              </select>
                            </label>
                          </div>

                          {/* Customer tracking link */}
                          {job.status !== 'cancelled' && (
                            tracking?.url ? (
                              <div className="flex items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2">
                                <p className="min-w-0 flex-1 truncate text-xs text-slate-500">{tracking.url}</p>
                                <button
                                  onClick={() => navigator.clipboard?.writeText(tracking.url!)}
                                  className="shrink-0 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700"
                                >
                                  Copy
                                </button>
                              </div>
                            ) : (
                              <button
                                onClick={() => handleGetTracking(job.id)}
                                disabled={tracking?.loading}
                                className="text-sm font-semibold text-brand-dark disabled:opacity-50"
                              >
                                {tracking?.loading ? 'Making link…' : 'Get a "tradie on the way" link for the customer'}
                              </button>
                            )
                          )}

                          {isMe && job.status !== 'cancelled' && <TechnicianControls jobId={job.id} />}
                        </div>
                      )}
                    </div>
                  )
                })}
              </div>
            </section>
          ))}
        </div>
      )}
    </div>
  )
}
