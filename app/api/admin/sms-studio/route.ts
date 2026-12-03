import { NextRequest, NextResponse } from 'next/server'
import { requireApiRole } from '@/lib/auth/guards'
import { sendSingleSms } from '@/lib/render-sms'
import {
  getSmsEmployees,
  recordSmsSendLog,
  smsPhoneLast4,
  type SmsEmployee,
} from '@/lib/admin-db'

export const maxDuration = 300
export const runtime = 'nodejs'

function defaultPreviewMode() {
  return process.env.RENDER_SMS_PREVIEW_MODE === 'true'
}

function defaultTestPhone() {
  return process.env.RENDER_SMS_TEST_PHONE || undefined
}

function deliveryPhone(value: string): string {
  const digits = value.replace(/\D/g, '')
  if (digits.length === 10) return '+1' + digits
  if (digits.length === 11 && digits.startsWith('1')) return '+' + digits
  return value
}

/** Match the SMS Studio phone preview: "Hi {first_name}! {message}". */
function withRepGreeting(message: string, firstName: string | null | undefined): string {
  const body = message.trim()
  const name = (firstName || '').trim()
  if (!body || !name) return body

  // Avoid double-greeting if the admin already typed it.
  const already =
    new RegExp(`^hi\\s+${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*[!,]?\\s*`, 'i')
  if (already.test(body)) return body

  return `Hi ${name}! ${body}`
}

export async function GET() {
  const auth = await requireApiRole('sms')
  if ('error' in auth) return auth.error

  return NextResponse.json({
    serviceUrl: process.env.RENDER_API_URL || 'https://main-website-files.onrender.com',
    defaultPreviewMode: defaultPreviewMode(),
    defaultTestPhone: defaultTestPhone() ?? null,
  })
}

export async function POST(req: NextRequest) {
  const auth = await requireApiRole('sms')
  if ('error' in auth) return auth.error

  try {
    const body = await req.json()
    const mode = body.mode === 'text' ? 'text' : 'mms'
    const sendModeRaw = String(body.send_mode || '').trim() || null
    const message = String(body.message || '').trim()
    const preview_mode =
      typeof body.preview_mode === 'boolean' ? body.preview_mode : defaultPreviewMode()
    const test_phone = String(body.test_phone || defaultTestPhone() || '').trim() || undefined
    const actor = auth.session.username ?? null

    if (!message) {
      return NextResponse.json({ error: 'Message is required' }, { status: 400 })
    }

    const single_rep_slug = String(body.single_rep_slug || '').trim() || undefined

    if (preview_mode && !test_phone) {
      return NextResponse.json({ error: 'Enter a test phone for preview delivery.' }, { status: 400 })
    }

    const images: string[] = Array.isArray(body.imageUrls) ? body.imageUrls : []
    if (mode === 'mms' && (!images.length || images.some(url => typeof url !== 'string' || !url.trim()))) {
      return NextResponse.json({ error: 'Select an image for each picture message.' }, { status: 400 })
    }

    const eligible = (await getSmsEmployees()).filter(rep => rep.active && rep.marketing_enabled)
    const bySlug = new Map(eligible.map(rep => [rep.slug, rep]))
    type Target = { rep: SmsEmployee; image?: string }
    const targets: Target[] = []
    if (single_rep_slug) {
      const rep = bySlug.get(single_rep_slug)
      if (!rep) return NextResponse.json({ error: 'This rep is no longer eligible for marketing.' }, { status: 409 })
      if (mode === 'text') targets.push({ rep })
      else for (const image of images) targets.push({ rep, image })
    } else if (mode === 'mms' && !body.send_to_all) {
      const slugs = body.imageRepSlugs
      if (!Array.isArray(slugs) || slugs.length !== images.length) {
        return NextResponse.json({ error: 'Select a rep for each image and send again.' }, { status: 400 })
      }
      for (const [index, image] of images.entries()) {
        const rep = bySlug.get(slugs[index])
        if (!rep) return NextResponse.json({ error: 'An assigned rep is no longer eligible for marketing.' }, { status: 409 })
        targets.push({ rep, image })
      }
    } else {
      for (const rep of eligible) targets.push({ rep, image: mode === 'mms' ? images[0] : undefined })
    }
    if (!targets.length) return NextResponse.json({ error: 'No eligible reps to send to.' }, { status: 409 })

    // Address each message explicitly. The relay's bulk endpoints use their own roster.
    async function deliver({ rep, image }: Target) {
      const phone = test_phone || rep.mobile
      let error: string | null = null
      try {
        if (!phone) throw new Error('No mobile number on file.')
        const result = await sendSingleSms({
          phone: deliveryPhone(phone), message: withRepGreeting(message, rep.first_name), image_url: image, preview_mode, test_phone,
        })
        if (!result.success) throw new Error(result.error || 'Delivery failed.')
      } catch (err) {
        error = err instanceof Error ? err.message : 'Delivery failed.'
      }
      return {
        rep_slug: rep.slug, rep_name: rep.name, sms_code: rep.sms_code,
        phone_last4: smsPhoneLast4(phone), status: error ? 'failed' : 'sent', error,
      }
    }

    const deliveries = preview_mode ? targets.slice(0, 1) : targets
    const recipients = []
    for (let i = 0; i < deliveries.length; i += 5) {
      recipients.push(...await Promise.all(deliveries.slice(i, i + 5).map(deliver)))
    }
    const successful = recipients.filter(r => r.status === 'sent').length
    const summary = {
      success: successful > 0, total: recipients.length, successful, failed: recipients.length - successful,
      error: successful ? null : recipients[0].error, recipients,
    }
    const log_id = await recordSmsSendLog({
      ...summary, mode: mode === 'text' && single_rep_slug ? 'single-text' : mode,
      send_mode: sendModeRaw ?? (single_rep_slug ? 'single' : mode === 'mms' && !body.send_to_all ? 'per-image' : 'all'),
      preview_mode, test_phone: test_phone ?? null, message, image_urls: mode === 'mms' ? images : null,
      raw_response: summary, actor,
    })
    return NextResponse.json({ ...summary, log_id }, { status: summary.success ? 200 : 502 })
  } catch (err) {
    console.error('SMS Studio API error:', err)
    return NextResponse.json({ error: 'Server error' }, { status: 500 })
  }
}
