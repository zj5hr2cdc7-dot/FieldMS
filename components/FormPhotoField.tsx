'use client'

// A photo question in a form: take or pick photos right here. On a job they
// also go into the job's photos (so they show on the job card). The answer
// stored on the form is the list of photo paths.

import { useEffect, useRef, useState } from 'react'
import { createClient } from '@/utils/supabase/client'

const BUCKET = 'job-photos'

export interface PhotoContext { tenantId: string; jobId: string | null; userId: string }

export default function FormPhotoField({ paths, onChange, readOnly, context, signedUrls }: {
  paths: string[]
  onChange: (next: string[]) => void
  readOnly?: boolean
  context?: PhotoContext
  /** Pre-signed links (public document page, where there is no login). */
  signedUrls?: Record<string, string>
}) {
  const [urls, setUrls] = useState<Record<string, string>>(signedUrls ?? {})
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const camera = useRef<HTMLInputElement>(null)
  const library = useRef<HTMLInputElement>(null)

  useEffect(() => {
    const missing = paths.filter((p) => !urls[p])
    if (!missing.length || signedUrls) return
    let alive = true
    createClient().storage.from(BUCKET).createSignedUrls(missing, 3600).then(({ data }) => {
      if (!alive || !data) return
      setUrls((u) => ({ ...u, ...Object.fromEntries(data.filter((d) => d.signedUrl && d.path).map((d) => [d.path as string, d.signedUrl])) }))
    })
    return () => { alive = false }
  }, [paths, urls, signedUrls])

  const upload = async (files: FileList | null) => {
    if (!files?.length || !context) return
    setBusy(true); setErr(null)
    const db = createClient()
    const added: string[] = []
    try {
      for (const file of Array.from(files)) {
        const ext = (file.name.split('.').pop() || 'jpg').toLowerCase()
        const path = `${context.tenantId}/${context.jobId ?? 'forms'}/${Date.now()}_${crypto.randomUUID()}.${ext}`
        const { error } = await db.storage.from(BUCKET).upload(path, file, { contentType: file.type || 'image/jpeg', upsert: false })
        if (error) throw error
        if (context.jobId) {
          await db.from('job_photos').insert({ tenant_id: context.tenantId, job_id: context.jobId, file_path: path, uploaded_by: context.userId })
        }
        added.push(path)
        setUrls((u) => ({ ...u, [path]: URL.createObjectURL(file) }))
      }
      onChange([...paths, ...added])
    } catch {
      setErr('Photo didn’t upload. Check your signal and try again.')
      if (added.length) onChange([...paths, ...added])
    } finally {
      setBusy(false)
      if (camera.current) camera.current.value = ''
      if (library.current) library.current.value = ''
    }
  }

  return (
    <div>
      {paths.length > 0 && (
        <div className="mb-2 grid grid-cols-3 gap-2">
          {paths.map((p) => (
            <div key={p} className="relative aspect-square overflow-hidden rounded-xl bg-slate-100">
              {urls[p] && (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={urls[p]} alt="" className="h-full w-full object-cover" />
              )}
              {!readOnly && (
                <button type="button" aria-label="Remove photo" onClick={() => onChange(paths.filter((x) => x !== p))}
                  className="absolute right-1 top-1 flex h-7 w-7 items-center justify-center rounded-full bg-black/60 text-sm text-white">✕</button>
              )}
            </div>
          ))}
        </div>
      )}
      {!readOnly && (
        context ? (
          <div className="grid grid-cols-2 gap-2">
            <button type="button" disabled={busy} onClick={() => camera.current?.click()}
              className="flex h-12 items-center justify-center gap-2 rounded-xl bg-[#16A34A] text-[15px] font-bold text-white disabled:opacity-60">
              <CameraIcon /> {busy ? 'Uploading…' : 'Take photo'}
            </button>
            <button type="button" disabled={busy} onClick={() => library.current?.click()}
              className="flex h-12 items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white text-[15px] font-semibold text-slate-800 disabled:opacity-60">
              <GalleryIcon /> From phone
            </button>
            <input ref={camera} type="file" accept="image/*" capture="environment" className="hidden" onChange={(e) => upload(e.target.files)} />
            <input ref={library} type="file" accept="image/*" multiple className="hidden" onChange={(e) => upload(e.target.files)} />
          </div>
        ) : (
          <p className="text-sm text-slate-500">Open this form from the job to add photos.</p>
        )
      )}
      {readOnly && paths.length === 0 && <p className="text-sm text-slate-400">No photo</p>}
      {err && <p className="mt-1 text-sm text-red-700">{err}</p>}
    </div>
  )
}

export function CameraIcon() {
  return <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M4 8h3l2-3h6l2 3h3v11H4z" /><circle cx="12" cy="13" r="3.5" /></svg>
}
export function GalleryIcon() {
  return <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><rect x="3" y="4" width="18" height="16" rx="2" /><circle cx="9" cy="10" r="2" /><path d="M21 16l-5-5-9 9" /></svg>
}
