'use client'

// Equipment packs: ready-made price lists a business adds in one tap,
// already sorted into categories and sub-categories with product codes and
// brand/model names. FieldMS staff publish them from a curated price list.

import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { useAuthContext } from '@/context/AuthContext'
import { isOffice } from '@/lib/roles'

type Pack = {
  id: string; slug: string; name: string; description: string | null; price_cents: number; published: boolean
  item_count: number; has_guide_prices: boolean; categories: { name: string; subs: string[]; n: number }[]
  owned: boolean; installed_at: string | null; items_added: number
}
type Item = { category: string; sub_category: string | null; code: string | null; description: string; simple_name: string | null }
const money = (c: number) => (c / 100).toLocaleString('en-AU', { style: 'currency', currency: 'AUD' })

export default function EquipmentPacksPage() {
  const { currentTenant, userRole } = useAuthContext()
  const office = isOffice(userRole)
  const [packs, setPacks] = useState<Pack[] | null>(null)
  const [isAdmin, setIsAdmin] = useState(false)
  const [open, setOpen] = useState<string | null>(null)
  const [preview, setPreview] = useState<{ items: Item[]; total: number; full: boolean } | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const [pub, setPub] = useState({ name: '', description: '', price: '0', guide: false, published: true })

  const load = useCallback(async () => {
    if (!currentTenant) return
    const r = await fetch(`/api/equipment-packs?tenant=${currentTenant.id}`)
    const out = await r.json().catch(() => null)
    setPacks(out?.packs ?? [])
    setIsAdmin(Boolean(out?.isAdmin))
  }, [currentTenant])
  useEffect(() => { queueMicrotask(() => { load() }) }, [load])
  useEffect(() => {
    const bought = new URLSearchParams(window.location.search).get('bought')
    if (bought) queueMicrotask(() => setMsg({ ok: true, text: 'Thanks! Your pack is being added to your price list. It can take a minute.' }))
  }, [])

  const showPack = async (p: Pack) => {
    if (open === p.slug) { setOpen(null); return }
    setOpen(p.slug); setPreview(null)
    const r = await fetch(`/api/equipment-packs/${p.slug}?tenant=${currentTenant!.id}`)
    setPreview(await r.json().catch(() => null))
  }
  const install = async (p: Pack) => {
    if (!currentTenant) return
    setBusy(p.slug); setMsg(null)
    try {
      const r = await fetch(`/api/equipment-packs/${p.slug}/install`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ tenantId: currentTenant.id }) })
      const out = await r.json().catch(() => null)
      if (out?.checkoutUrl) { window.location.href = out.checkoutUrl; return }
      if (!r.ok) throw new Error(out?.error || 'Could not add the pack.')
      setMsg({ ok: true, text: `Added ${out.added} new item${out.added === 1 ? '' : 's'} to your price list${out.filed ? `, and sorted ${out.filed} you already had` : ''}.` })
      await load()
    } catch (e) { setMsg({ ok: false, text: e instanceof Error ? e.message : 'Could not add the pack.' }) } finally { setBusy(null) }
  }
  const publish = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!currentTenant) return
    setBusy('publish'); setMsg(null)
    try {
      const r = await fetch('/api/equipment-packs/publish', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ tenantId: currentTenant.id, name: pub.name, description: pub.description, priceDollars: Number(pub.price) || 0, includeGuidePrices: pub.guide, published: pub.published }),
      })
      const out = await r.json().catch(() => null)
      if (!r.ok) throw new Error(out?.error || 'Could not publish.')
      setMsg({ ok: true, text: `${pub.published ? 'Published' : 'Saved as a draft'}: ${pub.name}, ${out.items} items.` })
      await load()
    } catch (e2) { setMsg({ ok: false, text: e2 instanceof Error ? e2.message : 'Could not publish.' }) } finally { setBusy(null) }
  }

  const card = 'rounded-[22px] bg-white shadow-[0_1px_2px_rgba(16,24,20,0.06),0_8px_24px_rgba(16,24,20,0.06)]'
  const field = 'mt-1.5 h-12 w-full rounded-xl border border-slate-300 bg-white px-3.5 text-base text-slate-900 outline-none focus:border-[#16A34A]'

  return (
    <div className="mx-auto max-w-2xl px-4 pb-12 pt-5">
      <h1 className="text-[26px] font-extrabold tracking-tight text-slate-900">Equipment packs</h1>
      <p className="mt-1 text-sm text-slate-500">
        Ready-made price lists, sorted into ranges and types with product codes and models. Add one and it lands in your{' '}
        <Link href="/dashboard/materials" className="font-semibold text-[#15803D]">price list</Link>, ready for quotes. Add your own buy prices after.
      </p>
      {msg && <p className={`mt-4 rounded-xl px-3 py-2.5 text-sm ${msg.ok ? 'bg-green-50 text-green-800' : 'bg-red-50 text-red-700'}`}>{msg.text}</p>}

      <div className="mt-5 space-y-3">
        {packs === null && <p className="text-slate-400">Loading…</p>}
        {packs?.length === 0 && <p className={`${card} p-5 text-slate-500`}>No packs yet.</p>}
        {packs?.map((p) => (
          <div key={p.id} className={card}>
            <div className="p-[18px]">
              <div className="flex items-start gap-3">
                <div className="min-w-0 flex-1">
                  <p className="text-lg font-bold text-slate-900">{p.name}{!p.published && <span className="ml-2 rounded-md bg-amber-100 px-1.5 py-0.5 text-xs font-bold text-amber-800">Draft</span>}</p>
                  <p className="text-sm text-slate-500">{p.item_count} items · {p.categories.length} categories{p.has_guide_prices ? ' · guide prices included' : ''}</p>
                </div>
                <span className="rounded-full bg-slate-100 px-2.5 py-1 text-sm font-bold text-slate-800">{p.price_cents ? money(p.price_cents) : 'Free'}</span>
              </div>
              {p.description && <p className="mt-2 text-[15px] text-slate-700">{p.description}</p>}
              <div className="mt-3 flex flex-wrap gap-1.5">
                {p.categories.slice(0, 10).map((c) => (
                  <span key={c.name} className="rounded-full border border-slate-200 px-2.5 py-1 text-xs font-semibold text-slate-600">{c.name} · {c.n}</span>
                ))}
              </div>
              <div className="mt-4 grid grid-cols-2 gap-2">
                <button type="button" onClick={() => showPack(p)} className="h-12 rounded-2xl border border-slate-200 bg-white text-[15px] font-bold">{open === p.slug ? 'Hide' : 'See what’s in it'}</button>
                {office && p.published && (
                  <button type="button" disabled={busy === p.slug} onClick={() => install(p)} className="h-12 rounded-2xl bg-[#16A34A] text-[15px] font-bold text-white disabled:opacity-60">
                    {busy === p.slug ? 'Adding…' : p.installed_at ? 'Add again (new items only)' : p.owned ? 'Add to my price list' : `Buy for ${money(p.price_cents)}`}
                  </button>
                )}
              </div>
              {p.installed_at && <p className="mt-2 text-xs text-slate-500">Added {new Date(p.installed_at).toLocaleDateString('en-AU')}.</p>}
            </div>
            {open === p.slug && (
              <div className="border-t border-slate-100 px-[18px] pb-[18px] pt-3">
                {!preview ? <p className="text-sm text-slate-400">Loading…</p> : (
                  <>
                    {!preview.full && <p className="mb-2 text-xs text-slate-500">A sample from each section. You get all {preview.total} items when you add the pack.</p>}
                    {Object.entries(preview.items.reduce<Record<string, Item[]>>((acc, it) => { const k = it.sub_category ? `${it.category} › ${it.sub_category}` : it.category; (acc[k] ||= []).push(it); return acc }, {})).map(([k, list]) => (
                      <div key={k} className="mb-3">
                        <p className="text-[12px] font-bold uppercase tracking-wide text-slate-500">{k}</p>
                        {list.map((it, i) => (
                          <p key={i} className="truncate text-sm text-slate-800"><span className="font-mono text-xs font-bold text-slate-500">{it.code}</span> {it.description}</p>
                        ))}
                      </div>
                    ))}
                  </>
                )}
              </div>
            )}
          </div>
        ))}
      </div>

      {isAdmin && (
        <form onSubmit={publish} className={`${card} mt-8 space-y-4 p-[18px]`}>
          <div>
            <p className="text-lg font-bold">Publish a pack <span className="ml-1 rounded-md bg-slate-900 px-1.5 py-0.5 text-[11px] font-bold uppercase text-white">FieldMS staff</span></p>
            <p className="mt-1 text-sm text-slate-500">Turns this account&apos;s price list, as sorted into categories, into a pack. Using the same name updates that pack.</p>
          </div>
          <label className="block text-sm font-semibold text-slate-700">Pack name
            <input value={pub.name} onChange={(e) => setPub({ ...pub, name: e.target.value })} placeholder="e.g. Sparky starter pack (Clipsal Iconic)" className={field} required />
          </label>
          <label className="block text-sm font-semibold text-slate-700">What&apos;s in it
            <textarea value={pub.description} onChange={(e) => setPub({ ...pub, description: e.target.value })} rows={2}
              className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-3.5 py-3 text-base outline-none focus:border-[#16A34A]" />
          </label>
          <label className="block text-sm font-semibold text-slate-700">Price, AUD inc GST (0 = free)
            <input value={pub.price} onChange={(e) => setPub({ ...pub, price: e.target.value })} inputMode="decimal" className={field} />
          </label>
          <label className="flex items-start gap-3 text-sm">
            <input type="checkbox" checked={pub.guide} onChange={(e) => setPub({ ...pub, guide: e.target.checked })} className="mt-0.5 h-5 w-5" />
            <span><b>Include my buy prices as guide prices.</b> <span className="text-slate-500">Off by default: these are your trade prices, and your supplier terms may not allow sharing them.</span></span>
          </label>
          <label className="flex items-center gap-3 text-sm">
            <input type="checkbox" checked={pub.published} onChange={(e) => setPub({ ...pub, published: e.target.checked })} className="h-5 w-5" />
            <span><b>Publish now</b> <span className="text-slate-500">(untick to save as a draft only you see)</span></span>
          </label>
          <button type="submit" disabled={busy === 'publish'} className="h-14 w-full rounded-2xl bg-slate-900 text-lg font-bold text-white disabled:opacity-60">
            {busy === 'publish' ? 'Publishing…' : 'Publish pack'}
          </button>
        </form>
      )}
    </div>
  )
}
