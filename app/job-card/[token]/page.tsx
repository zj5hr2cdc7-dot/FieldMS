import { notFound } from 'next/navigation'
import { createAdminClient } from '@/utils/supabase/admin'
import PrintButton from '@/app/smoke/[token]/PrintButton'

// The customer's job card: what was done, the parts used and their
// sign-off. No prices. Public by link (the token is unguessable).

export const dynamic = 'force-dynamic'

export default async function JobCard({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params
  if (!/^[a-f0-9]{32}$/.test(token)) notFound()
  const admin = createAdminClient()
  const { data: job } = await admin.from('jobs')
    .select('id, tenant_id, title, status, customer_name, customer_address, work_completed, customer_signoff_name, customer_signature, customer_signed_at, labour_hours, updated_at')
    .eq('card_token', token).maybeSingle()
  if (!job || job.status !== 'completed') notFound()
  const [{ data: used }, { data: tenant }, { data: branding }] = await Promise.all([
    admin.from('job_materials_used').select('label, code, quantity').eq('job_id', job.id).order('created_at'),
    admin.from('tenants').select('name, abn, phone').eq('id', job.tenant_id).single(),
    admin.from('tenant_branding').select('trading_name, electrical_license, license_number').eq('tenant_id', job.tenant_id).maybeSingle(),
  ])
  const business = branding?.trading_name || tenant?.name || ''
  const licence = branding?.electrical_license || branding?.license_number
  const date = new Date(job.customer_signed_at ?? job.updated_at).toLocaleDateString('en-AU', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Australia/Brisbane' })
  const h = 'mt-6 border-b border-slate-200 pb-1 text-sm font-bold uppercase tracking-wide text-slate-500'

  return (
    <main className="min-h-screen bg-[#F4F6F4] px-4 py-8 text-slate-900 print:bg-white print:p-0">
      <div className="mx-auto max-w-2xl rounded-[22px] bg-white p-6 shadow-[0_8px_24px_rgba(16,24,20,0.06)] sm:p-8 print:shadow-none">
        <div className="flex items-start justify-between gap-4 border-b border-slate-200 pb-4">
          <div>
            <p className="text-xl font-extrabold">{business}</p>
            <p className="text-sm text-slate-500">{[tenant?.abn ? `ABN ${tenant.abn}` : '', licence ? `Licence ${licence}` : '', tenant?.phone ?? ''].filter(Boolean).join(' · ')}</p>
          </div>
          <p className="text-sm font-bold">Job card</p>
        </div>
        <div className="mt-4 space-y-0.5 text-[15px]">
          <p className="text-lg font-bold">{job.title}</p>
          {job.customer_name && <p>{job.customer_name}</p>}
          {job.customer_address && <p className="text-slate-600">{job.customer_address}</p>}
          <p className="text-slate-600">{date}{job.labour_hours ? ` · ${Number(job.labour_hours)} hours on site` : ''}</p>
        </div>

        {job.work_completed && (<><p className={h}>Work completed</p><p className="mt-2 whitespace-pre-wrap text-[15px] leading-relaxed">{job.work_completed}</p></>)}

        {(used ?? []).length > 0 && (
          <>
            <p className={h}>Parts used</p>
            <table className="mt-2 w-full text-[14px]"><tbody>
              {(used ?? []).map((u, i) => (
                <tr key={i} className="border-b border-slate-100"><td className="w-12 py-1.5 font-bold">{Number(u.quantity)}×</td><td className="py-1.5">{u.label}</td><td className="py-1.5 text-right font-mono text-xs text-slate-400">{u.code}</td></tr>
              ))}
            </tbody></table>
          </>
        )}

        <p className={h}>Customer sign-off</p>
        {job.customer_signature ? (
          <div className="mt-2 flex items-center gap-4">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={job.customer_signature} alt={`Signature of ${job.customer_signoff_name ?? 'the customer'}`} className="h-20 w-48 rounded-lg border border-slate-200 object-contain" />
            <div className="text-[14px]"><p className="font-semibold">{job.customer_signoff_name}</p><p className="text-slate-500">Agreed the work above was done.</p></div>
          </div>
        ) : <p className="mt-2 text-[14px] text-slate-500">Not signed on site.</p>}

        <div className="mt-8 print:hidden"><PrintButton /></div>
      </div>
    </main>
  )
}
