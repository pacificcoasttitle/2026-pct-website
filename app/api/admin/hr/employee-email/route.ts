import { z } from 'zod'
import { getPool } from '@/lib/admin-db'
import { hrStaffSession, personnelRoster } from '@/lib/hr-workspace'
import { generateMarketingCopy, marketingAiFailureResponse } from '@/lib/marketing-ai-client'

const input = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('suggest'),
    purpose: z.enum(['Memo', 'Team morale', 'Holiday reminder']),
    brief: z.string().trim().min(1).max(2000),
  }),
  z.object({
    action: z.literal('send'),
    id: z.string().uuid(),
    subject: z
      .string()
      .trim()
      .min(1)
      .max(180)
      .regex(/^[^\r\n]+$/),
    body: z.string().trim().min(1).max(16000),
    recipients: z
      .array(z.object({ id: z.number().int().positive(), email: z.string().email() }))
      .min(1)
      .max(1000),
  }),
])

export async function POST(req: Request) {
  const session = await hrStaffSession()
  if (!session) return Response.json({ error: 'HR access required.' }, { status: 403 })
  const parsed = input.safeParse(await req.json().catch(() => null))
  if (!parsed.success)
    return Response.json(
      { error: 'Check the message, recipients and field lengths.' },
      { status: 400 },
    )
  const d = parsed.data
  if (d.action === 'suggest') {
    try {
      const draft = await generateMarketingCopy({
        apiKey: process.env.OPENAI_API_KEY || '',
        maxTokens: 850,
        messages: [
          {
            role: 'system',
            content:
              'Draft an internal Pacific Coast Title HR email. First line: subject only. Blank line, then plain text body. Use only facts the author supplied. Leave placeholders for missing dates or policy details. Keep it brief and warm.',
          },
          { role: 'user', content: d.purpose + '\n' + d.brief },
        ],
      })
      const [subject, ...lines] = draft.text.split(/\r?\n/)
      if (!lines.join('').trim())
        return Response.json({ error: 'Try generating another draft.' }, { status: 502 })
      return Response.json({
        subject: subject.replace(/^Subject:\s*/i, ''),
        body: lines.join('\n').trim(),
      })
    } catch (e) {
      const failure = marketingAiFailureResponse(e)
      return Response.json(failure.body, { status: failure.status })
    }
  }
  if (!process.env.SENDGRID_API_KEY?.trim())
    return Response.json({ error: 'Employee email delivery is not configured.' }, { status: 503 })
  const roster = new Map((await personnelRoster()).map((person) => [person.id, person]))
  if (d.recipients.some((r) => !roster.get(r.id)?.active || roster.get(r.id)?.email !== r.email)) {
    return Response.json(
      { error: 'The roster changed. Refresh and review the audience again.' },
      { status: 409 },
    )
  }
  const addresses = [...new Set(d.recipients.map((r) => r.email))]
  const db = getPool()
  const claimed = await db.query(
    `INSERT INTO hr_staff_messages (id,author_id,subject,body,audience,state)
    VALUES ($1,$2,$3,$4,$5,'Pending') ON CONFLICT(id) DO NOTHING RETURNING id`,
    [d.id, session.userId, d.subject, d.body, JSON.stringify(addresses)],
  )
  if (!claimed.rowCount) {
    const prior = await db.query(
      'SELECT state FROM hr_staff_messages WHERE id=$1 AND author_id=$2',
      [d.id, session.userId],
    )
    return Response.json({ state: prior.rows[0]?.state || 'Unconfirmed' })
  }
  let state: string
  try {
    const res = await fetch('https://api.sendgrid.com/v3/mail/send', {
      method: 'POST',
      signal: AbortSignal.timeout(20000),
      headers: {
        Authorization: 'Bearer ' + process.env.SENDGRID_API_KEY.trim(),
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: { email: 'hr@pct.com', name: 'Pacific Coast Title HR' },
        subject: d.subject,
        personalizations: addresses.map((email) => ({ to: [{ email }] })),
        content: [{ type: 'text/plain', value: d.body }],
      }),
    })
    state = res.ok ? 'Accepted' : res.status >= 500 ? 'Unconfirmed' : 'Rejected'
  } catch {
    state = 'Unconfirmed'
  }
  await db.query('UPDATE hr_staff_messages SET state=$2 WHERE id=$1', [d.id, state])
  return Response.json({ state })
}
