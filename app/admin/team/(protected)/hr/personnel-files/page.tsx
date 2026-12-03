import { notFound } from 'next/navigation'
import { hrStaffSession, personnelRoster, personnelRecords } from '@/lib/hr-workspace'
import PersonnelFiles from '@/components/admin/HrPersonnelFiles'

export default async function FilesPage({
  searchParams,
}: {
  searchParams: Promise<{ employee?: string }>
}) {
  if (!(await hrStaffSession())) notFound()
  const [roster, records, query] = await Promise.all([
    personnelRoster(),
    personnelRecords(),
    searchParams,
  ])
  return (
    <PersonnelFiles
      employees={roster.map(({ id, name }) => ({ id, name }))}
      records={records}
      initialEmployee={query.employee || ''}
    />
  )
}
