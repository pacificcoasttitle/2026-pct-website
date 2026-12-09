"use client"

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import { ArrowLeft, UserPlus, Loader2, AlertCircle, CheckCircle } from 'lucide-react'
import PhoneInput, { isValidUsPhone } from '@/components/ui/PhoneInput'

interface Props {
  departments: string[]
  offices:     string[]
}

const INPUT =
  "w-full h-10 px-3.5 bg-gray-50 border border-gray-200 rounded-xl text-sm text-gray-800 placeholder-gray-400 focus:outline-none focus:bg-white focus:ring-2 focus:ring-[#03374f]/15 focus:border-[#03374f]/40 transition-all"
const LABEL = "block text-xs font-semibold text-gray-500 mb-1.5"

export default function HrEmployeeNewForm({ departments, offices }: Props) {
  const router = useRouter()
  const [saving, setSaving] = useState(false)
  const [error,  setError]  = useState<string | null>(null)
  const [ok,     setOk]     = useState(false)
  const [createdEmployee, setCreatedEmployee] = useState<{
    id: number
    onboarding_type: 'sales_rep' | 'employee'
    vcard_slug: string | null
  } | null>(null)

  const [form, setForm] = useState({
    first_name:      '',
    last_name:       '',
    full_legal_name: '',
    email:           '',
    title:           '',
    department:      '',
    office:          '',
    mobile:          '',
    office_phone:    '',
    start_date:      '',
    onboarding_type: 'sales_rep' as 'sales_rep' | 'employee',
    active:          true,
    is_new_hire:     true,
  })

  function set<K extends keyof typeof form>(key: K, value: (typeof form)[K]) {
    setForm((f) => ({ ...f, [key]: value }))
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    setError(null)
    setOk(false)
    setCreatedEmployee(null)

    if (!form.first_name.trim() || !form.last_name.trim()) {
      setError('First name and last name are required.')
      return
    }
    if (!form.email.trim()) {
      setError('Email is required.')
      return
    }
    if (!isValidUsPhone(form.mobile) || !isValidUsPhone(form.office_phone)) {
      setError('Phone numbers must be US 10-digit (e.g. (714) 555-1234).')
      return
    }

    setSaving(true)
    try {
      const res = await fetch('/api/admin/hr/employees', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(form),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        setError(data?.error || 'Failed to add employee.')
        setSaving(false)
        return
      }
      const employeeId = Number(data?.employee?.id)
      const createdType =
        data?.employee?.onboarding_type === 'employee' ? 'employee' as const : 'sales_rep' as const
      const vcardSlug =
        typeof data?.vcard_slug === 'string' && data.vcard_slug.trim()
          ? data.vcard_slug.trim()
          : null
      setOk(true)
      setCreatedEmployee(
        Number.isInteger(employeeId) && employeeId > 0
          ? { id: employeeId, onboarding_type: createdType, vcard_slug: vcardSlug }
          : null,
      )
      router.refresh()
    } catch {
      setError('Network error — please try again.')
    } finally {
      setSaving(false)
    }
  }

  const isSalesRep = form.onboarding_type === 'sales_rep'

  return (
    <div className="max-w-2xl mx-auto space-y-6 pt-2 lg:pt-0">
      <div>
        <Link
          href="/admin/team/hr"
          className="inline-flex items-center gap-1.5 text-sm text-gray-500 hover:text-[#f26b2b] transition-colors mb-3"
        >
          <ArrowLeft className="w-4 h-4" /> Back to roster
        </Link>
        <h1 className="text-2xl font-bold text-[#03374f]">Add Employee</h1>
        <p className="text-gray-500 text-sm mt-1">
          {isSalesRep
            ? 'Creates an HR roster record and a draft Sales profile (unpublished until Sales publishes it). Does not start onboarding — use the Onboarding screen for that.'
            : 'Creates a canonical HR roster record only. It does not start onboarding, send an invite, or create a Sales profile. To onboard someone, use the Onboarding screen.'}
        </p>
      </div>

      {error && (
        <div className="flex items-start gap-2.5 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
          <AlertCircle className="w-4 h-4 mt-0.5 flex-shrink-0" />
          <span>{error}</span>
        </div>
      )}
      {ok && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-700">
          <div className="flex items-start gap-2.5">
            <CheckCircle className="w-4 h-4 mt-0.5 flex-shrink-0" />
            <div>
              <div className="font-semibold">Added to roster.</div>
              <div className="mt-0.5 text-emerald-700/80">
                {createdEmployee?.onboarding_type === 'sales_rep' ? (
                  <>
                    A draft Sales profile was created. Add the headshot in HR, then finish the bio and SMS code in Sales before publishing. Start onboarding from the Onboarding screen when you&apos;re ready.
                  </>
                ) : (
                  <>
                    This created a roster record only — no Sales profile. Start onboarding from the Onboarding screen when you&apos;re ready.
                  </>
                )}
              </div>
            </div>
          </div>
          <div className="mt-3 flex flex-wrap gap-2 pl-6">
            {createdEmployee?.onboarding_type === 'sales_rep' && createdEmployee.vcard_slug && (
              <Link
                href={`/admin/team/employees/${createdEmployee.vcard_slug}`}
                className="inline-flex h-9 items-center rounded-lg bg-[#f26b2b] px-3 text-xs font-semibold text-white transition-colors hover:bg-[#d85c1f]"
              >
                Open Sales profile to add bio, SMS code, and publish →
              </Link>
            )}
            {createdEmployee && (
              <Link
                href={`/admin/team/hr/onboarding?employee=${createdEmployee.id}`}
                className="inline-flex h-9 items-center rounded-lg bg-[#03374f] px-3 text-xs font-semibold text-white transition-colors hover:bg-[#02283a]"
              >
                Start onboarding →
              </Link>
            )}
            <Link
              href="/admin/team/hr"
              className="inline-flex h-9 items-center rounded-lg border border-emerald-200 bg-white px-3 text-xs font-semibold text-emerald-700 transition-colors hover:bg-emerald-50"
            >
              Done / back to roster
            </Link>
          </div>
        </div>
      )}

      <form
        onSubmit={handleSubmit}
        className="bg-white rounded-2xl border border-gray-100 shadow-sm p-6 space-y-5"
      >
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label htmlFor="hr-new-first-name" className={LABEL}>First name *</label>
            <input id="hr-new-first-name" className={INPUT} value={form.first_name} onChange={(e) => set('first_name', e.target.value)} />
          </div>
          <div>
            <label htmlFor="hr-new-last-name" className={LABEL}>Last name *</label>
            <input id="hr-new-last-name" className={INPUT} value={form.last_name} onChange={(e) => set('last_name', e.target.value)} />
          </div>
        </div>

        <div>
          <label htmlFor="hr-new-full-legal-name" className={LABEL}>Full legal name</label>
          <input id="hr-new-full-legal-name" className={INPUT} value={form.full_legal_name} onChange={(e) => set('full_legal_name', e.target.value)} placeholder="If different from above" />
        </div>

        <div>
          <label htmlFor="hr-new-proposed-pct-email" className={LABEL}>Proposed PCT email *</label>
          <input id="hr-new-proposed-pct-email" type="email" className={INPUT} value={form.email} onChange={(e) => set('email', e.target.value)} placeholder="name@pct.com" />
          <p className="text-xs text-gray-400 mt-1.5">
            The employee&rsquo;s Pacific Coast Title work email (shown to them read-only during onboarding). Distinct from any personal email they provide.
          </p>
        </div>

        <div>
          <label htmlFor="hr-new-title" className={LABEL}>Title</label>
          <input id="hr-new-title" className={INPUT} value={form.title} onChange={(e) => set('title', e.target.value)} />
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label htmlFor="hr-new-department" className={LABEL}>Department</label>
            <input id="hr-new-department"
              className={INPUT}
              list="hr-departments"
              value={form.department}
              onChange={(e) => set('department', e.target.value)}
              placeholder="Select or type…"
            />
            <datalist id="hr-departments">
              {departments.map((d) => <option key={d} value={d} />)}
            </datalist>
          </div>
          <div>
            <label htmlFor="hr-new-office" className={LABEL}>Office</label>
            <input id="hr-new-office"
              className={INPUT}
              list="hr-offices"
              value={form.office}
              onChange={(e) => set('office', e.target.value)}
              placeholder="Select or type…"
            />
            <datalist id="hr-offices">
              {offices.map((o) => <option key={o} value={o} />)}
            </datalist>
          </div>
        </div>

        <div>
          <label className={LABEL}>Onboarding type</label>
          <div className="flex rounded-xl border border-gray-200 overflow-hidden bg-gray-50 w-fit">
            {([['sales_rep', 'Sales Rep'], ['employee', 'Regular Employee']] as const).map(([val, lbl]) => (
              <button
                key={val}
                type="button"
                onClick={() => set('onboarding_type', val)}
                className={`px-4 h-10 text-sm font-medium transition-all ${
                  form.onboarding_type === val ? 'bg-[#03374f] text-white' : 'text-gray-500 hover:text-gray-700'
                }`}
              >
                {lbl}
              </button>
            ))}
          </div>
          <p className="text-xs text-gray-400 mt-1.5">
            Determines which onboarding checklist this person inherits when you invite them.
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label htmlFor="hr-new-mobile" className={LABEL}>Mobile</label>
            <PhoneInput id="hr-new-mobile" className={INPUT} value={form.mobile} onChange={(v) => set('mobile', v)} />
          </div>
          <div>
            <label htmlFor="hr-new-office-phone" className={LABEL}>Office phone</label>
            <PhoneInput id="hr-new-office-phone" className={INPUT} value={form.office_phone} onChange={(v) => set('office_phone', v)} />
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label htmlFor="hr-new-start-date" className={LABEL}>Start date</label>
            <input id="hr-new-start-date" type="date" className={INPUT} value={form.start_date} onChange={(e) => set('start_date', e.target.value)} />
            <p className="text-xs text-gray-400 mt-1.5">
              Optional. Carries into the onboarding wizard when you invite this person.
            </p>
          </div>
        </div>

        <label className="flex items-center gap-2.5 text-sm text-gray-700">
          <input
            type="checkbox"
            checked={form.active}
            onChange={(e) => set('active', e.target.checked)}
            className="w-4 h-4 rounded border-gray-300 text-[#f26b2b] focus:ring-[#f26b2b]/30"
          />
          Active
        </label>

        <div>
          <label className="flex items-center gap-2.5 text-sm text-gray-700">
            <input
              type="checkbox"
              checked={form.is_new_hire}
              onChange={(e) => set('is_new_hire', e.target.checked)}
              className="w-4 h-4 rounded border-gray-300 text-[#f26b2b] focus:ring-[#f26b2b]/30"
            />
            This is a new hire (sends a welcome email)
          </label>
          <p className="text-xs text-gray-400 mt-1.5 ml-[26px]">
            Controls the onboarding invite tone: checked sends a warm welcome to
            Pacific Coast Title; unchecked sends a “please confirm your info”
            update for an existing employee.
          </p>
        </div>

        <div className="flex items-center gap-3 pt-2">
          <button
            type="submit"
            disabled={saving}
            className="h-10 px-5 inline-flex items-center gap-2 rounded-xl bg-[#f26b2b] text-white text-sm font-semibold hover:bg-[#d85c1f] transition-colors disabled:opacity-50"
          >
            {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <UserPlus className="w-4 h-4" />}
            {saving ? 'Adding…' : 'Add Employee'}
          </button>
          <Link
            href="/admin/team/hr"
            className="h-10 px-4 inline-flex items-center rounded-xl border border-gray-200 text-gray-600 text-sm font-medium hover:bg-gray-50 transition-colors"
          >
            Cancel
          </Link>
        </div>
      </form>
    </div>
  )
}
