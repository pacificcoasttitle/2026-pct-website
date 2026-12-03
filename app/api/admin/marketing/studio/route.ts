import { NextRequest, NextResponse } from 'next/server'
import { requireApiRole } from '@/lib/auth/guards'
import {
  createEmailCampaignLog,
  getEmailCampaignLogs,
  getEmailTemplates,
  upsertEmailTemplate,
  seedDefaultTemplates,
  getEmployeeAdminBySlug,
} from '@/lib/admin-db'
import { replaceMergeTags } from '@/lib/marketing-mailchimp'

export const runtime = 'nodejs'

/* ─── Mailchimp Basic Auth (official pattern) ─────────────────── */
function mcAuthHeader(apiKey: string) {
  return `Basic ${Buffer.from(`any:${apiKey}`).toString('base64')}`
}

/* Merge-tag substitution is centralized in lib/marketing-mailchimp.ts
 * (replaceMergeTags) so the rep photo resolves through the shared
 * resolvePhotoUrl() — no render path can ship a base-less <img src>. */

/* ─── GET — templates + campaigns ─────────────────────────────── */
export async function GET() {
  const auth = await requireApiRole('marketing')
  if ('error' in auth) return auth.error
  // Seed 4 default templates on first load
  await seedDefaultTemplates()
  const [templates, campaigns] = await Promise.all([
    getEmailTemplates(),
    getEmailCampaignLogs(100),
  ])
  return NextResponse.json({ templates, campaigns })
}

/* ─── POST — save-template | create-campaign ──────────────────── */
export async function POST(req: NextRequest) {
  const auth = await requireApiRole('marketing')
  if ('error' in auth) return auth.error

  try {
    const body = await req.json()
    const action = String(body.action || '')

    /* ── Save template ──────────────────────────────────────────── */
    if (action === 'save-template') {
      const name = String(body.name || '').trim()
      const subject = String(body.subject || '').trim()
      const html_content = String(body.html_content || '')
      if (!name || !subject || !html_content) {
        return NextResponse.json({ error: 'Name, subject, and html content are required' }, { status: 400 })
      }
      const actor = auth.session.username || null
      const template = await upsertEmailTemplate({
        id: body.id ? Number(body.id) : undefined,
        name,
        subject,
        preheader: String(body.preheader || ''),
        html_content,
        thumbnail_url: String(body.thumbnail_url || ''),
        category: body.category ? String(body.category) : undefined,
        actor: actor || undefined,
      })
      return NextResponse.json({ success: true, template })
    }

    /* ── Create Mailchimp campaign ──────────────────────────────── */
    if (action === 'create-campaign') {
      const apiKey = process.env.MAILCHIMP_API_KEY
      const server = process.env.MAILCHIMP_SERVER
      if (!apiKey || !server) {
        return NextResponse.json({ error: 'Mailchimp not configured' }, { status: 500 })
      }

      const campaignName = String(body.campaignName || '').trim()
      const fromName     = String(body.fromName || 'Pacific Coast Title').trim()
      const replyTo      = String(body.replyTo || 'info@pct.com').trim()
      const audienceId   = String(body.audienceId || '').trim()
      const subject      = String(body.subject || '').trim()
      const preheader    = String(body.preheader || '').trim()
      const rawHtml      = String(body.html_content || '')
      const templateId   = body.templateId ? Number(body.templateId) : undefined
      const sendNow      = Boolean(body.sendNow)
      const repSlug      = String(body.repSlug || '').trim()

      if (!campaignName || !audienceId || !subject || !rawHtml) {
        return NextResponse.json({ error: 'Campaign name, audience, subject, and html are required' }, { status: 400 })
      }

      // A campaign must resolve to a live rep record so the marketing-owned
      // No Marketing preference cannot be bypassed with a raw audience ID.
      if (!repSlug) {
        return NextResponse.json({ error: 'repSlug is required' }, { status: 400 })
      }
      const rep = await getEmployeeAdminBySlug(repSlug)
      if (!rep) {
        return NextResponse.json({ error: 'Rep not found' }, { status: 404 })
      }
      if (!rep.active) {
        return NextResponse.json(
          { error: `${rep.name} is inactive` },
          { status: 409 },
        )
      }
      if (!rep.marketing_enabled) {
        return NextResponse.json(
          { error: `${rep.name} is marked No Marketing` },
          { status: 409 },
        )
      }
      if ((rep.mailchimp_audience_id || '').trim() !== audienceId) {
        return NextResponse.json(
          { error: 'Audience does not match the selected rep' },
          { status: 400 },
        )
      }
      const html = replaceMergeTags(rawHtml, rep)

      // ── 1. Create campaign ────────────────────────────────────
      const createRes = await fetch(`https://${server}.api.mailchimp.com/3.0/campaigns`, {
        method: 'POST',
        headers: {
          Authorization: mcAuthHeader(apiKey),
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          type: 'regular',
          recipients: { list_id: audienceId },
          settings: {
            subject_line: subject,
            preview_text: preheader || undefined,   // ← preheader now reaches Mailchimp
            title: campaignName,
            from_name: fromName,
            reply_to: replyTo,
          },
          tracking: {
            opens: true,
            html_clicks: true,
            text_clicks: true,
          },
        }),
      })
      const createData = await createRes.json()
      if (!createRes.ok) {
        return NextResponse.json({ error: createData.detail || 'Failed to create campaign' }, { status: createRes.status })
      }

      const campaignId = String(createData.id)
      const webId      = String(createData.web_id ?? '')

      // ── 2. Set campaign content ───────────────────────────────
      const contentRes = await fetch(`https://${server}.api.mailchimp.com/3.0/campaigns/${campaignId}/content`, {
        method: 'PUT',
        headers: {
          Authorization: mcAuthHeader(apiKey),
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ html }),
      })
      const contentData = await contentRes.json()
      if (!contentRes.ok) {
        return NextResponse.json({ error: contentData.detail || 'Failed to set campaign content' }, { status: contentRes.status })
      }

      // ── 3. Optionally send immediately ────────────────────────
      let status = 'draft'
      if (sendNow) {
        const sendRes = await fetch(`https://${server}.api.mailchimp.com/3.0/campaigns/${campaignId}/actions/send`, {
          method: 'POST',
          headers: {
            Authorization: mcAuthHeader(apiKey),
            'Content-Type': 'application/json',
          },
        })
        if (!sendRes.ok) {
          const sendData = await sendRes.json()
          return NextResponse.json({ error: sendData.detail || 'Failed to send campaign' }, { status: sendRes.status })
        }
        status = 'sent'
      }

      // ── 4. Log in our database ────────────────────────────────
      const log = await createEmailCampaignLog({
        name: campaignName,
        subject,
        audience_id: audienceId,
        template_id: templateId,
        mailchimp_campaign_id: campaignId,
        mailchimp_web_id: webId || null,
        status,
        notes: sendNow ? 'Sent immediately from Team Admin' : 'Draft created from Team Admin',
      })

      // ── Use configured server in admin URL (not hardcoded) ────
      return NextResponse.json({
        success: true,
        campaignId,
        webId,
        status,
        editUrl: webId ? `https://${server}.admin.mailchimp.com/campaigns/edit?id=${webId}` : null,
        log,
      })
    }

    return NextResponse.json({ error: 'Unsupported action' }, { status: 400 })
  } catch (err) {
    console.error('Marketing Studio API error:', err)
    return NextResponse.json({ error: 'Server error' }, { status: 500 })
  }
}
