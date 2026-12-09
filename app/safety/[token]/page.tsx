import { notFound } from 'next/navigation'
import { createAdminClient } from '@/utils/supabase/admin'
import PrintButton from '@/app/smoke/[token]/PrintButton'
import { HIGH_RISK_WORK, PPE, SITE_CHECKS, riskOf, type SafetyData } from '@/lib/safety'

// A signed SWMS or JSEA, for the builder, site manager or an inspector.
// Public by link (the token is unguessable). Shows the business, not FieldMS.

export const dynamic = 'force-dynamic'

export default async function SafetyDocument({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params
  if (!/^[a-f0-9]{32}$/.test(token)) notFound()
  const admin = createAdminClient()
  const { data: doc } = await admin.from('safety_docs').select('id, tenant_id, job_id, kind, status, data, doc_number, completed_at, created_at').eq('public_token', token).maybeSingle()
  if (!doc || doc.status !== 'signed') notFound()
  const [{ data: signons }, { data: tenant }, { data: branding }] = await Promise.all([
    admin.from('safety_signons').select('name, role, signature, signed_at').eq('doc_id', doc.id).order('signed_at'),
    admin.from('tenants').select('name, abn, phone').eq('id', doc.tenant_id).single(),
    admin.from('tenant_branding').select('trading_name, electrical_license, license_number').eq('tenant_id', doc.tenant_id).maybeSingle(),
  ])
  const d = (doc.data ?? {}) as SafetyData
  const swms = doc.kind === 'swms'
  const business = branding?.trading_name || tenant?.name || ''
  const licence = branding?.electrical_license || branding?.license_number
  const when = (s: string | null) => (s ? new Date(s).toLocaleString('en-AU', { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'Australia/Brisbane' }) : '')
  const h2 = 'mt-6 border-b border-slate-200 pb-1 text-sm font-bold uppercase tracking-wide text-slate-500'

  return (
    <main className="min-h-screen bg-[#F4F6F4] px-4 py-8 text-slate-900 print:bg-white print:p-0">
      <div className="mx-auto max-w-3xl rounded-[22px] bg-white p-6 shadow-[0_8px_24px_rgba(16,24,20,0.06)] sm:p-8 print:shadow-none">
        <div className="flex items-start justify-between gap-4 border-b border-slate-200 pb-4">
          <div>
            <p className="text-xl font-extrabold">{business}</p>
            <p className="text-sm text-slate-500">{[tenant?.abn ? `ABN ${tenant.abn}` : '', licence ? `Licence ${licence}` : '', tenant?.phone ?? ''].filter(Boolean).join(' · ')}</p>
          </div>
          <div className="text-right">
            <p className="text-sm font-bold">{swms ? 'Safe Work Method Statement' : 'JSEA pre-start'}</p>
            <p className="text-sm text-slate-500">{doc.doc_number}</p>
          </div>
        </div>

        <div className="mt-4 grid gap-1 text-[15px] sm:grid-cols-2">
          <p><b>Task:</b> {d.task}</p>
          <p><b>Site:</b> {d.site}</p>
          {d.principal && <p><b>Principal contractor:</b> {d.principal}</p>}
          <p><b>Signed off:</b> {when(doc.completed_at)}</p>
        </div>

        {swms && (
          <>
            <p className={h2}>High-risk construction work</p>
            <ul className="mt-2 grid gap-1 text-[14px] sm:grid-cols-2">
              {HIGH_RISK_WORK.map((w) => <li key={w}>{(d.highRisk ?? []).includes(w) ? '☑' : '☐'} {w}</li>)}
            </ul>
          </>
        )}

        {!swms && (
          <>
            <p className={h2}>Site checks</p>
            <table className="mt-2 w-full text-[14px]"><tbody>
              {SITE_CHECKS.map((c) => (
                <tr key={c.key} className="border-b border-slate-100"><td className="py-1.5 pr-3">{c.q}</td><td className="w-14 py-1.5 text-right font-bold">{({ yes: 'Yes', no: 'No', na: 'N/A' } as Record<string, string>)[d.checks?.[c.key] ?? ''] ?? '-'}</td></tr>
              ))}
            </tbody></table>
            <p className={h2}>Isolation</p>
            <p className="mt-2 text-[14px]">
              {(['isolated', 'locked', 'tagged', 'tested'] as const).map((k) => `${d.isolation?.[k] ? '☑' : '☐'} ${{ isolated: 'Isolated', locked: 'Locked', tagged: 'Tagged', tested: 'Tested dead' }[k]}`).join('   ')}
            </p>
          </>
        )}

        {(d.steps ?? []).length > 0 && (
          <>
            <p className={h2}>{swms ? 'Job steps, hazards and controls' : 'Hazards'}</p>
            <table className="mt-2 w-full border-collapse text-[13px]">
              <thead><tr className="text-left text-slate-500"><th className="py-1.5 pr-2">Step</th><th className="py-1.5 pr-2">Hazard</th><th className="py-1.5 pr-2">Risk</th><th className="py-1.5 pr-2">Controls</th><th className="py-1.5">After</th></tr></thead>
              <tbody>
                {(d.steps ?? []).flatMap((s, i) => s.hazards.map((h, k) => (
                  <tr key={`${i}-${k}`} className="border-t border-slate-200 align-top">
                    <td className="py-1.5 pr-2 font-semibold">{k === 0 ? `${i + 1}. ${s.name}` : ''}</td>
                    <td className="py-1.5 pr-2">{h.hazard}</td>
                    <td className="py-1.5 pr-2"><span className={`rounded border px-1 text-[11px] font-bold ${riskOf(h.before).cls}`}>{riskOf(h.before).label}</span></td>
                    <td className="py-1.5 pr-2">{h.controls}</td>
                    <td className="py-1.5"><span className={`rounded border px-1 text-[11px] font-bold ${riskOf(h.after).cls}`}>{riskOf(h.after).label}</span></td>
                  </tr>
                )))}
              </tbody>
            </table>
          </>
        )}

        <p className={h2}>PPE</p>
        <p className="mt-2 text-[14px]">{PPE.filter((p) => (d.ppe ?? []).includes(p)).join(' · ') || 'None listed'}</p>

        {swms && d.emergency && (
          <>
            <p className={h2}>Emergency</p>
            <div className="mt-2 grid gap-1 text-[14px] sm:grid-cols-2">
              <p><b>First aider:</b> {d.emergency.firstAider || '-'}</p>
              <p><b>Nearest hospital:</b> {d.emergency.hospital || '-'}</p>
              <p><b>Assembly point:</b> {d.emergency.assembly || '-'}</p>
              <p><b>Extinguisher / first aid:</b> {d.emergency.extinguisher || '-'}</p>
              <p><b>Emergency services:</b> 000</p>
            </div>
          </>
        )}

        {d.notes && (<><p className={h2}>Notes</p><p className="mt-2 whitespace-pre-wrap text-[14px]">{d.notes}</p></>)}

        <p className={h2}>Sign on</p>
        <p className="mt-1 text-xs text-slate-500">Each person below has read and understood this document and will follow it.</p>
        <div className="mt-2 grid gap-2 sm:grid-cols-2">
          {(signons ?? []).map((s, i) => (
            <div key={i} className="flex items-center gap-3 rounded-lg border border-slate-200 p-2">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={s.signature} alt={`Signature of ${s.name}`} className="h-12 w-28 object-contain" />
              <div className="text-[13px]"><p className="font-semibold">{s.name}{s.role === 'supervisor' ? ' (supervisor)' : ''}</p><p className="text-slate-500">{when(s.signed_at)}</p></div>
            </div>
          ))}
        </div>

        <div className="mt-8 print:hidden"><PrintButton /></div>
      </div>
    </main>
  )
}
