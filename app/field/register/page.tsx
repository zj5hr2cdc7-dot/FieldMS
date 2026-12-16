'use client'

// Safety register: licences & tickets, tools & testers, and incident
// reports, in one place on the phone. The office keeps the tools and
// closes incidents; everyone keeps their own tickets up to date.

import { Suspense, useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { useSearchParams } from 'next/navigation'
import { useAuthContext } from '@/context/AuthContext'
import { isOffice } from '@/lib/roles'
import {
  TICKET_KINDS, closeIncident, dueLabel, listIncidents, listTickets, listTools, removeTicket, removeTool, saveTicket, saveTool,
  type Incident, type Ticket, type Tool,
} from '@/lib/safety-register'

type Tab = 'tickets' | 'tools' | 'incidents'

export default function RegisterPage() {
  return <Suspense fallback={null}><Register /></Suspense>
}

function Register() {
  const params = useSearchParams()
  const { currentTenant, session, userRole } = useAuthContext()
  const office = isOffice(userRole)
  const userId = session?.user?.id ?? ''
  const myName = session?.profile?.full_name ?? ''
  const [tab, setTab] = useState<Tab>((params.get('tab') as Tab) || 'tickets')
  const [tickets, setTickets] = useState<Ticket[]>([])
  const [tools, setTools] = useState<Tool[]>([])
  const [incidents, setIncidents] = useState<Incident[]>([])
  const [editTicket, setEditTicket] = useState<Partial<Ticket> | null>(null)
  const [editTool, setEditTool] = useState<Partial<Tool> | null>(null)
  const [closing, setClosing] = useState<{ id: string; text: string } | null>(null)
  const [err, setErr] = useState<string | null>(null)

  const load = useCallback(async () => {
    if (!currentTenant) return
    const [a, b, c] = await Promise.all([
      listTickets(currentTenant.id).catch(() => []),
      listTools(currentTenant.id).catch(() => []),
      listIncidents(currentTenant.id).catch(() => []),
    ])
    setTickets(a); setTools(b); setIncidents(c)
  }, [currentTenant])
  useEffect(() => { queueMicrotask(() => { load() }) }, [load])

  if (!currentTenant) return null
  const run = async (work: () => Promise<void>) => { setErr(null); try { await work(); await load() } catch (e) { setErr(e instanceof Error ? e.message : 'Could not save.') } }
  const input = 'h-12 w-full rounded-xl border border-slate-300 bg-white px-3.5 text-base outline-none focus:border-[#16A34A]'
  const card = 'overflow-hidden rounded-[18px] border border-slate-200 bg-white'
  const soon = (d: string | null) => { const l = dueLabel(d); return <span className={`shrink-0 rounded-full px-2 py-0.5 text-xs font-bold ${l.cls}`}>{l.text}</span> }
  const openInc = incidents.filter((i) => i.status === 'open').length
  const dueTools = tools.filter((t) => ['bg-red-100 text-red-800', 'bg-amber-100 text-amber-800'].includes(dueLabel(t.test_due ?? t.calibration_due).cls)).length
  const dueTickets = tickets.filter((t) => ['bg-red-100 text-red-800', 'bg-amber-100 text-amber-800'].includes(dueLabel(t.expires_on).cls)).length

  return (
    <div className="-mx-4 -mt-4 min-h-full bg-[#F4F6F4] px-4 pb-10 pt-4">
      <h1 className="text-[24px] font-extrabold tracking-tight">Safety register</h1>
      <div className="mt-3 grid grid-cols-3 gap-1.5 rounded-2xl bg-slate-200/70 p-1">
        {([['tickets', 'Tickets', dueTickets], ['tools', 'Tools', dueTools], ['incidents', 'Incidents', openInc]] as const).map(([k, label, n]) => (
          <button key={k} type="button" onClick={() => setTab(k)} className={`relative h-10 rounded-xl text-sm font-bold ${tab === k ? 'bg-white shadow-sm' : 'text-slate-600'}`}>
            {label}{n > 0 && <span className="ml-1 rounded-full bg-amber-500 px-1.5 text-[11px] text-white">{n}</span>}
          </button>
        ))}
      </div>
      {err && <p className="mt-3 rounded-xl bg-red-50 px-3 py-2.5 text-sm text-red-700">{err}</p>}

      {tab === 'tickets' && (
        <div className="mt-4 space-y-3">
          <p className="text-sm text-slate-500">Licences and tickets for everyone on the team. The boss gets a reminder 30 days before one runs out.</p>
          <div className={card}>
            {tickets.length === 0 && <p className="px-4 py-4 text-sm text-slate-500">Nothing yet. Add your electrical licence first.</p>}
            {tickets.map((t) => (
              <button key={t.id} type="button" disabled={!office && t.user_id !== userId} onClick={() => setEditTicket(t)} className="flex min-h-[60px] w-full items-center gap-3 border-b border-slate-100 px-4 py-3 text-left last:border-b-0">
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[15px] font-bold">{t.kind}</span>
                  <span className="block truncate text-sm text-slate-500">{t.person_name}{t.number ? ` · ${t.number}` : ''}</span>
                </span>
                {soon(t.expires_on)}
              </button>
            ))}
          </div>
          <button type="button" onClick={() => setEditTicket({ person_name: myName, user_id: userId, kind: 'Electrical licence' })} className="h-12 w-full rounded-2xl bg-[#16A34A] text-[15px] font-bold text-white">+ Add a licence or ticket</button>
        </div>
      )}

      {tab === 'tools' && (
        <div className="mt-4 space-y-3">
          <p className="text-sm text-slate-500">Your own leads, power tools, ladders and testers, with test and tag and calibration dates.</p>
          <div className={card}>
            {tools.length === 0 && <p className="px-4 py-4 text-sm text-slate-500">Nothing yet.{office ? ' Add your tester and leads first.' : ''}</p>}
            {tools.map((t) => (
              <button key={t.id} type="button" disabled={!office} onClick={() => setEditTool(t)} className="flex min-h-[60px] w-full items-center gap-3 border-b border-slate-100 px-4 py-3 text-left last:border-b-0">
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[15px] font-bold">{t.name}</span>
                  <span className="block truncate text-sm text-slate-500">{[{ tool: 'Tool', lead: 'Lead', ladder: 'Ladder', tester: 'Tester', other: 'Other' }[t.kind], t.serial, t.held_by].filter(Boolean).join(' · ')}</span>
                </span>
                <span className="flex flex-col items-end gap-1">
                  {t.test_due && <span className="text-[10px] font-bold uppercase text-slate-400">Test &amp; tag</span>}
                  {t.test_due && soon(t.test_due)}
                  {t.calibration_due && <span className="text-[10px] font-bold uppercase text-slate-400">Calibration</span>}
                  {t.calibration_due && soon(t.calibration_due)}
                </span>
              </button>
            ))}
          </div>
          {office && <button type="button" onClick={() => setEditTool({ kind: 'tester' })} className="h-12 w-full rounded-2xl bg-[#16A34A] text-[15px] font-bold text-white">+ Add a tool or tester</button>}
        </div>
      )}

      {tab === 'incidents' && (
        <div className="mt-4 space-y-3">
          <Link href="/field/incident" className="flex h-12 items-center justify-center rounded-2xl bg-slate-900 text-[15px] font-bold text-white">Report an incident or near miss</Link>
          <div className={card}>
            {incidents.length === 0 && <p className="px-4 py-4 text-sm text-slate-500">No reports.</p>}
            {incidents.map((i) => (
              <div key={i.id} className="border-b border-slate-100 px-4 py-3 last:border-b-0">
                <div className="flex items-center gap-2">
                  <span className={`rounded-md px-1.5 py-0.5 text-[11px] font-bold ${i.kind === 'incident' ? 'bg-red-100 text-red-800' : i.kind === 'near_miss' ? 'bg-amber-100 text-amber-800' : 'bg-sky-100 text-sky-800'}`}>{{ incident: 'Incident', near_miss: 'Near miss', hazard: 'Hazard' }[i.kind]}</span>
                  {i.injury && <span className="rounded-md bg-red-600 px-1.5 py-0.5 text-[11px] font-bold text-white">Injury</span>}
                  {i.notifiable && <span className="rounded-md bg-red-600 px-1.5 py-0.5 text-[11px] font-bold text-white">Serious</span>}
                  <span className="ml-auto text-xs text-slate-500">{new Date(i.happened_at).toLocaleDateString('en-AU', { day: 'numeric', month: 'short' })}</span>
                </div>
                <p className="mt-1 text-[15px]">{i.what_happened}</p>
                <p className="text-xs text-slate-500">{[i.reporter_name, i.location].filter(Boolean).join(' · ')}</p>
                {i.action_taken && <p className="mt-1 text-sm text-slate-600"><b>Done:</b> {i.action_taken}</p>}
                {i.status === 'closed'
                  ? <p className="mt-1 text-sm text-green-800"><b>Closed.</b> {i.follow_up}</p>
                  : office && (closing?.id === i.id ? (
                    <div className="mt-2 space-y-2">
                      <textarea value={closing.text} onChange={(e) => setClosing({ id: i.id, text: e.target.value })} rows={2} placeholder="What was done to stop it happening again?" className="w-full rounded-xl border border-slate-300 px-3 py-2 text-base" />
                      <button type="button" onClick={() => run(async () => { await closeIncident(i.id, closing.text); setClosing(null) })} className="h-11 w-full rounded-xl bg-[#16A34A] text-sm font-bold text-white">Close it</button>
                    </div>
                  ) : <button type="button" onClick={() => setClosing({ id: i.id, text: '' })} className="mt-2 text-sm font-semibold text-[#15803D]">Follow up and close</button>)}
              </div>
            ))}
          </div>
        </div>
      )}

      {editTicket && (
        <Sheet title={editTicket.id ? 'Licence or ticket' : 'Add a licence or ticket'} onClose={() => setEditTicket(null)}>
          <select value={editTicket.kind ?? ''} onChange={(e) => setEditTicket({ ...editTicket, kind: e.target.value })} className={input}>
            {TICKET_KINDS.map((k) => <option key={k}>{k}</option>)}
          </select>
          <input value={editTicket.person_name ?? ''} onChange={(e) => setEditTicket({ ...editTicket, person_name: e.target.value, user_id: e.target.value === myName ? userId : (office ? null : userId) })} placeholder="Whose is it" className={input} disabled={!office} />
          <input value={editTicket.number ?? ''} onChange={(e) => setEditTicket({ ...editTicket, number: e.target.value })} placeholder="Number" className={input} />
          <label className="block text-sm font-semibold text-slate-700">Expires
            <input type="date" value={editTicket.expires_on ?? ''} onChange={(e) => setEditTicket({ ...editTicket, expires_on: e.target.value })} className={`${input} mt-1`} />
          </label>
          <button type="button" onClick={() => run(async () => { await saveTicket({ ...editTicket, tenant_id: currentTenant.id, person_name: editTicket.person_name || myName, kind: editTicket.kind || 'Other' }, userId); setEditTicket(null) })}
            className="h-14 w-full rounded-2xl bg-[#16A34A] text-lg font-bold text-white">Save</button>
          {editTicket.id && <button type="button" onClick={() => run(async () => { await removeTicket(editTicket.id!); setEditTicket(null) })} className="h-11 w-full text-sm font-semibold text-red-600">Remove</button>}
        </Sheet>
      )}

      {editTool && (
        <Sheet title={editTool.id ? 'Tool or tester' : 'Add a tool or tester'} onClose={() => setEditTool(null)}>
          <input value={editTool.name ?? ''} onChange={(e) => setEditTool({ ...editTool, name: e.target.value })} placeholder="e.g. Fluke 1664 installation tester" className={input} />
          <div className="grid grid-cols-5 gap-1">
            {(['tester', 'lead', 'tool', 'ladder', 'other'] as const).map((k) => (
              <button key={k} type="button" onClick={() => setEditTool({ ...editTool, kind: k })} className={`h-10 rounded-lg border-[1.5px] text-xs font-bold ${editTool.kind === k ? 'border-[#16A34A] bg-green-50 text-green-900' : 'border-slate-200'}`}>{k[0].toUpperCase() + k.slice(1)}</button>
            ))}
          </div>
          <input value={editTool.serial ?? ''} onChange={(e) => setEditTool({ ...editTool, serial: e.target.value })} placeholder="Serial or tag number" className={input} />
          <input value={editTool.held_by ?? ''} onChange={(e) => setEditTool({ ...editTool, held_by: e.target.value })} placeholder="Who has it / which ute" className={input} />
          <label className="block text-sm font-semibold text-slate-700">Next test and tag due
            <input type="date" value={editTool.test_due ?? ''} onChange={(e) => setEditTool({ ...editTool, test_due: e.target.value })} className={`${input} mt-1`} />
          </label>
          {editTool.kind === 'tester' && (
            <label className="block text-sm font-semibold text-slate-700">Next calibration due
              <input type="date" value={editTool.calibration_due ?? ''} onChange={(e) => setEditTool({ ...editTool, calibration_due: e.target.value })} className={`${input} mt-1`} />
            </label>
          )}
          <button type="button" disabled={!editTool.name?.trim()} onClick={() => run(async () => { await saveTool({ ...editTool, tenant_id: currentTenant.id, name: editTool.name! }); setEditTool(null) })}
            className="h-14 w-full rounded-2xl bg-[#16A34A] text-lg font-bold text-white disabled:opacity-50">Save</button>
          {editTool.id && <button type="button" onClick={() => run(async () => { await removeTool(editTool.id!); setEditTool(null) })} className="h-11 w-full text-sm font-semibold text-red-600">Remove</button>}
        </Sheet>
      )}
    </div>
  )
}

function Sheet({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  return (
    <div className="fixed inset-0 z-[60] flex items-end bg-black/30 md:items-center md:justify-center" onClick={onClose}>
      <div className="max-h-[90vh] w-full space-y-2.5 overflow-y-auto rounded-t-[26px] bg-white p-5 pb-[calc(1.25rem+env(safe-area-inset-bottom))] md:max-w-md md:rounded-[26px]" onClick={(e) => e.stopPropagation()}>
        <p className="pb-1 text-lg font-extrabold">{title}</p>
        {children}
      </div>
    </div>
  )
}
