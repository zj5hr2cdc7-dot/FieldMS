'use client'

import { Suspense, useCallback, useEffect, useMemo, useState } from 'react'
import { useSearchParams } from 'next/navigation'
import { useAuthContext } from '@/context/AuthContext'
import { getMyJobs } from '@/lib/field'
import {
  getPhotosForJob,
  updatePhotoCaption,
  getPhotoSignedUrl,
  getPhotoFolders,
  createPhotoFolder,
  renamePhotoFolder,
  deletePhotoFolder,
  movePhotoToFolder,
  SUGGESTED_PHOTO_FOLDERS,
  type PhotoFolder,
} from '@/lib/photos'
import { uploadPhotoOfflineAware, pendingPhotosForJob } from '@/lib/offline-queue'
import type { Job, JobPhoto } from '@/types/database'

interface PhotoUrl extends JobPhoto { url: string | null }

/** 'all' shows everything, 'none' the photos not in a folder, else a folder id. */
type View = 'all' | 'none' | string

function errText(e: unknown, fallback: string) {
  if (e instanceof Error) return e.message
  if (e && typeof e === 'object' && 'message' in e) return String((e as { message: unknown }).message)
  return fallback
}

function PhotosInner() {
  const params = useSearchParams()
  const { currentTenant, session } = useAuthContext()
  const userId = session?.user?.id
  const [jobs, setJobs] = useState<Job[]>([])
  const [jobId, setJobId] = useState(params.get('job') ?? '')
  const [photos, setPhotos] = useState<PhotoUrl[]>([])
  const [folders, setFolders] = useState<PhotoFolder[]>([])
  const [view, setView] = useState<View>('all')
  const [newFolder, setNewFolder] = useState<string | null>(null)
  const [renaming, setRenaming] = useState<string | null>(null)
  const [uploading, setUploading] = useState(false)
  const [waiting, setWaiting] = useState<{ id: string; url: string; caption: string | null }[]>([])
  const [error, setError] = useState<string | null>(null)

  useEffect(() => { if (userId) getMyJobs(userId).then(setJobs).catch(() => {}) }, [userId])

  const loadPhotos = useCallback(async (id: string) => {
    if (!id) { setPhotos([]); setWaiting([]); setFolders([]); return }
    // Photos still waiting on this device show first, even with no signal.
    setWaiting(await pendingPhotosForJob(id).catch(() => []))
    const [rows, f] = await Promise.all([getPhotosForJob(id), getPhotoFolders(id).catch(() => [] as PhotoFolder[])])
    setFolders(f)
    const withUrls = await Promise.all(rows.map(async (p) => ({ ...p, url: await getPhotoSignedUrl(p.file_path) })))
    setPhotos(withUrls)
  }, [])

  // When queued photos finish uploading, refresh the list.
  useEffect(() => {
    const refresh = () => { loadPhotos(jobId).catch(() => {}) }
    window.addEventListener('online', refresh)
    window.addEventListener('fieldms-synced', refresh)
    return () => { window.removeEventListener('online', refresh); window.removeEventListener('fieldms-synced', refresh) }
  }, [jobId, loadPhotos])

  useEffect(() => { loadPhotos(jobId).catch(() => {}) }, [jobId, loadPhotos])

  const chooseJob = (id: string) => { setJobId(id); setView('all'); setNewFolder(null); setRenaming(null) }

  const activeFolder = folders.find((f) => f.id === view) ?? null
  const shown = useMemo(
    () => (view === 'all' ? photos : view === 'none' ? photos.filter((p) => !p.folder_id) : photos.filter((p) => p.folder_id === view)),
    [photos, view],
  )
  const countIn = (id: string | null) => photos.filter((p) => (id ? p.folder_id === id : !p.folder_id)).length

  const upload = async (files: FileList | null) => {
    if (!files || !currentTenant || !userId || !jobId) return
    setUploading(true)
    setError(null)
    try {
      let anyQueued = false
      for (const file of Array.from(files)) {
        // New photos go into whichever folder is open.
        const { queued } = await uploadPhotoOfflineAware({ tenantId: currentTenant.id, jobId, userId, file, folderId: activeFolder?.id ?? null })
        if (queued) anyQueued = true
      }
      if (anyQueued) setWaiting(await pendingPhotosForJob(jobId).catch(() => []))
      await loadPhotos(jobId).catch(() => {})
    } catch (e) {
      setError(errText(e, 'Could not save the photo'))
    } finally { setUploading(false) }
  }

  const run = async (work: () => Promise<void>) => {
    setError(null)
    try {
      await work()
      await loadPhotos(jobId)
    } catch (e) {
      setError(errText(e, 'Something went wrong. Try again.'))
    }
  }

  const addFolder = (name: string) =>
    run(async () => {
      if (!currentTenant || !userId || !name.trim()) return
      const f = await createPhotoFolder(currentTenant.id, jobId, userId, name)
      setNewFolder(null)
      setView(f.id)
    })

  const suggestions = SUGGESTED_PHOTO_FOLDERS.filter((n) => !folders.some((f) => f.name.toLowerCase() === n.toLowerCase()))

  return (
    <div className="space-y-4">
      <h1 className="text-xl font-bold text-slate-900">Photos</h1>

      <select value={jobId} onChange={(e) => chooseJob(e.target.value)} className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-base outline-none focus:border-brand">
        <option value="">Select a job…</option>
        {jobs.map((j) => <option key={j.id} value={j.id}>{j.title}{j.customer_name ? ` — ${j.customer_name}` : ''}</option>)}
      </select>

      {jobId && (
        <>
          {/* Folders */}
          <div className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-1">
            {[
              { id: 'all', label: `All (${photos.length})` },
              ...folders.map((f) => ({ id: f.id, label: `📁 ${f.name} (${countIn(f.id)})` })),
              ...(folders.length ? [{ id: 'none', label: `Unsorted (${countIn(null)})` }] : []),
            ].map((c) => (
              <button
                key={c.id}
                type="button"
                onClick={() => { setView(c.id); setRenaming(null) }}
                className={`shrink-0 rounded-full px-4 py-2 text-sm font-semibold ${view === c.id ? 'bg-brand text-white' : 'border border-slate-300 bg-white text-slate-700'}`}
              >
                {c.label}
              </button>
            ))}
            <button
              type="button"
              onClick={() => setNewFolder('')}
              className="shrink-0 rounded-full border border-dashed border-slate-400 px-4 py-2 text-sm font-semibold text-slate-600"
            >
              + Folder
            </button>
          </div>

          {newFolder !== null && (
            <div className="space-y-2 rounded-xl border border-slate-200 bg-white p-3 shadow-sm">
              <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); addFolder(newFolder) }}>
                <input
                  autoFocus
                  value={newFolder}
                  onChange={(e) => setNewFolder(e.target.value)}
                  placeholder="Folder name, e.g. Kitchen"
                  maxLength={60}
                  className="min-w-0 flex-1 rounded-lg border border-slate-300 px-3 py-2.5 text-base"
                />
                <button type="submit" className="rounded-lg bg-brand px-4 text-sm font-semibold text-white">Add</button>
                <button type="button" onClick={() => setNewFolder(null)} className="px-2 text-sm text-slate-500">Cancel</button>
              </form>
              {suggestions.length > 0 && (
                <div className="flex flex-wrap gap-2">
                  {suggestions.map((n) => (
                    <button key={n} type="button" onClick={() => addFolder(n)} className="rounded-full bg-slate-100 px-3 py-1.5 text-xs font-semibold text-slate-700">
                      + {n}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          {activeFolder && (
            <div className="flex items-center gap-3 text-xs">
              {renaming !== null ? (
                <form className="flex flex-1 gap-2" onSubmit={(e) => { e.preventDefault(); run(async () => { await renamePhotoFolder(activeFolder.id, renaming); setRenaming(null) }) }}>
                  <input autoFocus value={renaming} onChange={(e) => setRenaming(e.target.value)} maxLength={60} className="min-w-0 flex-1 rounded-lg border border-slate-300 px-3 py-2 text-base" aria-label="Folder name" />
                  <button type="submit" className="rounded-lg bg-brand px-3 text-sm font-semibold text-white">Save</button>
                  <button type="button" onClick={() => setRenaming(null)} className="px-2 text-sm text-slate-500">Cancel</button>
                </form>
              ) : (
                <>
                  <span className="text-slate-500">New photos go into <span className="font-semibold text-slate-700">{activeFolder.name}</span>.</span>
                  <button type="button" onClick={() => setRenaming(activeFolder.name)} className="font-semibold text-brand-dark">Rename</button>
                  <button
                    type="button"
                    onClick={() => {
                      if (window.confirm(`Delete the folder “${activeFolder.name}”? Its photos are kept, just not in a folder.`))
                        run(async () => { await deletePhotoFolder(activeFolder.id); setView('all') })
                    }}
                    className="font-semibold text-slate-400"
                  >
                    Delete
                  </button>
                </>
              )}
            </div>
          )}

          <label className="flex items-center justify-center gap-2 rounded-xl bg-brand py-4 text-base font-bold text-white active:bg-brand-dark">
            {uploading ? 'Uploading…' : activeFolder ? `📷 Add photos to ${activeFolder.name}` : '📷 Take / add photos'}
            <input type="file" accept="image/*" capture="environment" multiple className="hidden" disabled={uploading} onChange={(e) => upload(e.target.files)} />
          </label>

          {error && <p className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</p>}

          {waiting.length > 0 && (
            <div>
              <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-amber-700">Saved on this phone, uploads when you have signal</p>
              <div className="grid grid-cols-2 gap-3">
                {waiting.map((p) => (
                  <div key={p.id} className="relative rounded-xl border border-amber-200 bg-amber-50 p-2">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={p.url} alt="Photo waiting to upload" className="h-32 w-full rounded-lg object-cover opacity-80" />
                    <span className="absolute left-3 top-3 rounded-full bg-amber-600 px-2 py-0.5 text-[10px] font-bold text-white">WAITING</span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {shown.length === 0 && waiting.length === 0 ? (
            <p className="py-8 text-center text-sm text-slate-400">
              {view === 'all' ? 'No photos yet for this job.' : activeFolder ? `No photos in ${activeFolder.name} yet.` : 'Every photo is in a folder.'}
            </p>
          ) : (
            <div className="grid grid-cols-2 gap-3">
              {shown.map((p) => (
                <div key={p.id} className="rounded-xl border border-slate-200 bg-white shadow-sm p-2">
                  {p.url ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={p.url} alt={p.caption ?? 'Job photo'} className="h-32 w-full rounded-lg object-cover" />
                  ) : <div className="h-32 w-full rounded-lg bg-slate-100" />}
                  <input
                    defaultValue={p.caption ?? ''}
                    placeholder="Caption"
                    onBlur={(e) => updatePhotoCaption(p.id, e.target.value).catch(() => {})}
                    className="mt-1.5 w-full rounded-lg border border-slate-200 px-2 py-1.5 text-xs outline-none focus:border-brand"
                  />
                  {folders.length > 0 && (
                    <select
                      value={p.folder_id ?? ''}
                      onChange={(e) => run(() => movePhotoToFolder(p.id, e.target.value || null))}
                      className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs"
                      aria-label="Folder"
                    >
                      <option value="">No folder</option>
                      {folders.map((f) => <option key={f.id} value={f.id}>📁 {f.name}</option>)}
                    </select>
                  )}
                </div>
              ))}
            </div>
          )}
        </>
      )}
    </div>
  )
}

export default function FieldPhotos() {
  return <Suspense fallback={<p className="py-10 text-center text-slate-400">Loading…</p>}><PhotosInner /></Suspense>
}
