import { getPool } from '@/lib/admin-db'
import { getAdminSession } from '@/lib/auth/guards'
import { canViewAllNotes } from '@/lib/hr-employee-notes'

export async function hrStaffSession() {
  const session = await getAdminSession()
  return session && canViewAllNotes(session) ? session : null
}

export async function personnelRoster() {
  return (
    await getPool().query<{
      id: number
      name: string
      email: string
      active: boolean
      department: string
      office: string
    }>(`
    SELECT id, concat_ws(' ', first_name, last_name) AS name, lower(trim(email)) AS email,
           active, coalesce(department,'') AS department, coalesce(office,'') AS office
    FROM hr_employees ORDER BY last_name, first_name, id
  `)
  ).rows
}

export async function staffMessages() {
  return (
    await getPool().query<{
      id: string
      subject: string
      body: string
      state: string
      count: number
      date: string
    }>(`
    SELECT id, subject, body, state, jsonb_array_length(audience) AS count,
      to_char(created_at AT TIME ZONE 'America/Los_Angeles','YYYY-MM-DD HH24:MI') AS date
    FROM hr_staff_messages ORDER BY created_at DESC LIMIT 50
  `)
  ).rows
}

export async function personnelRecords() {
  return (
    await getPool().query<{
      id: string
      employee_id: number
      name: string
      kind: string
      title: string
      details: string
      plan: string
      occurred_on: string
      follow_up: string | null
      author: string
      status: string
      version: number
      updates: {
        note: string
        author: string
        date: string
        status: string
        follow_up: string | null
      }[]
    }>(`
    SELECT r.*, r.occurred_on::text, r.follow_up::text, concat_ws(' ',e.first_name,e.last_name) AS name
    FROM hr_personnel_records r JOIN hr_employees e ON r.employee_id=e.id
    ORDER BY (r.status='Open') DESC, r.follow_up ASC NULLS LAST, r.occurred_on DESC, r.id
  `)
  ).rows
}
