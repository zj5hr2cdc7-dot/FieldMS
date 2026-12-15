'use client'

// "Photos of your work": up to 6, chosen by the owner, shown on every quote
// so a one-person business looks established. Stored with the branding.

import { useCallback, useEffect, useRef, useState } from 'react'
import { createClient } from '@/utils/supabase/client'

const BUCKET = 'branding'
const MAX = 6

export default function ShowcasePhotos({ tenantId }: { tenantId: string }) {
  const [items, setItems] = useState<{ path: string; url: string }[]>([])
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const input = useRef<HTMLInputElement>(null)
  const folder = `${tenantId}/showcase`

  const load = useCallback(async () => {
    const db = createClient()
    const { data } = await db.storage.from(BUCKET).list(folder, { limit: MAX, sortBy: { column: 'created_at', order: 'desc' } })
    const paths = (data ?? []).filter((f) => f.name && !f.name.startsWith('.')).map((f) => `${folder}/${f.name}`)
    if (!paths.length) { setItems([]); return }
    const { data: signed } = await db.storage.from(BUCKET).createSignedUrls(paths, 3600)
    setItems((signed ?? []).filter((s) => s.path && s.signedUrl).map((s) => ({ path: s.path as string, url: s.signedUrl })))
  }, [folder])
  useEffect(() => { queueMicrotask(() => { load() }) }, [load])

  const add = async (files: FileList | null) => {
    if (!files?.length) return
    setBusy(true); setErr(null)
    try {
      for (const f of Array.from(files).slice(0, MAX - items.length)) {
        if (f.size > 5 * 1024 * 1024) throw new Error('Photos must be under 5MB.')
        const ext = (f.name.split('.').pop() || 'jpg').toLowerCase()
        const { error } = await createClient().storage.from(BUCKET).upload(`${folder}/${Date.now()}_${crypto.randomUUID()}.${ext}`, f, { contentType: f.type || 'image/jpeg' })
        if (error) throw error
      }
      await load()
    } catch (e) { setErr(e instanceof Error && e.message.includes('5MB') ? e.message : 'Couldn’t upload that photo. Try a JPG or PNG.') } finally {
      setBusy(false)
      if (input.current) input.current.value = ''
    }
  }

  return (
    <div className="rounded-xl border border-slate-200 p-3.5">
      <p className="text-base font-semibold text-slate-900">Photos of your work</p>
      <p className="text-xs text-slate-500">Up to {MAX}. They show on every quote you send, with your licence and Google reviews.</p>
      {items.length > 0 && (
        <div className="mt-3 grid grid-cols-3 gap-2">
          {items.map((it) => (
            <div key={it.path} className="relative aspect-square overflow-hidden rounded-xl bg-slate-100">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={it.url} alt="" className="h-full w-full object-cover" />
              <button type="button" aria-label="Remove photo"
                onClick={async () => { await createClient().storage.from(BUCKET).remove([it.path]); load() }}
                className="absolute right-1 top-1 flex h-7 w-7 items-center justify-center rounded-full bg-black/60 text-sm text-white">✕</button>
            </div>
          ))}
        </div>
      )}
      {items.length < MAX && (
        <button type="button" disabled={busy} onClick={() => input.current?.click()}
          className="mt-3 h-12 w-full rounded-xl border-[1.5px] border-dashed border-[#16A34A] text-[15px] font-bold text-[#15803D] disabled:opacity-60">
          {busy ? 'Uploading…' : '+ Add photos'}
        </button>
      )}
      <input ref={input} type="file" accept="image/png,image/jpeg,image/webp" multiple className="hidden" onChange={(e) => add(e.target.files)} />
      {err && <p className="mt-2 text-sm text-red-700">{err}</p>}
    </div>
  )
}
