import { notFound } from 'next/navigation'
import { hrStaffSession, personnelRoster, staffMessages } from '@/lib/hr-workspace'
import EmployeeEmail from '@/components/admin/HrStaffEmail'

export default async function EmployeeEmailPage() {
  if (!(await hrStaffSession())) notFound()
  const [employees, history] = await Promise.all([personnelRoster(), staffMessages()])
  return (
    <EmployeeEmail
      employees={employees.filter((e) => e.active && /^\S+@\S+\.\S+$/.test(e.email))}
      history={history}
    />
  )
}
