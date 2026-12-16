'use client'

// Quick quote: tap the jobs, set how many, check the price, send.
// Labour at your hourly rate; materials from your own list at buy price
// plus markup. Built for a phone in the ute.

import { useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useAuthContext } from '@/context/AuthContext'
import { capabilities } from '@/lib/roles'
import { createEstimate, markEstimateSent, quoteShareUrl, updateEstimateDeposit } from '@/lib/estimate'
import { displayName, listFolders, listMaterials, listPrices, type MaterialFolder, type MaterialPrice, type TenantMaterial } from '@/lib/materials'
import { QUOTE_PRESETS, findMaterial, type QuotePreset } from '@/lib/quote-presets'
import MicButton from '@/components/MicButton'

type Line = { key: string; description: string; quantity: number; unitPrice: number; cost: number; isLabour: boolean; perUnit?: boolean; materialId?: string | null }
type Added = { preset: QuotePreset; count: number; overrides: Record<string, { quantity?: number; unitPrice?: number }> }

const MARKUP_KEY = 'fieldms.materialMarkup'
const money = (n: number) => n.toLocaleString('en-AU', { style: 'currency', currency: 'AUD' })
const r2 = (n: number) => Math.round(n * 100) / 100

export default function QuickQuotePage() {
  const router = useRouter()
  const { currentTenant, userRole } = useAuthContext()
  const caps = capabilities(userRole)
  const [materials, setMaterials] = useState<TenantMaterial[]>([])
  const [folders, setFolders] = useState<MaterialFolder[]>([])
  const [prices, setPrices] = useState<Map<string, MaterialPrice>>(new Map())
  const [added, setAdded] = useState<Added[]>([])
  const [parts, setParts] = useState<{ id: string; qty: number; price?: number }[]>([])
  const [picking, setPicking] = useState(false)
  const [customer, setCustomer] = useState({ name: '', mobile: '', email: '' })
  const [notes, setNotes] = useState('')
  const depositsOn = Boolean(currentTenant?.deposits_enabled)
  const calloutFee = currentTenant?.callout_fee ?? null
  const [creditCallout, setCreditCallout] = useState(false)
  const [deposit, setDeposit] = useState(() => (currentTenant?.deposits_enabled ? currentTenant.deposit_default_percent ?? 20 : 0))
  const [markup, setMarkup] = useState(20)
  const [installPrices, setInstallPrices] = useState<Record<string, number>>(() => {
    try { return JSON.parse(localStorage.getItem('fieldms.installPrices') || '{}') } catch { return {} }
  })
  const rememberInstall = (key: string, price: number) => {
    const next = { ...installPrices, [key]: price }
    setInstallPrices(next)
    try { localStorage.setItem('fieldms.installPrices', JSON.stringify(next)) } catch { /* private */ }
  }
  const [editing, setEditing] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<string | null>(null)
  const [sent, setSent] = useState<string | null>(null)

  useEffect(() => {
    if (!currentTenant) return
    try { const v = Number(localStorage.getItem(MARKUP_KEY)); if (Number.isFinite(v) && v >= 0 && localStorage.getItem(MARKUP_KEY) !== null) queueMicrotask(() => setMarkup(v)) } catch { /* private mode */ }
    listMaterials(currentTenant.id).then(setMaterials).catch(() => setMaterials([]))
    listFolders(currentTenant.id).then(setFolders).catch(() => setFolders([]))
    listPrices(currentTenant.id).then(setPrices).catch(() => setPrices(new Map()))
  }, [currentTenant])

  const rate = Number(currentTenant?.default_labour_rate ?? 0)
  const gstOn = (currentTenant as { gst_registered?: boolean | null } | null)?.gst_registered !== false

  // Every added job becomes plain lines: labour, then its materials.
  const groups = useMemo(() => added.map((a) => {
    const p = a.preset
    const n = p.unit ? a.count : 1
    const lines: Line[] = []
    const hours = r2(p.hours * n + (p.baseHours ?? 0))
    const labourKey = `${p.key}:labour`
    // Flat price per unit (e.g. $35 per downlight installed), remembered per job type.
    if (p.installEach && p.unit) {
      lines.push({
        key: labourKey,
        description: p.describe,
        quantity: a.overrides[labourKey]?.quantity ?? n,
        unitPrice: a.overrides[labourKey]?.unitPrice ?? (installPrices[p.key] ?? p.installEach),
        cost: 0,
        isLabour: true,
        perUnit: true,
      })
    } else lines.push({
      key: labourKey,
      description: p.unit ? `${p.describe} (${n} ${p.unit}${n === 1 ? '' : 's'})` : p.describe,
      quantity: a.overrides[labourKey]?.quantity ?? hours,
      unitPrice: a.overrides[labourKey]?.unitPrice ?? rate,
      cost: 0,
      isLabour: true,
    })
    for (const m of p.materials) {
      const key = `${p.key}:${m.label}`
      const hit = findMaterial(materials, m.find)
      const buy = hit ? Number(prices.get(hit.id)?.unit_cost ?? 0) : 0
      lines.push({
        key,
        description: hit ? displayName(hit) : m.label,
        quantity: a.overrides[key]?.quantity ?? m.qty * n,
        unitPrice: a.overrides[key]?.unitPrice ?? r2(buy * (1 + markup / 100)),
        cost: buy,
        isLabour: false,
        materialId: hit?.id ?? null,
      })
    }
    return { added: a, lines }
  }), [added, materials, prices, markup, rate, installPrices])

  // Single items picked from the business's own price list.
  const partLines: Line[] = parts.flatMap((p) => {
    const m = materials.find((x) => x.id === p.id)
    if (!m) return []
    const buy = Number(prices.get(m.id)?.unit_cost ?? 0)
    return [{ key: `item:${m.id}`, description: displayName(m), quantity: p.qty, unitPrice: p.price ?? r2(buy * (1 + markup / 100)), cost: buy, isLabour: false, materialId: m.id }]
  })
  const setPart = (id: string, patch: { qty?: number; price?: number }) => setParts((ps) => ps.map((p) => (p.id === id ? { ...p, ...patch } : p)))

  const creditLines: Line[] = calloutFee && creditCallout
    ? [{ key: 'callout-credit', description: 'Less call-out fee already paid', quantity: 1, unitPrice: -calloutFee, cost: 0, isLabour: false }]
    : []
  const allLines = [...groups.flatMap((g) => g.lines), ...partLines, ...creditLines]
  const ex = r2(allLines.reduce((s, l) => s + l.quantity * l.unitPrice, 0))
  const gst = gstOn ? r2(ex * 0.1) : 0
  const total = r2(ex + gst)
  const margin = r2(ex - allLines.reduce((s, l) => s + l.quantity * l.cost, 0))
  const unpriced = allLines.filter((l) => l.unitPrice <= 0 && l.key !== 'callout-credit')
  const first = customer.name.trim().split(' ')[0] || 'them'

  if (!caps.quote) return <p className="px-6 py-16 text-center text-slate-500">The office looks after quotes.</p>

  const addPreset = (p: QuotePreset) => {
    const i = added.findIndex((a) => a.preset.key === p.key)
    if (i >= 0) setAdded(added.map((a, j) => (j === i ? { ...a, count: a.count + (p.unit ? 1 : 0) } : a)))
    else setAdded([...added, { preset: p, count: p.defaultCount, overrides: {} }])
  }
  const setCount = (key: string, count: number) => setAdded(added.map((a) => (a.preset.key === key ? { ...a, count: Math.max(1, count), overrides: {} } : a)))
  const remove = (key: string) => setAdded(added.filter((a) => a.preset.key !== key))
  const override = (presetKey: string, lineKey: string, patch: { quantity?: number; unitPrice?: number }) =>
    setAdded(added.map((a) => (a.preset.key === presetKey ? { ...a, overrides: { ...a.overrides, [lineKey]: { ...a.overrides[lineKey], ...patch } } } : a)))
  const changeMarkup = (m: number) => { setMarkup(m); try { localStorage.setItem(MARKUP_KEY, String(m)) } catch { /* private */ } }

  const save = async (send: boolean) => {
    if (!currentTenant) return
    if (!customer.name.trim()) { setMsg('Add the customer’s name.'); return }
    if (!allLines.length) { setMsg('Tap a job to quote.'); return }
    if (unpriced.length) { setMsg(`${unpriced.length} line${unpriced.length === 1 ? ' has' : 's have'} no price. Tap to add it.`); return }
    setBusy(true); setMsg(null)
    try {
      const factor = gstOn ? 1.1 : 1
      // Quote prices are shown including GST.
      const items = allLines.filter((l) => l.quantity > 0).map((l) => {
        const lineInc = r2(l.quantity * l.unitPrice * factor)
        if (l.key === 'callout-credit') return { name: l.description, quantity: 1, unit_price: lineInc, total: lineInc }
        return l.perUnit
          ? { name: l.description, quantity: l.quantity, unit_price: r2(l.unitPrice * factor), total: lineInc }
          : l.isLabour
          ? { name: l.description, quantity: 1, unit_price: lineInc, total: lineInc }
          : { name: l.description, quantity: l.quantity, unit_price: r2(l.unitPrice * factor), total: lineInc, material_id: l.materialId ?? null, is_material: true, buy_cost: l.cost > 0 ? l.cost : null }
      })
      if (notes.trim()) items.push({ name: `Notes: ${notes.trim()}`, quantity: 1, unit_price: 0, total: 0 })
      const est = await createEstimate(currentTenant.id, customer.name.trim(), r2(items.reduce((s, i) => s + i.total, 0)), items, {
        customerEmail: customer.email || null, customerPhone: customer.mobile || null,
      })
      if (depositsOn && deposit > 0) await updateEstimateDeposit(est.id, currentTenant.id, deposit)
      if (!send) { router.push(`/estimates/${est.id}`); return }
      await markEstimateSent(est.id, currentTenant.id)
      const link = quoteShareUrl(est)
      if (customer.email.trim()) {
        fetch('/api/send-to-customer', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ type: 'quote', id: est.id, email: customer.email.trim() }) }).catch(() => {})
      }
      const text = `Hi ${first}, here's your quote from ${currentTenant.name}${link ? `: ${link}` : '.'} You can accept it from the link.`
      if (navigator.share) { try { await navigator.share({ title: 'Your quote', text }) } catch { /* closed */ } }
      else { await navigator.clipboard.writeText(text).catch(() => {}) }
      setSent(link)
    } catch (e) {
      setMsg(e instanceof Error ? e.message : 'Could not save the quote. Try again.')
    } finally { setBusy(false) }
  }

  if (sent !== null) {
    return (
      <div className="mx-auto flex min-h-[70vh] max-w-lg flex-col items-center justify-center px-6 text-center">
        <span className="flex h-16 w-16 items-center justify-center rounded-full bg-green-100 text-[#15803D]">
          <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>
        </span>
        <p className="mt-3 text-[22px] font-extrabold">Quote sent</p>
        <p className="mt-1 text-[15px] text-slate-600">{money(total)} to {customer.name}. When they accept it, it lands on your Today screen as a job, with the gear listed.</p>
        <Link href="/dashboard" className="mt-5 flex h-14 w-full items-center justify-center rounded-2xl bg-slate-900 text-[17px] font-bold text-white">Back to today</Link>
        <button type="button" onClick={() => { setSent(null); setAdded([]); setCustomer({ name: '', mobile: '', email: '' }); setNotes('') }} className="mt-2 h-11 text-sm font-semibold text-slate-500">Start another quote</button>
      </div>
    )
  }

  const section = 'px-5 pb-2 pt-5 text-sm font-bold text-slate-500'
  const field = 'block w-full border-0 bg-white px-5 py-4 text-[17px] text-slate-900 outline-none placeholder:text-slate-400'

  return (
    <div className="mx-auto max-w-lg bg-[#F2F3F5] pb-10 text-slate-900 md:my-6 md:overflow-hidden md:rounded-[28px]">
      <div className="flex items-center justify-between gap-2 px-4 pb-2 pt-4">
        <Link href="/dashboard" aria-label="Close" className="flex h-11 w-11 items-center justify-center rounded-full border border-slate-200 bg-white">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" aria-hidden><path d="M18 6 6 18M6 6l12 12" /></svg>
        </Link>
        <h1 className="text-lg font-extrabold">Quick quote</h1>
        <span className="w-11" />
      </div>

      <p className={section}>Customer</p>
      <div className="divide-y divide-slate-100 border-y border-slate-200 bg-white">
        <input value={customer.name} onChange={(e) => setCustomer({ ...customer, name: e.target.value })} placeholder="Customer or business name" autoComplete="name" className={field} />
        <input value={customer.mobile} onChange={(e) => setCustomer({ ...customer, mobile: e.target.value })} placeholder="Mobile (optional)" type="tel" className={field} />
        <input value={customer.email} onChange={(e) => setCustomer({ ...customer, email: e.target.value })} placeholder="Email (optional, we'll email it too)" type="email" className={field} />
      </div>

      <p className={section}>What&apos;s the job? Tap to add</p>
      <div className="grid grid-cols-2 gap-2 px-4">
        {QUOTE_PRESETS.map((p) => {
          const on = added.some((a) => a.preset.key === p.key)
          return (
            <button key={p.key} type="button" onClick={() => addPreset(p)}
              className={`min-h-[56px] rounded-2xl border-[1.5px] px-3 py-2.5 text-left ${on ? 'border-[#16A34A] bg-green-50' : 'border-slate-200 bg-white'}`}>
              <span className={`block text-[15px] font-bold ${on ? 'text-green-800' : ''}`}>{p.name}</span>
              <span className="block text-xs text-slate-500">{p.unit ? `per ${p.unit}` : 'whole job'}</span>
            </button>
          )
        })}
      </div>

      <p className={section}>Equipment</p>
      <div className="px-4">
        <div className="overflow-hidden rounded-[18px] bg-white shadow-[0_1px_2px_rgba(16,24,20,0.06),0_8px_24px_rgba(16,24,20,0.06)]">
          {partLines.length === 0 && (
            <p className="px-4 py-3.5 text-sm text-slate-500">No equipment yet. Add items from your price list by brand, code or model.</p>
          )}
          {partLines.map((l) => {
            const id = l.materialId as string
            const m = materials.find((x) => x.id === id)
            const qty = parts.find((p) => p.id === id)?.qty ?? 1
            const info = m ? equipInfo(m) : null
            return (
              <div key={l.key} className="border-b border-slate-100 last:border-b-0">
                <button type="button" onClick={() => setEditing(editing === l.key ? null : l.key)} className="flex w-full items-start gap-3 px-3.5 pb-1 pt-3 text-left">
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-1.5">
                      {info?.brand && <span className="rounded-md bg-slate-900 px-1.5 py-0.5 text-[11px] font-bold uppercase tracking-wide text-white">{info.brand}</span>}
                      {info?.code && <span className="font-mono text-[12px] font-semibold text-slate-500">{info.code}</span>}
                    </span>
                    <span className="mt-1 block text-[14px] font-semibold leading-snug text-slate-900">{info?.model || l.description}</span>
                  </span>
                  <span className="text-right">
                    <span className={`block text-[15px] font-bold ${l.unitPrice <= 0 ? 'text-amber-600' : ''}`}>{l.unitPrice <= 0 ? 'Add price' : money(l.quantity * l.unitPrice)}</span>
                    {l.unitPrice > 0 && <span className="block text-[11px] text-slate-400">{money(l.unitPrice)} ea</span>}
                  </span>
                </button>
                <div className="flex items-center justify-end gap-1.5 px-3.5 pb-3">
                  <button type="button" onClick={() => setParts(parts.filter((p) => p.id !== id))} className="mr-auto h-9 text-sm font-semibold text-slate-400">Remove</button>
                  <button type="button" onClick={() => (qty <= 1 ? setParts(parts.filter((p) => p.id !== id)) : setPart(id, { qty: qty - 1 }))} aria-label="One less" className="h-9 w-9 rounded-full border border-slate-200 text-lg font-bold">−</button>
                  <span className="w-8 text-center text-[15px] font-bold">{qty}</span>
                  <button type="button" onClick={() => setPart(id, { qty: qty + 1 })} aria-label="One more" className="h-9 w-9 rounded-full border border-slate-200 text-lg font-bold">+</button>
                </div>
                {editing === l.key && (
                  <div className="bg-slate-50 px-3.5 pb-3 pt-2">
                    <label className="text-xs font-semibold text-slate-500">Price each, ex GST
                      <input inputMode="decimal" defaultValue={String(l.unitPrice)} onChange={(e) => setPart(id, { price: Number(e.target.value) || 0 })}
                        className="mt-1 h-11 w-full rounded-xl border border-slate-300 bg-white px-3 text-base text-slate-900" />
                    </label>
                    {caps.seeCostAndProfit && l.cost > 0 && <p className="mt-1 text-xs text-slate-500">Your buy price {money(l.cost)}</p>}
                  </div>
                )}
              </div>
            )
          })}
          <button type="button" onClick={() => setPicking(true)} disabled={!materials.length}
            className="flex h-14 w-full items-center justify-center gap-2 border-t border-slate-100 text-base font-bold text-[#15803D] active:bg-green-50 disabled:text-slate-400">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.8" strokeLinecap="round" aria-hidden><path d="M12 5v14M5 12h14" /></svg>
            {materials.length ? 'Add equipment' : 'Your price list is empty'}
          </button>
        </div>
      </div>

      {picking && (
        <EquipmentPicker
          materials={materials}
          folders={folders}
          prices={prices}
          markup={markup}
          chosen={parts}
          onAdd={(id) => setParts((ps) => (ps.some((p) => p.id === id) ? ps.map((p) => (p.id === id ? { ...p, qty: p.qty + 1 } : p)) : [...ps, { id, qty: 1 }]))}
          onClose={() => setPicking(false)}
        />
      )}

      {(groups.length > 0 || partLines.length > 0) && (
        <>
          <p className={section}>Your quote</p>
          <div className="space-y-3 px-4">
            {groups.map(({ added: a, lines }) => (
              <div key={a.preset.key} className="overflow-hidden rounded-[18px] bg-white shadow-[0_1px_2px_rgba(16,24,20,0.06),0_8px_24px_rgba(16,24,20,0.06)]">
                <div className="flex items-center gap-2 border-b border-slate-100 px-3.5 py-2.5">
                  <span className="flex-1 text-base font-bold">{a.preset.name}</span>
                  {a.preset.unit && (
                    <span className="flex items-center gap-1">
                      <button type="button" onClick={() => setCount(a.preset.key, a.count - 1)} aria-label="One less" className="h-10 w-10 rounded-full border border-slate-200 text-lg font-bold">−</button>
                      <span className="w-14 text-center text-[15px] font-bold">{a.count} {a.preset.unit}{a.count === 1 ? '' : 's'}</span>
                      <button type="button" onClick={() => setCount(a.preset.key, a.count + 1)} aria-label="One more" className="h-10 w-10 rounded-full border border-slate-200 text-lg font-bold">+</button>
                    </span>
                  )}
                  <button type="button" onClick={() => remove(a.preset.key)} aria-label={`Remove ${a.preset.name}`} className="h-10 w-9 text-slate-400">✕</button>
                </div>
                {lines.map((l) => (
                  <div key={l.key} className="border-b border-slate-100 last:border-b-0">
                    <button type="button" onClick={() => setEditing(editing === l.key ? null : l.key)} className="flex min-h-[48px] w-full items-center gap-2.5 px-3.5 py-2.5 text-left">
                      <span className="min-w-0 flex-1 text-[14px] text-slate-700">{l.perUnit ? `${l.quantity} × ${l.description} @ ${money(l.unitPrice)}` : l.isLabour ? `Labour · ${l.quantity} h` : `${l.quantity} × ${l.description}`}</span>
                      <span className={`text-[15px] font-bold ${l.unitPrice <= 0 ? 'text-amber-600' : ''}`}>{l.unitPrice <= 0 ? 'Add price' : money(l.quantity * l.unitPrice)}</span>
                    </button>
                    {editing === l.key && (
                      <div className="grid grid-cols-2 gap-2 bg-slate-50 px-3.5 pb-3 pt-1">
                        <label className="text-xs font-semibold text-slate-500">{l.isLabour && !l.perUnit ? 'Hours' : 'Qty'}
                          <input inputMode="decimal" defaultValue={String(l.quantity)} onChange={(e) => override(a.preset.key, l.key, { quantity: Number(e.target.value) || 0 })}
                            className="mt-1 h-11 w-full rounded-xl border border-slate-300 bg-white px-3 text-base text-slate-900" />
                        </label>
                        <label className="text-xs font-semibold text-slate-500">{l.perUnit ? 'Install price each, ex GST' : l.isLabour ? 'Rate per hour, ex GST' : 'Price each, ex GST'}
                          <input inputMode="decimal" defaultValue={String(l.unitPrice)} onChange={(e) => { const v = Number(e.target.value) || 0; override(a.preset.key, l.key, { unitPrice: v }); if (l.perUnit && v > 0) rememberInstall(a.preset.key, v) }}
                            className="mt-1 h-11 w-full rounded-xl border border-slate-300 bg-white px-3 text-base text-slate-900" />
                        </label>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            ))}
          </div>

          <div className="mx-4 mt-3 rounded-[18px] bg-white px-4 py-3.5">
            <div className="flex justify-between text-sm text-slate-600"><span>Subtotal</span><span>{money(ex)}</span></div>
            {gstOn && <div className="flex justify-between text-sm text-slate-600"><span>GST</span><span>{money(gst)}</span></div>}
            <div className="mt-1 flex items-baseline justify-between"><span className="text-base font-bold">Total{gstOn ? ' inc GST' : ''}</span><span className="text-2xl font-extrabold">{money(total)}</span></div>
            <div className="mt-2 flex items-center justify-between gap-2 text-[13px] text-slate-500">
              <span>{caps.seeCostAndProfit ? <>Margin <b className="text-slate-700">{money(margin)}</b>. Only you see this.</> : 'Materials priced from your list.'}</span>
              <label className="flex items-center gap-1">Markup
                <input inputMode="numeric" value={String(markup)} onChange={(e) => changeMarkup(Number(e.target.value) || 0)} aria-label="Markup on materials, percent"
                  className="h-9 w-12 rounded-lg border border-slate-300 text-center text-base text-slate-900" />%
              </label>
            </div>
            {!rate && <p className="mt-2 text-[13px] text-amber-700">Set your hourly rate in <Link href="/dashboard/business" className="font-semibold underline">Business details</Link> and labour prices itself.</p>}
          </div>

          {depositsOn && (
            <>
          <p className={section}>Deposit when they accept</p>
          <div className="grid grid-cols-4 gap-2 px-4">
            {[0, 20, 30, 50].map((p) => (
              <button key={p} type="button" onClick={() => setDeposit(p)}
                className={`h-12 rounded-xl border-[1.5px] text-sm font-bold ${deposit === p ? 'border-[#16A34A] bg-green-50 text-green-800' : 'border-slate-200 bg-white'}`}>
                {p ? `${p}%` : 'None'}
              </button>
            ))}
          </div>
          {deposit > 0 && (
            <p className="px-5 pt-1.5 text-xs text-slate-500">They pay {money(r2(total * deposit / 100))} by card when they accept. It comes off the final invoice.</p>
          )}

            </>
          )}

          {calloutFee != null && (
            <div className="px-4 pt-3">
              <button type="button" onClick={() => setCreditCallout(!creditCallout)}
                className={`flex min-h-[52px] w-full items-center gap-3 rounded-2xl border px-3 py-2.5 text-left ${creditCallout ? 'border-green-200 bg-green-50' : 'border-slate-200 bg-white'}`}>
                <span className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-md border-2 ${creditCallout ? 'border-[#16A34A] bg-[#16A34A] text-white' : 'border-slate-300'}`}>{creditCallout ? '✓' : ''}</span>
                <span className="text-[15px]"><b>Take off the call-out fee</b> they already paid (${calloutFee})</span>
              </button>
            </div>
          )}

          <p className={section}>Notes for the customer <span className="font-normal">(optional)</span></p>
          <div className="border-y border-slate-200 bg-white">
            <textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={3} placeholder="e.g. Price includes removal of old alarms." className={`${field} resize-none`} />
            <div className="px-5 pb-3"><MicButton value={notes} onChange={setNotes} label="Say it" /></div>
          </div>
        </>
      )}

      {msg && <p className="mx-4 mt-3 rounded-xl bg-amber-50 px-3 py-2.5 text-sm text-amber-900">{msg}</p>}

      <div className="px-4 pt-5">
        <button type="button" onClick={() => save(true)} disabled={busy}
          className={`h-[58px] w-full rounded-[18px] text-lg font-bold ${allLines.length && customer.name.trim() ? 'bg-[#16A34A] text-white active:bg-[#15803D]' : 'bg-slate-200 text-slate-400'}`}>
          {busy ? 'Saving…' : allLines.length ? `Send quote · ${money(total)}` : 'Send quote'}
        </button>
        {allLines.length > 0 && (
          <button type="button" onClick={() => save(false)} disabled={busy} className="mt-2 h-11 w-full text-sm font-semibold text-slate-500">Save it, send later</button>
        )}
      </div>
    </div>
  )
}

/** Brand, product code and model from an item on the price list.
 *  Wholesaler descriptions start with the brand ("Clipsal 10 Amp ICONIC…"). */
function equipInfo(m: TenantMaterial): { brand: string; code: string; model: string; short: string } {
  const desc = (m.description ?? '').trim()
  const brand = desc.split(/\s+/)[0] ?? ''
  const model = brand && desc.length > brand.length ? desc.slice(brand.length).trim() : desc
  return { brand: /^[A-Za-z][A-Za-z&'-]+$/.test(brand) ? brand : '', code: m.code ?? '', model: model || displayName(m), short: displayName(m) }
}

function EquipmentPicker({ materials, folders, prices, markup, chosen, onAdd, onClose }: {
  materials: TenantMaterial[]
  folders: MaterialFolder[]
  prices: Map<string, MaterialPrice>
  markup: number
  chosen: { id: string; qty: number }[]
  onAdd: (id: string) => void
  onClose: () => void
}) {
  const [q, setQ] = useState('')
  const [cat, setCat] = useState<string | null>(null) // category folder id, or 'none'
  const [sub, setSub] = useState<string | null>(null)
  const byId = useMemo(() => new Map(folders.map((f) => [f.id, f])), [folders])
  // Where each item sits: [category id, sub-category id | null]
  const place = (m: TenantMaterial): [string, string | null] => {
    const f = m.folder_id ? byId.get(m.folder_id) : undefined
    if (!f) return ['none', null]
    return f.parent_id ? [f.parent_id, f.id] : [f.id, null]
  }
  const cats = useMemo(() => {
    const count = new Map<string, number>()
    for (const m of materials) { const [c] = place(m); count.set(c, (count.get(c) ?? 0) + 1) }
    const list = folders.filter((f) => !f.parent_id && count.get(f.id)).map((f) => ({ id: f.id, name: f.name, n: count.get(f.id) ?? 0 }))
    list.sort((a, b) => a.name.localeCompare(b.name))
    if (count.get('none')) list.push({ id: 'none', name: 'Not sorted', n: count.get('none') ?? 0 })
    return list
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [materials, folders])
  const subs = cat && cat !== 'none'
    ? folders.filter((f) => f.parent_id === cat && materials.some((m) => m.folder_id === f.id)).sort((a, b) => a.name.localeCompare(b.name))
    : []
  const words = q.toLowerCase().split(/\s+/).filter(Boolean)
  const searching = words.length > 0
  const shown = materials.filter((m) => {
    if (searching) {
      const info = equipInfo(m)
      const hay = `${info.brand} ${info.code} ${info.model} ${info.short}`.toLowerCase()
      return words.every((w) => hay.includes(w))
    }
    if (!cat) return false
    const [c, s2] = place(m)
    return c === cat && (!sub || s2 === sub)
  })
  // Group the category's items under their sub-category.
  const groups = (() => {
    if (searching || !cat) return [{ key: 'all', title: '', items: shown }]
    const map = new Map<string, TenantMaterial[]>()
    for (const m of shown) { const k = place(m)[1] ?? 'general'; map.set(k, [...(map.get(k) ?? []), m]) }
    return [...map.entries()]
      .map(([k, items]) => ({ key: k, title: k === 'general' ? 'General' : byId.get(k)?.name ?? '', items }))
      .sort((a, b) => a.title.localeCompare(b.title))
  })()
  const pathOf = (m: TenantMaterial) => {
    const [c, s2] = place(m)
    return [c === 'none' ? '' : byId.get(c)?.name, s2 ? byId.get(s2)?.name : ''].filter(Boolean).join(' › ')
  }
  const total = chosen.reduce((s, c) => s + c.qty, 0)
  const back = () => { if (sub) setSub(null); else setCat(null) }
  const title = cat ? (cat === 'none' ? 'Not sorted' : byId.get(cat)?.name ?? '') : 'Add equipment'

  const row = (m: TenantMaterial, withPath: boolean) => {
    const info = equipInfo(m)
    const buy = Number(prices.get(m.id)?.unit_cost ?? 0)
    const sell = Math.round(buy * (1 + markup / 100) * 100) / 100
    const qty = chosen.find((c) => c.id === m.id)?.qty ?? 0
    return (
      <button key={m.id} type="button" onClick={() => onAdd(m.id)}
        className={`grid w-full grid-cols-[1fr_auto] items-center gap-3 border-b border-slate-100 px-3.5 py-3 text-left last:border-b-0 ${qty ? 'bg-green-50' : 'active:bg-slate-50'}`}>
        <span className="min-w-0">
          <span className="flex items-center gap-1.5">
            {info.code && <span className="font-mono text-[12px] font-bold text-slate-700">{info.code}</span>}
            {info.brand && <span className="text-[12px] font-semibold uppercase tracking-wide text-slate-400">{info.brand}</span>}
          </span>
          <span className="mt-0.5 block text-[14px] leading-snug text-slate-900">{info.model}</span>
          {withPath && pathOf(m) && <span className="mt-0.5 block text-[11px] text-slate-400">{pathOf(m)}</span>}
        </span>
        <span className="flex items-center gap-2.5">
          <span className={`text-sm font-bold ${buy > 0 ? 'text-slate-800' : 'text-amber-600'}`}>{buy > 0 ? money(sell) : 'No price'}</span>
          {qty > 0
            ? <span className="flex h-8 min-w-8 items-center justify-center rounded-full bg-[#16A34A] px-2 text-sm font-bold text-white">{qty}</span>
            : <span className="flex h-8 w-8 items-center justify-center rounded-full border-[1.5px] border-[#16A34A] text-lg font-bold text-[#16A34A]">+</span>}
        </span>
      </button>
    )
  }

  return (
    <div className="fixed inset-0 z-[60] flex flex-col bg-[#F2F3F5] md:inset-y-6 md:left-1/2 md:w-[460px] md:-translate-x-1/2 md:overflow-hidden md:rounded-[28px] md:shadow-2xl">
      <div className="flex items-center justify-between gap-2 px-4 pb-2 pt-[calc(0.75rem+env(safe-area-inset-top))]">
        {cat && !searching
          ? <button type="button" onClick={back} aria-label="Back" className="flex h-11 w-16 items-center text-base font-semibold text-[#15803D]">‹ Back</button>
          : <span className="w-16" />}
        <h2 className="min-w-0 truncate text-lg font-extrabold">{searching ? 'Search' : title}</h2>
        <button type="button" onClick={onClose} className="h-11 w-16 rounded-full bg-[#16A34A] text-base font-bold text-white">Done</button>
      </div>
      <div className="px-4">
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search brand, product code or model"
          className="h-12 w-full rounded-xl border border-slate-300 bg-white px-3.5 text-base outline-none focus:border-[#16A34A]" />
      </div>
      {!searching && subs.length > 0 && (
        <div className="flex gap-1.5 overflow-x-auto px-4 pb-1 pt-2.5">
          {[null, ...subs].map((f) => (
            <button key={f?.id ?? 'all'} type="button" onClick={() => setSub(f?.id ?? null)}
              className={`h-9 shrink-0 rounded-full border-[1.5px] px-3 text-sm font-semibold ${sub === (f?.id ?? null) ? 'border-[#16A34A] bg-green-50 text-green-800' : 'border-slate-200 bg-white text-slate-700'}`}>
              {f?.name ?? 'All'}
            </button>
          ))}
        </div>
      )}
      <div className="flex-1 overflow-y-auto px-4 pb-6 pt-2.5">
        {!searching && !cat ? (
          <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white">
            {cats.map((c) => (
              <button key={c.id} type="button" onClick={() => { setCat(c.id); setSub(null) }}
                className="flex min-h-[58px] w-full items-center gap-3 border-b border-slate-100 px-4 py-3 text-left last:border-b-0 active:bg-slate-50">
                <span className="min-w-0 flex-1">
                  <span className="block text-[16px] font-bold text-slate-900">{c.name}</span>
                  <span className="block truncate text-xs text-slate-500">
                    {c.id === 'none' ? `${c.n} item${c.n === 1 ? '' : 's'}` : folders.filter((f) => f.parent_id === c.id && materials.some((m) => m.folder_id === f.id)).map((f) => f.name).join(' · ') || `${c.n} items`}
                  </span>
                </span>
                <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs font-bold text-slate-600">{c.n}</span>
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#9CA3AF" strokeWidth="2.2" strokeLinecap="round" aria-hidden><path d="M9 6l6 6-6 6" /></svg>
              </button>
            ))}
            {cats.length === 0 && <p className="px-4 py-4 text-sm text-slate-500">Your price list is empty.</p>}
          </div>
        ) : (
          <div className="space-y-3">
            {groups.map((g) => (
              <div key={g.key}>
                {g.title && <p className="px-1 pb-1.5 text-[13px] font-bold uppercase tracking-wide text-slate-500">{g.title}</p>}
                <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white">
                  {g.items.map((m) => row(m, searching))}
                  {g.items.length === 0 && <p className="px-3.5 py-4 text-sm text-slate-500">Nothing matches.</p>}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
      {total > 0 && (
        <div className="border-t border-slate-200 bg-white px-4 pb-[calc(0.75rem+env(safe-area-inset-bottom))] pt-3">
          <button type="button" onClick={onClose} className="h-14 w-full rounded-2xl bg-[#16A34A] text-lg font-bold text-white">
            Add {total} item{total === 1 ? '' : 's'} to the quote
          </button>
        </div>
      )}
    </div>
  )
}
