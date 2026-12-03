"use client"

import HrEmployeeStatusDialog from './HrEmployeeStatusDialog'
import { useState, useMemo } from 'react'
import Link from 'next/link'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { useRouter } from 'next/navigation'
import {
  Search,
  Users,
  AlertTriangle,
  LayoutDashboard,
  UserPlus,
  Loader2,
  Share2,
} from 'lucide-react'

// ⚠️ Testing recipient (display only — the server holds the authoritative
// override HR_ROSTER_SHARE_TEST_EMAIL || ghernandez@pct.com).
const SHARE_TEST_RECIPIENT = 'ghernandez@pct.com'

function group(value: string | null) { return value?.trim() || '(Unassigned)' }

interface HrRosterRow {
  id:                 number
  name:               string
  title:              string | null
  email:              string
  department:         string | null
  office:             string | null
  active:             boolean
  needs_dedup_review: boolean
}

export default function HrRosterClient({
  employees,
  dedupOnly = false, initialStatus = 'active', initialDepartment = 'all', initialOffice = 'all',
}: {
  employees: HrRosterRow[]
  initialStatus?: 'all' | 'active' | 'inactive'
  initialDepartment?: string
  initialOffice?: string
  dedupOnly?: boolean
}) {
  const router = useRouter()
  const [query,      setQuery]      = useState('')
  const [deptFilter, setDeptFilter] = useState(initialDepartment)
  const [officeFilter, setOfficeFilter] = useState(initialOffice)
  const [sort, setSort] = useState<{field: 'name' | 'department' | 'office' | 'active'; ascending: boolean}>({field:'name', ascending:true})
  // When linked from the dashboard's dedup CTA (?dedup=1), default to
  // showing all statuses so flagged inactive rows aren't hidden.
  const [showActive, setShowActive] = useState<'all' | 'active' | 'inactive'>(dedupOnly ? 'all' : initialStatus)
  const [flaggedOnly, setFlaggedOnly] = useState(dedupOnly)
  const [statusTarget, setStatusTarget] = useState<HrRosterRow | null>(null)
  const [pendingId, setPendingId] = useState<number | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)
  const [sharing, setSharing] = useState(false)
  const [shareResult, setShareResult] = useState<string | null>(null)

  async function shareRoster() {
    const ok = window.confirm(
      `Send roster directory email to the test recipient (${SHARE_TEST_RECIPIENT})?\n\n` +
        `This is the TEST recipient only — it is NOT sent to all staff.`,
    )
    if (!ok) return
    setShareResult(null)
    setActionError(null)
    setSharing(true)
    try {
      const res = await fetch('/api/admin/hr/roster/share', { method: 'POST' })
      const data = await res.json().catch(() => ({}))
      if (!res.ok || !data?.ok) {
        setActionError(data?.error || 'Failed to send the roster email.')
        return
      }
      setShareResult(
        `Sent directory of ${data.row_count} employee${data.row_count === 1 ? '' : 's'} to ${data.sent_to}`,
      )
    } catch {
      setActionError('Network error — please try again.')
    } finally {
      setSharing(false)
    }
  }

  async function toggleActive(emp: HrRosterRow) {
    const next = !emp.active
    setActionError(null)
    setPendingId(emp.id)
    try {
      const res = await fetch(`/api/admin/hr/employees/${emp.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ active: next }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        setActionError(data?.error || 'Failed to update employee.')
        setPendingId(null)
        return
      }
      router.refresh()
    } catch {
      setActionError('Network error — please try again.')
    } finally {
      setPendingId(null)
    }
  }

  const depts = [...new Set(employees.map(e => group(e.department)))].sort()
  const offices = [...new Set(employees.map(e => group(e.office)))].sort()
  const statusCount = employees.filter(e => showActive === 'all' || e.active === (showActive === 'active')).length
  function clearFilters() {
    setQuery('')
    setDeptFilter('all')
    setOfficeFilter('all')
    setFlaggedOnly(false)
    setShowActive('all')
  }

  const flaggedCount = useMemo(
    () => employees.filter((e) => e.needs_dedup_review).length,
    [employees],
  )

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    return employees.filter((e) => {
      if (flaggedOnly && !e.needs_dedup_review) return false
      if (showActive === 'active'   && !e.active) return false
      if (showActive === 'inactive' &&  e.active) return false
      if (deptFilter !== 'all' && group(e.department) !== deptFilter) return false
      if (officeFilter !== 'all' && group(e.office) !== officeFilter) return false
      if (q && !e.name.toLowerCase().includes(q) &&
               !e.email.toLowerCase().includes(q) &&
               !e.title?.toLowerCase().includes(q) &&
               !e.office?.toLowerCase().includes(q) &&
               !e.department?.toLowerCase().includes(q)) return false
      return true
    })
      .sort((a,b) => {
        const field = sort.field
        const diff = field === 'active' ? Number(b.active) - Number(a.active) :
          group(a[field]).localeCompare(group(b[field]))
        return (sort.ascending ? diff : -diff) || a.name.localeCompare(b.name)
      })
  }, [employees, query, deptFilter, officeFilter, showActive, flaggedOnly, sort])

  return (
    <div className="max-w-5xl mx-auto space-y-6 pt-2 lg:pt-0">

      {statusTarget && (
        <HrEmployeeStatusDialog name={statusTarget.name} active={statusTarget.active}
          onClose={() => setStatusTarget(null)} onConfirm={() => void toggleActive(statusTarget)} />
      )}
      {/* Header */}
      <div className="flex items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-[#03374f]">HR Roster</h1>
          <p className="text-gray-500 text-sm mt-1">
            {filtered.length === statusCount ? statusCount : `${filtered.length} of ${statusCount}`} {showActive === 'all' ? 'employees' : showActive}
          </p>
        </div>
        <div className="flex items-center gap-2 flex-shrink-0">
          <Link
            aria-label="Dashboard"
            href="/admin/team/hr/dashboard"
            className="h-10 px-4 inline-flex items-center gap-2 rounded-xl bg-white border border-gray-200 text-[#03374f] text-sm font-semibold hover:border-[#f26b2b]/40 hover:text-[#f26b2b] transition-colors"
          >
            <LayoutDashboard className="w-4 h-4" />
            <span className="hidden sm:inline">Dashboard</span>
          </Link>
          <button
            type="button"
            onClick={shareRoster}
            disabled={sharing}
            title={`Email the directory to the test recipient (${SHARE_TEST_RECIPIENT})`}
            className="h-10 px-4 inline-flex items-center gap-2 rounded-xl bg-white border border-gray-200 text-[#03374f] text-sm font-semibold hover:border-[#f26b2b]/40 hover:text-[#f26b2b] transition-colors disabled:opacity-60"
          >
            {sharing ? <Loader2 className="w-4 h-4 animate-spin" /> : <Share2 className="w-4 h-4" />}
            <span className="hidden sm:inline">Share roster</span>
          </button>
          <Link
            href="/admin/team/hr/new"
            className="h-10 px-4 inline-flex items-center gap-2 rounded-xl bg-[#f26b2b] text-white text-sm font-semibold hover:bg-[#d85c1f] transition-colors"
          >
            <UserPlus className="w-4 h-4" />
            <span className="hidden sm:inline">Add Employee</span>
            <span className="sm:hidden">Add</span>
          </Link>
        </div>
      </div>

      {actionError && (
        <div className="flex items-start gap-2.5 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
          <AlertTriangle className="w-4 h-4 mt-0.5 flex-shrink-0" />
          <span>{actionError}</span>
        </div>
      )}

      {shareResult && (
        <div className="flex items-start gap-2.5 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-700">
          <Share2 className="w-4 h-4 mt-0.5 flex-shrink-0" />
          <span>{shareResult}</span>
        </div>
      )}

      {/* Dedup review notice — surfaces the flagged rows so HR can spot
          the same-person-different-email pairs (merge tooling comes later). */}
      {flaggedCount > 0 && (
        <div className="flex items-start gap-2.5 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
          <AlertTriangle className="w-4 h-4 mt-0.5 flex-shrink-0" />
          <span>
            <strong>{flaggedCount}</strong>{' '}
            {flaggedCount === 1 ? 'row is' : 'rows are'} flagged for dedup review
            (possible duplicate people across email addresses). Look for the{' '}
            <span className="inline-flex items-center gap-1 align-middle text-[10px] bg-amber-100 text-amber-700 border border-amber-300 px-1.5 py-0.5 rounded-full font-medium">
              <AlertTriangle className="w-2.5 h-2.5" /> review
            </span>{' '}
            badge. Merge tooling is coming — no action needed yet.
          </span>
        </div>
      )}

      {/* Filters */}
      <div className="sticky top-0 z-10 bg-white rounded-2xl border border-gray-100 shadow-sm p-4 flex flex-wrap gap-3">
        {/* Search */}
        <div className="relative flex-1 min-w-[200px]">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            aria-label="Search employees"
            placeholder="Name, email, title, office or department…"
            className="w-full h-9 pl-9 pr-4 bg-gray-50 border border-gray-200 rounded-xl text-sm text-gray-700 placeholder-gray-400 focus:outline-none focus:ring-2 focus:ring-[#03374f]/15 focus:border-[#03374f]/40"
          />
        </div>

        {/* Department */}
        <select
          aria-label="Department"
          value={deptFilter}
          onChange={(e) => setDeptFilter(e.target.value)}
          className="h-9 px-3 bg-gray-50 border border-gray-200 rounded-xl text-sm text-gray-700 focus:outline-none focus:ring-2 focus:ring-[#03374f]/15"
        >
          <option value="all">All Departments</option>
          {depts.map((d) => <option key={d} value={d}>{d}</option>)}
        </select>

        <select aria-label="Office" value={officeFilter} onChange={e => setOfficeFilter(e.target.value)} className="h-9 rounded-xl border px-3 text-sm">
          <option value="all">All Offices</option>
          {offices.map(o => <option key={o}>{o}</option>)}
        </select>
        {/* Status toggle */}
        <div className="flex rounded-xl border border-gray-200 overflow-hidden bg-gray-50">
          {(['all', 'active', 'inactive'] as const).map((s) => (
            <button
              key={s}
              aria-pressed={showActive === s}
              type="button"
              onClick={() => setShowActive(s)}
              className={`px-3 h-9 text-xs font-medium capitalize transition-all ${
                showActive === s
                  ? 'bg-[#03374f] text-white'
                  : 'text-gray-500 hover:text-gray-700'
              }`}
            >
              {s}
            </button>
          ))}
        </div>

        {/* Flagged-only toggle */}
        {flaggedCount > 0 && (
          <button
            type="button"
            aria-pressed={flaggedOnly}
            onClick={() => setFlaggedOnly((v) => !v)}
            className={`px-3 h-9 inline-flex items-center gap-1.5 rounded-xl border text-xs font-medium transition-all ${
              flaggedOnly
                ? 'bg-amber-100 text-amber-700 border-amber-300'
                : 'bg-gray-50 text-gray-500 border-gray-200 hover:text-gray-700'
            }`}
          >
            <AlertTriangle className="w-3.5 h-3.5" />
            Flagged only
          </button>
        )}
      </div>

      {/* Table */}
      <div className="bg-white rounded-2xl border border-gray-100 shadow-sm overflow-hidden">
        {filtered.length === 0 ? (
          <div className="py-16 text-center text-gray-400">
            <Users className="w-10 h-10 mx-auto mb-3 opacity-30" />
            <p className="text-sm">No employees match your filters.</p>
            <button className="mt-3 text-sm underline text-[#03374f]" onClick={clearFilters}>Clear filters</button>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-gray-50"><tr>
                {(['name','department','office','active'] as const).map(field =>
                  <th key={field} scope="col" aria-sort={sort.field === field ? (sort.ascending ? 'ascending' : 'descending') : 'none'} className="px-4 py-3">
                    <button className="capitalize" onClick={() => setSort({field, ascending: field !== sort.field || !sort.ascending})}>
                      {field === 'active' ? 'Status' : field} {sort.field === field && (sort.ascending ? '↑' : '↓')}
                    </button>
                  </th>)}
                <th scope="col"><span className="sr-only">Actions</span></th>
              </tr></thead>
              <tbody className="divide-y">{filtered.map(emp => <tr key={emp.id}>
                <td className="px-4 py-3"><Link href={`/admin/team/hr/${emp.id}`} className="font-semibold text-[#03374f] hover:underline">{emp.name}</Link>
                  {emp.needs_dedup_review && <span className="ml-2 text-xs text-amber-700">Review</span>}
                  <div className="text-xs text-gray-500">{emp.title}</div>
                </td>
                <td className="px-4">{emp.department || '—'}</td>
                <td className="px-4">{emp.office || '—'}</td>
                <td className="px-4">{emp.active ? 'Active' : 'Inactive'}</td>
                <td className="px-4"><DropdownMenu>
                  <DropdownMenuTrigger asChild><button disabled={pendingId !== null} aria-label={`More actions for ${emp.name}`} className="rounded border px-2 py-1">More</button></DropdownMenuTrigger>
                  <DropdownMenuContent align="end"><DropdownMenuItem onSelect={() => setStatusTarget(emp)}>{emp.active ? 'Deactivate' : 'Reactivate'}</DropdownMenuItem></DropdownMenuContent>
                </DropdownMenu></td>
              </tr>)}</tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  )
}
