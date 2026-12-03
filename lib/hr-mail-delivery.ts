import { getPool } from '@/lib/admin-db'
import { personnelRoster } from '@/lib/hr-workspace'

type Selection = { id: number; email: string }
export async function submitStaffMessage(
  id: string,
  subject: string,
  body: string,
  selected: Selection[],
) {
  const current = new Map((await personnelRoster()).map((e) => [e.id, e]))
  const eligible = selected.filter(
    (r) => current.get(r.id)?.active && current.get(r.id)?.email === r.email,
  )
  const addresses = [...new Set(eligible.map((r) => r.email))]
  const skipped = selected.filter((r) => !eligible.includes(r)).map((r) => r.email)
  let state = 'Skipped'
  if (addresses.length) {
    try {
      const res = await fetch('https://api.sendgrid.com/v3/mail/send', {
        method: 'POST',
        signal: AbortSignal.timeout(15000),
        headers: {
          Authorization: 'Bearer ' + process.env.SENDGRID_API_KEY?.trim(),
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          from: { email: 'hr@pct.com', name: 'Pacific Coast Title HR' },
          subject,
          personalizations: addresses.map((email) => ({ to: [{ email }] })),
          content: [{ type: 'text/plain', value: body }],
        }),
      })
      state = res.ok ? 'Accepted' : res.status >= 500 ? 'Unconfirmed' : 'Rejected'
    } catch {
      state = 'Unconfirmed'
    }
  }
  await getPool().query(
    `UPDATE hr_staff_messages SET state=$2,audience=$3,skipped=$4,submitted_at=now() WHERE id=$1`,
    [id, state, JSON.stringify(addresses), JSON.stringify(skipped)],
  )
  return { state, count: addresses.length }
}

export async function sendDueStaffMessages() {
  if (!process.env.SENDGRID_API_KEY?.trim()) throw new Error('Email delivery is not configured.')
  const db = getPool()
  // Claim before calling the provider so concurrent workers cannot submit the same message.
  const due =
    await db.query(`UPDATE hr_staff_messages SET state='Pending',submitted_at=now() WHERE id IN
    (SELECT id FROM hr_staff_messages WHERE state='Scheduled' AND scheduled_at<=now()
     ORDER BY scheduled_at LIMIT 5 FOR UPDATE SKIP LOCKED)
    RETURNING id,subject,body,selected_employees`)
  await Promise.all(
    due.rows.map((r) => submitStaffMessage(r.id, r.subject, r.body, r.selected_employees)),
  )
  await db.query(`UPDATE hr_staff_messages SET state='Unconfirmed' WHERE state='Pending'
    AND coalesce(submitted_at,created_at)<now()-interval '10 minutes'`)
  return due.rowCount
}

// Import provider events from all HR sender workflows, including onboarding.
// Overlap successive scans to catch indexing delays and later status changes.
export async function syncHrMailActivity() {
  const url = new URL('https://api.sendgrid.com/v3/messages')
  url.searchParams.set('limit', '1000')
  const db = getPool()
  const { rows } = await db.query('SELECT max(last_event) AS latest FROM hr_mail_activity')
  const since = new Date(
    rows[0].latest ? new Date(rows[0].latest).getTime() - 3600000 : Date.now() - 7 * 86400000,
  )
  async function syncRange(start: number, end: number): Promise<void> {
    url.searchParams.set(
      'query',
      `from_email="hr@pct.com" AND last_event_time BETWEEN TIMESTAMP "${new Date(start).toISOString()}" AND TIMESTAMP "${new Date(end).toISOString()}"`,
    )
    const res = await fetch(url, {
      cache: 'no-store',
      signal: AbortSignal.timeout(12000),
      headers: { Authorization: 'Bearer ' + process.env.SENDGRID_API_KEY },
    })
    if (!res.ok) throw new Error('Delivery activity service returned ' + res.status)
    const { messages } = await res.json()
    if (messages.length === 1000 && end - start > 1000) {
      const mid = Math.floor((start + end) / 2)
      await syncRange(start, mid)
      await syncRange(mid, end)
      return
    }
    await db.query(
      `INSERT INTO hr_mail_activity(provider_id,recipient,subject,status,last_event)
      SELECT msg_id,to_email,coalesce(subject,''),status,last_event_time FROM jsonb_to_recordset($1::jsonb)
      AS m(msg_id text,to_email text,subject text,status text,last_event_time timestamptz)
      ON CONFLICT(provider_id) DO UPDATE SET status=excluded.status,last_event=excluded.last_event
      WHERE hr_mail_activity.last_event<=excluded.last_event`,
      [JSON.stringify(messages)],
    )
  }
  await syncRange(since.getTime(), Date.now())
}
