'use client'

import { useEffect, useRef, useState } from 'react'

// Talk instead of type. Uses the phone's own speech recognition
// (Safari and Chrome) in Australian English and adds what was said to
// the text. Hidden on browsers that can't do it; the keyboard's own
// mic still works there.

type Recognition = {
  lang: string
  continuous: boolean
  interimResults: boolean
  onresult: ((e: { resultIndex: number; results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }> }) => void) | null
  onend: (() => void) | null
  onerror: ((e: { error?: string }) => void) | null
  start: () => void
  stop: () => void
}

function getRecognition(): (new () => Recognition) | null {
  if (typeof window === 'undefined') return null
  const w = window as unknown as { SpeechRecognition?: new () => Recognition; webkitSpeechRecognition?: new () => Recognition }
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null
}

/** Tidy a spoken phrase: capital first letter, full stop at the end. */
function tidy(s: string) {
  const t = s.trim()
  if (!t) return ''
  const capped = t[0].toUpperCase() + t.slice(1)
  return /[.!?]$/.test(capped) ? capped : `${capped}.`
}

export default function MicButton({ value, onChange, label = 'Talk' }: {
  value: string
  onChange: (next: string) => void
  label?: string
}) {
  const [supported, setSupported] = useState(false)
  const [listening, setListening] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const rec = useRef<Recognition | null>(null)
  const base = useRef('')

  useEffect(() => {
    queueMicrotask(() => setSupported(Boolean(getRecognition())))
    return () => rec.current?.stop()
  }, [])

  if (!supported) return null

  const start = () => {
    const R = getRecognition()
    if (!R) return
    setErr(null)
    const r = new R()
    r.lang = 'en-AU'
    r.continuous = true
    r.interimResults = true
    base.current = value.trim()
    let finals = ''
    r.onresult = (e) => {
      let interim = ''
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const res = e.results[i]
        if (res.isFinal) finals += ' ' + tidy(res[0].transcript)
        else interim += res[0].transcript
      }
      onChange([base.current, finals.trim(), interim.trim()].filter(Boolean).join(' '))
    }
    r.onerror = (e) => {
      if (e.error === 'not-allowed' || e.error === 'service-not-allowed') setErr('Allow the microphone for this site to talk.')
      else if (e.error && e.error !== 'aborted' && e.error !== 'no-speech') setErr("Didn't catch that. Try again.")
    }
    r.onend = () => setListening(false)
    rec.current = r
    try { r.start(); setListening(true) } catch { setListening(false) }
  }

  const stop = () => { rec.current?.stop(); setListening(false) }

  return (
    <span className="inline-flex flex-col items-start">
      <button type="button" onClick={listening ? stop : start} aria-pressed={listening}
        className={`inline-flex h-11 items-center gap-2 rounded-full px-4 text-[15px] font-semibold ${listening ? 'bg-red-600 text-white' : 'bg-slate-900 text-white'}`}>
        {listening ? (
          <span className="h-2.5 w-2.5 animate-pulse rounded-full bg-white" aria-hidden />
        ) : (
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
            <rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5 11a7 7 0 0 0 14 0M12 18v3" />
          </svg>
        )}
        {listening ? 'Done' : label}
      </button>
      {err && <span className="mt-1 text-xs text-red-600">{err}</span>}
    </span>
  )
}
