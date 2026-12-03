import { getPool } from '@/lib/admin-db'
import { hrStaffSession } from '@/lib/hr-workspace'

export async function GET(req: Request) {
  if (!(await hrStaffSession()))
    return Response.json({ error: 'HR access required.' }, { status: 403 })
  const params = new URL(req.url).searchParams
  const search = params.get('q')?.trim().slice(0, 200) || ''
  const offset = Number(params.get('offset') || 0)
  if (!Number.isSafeInteger(offset) || offset < 0)
    return Response.json({ error: 'Invalid page.' }, { status: 400 })
  const { rows } = await getPool().query(
    `SELECT provider_id,recipient,subject,status,
    to_char(last_event AT TIME ZONE 'America/Los_Angeles','YYYY-MM-DD HH24:MI') AS date
    FROM hr_mail_activity WHERE strpos(lower(recipient || ' ' || subject), lower($1))>0 OR $1=''
    ORDER BY last_event DESC, provider_id LIMIT 51 OFFSET $2`,
    [search, offset],
  )
  return Response.json({ items: rows.slice(0, 50), more: rows.length > 50 })
}
