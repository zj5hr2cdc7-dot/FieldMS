'use client'

// The customer's online booking page. Plain and quick on a phone: who you
// are, what you need, roughly when, how to reach you. It goes to the
// business as a request; they confirm the time.

import { use, useEffect, useState } from 'react'

type Biz = { name: string; logo_url: string | null; phone: string | null }
const ymd = (d: Date) => d.toLocaleDateString('en-CA')

export default function BookPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = use(params)
  const [biz, setBiz] = useState<Biz | null>(null)
  const [missing, setMissing] = useState(false)
  const [f, setF] = useState({ name: '', phone: '', email: '', address: '', request: '', date: '', window: '', website: '' })
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [done, setDone] = useState(false)

  useEffect(() => {
    fetch(`/api/book/${token}`).then(async (r) => {
      if (!r.ok) { setMissing(true); return }
      setBiz((await r.json()).business)
    }).catch(() => setMissing(true))
  }, [token])

  const days = Array.from({ length: 14 }, (_, i) => { const d = new Date(); d.setDate(d.getDate() + i + 1); return d })
    .filter((d) => d.getDay() !== 0)
    .slice(0, 10)

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    setBusy(true); setErr(null)
    try {
      const r = await fetch(`/api/book/${token}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(f) })
      const out = await r.json().catch(() => null)
      if (!r.ok) throw new Error(out?.error || 'Could not send. Please try again.')
      setDone(true)
    } catch (e2) { setErr(e2 instanceof Error ? e2.message : 'Could not send.') } finally { setBusy(false) }
  }

  if (missing) return <main className="flex min-h-screen items-center justify-center bg-[#F2F3F5] p-6 text-center text-slate-600">This booking page isn&apos;t available.</main>
  if (!biz) return <main className="flex min-h-screen items-center justify-center bg-[#F2F3F5] text-slate-400">Loading…</main>

  const field = 'mt-1.5 h-12 w-full rounded-xl border border-slate-300 bg-white px-3.5 text-base text-slate-900 outline-none focus:border-[#16A34A] focus:ring-2 focus:ring-green-600/15'
  const label = 'block text-sm font-semibold text-slate-700'
  const chip = (on: boolean) => `h-12 rounded-xl border-[1.5px] text-sm font-bold ${on ? 'border-[#16A34A] bg-green-50 text-green-800' : 'border-slate-200 bg-white text-slate-800'}`

  return (
    <main className="min-h-screen bg-[#F2F3F5] px-4 pb-12 pt-8">
      <div className="mx-auto max-w-md">
        <div className="flex items-center gap-3">
          {biz.logo_url && <img src={biz.logo_url} alt="" className="h-12 w-12 rounded-xl bg-white object-contain" />}
          <div>
            <h1 className="text-2xl font-extrabold tracking-tight text-slate-900">{biz.name}</h1>
            <p className="text-sm text-slate-500">Book a job online</p>
          </div>
        </div>

        {done ? (
          <div className="mt-6 rounded-[22px] bg-white p-6 text-center shadow-[0_8px_24px_rgba(16,24,20,0.06)]">
            <p className="text-xl font-bold text-green-800">Request sent</p>
            <p className="mt-2 text-slate-600">{biz.name} will be in touch to confirm a time.{biz.phone ? ` Need it sooner? Call ${biz.phone}.` : ''}</p>
          </div>
        ) : (
          <form onSubmit={submit} className="mt-6 space-y-4 rounded-[22px] bg-white p-[18px] shadow-[0_8px_24px_rgba(16,24,20,0.06)]">
            <label className={label}>What do you need done?
              <textarea value={f.request} onChange={(e) => setF({ ...f, request: e.target.value })} rows={3} required
                placeholder="e.g. Two power points not working in the kitchen"
                className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-3.5 py-3 text-base text-slate-900 outline-none focus:border-[#16A34A]" />
            </label>
            <div>
              <p className={label}>When suits you? <span className="font-normal text-slate-400">(they&apos;ll confirm)</span></p>
              <div className="mt-1.5 flex gap-2 overflow-x-auto pb-1">
                <button type="button" onClick={() => setF({ ...f, date: '' })} className={`${chip(!f.date)} shrink-0 px-4`}>Any day</button>
                {days.map((d) => (
                  <button key={ymd(d)} type="button" onClick={() => setF({ ...f, date: ymd(d) })} className={`${chip(f.date === ymd(d))} shrink-0 px-3`}>
                    {d.toLocaleDateString('en-AU', { weekday: 'short', day: 'numeric' })}
                  </button>
                ))}
              </div>
              <div className="mt-2 grid grid-cols-3 gap-2">
                {[['', 'Anytime'], ['morning', 'Morning'], ['afternoon', 'Afternoon']].map(([k, l]) => (
                  <button key={k} type="button" onClick={() => setF({ ...f, window: k })} className={chip(f.window === k)}>{l}</button>
                ))}
              </div>
            </div>
            <label className={label}>Your name
              <input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} autoComplete="name" required className={field} />
            </label>
            <label className={label}>Address
              <input value={f.address} onChange={(e) => setF({ ...f, address: e.target.value })} autoComplete="street-address" className={field} />
            </label>
            <label className={label}>Mobile
              <input value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} type="tel" autoComplete="tel" className={field} />
            </label>
            <label className={label}>Email <span className="font-normal text-slate-400">(optional if you gave a mobile)</span>
              <input value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} type="email" autoComplete="email" className={field} />
            </label>
            <input value={f.website} onChange={(e) => setF({ ...f, website: e.target.value })} tabIndex={-1} autoComplete="off" aria-hidden className="hidden" />
            {err && <p className="rounded-xl bg-red-50 px-3 py-2.5 text-sm text-red-700">{err}</p>}
            <button type="submit" disabled={busy} className="h-14 w-full rounded-2xl bg-[#16A34A] text-lg font-bold text-white active:bg-[#15803D] disabled:opacity-60">
              {busy ? 'Sending…' : 'Send booking request'}
            </button>
          </form>
        )}
        <p className="mt-6 text-center text-xs text-slate-400">Bookings by FieldMS</p>
      </div>
    </main>
  )
}
