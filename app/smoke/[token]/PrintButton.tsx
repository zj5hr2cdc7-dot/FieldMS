'use client'

export default function PrintButton() {
  return (
    <button type="button" onClick={() => window.print()} className="h-12 rounded-2xl bg-slate-900 px-5 text-[15px] font-bold text-white">
      Save as PDF or print
    </button>
  )
}
