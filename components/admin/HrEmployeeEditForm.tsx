"use client"

import { useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import {
  Save,
  Loader2,
  AlertCircle,
  CheckCircle,
  UserX,
  RotateCcw,
  Upload,
} from 'lucide-react'
import HrEmployeeStatusDialog from './HrEmployeeStatusDialog'
import PhoneInput, { isValidUsPhone } from '@/components/ui/PhoneInput'

interface CoreFields {
  id:              number
  first_name:      string
  last_name:       string
  full_legal_name: string | null
  title:           string | null
  department:      string | null
  office:          string | null
  email:           string
  mobile:          string | null
  office_phone:    string | null
  active:          boolean
  birthday:        string | null
  start_date:      string | null
  photo_url:       string | null
}

/**
 * Derive a display-only work anniversary from start_date. Returns null for
 * a missing/invalid date. Shows completed years of service + the next
 * anniversary date. NOT a stored field.
 */
function deriveAnniversary(startDate: string | null): { years: number; next: string } | null {
  if (!startDate) return null
  const start = new Date(`${startDate}T00:00:00`)
  if (Number.isNaN(start.getTime())) return null
  const now = new Date()
  let years = now.getFullYear() - start.getFullYear()
  // The next anniversary in the current/next year.
  const next = new Date(start)
  next.setFullYear(now.getFullYear())
  if (next < now) {
    next.setFullYear(now.getFullYear() + 1)
  } else {
    // Anniversary hasn't occurred yet this year → completed years is one fewer.
    years -= 1
  }
  if (years < 0) years = 0
  const nextStr = next.toLocaleDateString(undefined, { month: 'long', day: 'numeric', year: 'numeric' })
  return { years, next: nextStr }
}

// 'YYYY-MM-DD' for a date input value. DATE columns may arrive as a longer
// ISO string OR (depending on the pg driver / SELECT) a raw JS Date — guard
// the type so we never call string ops on a Date (was crashing the detail
// page with "v.slice is not a function").
function toDateInput(v: string | Date | null | undefined): string {
  if (!v) return ''
  if (v instanceof Date) {
    return Number.isNaN(v.getTime()) ? '' : v.toISOString().slice(0, 10)
  }
  return String(v).slice(0, 10)
}

interface Props {
  employee:    CoreFields
  departments: string[]
  offices:     string[]
}

const INPUT =
  "w-full h-10 px-3.5 bg-gray-50 border border-gray-200 rounded-xl text-sm text-gray-800 placeholder-gray-400 focus:outline-none focus:bg-white focus:ring-2 focus:ring-[#03374f]/15 focus:border-[#03374f]/40 transition-all"
const LABEL = "block text-xs font-semibold text-gray-500 mb-1.5"

export default function HrEmployeeEditForm({ employee, departments, offices }: Props) {
  const router = useRouter()
  const [saving, setSaving] = useState(false)
  const [confirmStatus, setConfirmStatus] = useState(false)
  const [toggling, setToggling] = useState(false)
  const [uploading, setUploading] = useState(false)
  const [error,  setError]  = useState<string | null>(null)
  const [ok,     setOk]     = useState<string | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)

  // Headshot URL is managed by its own upload route + clear action (kept
  // out of the core form state so the dedicated photo flow owns it).
  const [failedPhoto, setFailedPhoto] = useState<string | null>(null)
  const [photoUrl, setPhotoUrl] = useState<string | null>(employee.photo_url)

  const [editing, setEditing] = useState(false)
  const savedFields = {
    first_name:      employee.first_name,
    last_name:       employee.last_name,
    full_legal_name: employee.full_legal_name ?? '',
    title:           employee.title ?? '',
    department:      employee.department ?? '',
    office:          employee.office ?? '',
    email:           employee.email,
    mobile:          employee.mobile ?? '',
    office_phone:    employee.office_phone ?? '',
    birthday:        toDateInput(employee.birthday),
    start_date:      toDateInput(employee.start_date),
  }
  const [form, setForm] = useState(savedFields)

  const anniversary = deriveAnniversary(form.start_date || null)

  function set<K extends keyof typeof form>(key: K, value: (typeof form)[K]) {
    setForm((f) => ({ ...f, [key]: value }))
  }

  async function patch(payload: Record<string, unknown>, okMsg: string) {
    setError(null)
    setOk(null)
    try {
      const res = await fetch(`/api/admin/hr/employees/${employee.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        setError(data?.error || 'Update failed.')
        return false
      }
      setOk(okMsg)
      router.refresh()
      return true
    } catch {
      setError('Connection interrupted. Check the employee record before retrying.')
      return false
    }
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault()
    if (!editing || saving) return
    if (!form.first_name.trim() || !form.last_name.trim()) {
      setError('First name and last name are required.')
      return
    }
    if (!form.email.trim()) {
      setError('Email is required.')
      return
    }
    // Only validate a phone field the user actually CHANGED — a legacy
    // non-conforming value left untouched must round-trip unchanged.
    const mobileChanged = (form.mobile ?? '') !== (employee.mobile ?? '')
    const officeChanged = (form.office_phone ?? '') !== (employee.office_phone ?? '')
    if ((mobileChanged && !isValidUsPhone(form.mobile)) ||
        (officeChanged && !isValidUsPhone(form.office_phone))) {
      setError('Phone numbers must be US 10-digit (e.g. (714) 555-1234).')
      return
    }
    setSaving(true)
    if (await patch(form, 'Saved.')) setEditing(false)
    setSaving(false)
  }

  async function handleToggleActive() {
    const next = !employee.active
    setToggling(true)
    await patch({ active: next }, next ? 'Reactivated.' : 'Deactivated.')
    setToggling(false)
  }

  async function handlePhotoUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    if (!file) return
    setError(null)
    setOk(null)
    if (!file.type.startsWith('image/')) {
      setError('Please choose an image file.')
      if (fileRef.current) fileRef.current.value = ''
      return
    }
    setUploading(true)
    try {
      const fd = new FormData()
      fd.append('file', file)
      const res = await fetch(`/api/admin/hr/employees/${employee.id}/photo`, {
        method: 'POST',
        body: fd,
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        setError(data?.error || 'Upload failed.')
        return
      }
      setFailedPhoto(null)
      setPhotoUrl(data.url as string)
      setOk('Headshot updated.')
      router.refresh()
    } catch {
      setError('Network error during upload.')
    } finally {
      setUploading(false)
      if (fileRef.current) fileRef.current.value = ''
    }
  }

  async function handlePhotoClear() {
    if (!window.confirm('Remove this headshot? The linked marketing/signature photo is not overwritten by a blank.')) {
      return
    }
    setError(null)
    setOk(null)
    // Clearing routes through the SAME update path. photo_url='' is a blank;
    // the sync's blank-guard means it will NOT overwrite a good facet photo.
    const okDone = await patch({ photo_url: '' }, 'Headshot removed.')
    if (okDone) setPhotoUrl(null)
  }

  return (
    <div className="space-y-4">
      {error && (
        <div className="flex items-start gap-2.5 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
          <AlertCircle className="w-4 h-4 mt-0.5 flex-shrink-0" />
          <span>{error}</span>
        </div>
      )}
      {ok && (
        <div className="flex items-start gap-2.5 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-700">
          <CheckCircle className="w-4 h-4 mt-0.5 flex-shrink-0" />
          <span>{ok}</span>
        </div>
      )}

      {confirmStatus && (
        <HrEmployeeStatusDialog name={`${employee.first_name} ${employee.last_name}`} active={employee.active}
          onClose={() => setConfirmStatus(false)} onConfirm={handleToggleActive} />
      )}
      <form
        onSubmit={handleSave}
        className="bg-white rounded-2xl border border-gray-100 shadow-sm p-6 space-y-5"
      >
        <div className="flex items-center justify-between gap-4">
          <h2 className="font-semibold text-[#03374f]">Employee details</h2>
          {editing ? (
            <button type="button" disabled={saving || uploading || toggling} onClick={() => {
              setForm(savedFields)
              setError(null)
              setOk(null)
              setEditing(false)
            }} className="text-sm font-semibold text-gray-600">Cancel</button>
          ) : (
            <button type="button" onClick={() => {
              setForm(savedFields)
              setOk(null)
              setEditing(true)
            }} className="rounded-xl border px-4 py-2 text-sm font-semibold text-[#03374f]">Edit</button>
          )}
        </div>
        <fieldset disabled={!editing || saving} className="min-w-0 space-y-5">
          {/* Headshot */}
          <div className="flex items-center gap-4 pb-1">
            <div className="w-20 h-20 rounded-2xl overflow-hidden bg-gray-50 border border-gray-200 flex items-center justify-center flex-shrink-0">
              {photoUrl && photoUrl !== failedPhoto ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img onError={() => setFailedPhoto(photoUrl)} src={photoUrl} alt="Headshot" className="w-full h-full object-cover" />
              ) : (
                <span className="text-xl font-semibold text-[#03374f]">{employee.first_name[0]}{employee.last_name[0]}</span>
              )}
            </div>
            <div hidden={!editing} className="space-y-2">
              <label htmlFor="hr-headshot" className={LABEL}>Headshot</label>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => fileRef.current?.click()}
                  disabled={uploading}
                  className="h-9 px-3.5 inline-flex items-center gap-2 rounded-xl border border-gray-200 text-sm font-medium text-[#03374f] hover:border-[#03374f]/40 hover:bg-[#03374f]/[0.03] transition-colors disabled:opacity-50"
                >
                  {uploading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Upload className="w-4 h-4" />}
                  {uploading ? 'Uploading…' : photoUrl ? 'Replace' : 'Upload'}
                </button>
                {photoUrl && (
                  <button
                    type="button"
                    onClick={handlePhotoClear}
                    disabled={uploading}
                    className="h-9 px-3 inline-flex items-center rounded-xl border border-gray-200 text-sm font-medium text-gray-500 hover:border-red-200 hover:text-red-600 hover:bg-red-50 transition-colors disabled:opacity-50"
                  >
                    Remove
                  </button>
                )}
                <input
                  id="hr-headshot" ref={fileRef}
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={handlePhotoUpload}
                />
              </div>
              <p className="text-[11px] text-gray-400">JPG/PNG, up to 10 MB. Syncs to linked marketing/signature.</p>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label htmlFor="hr-first-name" className={LABEL}>First name *</label>
              <input id="hr-first-name" className={INPUT} value={form.first_name} onChange={(e) => set('first_name', e.target.value)} />
            </div>
            <div>
              <label htmlFor="hr-last-name" className={LABEL}>Last name *</label>
              <input id="hr-last-name" className={INPUT} value={form.last_name} onChange={(e) => set('last_name', e.target.value)} />
            </div>
          </div>

          <div>
            <label htmlFor="hr-full-legal-name" className={LABEL}>Full legal name</label>
            <input id="hr-full-legal-name" className={INPUT} value={form.full_legal_name} onChange={(e) => set('full_legal_name', e.target.value)} />
          </div>

          <div>
            <label htmlFor="hr-email" className={LABEL}>Email *</label>
            <input id="hr-email" type="email" className={INPUT} value={form.email} onChange={(e) => set('email', e.target.value)} />
          </div>

          <div>
            <label htmlFor="hr-title" className={LABEL}>Title</label>
            <input id="hr-title" className={INPUT} value={form.title} onChange={(e) => set('title', e.target.value)} />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label htmlFor="hr-department" className={LABEL}>Department</label>
              <input id="hr-department"
                className={INPUT}
                list="hr-edit-departments"
                value={form.department}
                onChange={(e) => set('department', e.target.value)}
              />
              <datalist id="hr-edit-departments">
                {departments.map((d) => <option key={d} value={d} />)}
              </datalist>
            </div>
            <div>
              <label htmlFor="hr-office" className={LABEL}>Office</label>
              <input id="hr-office"
                className={INPUT}
                list="hr-edit-offices"
                value={form.office}
                onChange={(e) => set('office', e.target.value)}
              />
              <datalist id="hr-edit-offices">
                {offices.map((o) => <option key={o} value={o} />)}
              </datalist>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label htmlFor="hr-mobile" className={LABEL}>Mobile</label>
              <PhoneInput id="hr-mobile" className={INPUT} value={form.mobile} onChange={(v) => set('mobile', v)} />
            </div>
            <div>
              <label htmlFor="hr-office-phone" className={LABEL}>Office phone</label>
              <PhoneInput id="hr-office-phone" className={INPUT} value={form.office_phone} onChange={(v) => set('office_phone', v)} />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label htmlFor="hr-birthday" className={LABEL}>Birthday</label>
              <input id="hr-birthday"
                type="date"
                className={INPUT}
                value={form.birthday}
                onChange={(e) => set('birthday', e.target.value)}
              />
            </div>
            <div>
              <label htmlFor="hr-start-date" className={LABEL}>Start date</label>
              <input id="hr-start-date"
                type="date"
                className={INPUT}
                value={form.start_date}
                onChange={(e) => set('start_date', e.target.value)}
              />
              <p className="mt-1.5 text-[11px] text-gray-400">
                {anniversary
                  ? `${anniversary.years} ${anniversary.years === 1 ? 'year' : 'years'} of service · next anniversary ${anniversary.next}`
                  : 'Work anniversary appears once a start date is set.'}
              </p>
            </div>
          </div>

        </fieldset>
        {editing && <div className="sticky bottom-0 z-10 flex items-center justify-between bg-white py-3 border-t border-gray-200">
          <button
            type="submit"
            disabled={saving}
            className="h-10 px-5 inline-flex items-center gap-2 rounded-xl bg-[#f26b2b] text-white text-sm font-semibold hover:bg-[#d85c1f] transition-colors disabled:opacity-50"
          >
            {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
            {saving ? 'Saving…' : 'Save Changes'}
          </button>

          <button
            type="button"
            onClick={() => setConfirmStatus(true)}
            disabled={toggling}
            className={`h-10 px-4 inline-flex items-center gap-2 rounded-xl border text-sm font-medium transition-colors disabled:opacity-50 ${
              employee.active
                ? 'border-gray-200 text-gray-600 hover:border-red-200 hover:text-red-600 hover:bg-red-50'
                : 'border-gray-200 text-gray-600 hover:border-emerald-200 hover:text-emerald-700 hover:bg-emerald-50'
            }`}
          >
            {toggling ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : employee.active ? (
              <UserX className="w-4 h-4" />
            ) : (
              <RotateCcw className="w-4 h-4" />
            )}
            {employee.active ? 'Deactivate' : 'Reactivate'}
          </button>
        </div>}
      </form>
    </div>
  )
}
