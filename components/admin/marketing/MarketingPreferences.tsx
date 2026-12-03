'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { Ban, CheckCircle2, Loader2 } from 'lucide-react'
import { Switch } from '@/components/ui/switch'

export interface MarketingPreferenceRep {
  id: number
  name: string
  sms_code: string | null
  mailchimp_audience_id: string | null
  marketing_enabled: boolean
}

export function MarketingPreferences({
  reps: initialReps,
}: {
  reps: MarketingPreferenceRep[]
}) {
  const router = useRouter()
  const [reps, setReps] = useState(initialReps)
  const [savingId, setSavingId] = useState<number | null>(null)
  const [error, setError] = useState('')

  async function setNoMarketing(rep: MarketingPreferenceRep, noMarketing: boolean) {
    setSavingId(rep.id)
    setError('')
    try {
      const response = await fetch(
        `/api/admin/marketing/rep-preferences/${rep.id}`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ marketing_enabled: !noMarketing }),
        },
      )
      const payload = await response.json()
      if (!response.ok) {
        throw new Error(payload.error || 'Could not update marketing preference')
      }
      setReps((current) =>
        current.map((item) =>
          item.id === rep.id
            ? { ...item, marketing_enabled: payload.marketing_enabled }
            : item,
        ),
      )
      router.refresh()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update marketing preference')
    } finally {
      setSavingId(null)
    }
  }

  return (
    <div>
      {error && (
        <div className="border-b border-red-100 bg-red-50 px-5 py-2.5 text-xs text-red-700">
          {error}
        </div>
      )}
      <div className="divide-y divide-gray-50">
        {reps.map((rep) => {
          const noMarketing = !rep.marketing_enabled
          const saving = savingId === rep.id
          return (
            <div
              key={rep.id}
              className={`flex items-center justify-between gap-4 px-5 py-3 ${
                noMarketing ? 'bg-red-50/50' : 'hover:bg-gray-50/40'
              }`}
            >
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="truncate text-sm font-medium text-[#03374f]">
                    {rep.name}
                  </span>
                  {noMarketing ? (
                    <span className="inline-flex items-center gap-1 rounded-full bg-red-100 px-2 py-0.5 text-[10px] font-semibold text-red-700">
                      <Ban className="h-3 w-3" />
                      No Marketing
                    </span>
                  ) : (
                    <CheckCircle2 className="h-3.5 w-3.5 flex-shrink-0 text-emerald-500" />
                  )}
                </div>
                <div className="mt-0.5 flex flex-wrap gap-x-3 text-[11px] text-gray-400">
                  <span>{rep.sms_code || 'No C-code'}</span>
                  <span>
                    {rep.mailchimp_audience_id ? 'Mailchimp connected' : 'No Mailchimp audience'}
                  </span>
                </div>
              </div>

              <label className="flex flex-shrink-0 items-center gap-2 text-xs font-medium text-gray-600">
                {saving && <Loader2 className="h-3.5 w-3.5 animate-spin text-gray-400" />}
                No Marketing
                <Switch
                  checked={noMarketing}
                  disabled={savingId !== null}
                  onCheckedChange={(checked) => setNoMarketing(rep, checked)}
                  aria-label={`No Marketing for ${rep.name}`}
                  className="data-[state=checked]:bg-red-600"
                />
              </label>
            </div>
          )
        })}
      </div>
    </div>
  )
}
