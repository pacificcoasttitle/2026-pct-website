import { z } from 'zod'
import { getPool } from '@/lib/admin-db'
import { hrStaffSession } from '@/lib/hr-workspace'

const day = z.string().date()
const shared = {
  id: z.string().uuid(),
  follow_up: day.nullable(),
  status: z.enum(['Open', 'Closed']),
}
const input = z.discriminatedUnion('action', [
  z.object({
    ...shared,
    action: z.literal('create'),
    employee_id: z.number().int().positive(),
    kind: z.enum(['Accommodation', 'Write-up']),
    title: z.string().trim().min(1).max(160),
    occurred_on: day,
    details: z.string().trim().min(1).max(8000),
    plan: z.string().trim().min(1).max(8000),
  }),
  z.object({
    ...shared,
    action: z.literal('update'),
    version: z.number().int().positive(),
    note: z.string().trim().min(1).max(4000),
  }),
])

export async function POST(req: Request) {
  const session = await hrStaffSession()
  if (!session) return Response.json({ error: 'HR access required.' }, { status: 403 })
  const parsed = input.safeParse(await req.json().catch(() => null))
  if (!parsed.success)
    return Response.json(
      { error: 'Check the required fields, dates and text lengths.' },
      { status: 400 },
    )
  const d = parsed.data
  const db = getPool()
  if (d.action === 'create') {
    await db.query(
      `INSERT INTO hr_personnel_records
      (id, employee_id, kind, title, details, plan, occurred_on, follow_up, status, author)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) ON CONFLICT (id) DO NOTHING`,
      [
        d.id,
        d.employee_id,
        d.kind,
        d.title,
        d.details,
        d.plan,
        d.occurred_on,
        d.follow_up,
        d.status,
        session.username,
      ],
    )
  } else {
    const entry = {
      note: d.note,
      status: d.status,
      follow_up: d.follow_up,
      author: session.username,
      date: new Date().toISOString(),
    }
    const result = await db.query(
      `UPDATE hr_personnel_records SET status=$1, follow_up=$2,
      updates=updates || $3::jsonb, version=version+1 WHERE id=$4 AND version=$5`,
      [d.status, d.follow_up, JSON.stringify([entry]), d.id, d.version],
    )
    if (!result.rowCount)
      return Response.json(
        { error: 'This record changed. Refresh it before adding your update.' },
        { status: 409 },
      )
  }
  return Response.json({ ok: true })
}
