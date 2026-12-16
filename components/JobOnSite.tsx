'use client'

// Everything filled out on the job page itself: photos and files, and the
// parts used. No separate screens.

import { forwardRef, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react'
import { createClient } from '@/utils/supabase/client'
import { getPhotosForJob, uploadJobPhoto, deleteJobPhoto } from '@/lib/photos'
import { addUsed, displayName, listMaterials, matches, removeUsed, setUsedQuantity, type MaterialUsed, type TenantMaterial } from '@/lib/materials'
import type { JobPhoto } from '@/types/database'
import { CameraIcon, GalleryIcon } from '@/components/FormPhotoField'

const FILES = 'form-attachments'
type Attachment = { id: string; file_path: string; file_name: string; mime_type: string | null; uploaded_by: string | null }

export const card = 'scroll-mt-4 rounded-[20px] bg-white p-4 shadow-[0_1px_2px_rgba(16,24,20,0.06),0_8px_24px_rgba(16,24,20,0.06)]'

export function SectionHead({ title, done, right }: { title: string; done: boolean; right?: React.ReactNode }) {
  return (
    <div className="mb-3 flex items-center gap-2.5">
      <span className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full ${done ? 'bg-[#16A34A] text-white' : 'border-2 border-slate-300'}`}>
        {done && <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M5 12l5 5L20 7" /></svg>}
      </span>
      <p className="min-w-0 flex-1 text-[17px] font-bold">{title}</p>
      {right}
    </div>
  )
}

export interface PhotosHandle { takePhoto: () => void; attachFile: () => void }

/** Photos and files, right on the job. */
export const PhotosAndFiles = forwardRef<PhotosHandle, { tenantId: string; jobId: string; userId: string; office: boolean; onCount: (n: number) => void }>(
  function PhotosAndFiles({ tenantId, jobId, userId, office, onCount }, ref) {
    const [photos, setPhotos] = useState<JobPhoto[]>([])
    const [files, setFiles] = useState<Attachment[]>([])
    const [urls, setUrls] = useState<Record<string, string>>({})
    const [busy, setBusy] = useState<string | null>(null)
    const [err, setErr] = useState<string | null>(null)
    const [viewing, setViewing] = useState<JobPhoto | null>(null)
    const camera = useRef<HTMLInputElement>(null)
    const library = useRef<HTMLInputElement>(null)
    const fileInput = useRef<HTMLInputElement>(null)
    useImperativeHandle(ref, () => ({ takePhoto: () => camera.current?.click(), attachFile: () => fileInput.current?.click() }))

    useEffect(() => {
      let alive = true
      ;(async () => {
        const [p, f] = await Promise.all([
          getPhotosForJob(jobId).catch(() => [] as JobPhoto[]),
          createClient().from('job_attachments').select('id, file_path, file_name, mime_type, uploaded_by').eq('job_id', jobId).order('created_at').then((r) => (r.data ?? []) as Attachment[], () => [] as Attachment[]),
        ])
        if (!alive) return
        setPhotos(p); setFiles(f)
        if (p.length) {
          const { data } = await createClient().storage.from('job-photos').createSignedUrls(p.map((x) => x.file_path), 3600)
          if (alive && data) setUrls((u) => ({ ...u, ...Object.fromEntries(data.filter((d) => d.path && d.signedUrl).map((d) => [d.path as string, d.signedUrl])) }))
        }
      })()
      return () => { alive = false }
    }, [jobId])
    useEffect(() => { onCount(photos.length) }, [photos.length, onCount])

    const addPhotos = async (list: FileList | null) => {
      if (!list?.length) return
      setBusy('photo'); setErr(null)
      try {
        for (const file of Array.from(list)) {
          const p = await uploadJobPhoto(tenantId, jobId, userId, file)
          setUrls((u) => ({ ...u, [p.file_path]: URL.createObjectURL(file) }))
          setPhotos((ps) => [...ps, p])
        }
      } catch { setErr('A photo didn’t upload. Check your signal and try again.') } finally {
        setBusy(null)
        if (camera.current) camera.current.value = ''
        if (library.current) library.current.value = ''
      }
    }
    const addFiles = async (list: FileList | null) => {
      if (!list?.length) return
      setBusy('file'); setErr(null)
      const db = createClient()
      try {
        for (const file of Array.from(list)) {
          if (file.size > 20 * 1024 * 1024) throw new Error(`${file.name} is over 20MB.`)
          const safe = file.name.replace(/[^\w.\-]+/g, '_').slice(-80)
          const path = `${tenantId}/${jobId}/${Date.now()}_${safe}`
          const { error } = await db.storage.from(FILES).upload(path, file, { contentType: file.type || 'application/octet-stream' })
          if (error) throw error
          const { data, error: e2 } = await db.from('job_attachments').insert({ tenant_id: tenantId, job_id: jobId, file_path: path, file_name: file.name, mime_type: file.type || null, size_bytes: file.size, uploaded_by: userId })
            .select('id, file_path, file_name, mime_type, uploaded_by').single()
          if (e2) throw e2
          setFiles((fs) => [...fs, data as Attachment])
        }
      } catch (e) { setErr(e instanceof Error && e.message.includes('20MB') ? e.message : 'A file didn’t upload. Try again.') } finally {
        setBusy(null)
        if (fileInput.current) fileInput.current.value = ''
      }
    }
    const openFile = async (f: Attachment) => {
      const { data } = await createClient().storage.from(FILES).createSignedUrl(f.file_path, 600)
      if (data?.signedUrl) window.open(data.signedUrl, '_blank', 'noopener')
    }

    return (
      <section id="photos" className={card}>
        <SectionHead title="Photos and files" done={photos.length > 0}
          right={<span className="text-sm text-slate-400">{photos.length ? `${photos.length} photo${photos.length === 1 ? '' : 's'}` : ''}</span>} />
        {photos.length > 0 && (
          <div className="mb-3 grid grid-cols-3 gap-2">
            {photos.map((p) => (
              <button key={p.id} type="button" onClick={() => setViewing(p)} className="aspect-square overflow-hidden rounded-xl bg-slate-100">
                {urls[p.file_path] && (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={urls[p.file_path]} alt={p.caption || 'Job photo'} className="h-full w-full object-cover" />
                )}
              </button>
            ))}
          </div>
        )}
        <div className="grid grid-cols-3 gap-2">
          <IconButton onClick={() => camera.current?.click()} primary label={busy === 'photo' ? 'Uploading…' : 'Take photo'}><CameraIcon /></IconButton>
          <IconButton onClick={() => library.current?.click()} label="From phone"><GalleryIcon /></IconButton>
          <IconButton onClick={() => fileInput.current?.click()} label={busy === 'file' ? 'Uploading…' : 'Attach file'}><ClipIcon /></IconButton>
        </div>
        <input ref={camera} type="file" accept="image/*" capture="environment" className="hidden" onChange={(e) => addPhotos(e.target.files)} />
        <input ref={library} type="file" accept="image/*" multiple className="hidden" onChange={(e) => addPhotos(e.target.files)} />
        <input ref={fileInput} type="file" multiple className="hidden" onChange={(e) => addFiles(e.target.files)} />
        {files.length > 0 && (
          <div className="mt-3 divide-y divide-slate-100 rounded-xl border border-slate-200">
            {files.map((f) => (
              <div key={f.id} className="flex items-center gap-3 px-3 py-2.5">
                <ClipIcon />
                <button type="button" onClick={() => openFile(f)} className="min-w-0 flex-1 truncate text-left text-[15px] font-semibold text-[#15803D]">{f.file_name}</button>
                {(office || f.uploaded_by === userId) && (
                  <button type="button" aria-label={`Remove ${f.file_name}`} className="text-sm text-slate-400"
                    onClick={async () => { await createClient().from('job_attachments').delete().eq('id', f.id); setFiles((fs) => fs.filter((x) => x.id !== f.id)) }}>✕</button>
                )}
              </div>
            ))}
          </div>
        )}
        {err && <p className="mt-2 text-sm text-red-700">{err}</p>}

        {viewing && (
          <div className="fixed inset-0 z-[60] flex flex-col bg-black" onClick={() => setViewing(null)}>
            <div className="flex items-center justify-between p-4 pt-[calc(1rem+env(safe-area-inset-top))]">
              <button type="button" className="h-11 text-base font-semibold text-white">Close</button>
              {(office || viewing.uploaded_by === userId) && (
                <button type="button" className="h-11 text-base font-semibold text-red-400" onClick={async (e) => {
                  e.stopPropagation()
                  await deleteJobPhoto(viewing).catch(() => {})
                  setPhotos((ps) => ps.filter((x) => x.id !== viewing.id)); setViewing(null)
                }}>Delete</button>
              )}
            </div>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={urls[viewing.file_path]} alt={viewing.caption || 'Job photo'} className="min-h-0 flex-1 object-contain" />
          </div>
        )}
      </section>
    )
  })

/** Parts used, right on the job: what's on it, the planned gear, and search to add more. */
export function PartsUsed({ tenantId, jobId, userId, used, setUsed, leftover, onAddPlanned, busy }: {
  tenantId: string; jobId: string; userId: string
  used: MaterialUsed[]; setUsed: (u: MaterialUsed[]) => void
  leftover: { label: string; qty: number }[]; onAddPlanned: () => void; busy: boolean
}) {
  const [q, setQ] = useState('')
  const [catalogue, setCatalogue] = useState<TenantMaterial[] | null>(null)
  const [saving, setSaving] = useState<string | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const load = () => { if (!catalogue) listMaterials(tenantId).then(setCatalogue).catch(() => setCatalogue([])) }
  const results = useMemo(() => (q.trim() && catalogue ? catalogue.filter((m) => matches(m, q)).slice(0, 8) : []), [q, catalogue])
  const refresh = async () => { const { listUsed } = await import('@/lib/materials'); setUsed(await listUsed(jobId)) }

  const setQty = async (u: MaterialUsed, next: number) => {
    setSaving(u.id); setErr(null)
    try {
      if (next <= 0) { setUsed(used.filter((x) => x.id !== u.id)); await removeUsed(u.id) }
      else { setUsed(used.map((x) => (x.id === u.id ? { ...x, quantity: next } : x))); await setUsedQuantity(u.id, next) }
    } catch { setErr('Couldn’t save. Try again.'); await refresh() } finally { setSaving(null) }
  }
  const add = async (m: TenantMaterial) => {
    const mine = used.find((u) => u.material_id === m.id && u.added_by === userId)
    setQ('')
    if (mine) { await setQty(mine, Number(mine.quantity) + 1); return }
    setSaving(m.id); setErr(null)
    try { await addUsed(tenantId, jobId, userId, m, 1); await refresh() } catch { setErr('Couldn’t add that. Try again.') } finally { setSaving(null) }
  }

  return (
    <section id="parts" className={card}>
      <SectionHead title="Parts used" done={used.length > 0}
        right={used.length ? <span className="text-sm text-slate-400">{used.reduce((t, u) => t + Number(u.quantity), 0)} items</span> : null} />
      {leftover.length > 0 && (
        <div className="mb-3 rounded-xl bg-sky-50 p-3 ring-1 ring-sky-200">
          <p className="text-sm font-semibold text-sky-900">Planned for this job</p>
          <p className="mt-0.5 text-sm text-sky-900">{leftover.map((l) => `${l.qty} × ${l.label}`).join(', ')}</p>
          <button type="button" disabled={busy} onClick={onAddPlanned} className="mt-2 h-11 w-full rounded-xl bg-sky-700 text-sm font-bold text-white disabled:opacity-60">Used it all, add it</button>
        </div>
      )}
      {used.length > 0 && (
        <div className="mb-3 divide-y divide-slate-100 rounded-xl border border-slate-200">
          {used.map((u) => {
            const mine = u.added_by === userId
            return (
              <div key={u.id} className="flex items-center gap-2 px-3 py-2">
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[15px] font-semibold">{u.label}</span>
                  {u.code && <span className="block truncate text-xs text-slate-400">{u.code}</span>}
                </span>
                {mine ? (
                  <span className={`flex items-center gap-1 ${saving === u.id ? 'opacity-60' : ''}`}>
                    <button type="button" aria-label={`One less ${u.label}`} onClick={() => setQty(u, Number(u.quantity) - 1)} className="h-11 w-11 rounded-lg border border-slate-200 text-xl font-bold">−</button>
                    <span className="w-9 text-center text-lg font-extrabold tabular-nums">{Number(u.quantity)}</span>
                    <button type="button" aria-label={`One more ${u.label}`} onClick={() => setQty(u, Number(u.quantity) + 1)} className="h-11 w-11 rounded-lg border border-slate-200 text-xl font-bold">+</button>
                  </span>
                ) : <span className="text-[15px] font-bold tabular-nums text-slate-600">× {Number(u.quantity)}</span>}
              </div>
            )
          })}
        </div>
      )}
      <input value={q} onFocus={load} onChange={(e) => { load(); setQ(e.target.value) }} placeholder="Add a part: search e.g. power point, 2025"
        className="h-12 w-full rounded-xl border border-slate-300 bg-white px-3.5 text-base outline-none focus:border-[#16A34A]" />
      {results.length > 0 && (
        <div className="mt-2 divide-y divide-slate-100 rounded-xl border border-slate-200">
          {results.map((m) => (
            <div key={m.id} className="flex items-center gap-3 px-3 py-2">
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[15px] font-semibold">{displayName(m)}</span>
                {m.code && <span className="block truncate text-xs text-slate-400">{m.code}</span>}
              </span>
              <button type="button" disabled={saving === m.id} onClick={() => add(m)} className="h-11 rounded-xl bg-[#16A34A] px-4 text-sm font-bold text-white disabled:opacity-60">Add</button>
            </div>
          ))}
        </div>
      )}
      {q.trim() && catalogue && results.length === 0 && <p className="mt-2 text-sm text-slate-500">Nothing in your list matches.</p>}
      {err && <p className="mt-2 text-sm text-red-700">{err}</p>}
    </section>
  )
}

function IconButton({ children, label, onClick, primary }: { children: React.ReactNode; label: string; onClick: () => void; primary?: boolean }) {
  return (
    <button type="button" onClick={onClick}
      className={`flex h-[72px] flex-col items-center justify-center gap-1 rounded-2xl text-[13px] font-bold ${primary ? 'bg-[#16A34A] text-white' : 'border border-slate-200 bg-white text-slate-800'}`}>
      {children}{label}
    </button>
  )
}

export function ClipIcon() {
  return <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" className="shrink-0" aria-hidden><path d="M21 11.5l-8.5 8.5a5 5 0 0 1-7-7L14 4.5a3.3 3.3 0 0 1 4.7 4.7L10.2 17.7a1.7 1.7 0 0 1-2.4-2.4L15.5 7.6" /></svg>
}
