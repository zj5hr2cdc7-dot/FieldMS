'use client'

// Business details on one simple screen: what appears on quotes and
// invoices, and the hourly rate Get paid starts from. Owner only.

import { useState } from 'react'
import Link from 'next/link'
import { useAuthContext } from '@/context/AuthContext'
import { updateTenant } from '@/lib/auth'
import { capabilities } from '@/lib/roles'
import ShowcasePhotos from '@/components/ShowcasePhotos'

export default function BusinessDetailsPage() {
  const { currentTenant, userRole, refetchSession } = useAuthContext()
  const caps = capabilities(userRole)
  const [form, setForm] = useState(() => ({
    name: currentTenant?.name ?? '',
    abn: currentTenant?.abn ?? '',
    phone: currentTenant?.phone ?? '',
    website: currentTenant?.website ?? '',
    rate: currentTenant?.default_labour_rate != null ? String(currentTenant.default_labour_rate) : '',
    payid: currentTenant?.payid ?? '',
    bankName: currentTenant?.bank_account_name ?? '',
    bsb: currentTenant?.bank_bsb ?? '',
    account: currentTenant?.bank_account_number ?? '',
  }))

  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)

  if (!currentTenant) return null
  if (!caps.manageSettings) {
    return <p className="px-6 py-16 text-center text-slate-500">Only the business owner can change these details.</p>
  }

  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement>) => setForm({ ...form, [k]: e.target.value })

  const lookupAbn = async () => {
    const digits = form.abn.replace(/\D/g, '')
    if (digits.length !== 11) return
    try {
      const res = await fetch(`/api/abn-lookup?abn=${digits}`)
      if (!res.ok) return
      const data = await res.json()
      if (data?.name && !form.name.trim()) setForm((f) => ({ ...f, name: data.name }))
    } catch { /* lookup is a convenience only */ }
  }

  const save = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!form.name.trim()) { setMsg({ ok: false, text: 'Your business needs a name.' }); return }
    const rate = form.rate.trim() === '' ? null : Number(form.rate.replace(/[$,\s]/g, ''))
    if (rate !== null && (!Number.isFinite(rate) || rate < 0)) { setMsg({ ok: false, text: 'Enter your hourly rate as a number, like 95.' }); return }
    setBusy(true); setMsg(null)
    try {
      await updateTenant(currentTenant.id, {
        name: form.name.trim(),
        abn: form.abn.replace(/\D/g, '') || null,
        phone: form.phone.trim() || null,
        website: form.website.trim() || null,
        default_labour_rate: rate,
        payid: form.payid.trim() || null,
        bank_account_name: form.bankName.trim() || null,
        bank_bsb: form.bsb.replace(/[^0-9]/g, '').replace(/^(\d{3})(\d{3})$/, '$1-$2') || null,
        bank_account_number: form.account.replace(/\s/g, '') || null,
      })
      await refetchSession()
      setMsg({ ok: true, text: 'Saved.' })
    } catch (err) {
      setMsg({ ok: false, text: err instanceof Error ? err.message : 'Could not save. Try again.' })
    } finally { setBusy(false) }
  }

  const field = 'mt-1.5 h-12 w-full rounded-xl border border-slate-300 bg-white px-3.5 text-base text-slate-900 outline-none focus:border-[#16A34A] focus:ring-2 focus:ring-green-600/15'
  const label = 'block text-sm font-semibold text-slate-700'

  return (
    <div className="mx-auto max-w-lg px-4 pb-10 pt-5">
      <h1 className="text-[26px] font-extrabold tracking-tight text-slate-900">Business details</h1>
      <p className="mt-1 text-sm text-slate-500">These go on your quotes, invoices and texts to customers.</p>

      <form onSubmit={save} className="mt-5 space-y-4 rounded-[22px] bg-white p-[18px] shadow-[0_1px_2px_rgba(16,24,20,0.06),0_8px_24px_rgba(16,24,20,0.06)]">
        <label className={label}>Business name
          <input value={form.name} onChange={set('name')} autoComplete="organization" className={field} />
        </label>
        <label className={label}>ABN
          <input value={form.abn} onChange={set('abn')} onBlur={lookupAbn} inputMode="numeric" placeholder="11 digits" className={field} />
        </label>
        <label className={label}>Phone
          <input value={form.phone} onChange={set('phone')} type="tel" autoComplete="tel" placeholder="04xx xxx xxx" className={field} />
        </label>
        <label className={label}>Website <span className="font-normal text-slate-400">(optional)</span>
          <input value={form.website} onChange={set('website')} inputMode="url" placeholder="yourbusiness.com.au" className={field} />
        </label>
        <label className={label}>Hourly rate, ex GST
          <span className="relative mt-1.5 block">
            <span className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400">$</span>
            <input value={form.rate} onChange={set('rate')} inputMode="decimal" placeholder="e.g. 95" className={`${field} mt-0 pl-7`} />
          </span>
          <span className="mt-1 block text-xs font-normal text-slate-500">Used to price labour when you get paid. Not sure? <Link href="/dashboard/rate-calculator" className="font-semibold text-[#15803D]">Work it out</Link></span>
        </label>

        <div className="rounded-xl border border-slate-200 p-3.5">
          <p className="text-base font-semibold text-slate-900">How customers pay you</p>
          <p className="text-xs text-slate-500">Shown on your invoices so customers can pay by bank transfer, with no card fees.</p>
          <label className={`${label} mt-3`}>PayID <span className="font-normal text-slate-400">(phone, email or ABN)</span>
            <input value={form.payid} onChange={set('payid')} className={field} />
          </label>
          <label className={`${label} mt-3`}>Account name
            <input value={form.bankName} onChange={set('bankName')} className={field} />
          </label>
          <div className="mt-3 grid grid-cols-[1fr_1.6fr] gap-2">
            <label className={label}>BSB
              <input value={form.bsb} onChange={set('bsb')} inputMode="numeric" placeholder="000-000" className={field} />
            </label>
            <label className={label}>Account number
              <input value={form.account} onChange={set('account')} inputMode="numeric" className={field} />
            </label>
          </div>
        </div>

        {msg && <p className={`rounded-xl px-3 py-2.5 text-sm ${msg.ok ? 'bg-green-50 text-green-800' : 'bg-red-50 text-red-700'}`}>{msg.text}</p>}

        <button type="submit" disabled={busy} className="h-14 w-full rounded-2xl bg-[#16A34A] text-lg font-bold text-white active:bg-[#15803D] disabled:opacity-60">
          {busy ? 'Saving…' : 'Save'}
        </button>
      </form>

      <div className="mt-4 rounded-[22px] bg-white p-[18px] shadow-[0_1px_2px_rgba(16,24,20,0.06),0_8px_24px_rgba(16,24,20,0.06)]">
        <ShowcasePhotos tenantId={currentTenant.id} />
      </div>

      <div className="mt-4 overflow-hidden rounded-[18px] border border-slate-200 bg-white">
        {[
          { href: '/dashboard/features', title: 'Features', hint: 'Deposits, booking texts, reminders, reviews' },
          { href: '/dashboard/branding', title: 'Logo and licence numbers', hint: 'What your documents look like' },
          { href: '/dashboard/profile', title: 'Your name and password', hint: 'Your own login' },
          { href: '/dashboard/plan', title: 'Plan and card payments', hint: 'Your FieldMS plan, taking card payments' },
        ].map((r) => (
          <Link key={r.href} href={r.href} className="flex min-h-[60px] items-center gap-3 border-b border-slate-100 px-4 py-3 last:border-b-0 active:bg-slate-50">
            <span className="min-w-0 flex-1">
              <span className="block text-base font-semibold text-slate-900">{r.title}</span>
              <span className="block truncate text-sm text-slate-500">{r.hint}</span>
            </span>
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#9CA3AF" strokeWidth="2.2" strokeLinecap="round" aria-hidden><path d="M9 6l6 6-6 6" /></svg>
          </Link>
        ))}
      </div>
    </div>
  )
}
