import { NextRequest, NextResponse } from 'next/server'
import { revalidatePath } from 'next/cache'
import { requireApiRole } from '@/lib/auth/guards'
import { setRepMarketingEnabled } from '@/lib/admin-db'

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ employeeId: string }> },
) {
  const auth = await requireApiRole('marketing')
  if ('error' in auth) return auth.error

  const { employeeId: rawEmployeeId } = await params
  const employeeId = Number(rawEmployeeId)
  if (!Number.isInteger(employeeId) || employeeId <= 0) {
    return NextResponse.json({ error: 'Invalid employee ID' }, { status: 400 })
  }

  let body: unknown
  try {
    body = await req.json()
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 })
  }

  const marketingEnabled =
    typeof body === 'object' && body !== null
      ? (body as { marketing_enabled?: unknown }).marketing_enabled
      : undefined
  if (typeof marketingEnabled !== 'boolean') {
    return NextResponse.json(
      { error: 'marketing_enabled must be a boolean' },
      { status: 400 },
    )
  }

  const updated = await setRepMarketingEnabled(
    employeeId,
    marketingEnabled,
    auth.session.username || null,
  )
  if (updated === null) {
    return NextResponse.json({ error: 'Rep not found' }, { status: 404 })
  }

  revalidatePath('/admin/team/sms')
  revalidatePath('/admin/team/asset-delivery/new')
  revalidatePath('/admin/team/marketing')
  revalidatePath('/admin/team/marketing/campaigns/new')

  return NextResponse.json({
    employee_id: employeeId,
    marketing_enabled: updated,
  })
}
