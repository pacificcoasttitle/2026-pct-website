import { verifyCronAuth } from '@/lib/cron-auth'
import { sendDueStaffMessages, syncHrMailActivity } from '@/lib/hr-mail-delivery'

export const dynamic = 'force-dynamic'
export const maxDuration = 60
export async function GET(req: Request) {
  if (!verifyCronAuth(req)) return Response.json({ error: 'Unauthorized' }, { status: 401 })
  const processed = await sendDueStaffMessages()
  await syncHrMailActivity()
  return Response.json({ processed })
}
