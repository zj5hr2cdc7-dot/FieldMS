'use client'

/**
 * "Add FieldMS to your home screen", on phones only, until there is an App
 * Store version. Opens full screen like an app, with its own icon.
 *
 *  - Android/Chrome: uses the browser's own install prompt (one tap).
 *  - iPhone/iPad Safari: Apple has no prompt, so it shows the two taps.
 *  - Hidden when already installed, on desktop, and for 30 days after
 *    "Not now".
 */

import { useEffect, useState } from 'react'

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>
}

const KEY = 'fieldms-install-dismissed-at'
const QUIET_DAYS = 30

type Mode = 'android' | 'ios' | null

export default function InstallPrompt() {
  const [mode, setMode] = useState<Mode>(null)
  const [deferred, setDeferred] = useState<BeforeInstallPromptEvent | null>(null)

  useEffect(() => {
    let cancelled = false
    try {
      const standalone =
        window.matchMedia('(display-mode: standalone)').matches ||
        (navigator as Navigator & { standalone?: boolean }).standalone === true
      const dismissedAt = Number(window.localStorage.getItem(KEY) || 0)
      const quiet = dismissedAt && Date.now() - dismissedAt < QUIET_DAYS * 86_400_000
      const phone = window.matchMedia('(max-width: 820px)').matches && 'ontouchstart' in window
      if (standalone || quiet || !phone) return

      const ua = navigator.userAgent
      const ios = /iPhone|iPad|iPod/.test(ua) && /Safari/.test(ua) && !/CriOS|FxiOS|EdgiOS/.test(ua)
      if (ios) {
        Promise.resolve().then(() => {
          if (!cancelled) setMode('ios')
        })
      }
    } catch {
      return
    }

    const onPrompt = (e: Event) => {
      e.preventDefault()
      setDeferred(e as BeforeInstallPromptEvent)
      setMode('android')
    }
    window.addEventListener('beforeinstallprompt', onPrompt)
    return () => {
      cancelled = true
      window.removeEventListener('beforeinstallprompt', onPrompt)
    }
  }, [])

  if (!mode) return null

  const dismiss = () => {
    try {
      window.localStorage.setItem(KEY, String(Date.now()))
    } catch {
      // Private browsing: it just shows again next time.
    }
    setMode(null)
  }

  const install = async () => {
    if (!deferred) return
    await deferred.prompt()
    await deferred.userChoice.catch(() => null)
    setDeferred(null)
    setMode(null)
  }

  return (
    <div className="mb-4 flex items-start gap-3 rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/icon-192.png" alt="" width={40} height={40} className="h-10 w-10 shrink-0 rounded-lg" />
      <div className="min-w-0 flex-1 text-sm">
        <p className="font-semibold text-slate-900">Put FieldMS on your home screen</p>
        {mode === 'android' ? (
          <p className="mt-0.5 text-slate-500">Opens straight to your jobs, full screen, like an app.</p>
        ) : (
          <p className="mt-0.5 text-slate-500">
            Tap{' '}
            <svg className="inline h-4 w-4 -translate-y-px" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-label="Share">
              <path d="M12 3v12" />
              <path d="m7 8 5-5 5 5" />
              <path d="M5 13v6a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-6" />
            </svg>{' '}
            <span className="font-medium text-slate-700">Share</span>, then{' '}
            <span className="font-medium text-slate-700">Add to Home Screen</span>.
          </p>
        )}
        <div className="mt-3 flex gap-2">
          {mode === 'android' && (
            <button type="button" onClick={install} className="btn btn-primary btn-sm">
              Add to home screen
            </button>
          )}
          <button type="button" onClick={dismiss} className="btn btn-ghost btn-sm">
            Not now
          </button>
        </div>
      </div>
    </div>
  )
}
