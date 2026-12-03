// ============================================================
// PCT Admin — database query helpers (Node.js runtime only)
// ============================================================

import { Pool } from 'pg'
import { randomUUID } from 'node:crypto'
import type { Employee } from '@/types/employee'
import {
  expandRecurrenceInWindow,
  RECURRENCE_PATTERNS,
  type RecurrencePattern,
} from '@/lib/marketing-recurrence'
import { ASSET_DELIVERY_HTML } from '@/lib/email-templates/asset-delivery'
import { signOnboardingToken, verifyOnboardingToken, hashToken } from '@/lib/onboarding-token'
import {
  signHrOnboardingToken,
  verifyHrOnboardingToken,
  hashHrOnboardingToken,
} from '@/lib/hr-onboarding-token'
import { maybeSyncHrEmployeeDown } from '@/lib/hr-sync/sync-down'
import {
  REP_WEEK_AHEAD_TEMPLATE,
  renderRepWeekAhead,
  buildRepWeekAheadSubject,
} from '@/lib/email-templates/rep-week-ahead'
import type { MarketingRecapContext } from '@/types/marketing-recap'
import { getCampaignReport } from '@/lib/marketing-mailchimp'
import { CORPORATE_STANDARD_HTML } from '@/lib/signature-templates/corporate-standard'
import {
  HOLIDAY_GREETING_HTML,
  HOLIDAY_GREETING_META,
} from '@/lib/email-templates/holiday-greeting'
import {
  PRODUCT_SPOTLIGHT_HTML,
  PRODUCT_SPOTLIGHT_META,
} from '@/lib/email-templates/product-spotlight'
import {
  TITLE_INDUSTRY_NEWS_HTML,
  TITLE_INDUSTRY_NEWS_META,
} from '@/lib/email-templates/title-industry-news'
import {
  MARKET_UPDATE_HTML,
  MARKET_UPDATE_META,
} from '@/lib/email-templates/market-update'

let _pool: Pool | null = null
export function getPool(): Pool {
  if (!_pool) {
    _pool = new Pool({
      connectionString: process.env.DATABASE_URL,
      ssl: { rejectUnauthorized: false },
      max: 5,
    })
  }
  return _pool
}

// ── Auth ──────────────────────────────────────────────────────

export interface AdminUser {
  id:            number
  username:      string
  email:         string
  password_hash: string
  role:          string
  office_id:     number | null
  first_name:    string | null
  last_name:     string | null
  active:        boolean
}

export async function getAdminByUsername(username: string): Promise<AdminUser | null> {
  const db = getPool()
  const res = await db.query(
    `SELECT id, username, email, password_hash, role, office_id, first_name, last_name, active
     FROM vcard_admin_users WHERE username = $1 LIMIT 1`,
    [username]
  )
  return res.rows[0] ?? null
}

export async function updateLastLogin(userId: number): Promise<void> {
  await getPool().query(
    `UPDATE vcard_admin_users SET last_login = NOW() WHERE id = $1`,
    [userId]
  )
}

// ── Dashboard Stats ───────────────────────────────────────────

export interface DashboardStats {
  totalEmployees:   number
  activeEmployees:  number
  websiteActive:    number
  byOffice:         { name: string; count: number }[]
  byDept:           { name: string; color: string; count: number }[]
  topViewed:        { slug: string; name: string; views: number }[]
  farmRequests:     number
}

export async function getDashboardStats(): Promise<DashboardStats> {
  const db = getPool()

  const [total, active, website, byOffice, byDept, topViewed, farm] = await Promise.all([
    db.query(`SELECT COUNT(*) FROM vcard_employees`),
    db.query(`SELECT COUNT(*) FROM vcard_employees WHERE active = true`),
    db.query(`SELECT COUNT(*) FROM vcard_employees WHERE active = true AND website_active = true`),
    db.query(`
      SELECT o.name, COUNT(e.id)::int AS count
      FROM vcard_offices o
      LEFT JOIN vcard_employees e ON e.office_id = o.id AND e.active = true
      GROUP BY o.id, o.name ORDER BY o.name
    `),
    db.query(`
      SELECT d.name, d.color, COUNT(e.id)::int AS count
      FROM vcard_departments d
      LEFT JOIN vcard_employees e ON e.department_id = d.id AND e.active = true
      GROUP BY d.id, d.name, d.color ORDER BY count DESC
    `),
    db.query(`
      SELECT slug, first_name || ' ' || last_name AS name, view_count AS views
      FROM vcard_employees WHERE active = true
      ORDER BY view_count DESC LIMIT 5
    `),
    db.query(`SELECT COUNT(*) FROM vcard_farm_requests WHERE status = 'pending'`),
  ])

  return {
    totalEmployees:  parseInt(total.rows[0].count),
    activeEmployees: parseInt(active.rows[0].count),
    websiteActive:   parseInt(website.rows[0].count),
    byOffice:        byOffice.rows,
    byDept:          byDept.rows,
    topViewed:       topViewed.rows,
    farmRequests:    parseInt(farm.rows[0].count),
  }
}

// ── Employees (admin view — includes inactive) ────────────────

let _marketingRepPreferencesReady = false

/**
 * Marketing-owned rep eligibility. This deliberately lives outside the
 * HR-owned employee fields so HR sync can never turn marketing back on.
 * A missing row means enabled, preserving existing behavior.
 */
export async function ensureMarketingRepPreferences(): Promise<void> {
  if (_marketingRepPreferencesReady) return
  await getPool().query(`
    CREATE TABLE IF NOT EXISTS marketing_rep_preferences (
      employee_id       INTEGER PRIMARY KEY REFERENCES vcard_employees(id) ON DELETE CASCADE,
      marketing_enabled BOOLEAN NOT NULL DEFAULT true,
      updated_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_by        TEXT
    )
  `)
  _marketingRepPreferencesReady = true
}

let _assetEmailPreferenceReady = false
export async function ensureAssetEmailPreference(): Promise<void> {
  if (_assetEmailPreferenceReady) return
  await ensureMarketingRepPreferences()
  await getPool().query(`ALTER TABLE marketing_rep_preferences
    ADD COLUMN IF NOT EXISTS asset_email_enabled BOOLEAN NOT NULL DEFAULT true`)
  _assetEmailPreferenceReady = true
}

export async function getRepAssetEmailEnabled(employeeId: number): Promise<boolean | null> {
  await ensureAssetEmailPreference()
  const result = await getPool().query(
    `SELECT COALESCE(p.asset_email_enabled, true) AS enabled
     FROM vcard_employees e LEFT JOIN marketing_rep_preferences p ON p.employee_id = e.id
     WHERE e.id = $1`, [employeeId],
  )
  return result.rows[0]?.enabled ?? null
}

export async function setRepAssetEmailEnabled(employeeId: number, enabled: boolean, actor: string): Promise<boolean | null> {
  await ensureAssetEmailPreference()
  const result = await getPool().query(
    `INSERT INTO marketing_rep_preferences (employee_id, asset_email_enabled, updated_by)
     SELECT id, $2, $3 FROM vcard_employees WHERE id = $1
     ON CONFLICT (employee_id) DO UPDATE SET asset_email_enabled = EXCLUDED.asset_email_enabled,
       updated_at = NOW(), updated_by = EXCLUDED.updated_by
     RETURNING asset_email_enabled`, [employeeId, enabled, actor],
  )
  return result.rows[0]?.asset_email_enabled ?? null
}

export async function setRepMarketingEnabled(
  employeeId: number,
  enabled: boolean,
  actor?: string | null,
): Promise<boolean | null> {
  await ensureMarketingRepPreferences()
  const res = await getPool().query(
    `INSERT INTO marketing_rep_preferences (
       employee_id, marketing_enabled, updated_at, updated_by
     )
     SELECT id, $2, NOW(), $3
       FROM vcard_employees
      WHERE id = $1
     ON CONFLICT (employee_id) DO UPDATE
       SET marketing_enabled = EXCLUDED.marketing_enabled,
           updated_at        = NOW(),
           updated_by        = EXCLUDED.updated_by
     RETURNING marketing_enabled`,
    [employeeId, enabled, actor || null],
  )
  return res.rows[0]?.marketing_enabled ?? null
}

export async function isRepMarketingEnabled(employeeId: number): Promise<boolean> {
  await ensureMarketingRepPreferences()
  const res = await getPool().query(
    `SELECT COALESCE(p.marketing_enabled, true) AS marketing_enabled
       FROM vcard_employees e
       LEFT JOIN marketing_rep_preferences p ON p.employee_id = e.id
      WHERE e.id = $1
      LIMIT 1`,
    [employeeId],
  )
  return res.rows[0]?.marketing_enabled !== false
}

const ADMIN_COLS = `
  e.id, e.slug, e.first_name, e.last_name,
  e.first_name || ' ' || e.last_name AS name,
  e.title, e.department_id, e.office_id,
  e.email, e.phone, e.mobile, e.sms_code,
  e.bio, e.photo_url, e.languages, e.specialties,
  e.linkedin, e.theme_color,
  e.active, e.featured, e.sales_manager, e.website_active,
  e.website_bio, e.website_specialties,
  e.mailchimp_form_code, e.mailchimp_audience_id,
  e.website_hero_image, e.website_custom_title, e.website_meta_description,
  e.view_count, e.save_count,
  e.facebook, e.instagram, e.twitter, e.website,
  COALESCE(mp.marketing_enabled, true) AS marketing_enabled,
  e.created_at, e.updated_at,
  o.name AS office_name,
  d.name AS dept_name, d.color AS dept_color
`

export interface AdminEmployee {
  id:                      number
  slug:                    string
  first_name:              string
  last_name:               string
  name:                    string
  title:                   string | null
  department_id:           number | null
  office_id:               number | null
  email:                   string | null
  phone:                   string | null
  mobile:                  string | null
  // sms_code: TEXT, nullable. Format: C-<n> (e.g., 'C-4', 'C-28').
  // IMPORTANT: NOT unique. Multiple reps may share a code when they
  // form a "team account" (e.g., Lopez team: Hugo, Jesse, Izzy all
  // share C-4). Lookups by sms_code resolve to the lowest-id active
  // holder, who is treated as the senior team rep. Email delivery
  // uses that senior rep's email. See Asset Delivery + SMS Studio
  // for the team-code lookup pattern.
  sms_code:                string | null
  bio:                     string | null
  photo_url:               string | null
  languages:               string | null
  specialties:             string | null
  linkedin:                string | null
  theme_color:             string | null
  active:                  boolean
  featured:                boolean
  sales_manager:           boolean
  website_active:          boolean
  website_bio:             string | null
  website_specialties:     string | null
  mailchimp_form_code:     string | null
  mailchimp_audience_id:   string | null
  website_hero_image:      string | null
  website_custom_title:    string | null
  website_meta_description: string | null
  view_count:              number
  save_count:              number
  facebook:                string | null
  instagram:               string | null
  twitter:                 string | null
  website:                 string | null
  marketing_enabled:       boolean
  created_at:              string
  updated_at:              string
  office_name:             string | null
  dept_name:               string | null
  dept_color:              string | null
}

export async function getAllEmployeesAdmin(): Promise<AdminEmployee[]> {
  await ensureMarketingRepPreferences()
  const db = getPool()
  const res = await db.query(`
    SELECT ${ADMIN_COLS}
    FROM vcard_employees e
    LEFT JOIN vcard_offices o ON o.id = e.office_id
    LEFT JOIN vcard_departments d ON d.id = e.department_id
    LEFT JOIN marketing_rep_preferences mp ON mp.employee_id = e.id
    ORDER BY e.active DESC, e.first_name ASC, e.last_name ASC
  `)
  return res.rows
}

export async function getEmployeeAdminBySlug(slug: string): Promise<AdminEmployee | null> {
  await ensureMarketingRepPreferences()
  const db = getPool()
  const res = await db.query(`
    SELECT ${ADMIN_COLS}
    FROM vcard_employees e
    LEFT JOIN vcard_offices o ON o.id = e.office_id
    LEFT JOIN vcard_departments d ON d.id = e.department_id
    LEFT JOIN marketing_rep_preferences mp ON mp.employee_id = e.id
    WHERE e.slug = $1 LIMIT 1
  `, [slug])
  return res.rows[0] ?? null
}

export async function getEmployeeAdminById(id: number): Promise<AdminEmployee | null> {
  await ensureMarketingRepPreferences()
  const db = getPool()
  const res = await db.query(`
    SELECT ${ADMIN_COLS}
    FROM vcard_employees e
    LEFT JOIN vcard_offices o ON o.id = e.office_id
    LEFT JOIN vcard_departments d ON d.id = e.department_id
    LEFT JOIN marketing_rep_preferences mp ON mp.employee_id = e.id
    WHERE e.id = $1 LIMIT 1
  `, [id])
  return res.rows[0] ?? null
}

export interface PreviewRecipientRep {
  email: string
  name:  string
}

/**
 * Recipients for the "Send preview to reps" side-channel. Mirrors the
 * Sales Reps admin page (/admin/team/employees), whose default view shows
 * `active = true` employees (the status toggle defaults to 'active', no
 * sales_manager / website_active requirement). We additionally require a
 * usable email and exclude anyone marked No Marketing. Skips are partitioned
 * by reason so callers can report them.
 */
export async function getPreviewRecipientReps(): Promise<{
  recipients:          PreviewRecipientRep[]
  skippedNoEmail:      number
  skippedNoMarketing:  number
}> {
  await ensureMarketingRepPreferences()
  const db = getPool()
  const res = await db.query(`
    SELECT
      TRIM(COALESCE(e.email, ''))                        AS email,
      TRIM(e.first_name || ' ' || e.last_name)           AS name,
      COALESCE(mp.marketing_enabled, true)                AS marketing_enabled
    FROM vcard_employees e
    LEFT JOIN marketing_rep_preferences mp ON mp.employee_id = e.id
    WHERE e.active = true
    ORDER BY e.last_name ASC, e.first_name ASC
  `)
  const recipients: PreviewRecipientRep[] = []
  let skippedNoEmail = 0
  let skippedNoMarketing = 0
  for (const row of res.rows as Array<{
    email: string
    name: string
    marketing_enabled: boolean
  }>) {
    if (!row.marketing_enabled) {
      skippedNoMarketing++
      continue
    }
    const email = (row.email || '').trim()
    if (!email) {
      skippedNoEmail++
      continue
    }
    recipients.push({ email, name: (row.name || '').trim() || email })
  }
  return { recipients, skippedNoEmail, skippedNoMarketing }
}

export interface EmployeeUpdatePayload {
  first_name?:              string
  last_name?:               string
  title?:                   string
  email?:                   string
  phone?:                   string
  mobile?:                  string
  bio?:                     string
  photo_url?:               string
  languages?:               string
  specialties?:             string
  linkedin?:                string
  facebook?:                string
  instagram?:               string
  twitter?:                 string
  website?:                 string
  office_id?:               number | null
  department_id?:           number | null
  active?:                  boolean
  featured?:                boolean
  sales_manager?:           boolean
  website_active?:          boolean
  website_bio?:             string
  website_specialties?:     string
  website_custom_title?:    string
  website_meta_description?: string
  mailchimp_audience_id?:   string
  mailchimp_form_code?:     string
  // Sales/marketing routing key (C-<n>). Not HR-shared identity.
  // Blank/null allowed; NO uniqueness check on update (team codes OK).
  sms_code?:                string | null
}

export async function updateEmployee(slug: string, data: EmployeeUpdatePayload): Promise<AdminEmployee | null> {
  const db    = getPool()
  const keys  = Object.keys(data) as (keyof EmployeeUpdatePayload)[]
  if (keys.length === 0) return getEmployeeAdminBySlug(slug)

  const sets   = keys.map((k, i) => `${k} = $${i + 2}`).join(', ')
  const values = keys.map((k) => data[k])

  await db.query(
    `UPDATE vcard_employees SET ${sets}, updated_at = NOW() WHERE slug = $1`,
    [slug, ...values]
  )
  return getEmployeeAdminBySlug(slug)
}

// ── Create a new employee ─────────────────────────────────────

/** Slugify a display name for vcard_employees.slug (exported for Layer 2). */
export function slugify(input: string): string {
  return input
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')   // strip diacritics
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)/g, '')
    .slice(0, 60) || 'employee'
}

/** Find a free vcard slug, appending -2/-3/… on collision (exported for Layer 2). */
export async function ensureUniqueSlug(base: string): Promise<string> {
  const db = getPool()
  let slug = base
  let n    = 1
  // Loop until we find a free slug. Bounded to avoid pathological cases.
  while (n < 100) {
    const res = await db.query(`SELECT 1 FROM vcard_employees WHERE slug = $1 LIMIT 1`, [slug])
    if (res.rowCount === 0) return slug
    n += 1
    slug = `${base}-${n}`
  }
  // Fallback: append a timestamp suffix
  return `${base}-${Date.now()}`
}

/**
 * Default bio template used during initial setup of a new employee.
 * Uses {first_name} placeholder so the marketing team can fine-tune
 * the wording later from the edit screen.
 */
export const DEFAULT_EMPLOYEE_BIO =
  "{first_name} is dedicated to helping real estate agents and lending partners across Southern California grow their business with Pacific Coast Title. With a hands-on approach and deep knowledge of the title and escrow process, {first_name} makes sure your clients feel supported from contract to close — every time."

export function renderDefaultBio(firstName: string): string {
  const name = (firstName || '').trim() || 'Your rep'
  return DEFAULT_EMPLOYEE_BIO.replace(/\{first_name\}/g, name)
}

export interface CreateEmployeeInput {
  first_name:     string
  last_name:      string
  title?:         string
  email?:         string
  mobile?:        string
  phone?:         string
  office_id?:     number | null
  department_id?: number | null
  sms_code?:      string
  active?:        boolean
  sales_manager?: boolean
  website_active?: boolean
  bio?:           string
  website_bio?:   string
  photo_url?:     string
}

export async function createEmployee(input: CreateEmployeeInput): Promise<AdminEmployee> {
  const db = getPool()
  const first = input.first_name.trim()
  const last  = input.last_name.trim()
  if (!first || !last) throw new Error('first_name and last_name are required')

  const slug = await ensureUniqueSlug(slugify(`${first}-${last}`))

  // Optional sms_code uniqueness check (not enforced at DB level historically).
  if (input.sms_code && input.sms_code.trim()) {
    const code = input.sms_code.trim().toUpperCase()
    const dup  = await db.query(
      `SELECT slug FROM vcard_employees WHERE UPPER(sms_code) = $1 LIMIT 1`,
      [code],
    )
    if (dup.rowCount && dup.rowCount > 0) {
      throw new Error(`SMS code ${code} is already used by ${dup.rows[0].slug}`)
    }
  }

  const cols: string[] = ['slug', 'first_name', 'last_name']
  const vals: unknown[] = [slug, first, last]
  function add(col: string, value: unknown) {
    if (value === undefined || value === null || value === '') return
    cols.push(col)
    vals.push(value)
  }
  add('title',          input.title?.trim())
  add('email',          input.email?.trim())
  add('mobile',         input.mobile?.trim())
  add('phone',          input.phone?.trim())
  add('office_id',      input.office_id ?? undefined)
  add('department_id',  input.department_id ?? undefined)
  add('sms_code',       input.sms_code?.trim().toUpperCase())
  add('photo_url',      input.photo_url?.trim())

  // Default the bio (and its public-website mirror) so new reps don't
  // have a blank profile while marketing finishes the polished copy.
  const bio = (input.bio && input.bio.trim()) || renderDefaultBio(first)
  add('bio', bio)
  add('website_bio', (input.website_bio && input.website_bio.trim()) || bio)
  cols.push('active')
  vals.push(input.active === false ? false : true)
  cols.push('sales_manager')
  vals.push(input.sales_manager === true)
  cols.push('website_active')
  vals.push(input.website_active === true)

  const placeholders = vals.map((_, i) => `$${i + 1}`).join(', ')
  await db.query(
    `INSERT INTO vcard_employees (${cols.join(', ')}) VALUES (${placeholders})`,
    vals,
  )

  const created = await getEmployeeAdminBySlug(slug)
  if (!created) throw new Error('Insert succeeded but row not found')
  return created
}

// ── Farm Requests ─────────────────────────────────────────────

export interface FarmRequest {
  id:                number
  list_type:         string
  city_area:         string
  property_address:  string | null
  radius:            string | null
  list_size:         string
  output_formats:    string[]
  notes:             string | null
  contact_name:      string
  contact_email:     string
  contact_phone:     string | null
  rep_id:            string | null
  rep_name:          string | null
  rep_email:         string | null
  source_channel:    string
  status:            string
  notification_sent: boolean
  submitted_at:      string
  updated_at:        string
}

export async function getAllFarmRequests(): Promise<FarmRequest[]> {
  const db  = getPool()
  const res = await db.query(`
    SELECT id, list_type, city_area, property_address, radius, list_size,
           output_formats, notes, contact_name, contact_email, contact_phone,
           rep_id, rep_name, rep_email, source_channel, status,
           notification_sent, submitted_at, updated_at
    FROM vcard_farm_requests
    ORDER BY submitted_at DESC
  `)
  return res.rows.map((r) => ({
    ...r,
    output_formats: r.output_formats ?? [],
  }))
}

export async function updateFarmStatus(id: number, status: string): Promise<void> {
  await getPool().query(
    `UPDATE vcard_farm_requests SET status = $1, updated_at = NOW() WHERE id = $2`,
    [status, id]
  )
}

export async function insertFarmRequest(data: {
  list_type:        string
  city_area:        string
  property_address: string
  radius:           string
  list_size:        string
  output_formats:   string[]
  notes:            string
  contact_name:     string
  contact_email:    string
  contact_phone:    string
  rep_id:           string
  rep_name:         string
  rep_email:        string
  source_channel:   string
}): Promise<number> {
  const db  = getPool()
  const res = await db.query(`
    INSERT INTO vcard_farm_requests
      (list_type, city_area, property_address, radius, list_size,
       output_formats, notes, contact_name, contact_email, contact_phone,
       rep_id, rep_name, rep_email, source_channel, status, notification_sent)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,'pending',false)
    RETURNING id
  `, [
    data.list_type, data.city_area, data.property_address || null, data.radius || null,
    data.list_size, JSON.stringify(data.output_formats), data.notes || null,
    data.contact_name, data.contact_email, data.contact_phone || null,
    data.rep_id || null, data.rep_name || null, data.rep_email || null,
    data.source_channel || 'web',
  ])
  return res.rows[0].id
}

// ── SMS ────────────────────────────────────────────────────────

export interface SmsEmployee {
  id:            number
  slug:          string
  name:          string
  first_name:    string
  sms_code:      string
  email:         string | null
  mobile:        string | null
  active:        boolean
  marketing_enabled: boolean
  sms_opt_ins:   number
  last_sms_at:   string | null
}

export async function getSmsEmployees(): Promise<SmsEmployee[]> {
  await ensureMarketingRepPreferences()
  const db  = getPool()
  const res = await db.query(`
    SELECT
      e.id, e.slug,
      e.first_name,
      e.first_name || ' ' || e.last_name AS name,
      e.sms_code, e.email, e.mobile, e.active,
      COALESCE(mp.marketing_enabled, true) AS marketing_enabled,
      COUNT(a.id)::int AS sms_opt_ins,
      MAX(a.created_at)::text AS last_sms_at
    FROM vcard_employees e
    LEFT JOIN marketing_rep_preferences mp ON mp.employee_id = e.id
    LEFT JOIN vcard_employee_activity a
      ON a.employee_id = e.id AND a.activity_type = 'sms_optin'
    WHERE e.sms_code IS NOT NULL AND e.sms_code <> ''
    GROUP BY e.id, e.slug, e.first_name, e.last_name, e.sms_code, e.email, e.mobile, e.active, mp.marketing_enabled
    ORDER BY e.last_name ASC
  `)
  return res.rows
}

/**
 * Look up an active rep by SMS code (case-insensitive).
 *
 * Implements the "team code" rule: multiple active reps may share a
 * code (e.g., Hugo, Izzy, Jesse all hold C-4). When that happens we
 * return the lowest-id active holder, which the team treats as the
 * senior rep — email delivery, SMS replies, and Asset Delivery all
 * route through that senior rep's email/phone.
 *
 * Used by:
 *   - app/api/sms/route.ts                                (SMS opt-in reply)
 *   - app/api/assessment/route.ts                         (assessment attribution)
 *   - app/api/admin/marketing/asset-delivery/upload/route.ts (filename → rep)
 */
export interface EmployeeBySmsCode {
  id:         number
  slug:       string
  name:       string
  first_name: string
  last_name:  string
  email:      string | null
  phone:      string | null
  sms_code:   string
}

export async function getEmployeeBySmsCode(code: string): Promise<EmployeeBySmsCode | null> {
  const db  = getPool()
  const res = await db.query(
    `SELECT id, slug,
            first_name, last_name,
            first_name || ' ' || last_name AS name,
            email, phone, sms_code
     FROM vcard_employees
     WHERE UPPER(sms_code) = UPPER($1) AND active = true
     ORDER BY id ASC
     LIMIT 1`,
    [code]
  )
  return res.rows[0] ?? null
}

export async function getSmsEmployeeId(code: string): Promise<number | null> {
  const db  = getPool()
  const res = await db.query(
    `SELECT id FROM vcard_employees WHERE UPPER(sms_code) = UPPER($1) AND active = true LIMIT 1`,
    [code]
  )
  return res.rows[0]?.id ?? null
}

export async function logSmsActivity(employeeId: number, ip: string, meta: string): Promise<void> {
  await getPool().query(
    `INSERT INTO vcard_employee_activity (employee_id, activity_type, ip_address, metadata)
     VALUES ($1, 'sms_optin', $2, $3)`,
    [employeeId, ip, meta]
  )
}

// ── Offices & Departments (for dropdowns) ────────────────────

export async function getOfficesAndDepts() {
  const db = getPool()
  const [offices, depts] = await Promise.all([
    db.query(`SELECT id, name, city FROM vcard_offices ORDER BY name`),
    db.query(`SELECT id, name, color FROM vcard_departments ORDER BY name`),
  ])
  return {
    offices: offices.rows as { id: number; name: string; city: string | null }[],
    depts:   depts.rows   as { id: number; name: string; color: string }[],
  }
}

let _extraTablesReady = false
async function ensureExtraTables() {
  if (_extraTablesReady) return
  const db = getPool()
  await db.query(`
    CREATE TABLE IF NOT EXISTS vcard_email_templates (
      id SERIAL PRIMARY KEY,
      name TEXT NOT NULL,
      subject TEXT NOT NULL,
      preheader TEXT,
      html_content TEXT NOT NULL,
      thumbnail_url TEXT,
      category TEXT,
      created_by TEXT,
      updated_by TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `)
  // Add category column if missing (existing installs)
  await db.query(`ALTER TABLE vcard_email_templates ADD COLUMN IF NOT EXISTS category TEXT;`)
  await db.query(`
    CREATE TABLE IF NOT EXISTS vcard_email_campaigns (
      id SERIAL PRIMARY KEY,
      name TEXT NOT NULL,
      subject TEXT NOT NULL,
      audience_id TEXT,
      template_id INT REFERENCES vcard_email_templates(id) ON DELETE SET NULL,
      mailchimp_campaign_id TEXT,
      mailchimp_web_id TEXT,
      status TEXT NOT NULL DEFAULT 'draft',
      scheduled_at TIMESTAMPTZ,
      notes TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `)
  // Batch-aware campaign columns (added 2026-05-21).
  // batch_id groups campaigns created together in a multi-rep batch.
  // rep_slug remembers which rep this campaign was personalised for.
  // reply_to_mode records whether reply-to was the global PCT inbox or the rep's own email.
  await db.query(`
    ALTER TABLE vcard_email_campaigns
      ADD COLUMN IF NOT EXISTS batch_id UUID,
      ADD COLUMN IF NOT EXISTS rep_slug TEXT,
      ADD COLUMN IF NOT EXISTS reply_to_mode TEXT DEFAULT 'global',
      ADD COLUMN IF NOT EXISTS sent_at TIMESTAMPTZ;
  `)
  await db.query(`
    CREATE INDEX IF NOT EXISTS idx_vcard_email_campaigns_batch_id
      ON vcard_email_campaigns(batch_id);
  `)
  await db.query(`
    CREATE TABLE IF NOT EXISTS vcard_assessments (
      id SERIAL PRIMARY KEY,
      respondent_name TEXT NOT NULL,
      respondent_email TEXT NOT NULL,
      respondent_phone TEXT,
      rep_id TEXT,
      rep_name TEXT,
      source_channel TEXT DEFAULT 'web',
      capability_score NUMERIC(5,2) NOT NULL,
      avg_confidence_score NUMERIC(3,2) NOT NULL,
      responses_json JSONB NOT NULL,
      confidence_json JSONB NOT NULL,
      user_agent TEXT,
      submitted_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `)
  await db.query(`CREATE INDEX IF NOT EXISTS idx_vcard_assessments_rep_id ON vcard_assessments(rep_id)`)
  await db.query(`CREATE INDEX IF NOT EXISTS idx_vcard_assessments_submitted ON vcard_assessments(submitted_at DESC)`)

  // SMS Studio send history
  await db.query(`
    CREATE TABLE IF NOT EXISTS vcard_sms_send_logs (
      id              SERIAL PRIMARY KEY,
      mode            TEXT NOT NULL,           -- 'mms' | 'text' | 'single-text'
      send_mode       TEXT,                    -- 'single' | 'per-image' | 'all'
      preview_mode    BOOLEAN NOT NULL DEFAULT FALSE,
      test_phone      TEXT,
      message         TEXT NOT NULL,
      image_urls      JSONB,
      total           INT NOT NULL DEFAULT 0,
      successful      INT NOT NULL DEFAULT 0,
      failed          INT NOT NULL DEFAULT 0,
      success         BOOLEAN NOT NULL DEFAULT FALSE,
      error           TEXT,
      raw_response    JSONB,
      actor           TEXT,
      created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `)
  await db.query(`CREATE INDEX IF NOT EXISTS idx_sms_logs_created ON vcard_sms_send_logs(created_at DESC)`)
  await db.query(`
    CREATE TABLE IF NOT EXISTS vcard_sms_send_log_recipients (
      id          SERIAL PRIMARY KEY,
      log_id      INT NOT NULL REFERENCES vcard_sms_send_logs(id) ON DELETE CASCADE,
      rep_slug    TEXT,
      rep_name    TEXT,
      sms_code    TEXT,
      phone_last4 TEXT,
      status      TEXT,                  -- 'sent' | 'failed' | 'skipped' | etc.
      error       TEXT,
      created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `)
  await db.query(`CREATE INDEX IF NOT EXISTS idx_sms_log_recipients_log ON vcard_sms_send_log_recipients(log_id)`)

  _extraTablesReady = true
}

// ── SMS Send Log helpers ──────────────────────────────────────

export interface SmsSendLogRecipient {
  id?:          number
  rep_slug?:    string | null
  rep_name?:    string | null
  sms_code?:    string | null
  phone_last4?: string | null
  status?:      string | null
  error?:       string | null
}

export interface SmsSendLogInput {
  mode:          string
  send_mode?:    string | null
  preview_mode:  boolean
  test_phone?:   string | null
  message:       string
  image_urls?:   string[] | null
  total:         number
  successful:    number
  failed:        number
  success:       boolean
  error?:        string | null
  raw_response?: unknown
  actor?:        string | null
  recipients:    SmsSendLogRecipient[]
}

export interface SmsSendLogRow {
  id:           number
  mode:         string
  send_mode:    string | null
  preview_mode: boolean
  test_phone:   string | null
  message:      string
  image_urls:   string[] | null
  total:        number
  successful:   number
  failed:       number
  success:      boolean
  error:        string | null
  actor:        string | null
  created_at:   string
  recipient_count: number
}

function last4(phone: string | null | undefined): string | null {
  if (!phone) return null
  const digits = phone.replace(/\D/g, '')
  return digits.length >= 4 ? digits.slice(-4) : digits || null
}

export async function recordSmsSendLog(input: SmsSendLogInput): Promise<number> {
  await ensureExtraTables()
  const db = getPool()
  const res = await db.query(
    `INSERT INTO vcard_sms_send_logs
       (mode, send_mode, preview_mode, test_phone, message, image_urls,
        total, successful, failed, success, error, raw_response, actor)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)
     RETURNING id`,
    [
      input.mode,
      input.send_mode ?? null,
      input.preview_mode,
      input.test_phone ?? null,
      input.message,
      input.image_urls && input.image_urls.length ? JSON.stringify(input.image_urls) : null,
      input.total,
      input.successful,
      input.failed,
      input.success,
      input.error ?? null,
      input.raw_response ? JSON.stringify(input.raw_response) : null,
      input.actor ?? null,
    ],
  )
  const logId = res.rows[0].id as number

  if (input.recipients.length) {
    // Bulk insert recipients
    const values: unknown[] = []
    const placeholders = input.recipients.map((r, i) => {
      const base = i * 7
      values.push(
        logId,
        r.rep_slug    ?? null,
        r.rep_name    ?? null,
        r.sms_code    ?? null,
        r.phone_last4 ?? null,
        r.status      ?? null,
        r.error       ?? null,
      )
      return `($${base + 1},$${base + 2},$${base + 3},$${base + 4},$${base + 5},$${base + 6},$${base + 7})`
    }).join(',')
    await db.query(
      `INSERT INTO vcard_sms_send_log_recipients
         (log_id, rep_slug, rep_name, sms_code, phone_last4, status, error)
       VALUES ${placeholders}`,
      values,
    )
  }

  return logId
}

export async function getSmsSendLogs(limit = 25): Promise<SmsSendLogRow[]> {
  await ensureExtraTables()
  const db = getPool()
  const res = await db.query(
    `SELECT l.id, l.mode, l.send_mode, l.preview_mode, l.test_phone, l.message,
            l.image_urls, l.total, l.successful, l.failed, l.success, l.error,
            l.actor, l.created_at::text,
            (SELECT COUNT(*)::int FROM vcard_sms_send_log_recipients r WHERE r.log_id = l.id) AS recipient_count
       FROM vcard_sms_send_logs l
       ORDER BY l.created_at DESC
       LIMIT $1`,
    [limit],
  )
  return res.rows
}

export async function getSmsSendLog(id: number): Promise<{ log: SmsSendLogRow; recipients: SmsSendLogRecipient[] } | null> {
  await ensureExtraTables()
  const db = getPool()
  const logRes = await db.query(
    `SELECT l.id, l.mode, l.send_mode, l.preview_mode, l.test_phone, l.message,
            l.image_urls, l.total, l.successful, l.failed, l.success, l.error,
            l.actor, l.created_at::text,
            (SELECT COUNT(*)::int FROM vcard_sms_send_log_recipients r WHERE r.log_id = l.id) AS recipient_count
       FROM vcard_sms_send_logs l
       WHERE l.id = $1`,
    [id],
  )
  if (logRes.rowCount === 0) return null
  const recRes = await db.query(
    `SELECT id, rep_slug, rep_name, sms_code, phone_last4, status, error
       FROM vcard_sms_send_log_recipients
       WHERE log_id = $1
       ORDER BY (status = 'sent') ASC, rep_name ASC, id ASC`,
    [id],
  )
  return { log: logRes.rows[0], recipients: recRes.rows }
}

/** Common keys the Render service may use to wrap the per-recipient list. */
const RECIPIENT_KEYS = [
  'recipients', 'results', 'sent_to', 'sent', 'targets',
  'deliveries', 'messages', 'message_results', 'details',
]

/**
 * Look for a per-recipient array anywhere in the response (top level,
 * common nested wrappers like `data`, `result`, `body`, or under any of
 * the canonical keys). Returns the first array found whose entries
 * look like recipient records (have name / phone / sms_code / status).
 */
function findRecipientArray(raw: unknown): unknown[] | null {
  if (!raw || typeof raw !== 'object') return null
  const obj = raw as Record<string, unknown>

  for (const key of RECIPIENT_KEYS) {
    const v = obj[key]
    if (Array.isArray(v) && v.length > 0) return v
  }
  for (const wrapper of ['data', 'result', 'body', 'response']) {
    const inner = obj[wrapper]
    if (inner && typeof inner === 'object') {
      const found = findRecipientArray(inner)
      if (found) return found
    }
  }
  // Fall back: any array on the object whose first item looks like a recipient.
  for (const v of Object.values(obj)) {
    if (Array.isArray(v) && v.length > 0 && typeof v[0] === 'object' && v[0]) {
      const sample = v[0] as Record<string, unknown>
      if ('phone' in sample || 'sms_code' in sample || 'name' in sample || 'status' in sample) {
        return v
      }
    }
  }
  return null
}

function pick<T = unknown>(obj: Record<string, unknown>, ...keys: string[]): T | undefined {
  for (const k of keys) {
    if (obj[k] !== undefined && obj[k] !== null && obj[k] !== '') return obj[k] as T
  }
  return undefined
}

/** Helper for the API route — turn a Render response + targets into recipient rows. */
export function buildRecipientsFromResponse(
  raw: unknown,
  fallbackTargets: SmsSendLogRecipient[] = [],
): SmsSendLogRecipient[] {
  const arr = findRecipientArray(raw)
  if (arr && arr.length > 0) {
    return arr.map((row) => {
      const x = (row || {}) as Record<string, unknown>
      const status = pick<string>(x, 'status', 'state', 'result', 'outcome')
      const phone  = pick<string>(x, 'phone', 'to', 'phone_number', 'mobile')
      const error  = pick<string>(x, 'error', 'error_message', 'reason', 'failure_reason', 'message')

      // If the row only carries a boolean `success`, derive a status string.
      let normalisedStatus = status ? String(status) : null
      if (!normalisedStatus && typeof x.success === 'boolean') {
        normalisedStatus = x.success ? 'sent' : 'failed'
      }

      return {
        rep_name:    pick<string>(x, 'name', 'rep_name', 'first_name')           ? String(pick(x, 'name', 'rep_name', 'first_name')) : null,
        sms_code:    pick<string>(x, 'sms_code', 'code', 'rep_code')             ? String(pick(x, 'sms_code', 'code', 'rep_code'))   : null,
        phone_last4: last4(phone ? String(phone) : null),
        status:      normalisedStatus,
        error:       error && normalisedStatus !== 'sent' ? String(error) : null,
      }
    })
  }
  return fallbackTargets.map((t) => ({ ...t, phone_last4: t.phone_last4 ?? null }))
}

export { last4 as smsPhoneLast4 }

export interface EmailTemplate {
  id: number
  name: string
  subject: string
  preheader: string | null
  html_content: string
  thumbnail_url: string | null
  category: string | null
  created_by: string | null
  updated_by: string | null
  created_at: string
  updated_at: string
}

export async function getEmailTemplates(): Promise<EmailTemplate[]> {
  await ensureExtraTables()
  const db = getPool()
  const res = await db.query(`
    SELECT id, name, subject, preheader, html_content, thumbnail_url, category, created_by, updated_by, created_at::text, updated_at::text
    FROM vcard_email_templates
    ORDER BY updated_at DESC
  `)
  return res.rows
}

export async function upsertEmailTemplate(input: {
  id?: number
  name: string
  subject: string
  preheader?: string
  html_content: string
  thumbnail_url?: string
  category?: string
  actor?: string
}): Promise<EmailTemplate> {
  await ensureExtraTables()
  const db = getPool()
  // Anti-drift: normalize lowercase {{hero_image}} → canonical
  // {{HERO_IMAGE}} on save (both new + edited templates) so the hero
  // token can't re-enter in a form the renderer might miss. Surgical —
  // only the hero token is touched.
  const html_content = input.html_content.replace(/\{\{hero_image\}\}/g, '{{HERO_IMAGE}}')
  if (input.id) {
    const updated = await db.query(`
      UPDATE vcard_email_templates
      SET name = $1, subject = $2, preheader = $3, html_content = $4, thumbnail_url = $5, updated_by = $6, updated_at = NOW(), category = COALESCE($8, category)
      WHERE id = $7
      RETURNING id, name, subject, preheader, html_content, thumbnail_url, category, created_by, updated_by, created_at::text, updated_at::text
    `, [
      input.name,
      input.subject,
      input.preheader || null,
      html_content,
      input.thumbnail_url || null,
      input.actor || null,
      input.id,
      input.category || null,
    ])
    return updated.rows[0]
  }
  const created = await db.query(`
    INSERT INTO vcard_email_templates (name, subject, preheader, html_content, thumbnail_url, category, created_by, updated_by)
    VALUES ($1, $2, $3, $4, $5, $6, $7, $7)
    RETURNING id, name, subject, preheader, html_content, thumbnail_url, category, created_by, updated_by, created_at::text, updated_at::text
  `, [
    input.name,
    input.subject,
    input.preheader || null,
    html_content,
    input.thumbnail_url || null,
    input.category || null,
    input.actor || null,
  ])
  return created.rows[0]
}

// ── Seed 4 default templates (Product, Title News, Market Update, Holidays) ──
let _seeded = false
export async function seedDefaultTemplates(): Promise<void> {
  if (_seeded) return
  _seeded = true
  await ensureExtraTables()
  const db = getPool()
  const existing = await db.query(`SELECT DISTINCT category FROM vcard_email_templates WHERE category IS NOT NULL`)
  const cats = new Set(existing.rows.map((r: { category: string }) => r.category))

  const repCard = `<tr><td style="padding:24px 32px;background:#f8f6f3;border-radius:0 0 16px 16px;">
    <table width="100%" cellpadding="0" cellspacing="0"><tr>
      <td width="60" valign="top"><img src="{{REP_PHOTO}}" alt="{{REP_NAME}}" width="52" height="52" style="border-radius:50%;object-fit:cover;display:block;" /></td>
      <td style="padding-left:12px;">
        <p style="margin:0;font-weight:700;color:#03374f;font-size:14px;">{{REP_NAME}}</p>
        <p style="margin:2px 0 0;color:#6b7280;font-size:12px;">{{REP_TITLE}}</p>
        <p style="margin:4px 0 0;font-size:12px;"><a href="mailto:{{REP_EMAIL}}" style="color:#f26b2b;text-decoration:none;">{{REP_EMAIL}}</a> &middot; <a href="tel:{{REP_PHONE}}" style="color:#f26b2b;text-decoration:none;">{{REP_PHONE}}</a></p>
      </td>
    </tr></table>
  </td></tr>`

  const footer = `<tr><td style="padding:16px 32px;text-align:center;color:#9ca3af;font-size:11px;">
    Pacific Coast Title Company &middot; <a href="https://www.pct.com" style="color:#f26b2b;text-decoration:none;">pct.com</a><br/>
    <a href="mailto:{{REP_EMAIL}}" style="color:#f26b2b;text-decoration:none;font-size:11px;">Email Me</a>
    &middot;
    <a href="tel:{{REP_PHONE}}" style="color:#f26b2b;text-decoration:none;font-size:11px;">Call Me</a>
  </td></tr>`

  const wrap = (inner: string) => `<table width="100%" cellpadding="0" cellspacing="0" style="font-family:Arial,sans-serif;background:#f0ede9;padding:32px 16px;">
  <tr><td align="center">
    <table width="600" cellpadding="0" cellspacing="0" style="background:#ffffff;border-radius:16px;overflow:hidden;box-shadow:0 2px 16px rgba(0,0,0,0.06);">
${inner}
${repCard}
${footer}
    </table>
  </td></tr></table>`

  const defaults: Record<string, { name: string; subject: string; preheader: string; html: string }> = {
    product: {
      name:      PRODUCT_SPOTLIGHT_META.name,
      subject:   PRODUCT_SPOTLIGHT_META.subject,
      preheader: PRODUCT_SPOTLIGHT_META.preheader,
      html:      PRODUCT_SPOTLIGHT_HTML,
    },
    title_news: {
      name:      TITLE_INDUSTRY_NEWS_META.name,
      subject:   TITLE_INDUSTRY_NEWS_META.subject,
      preheader: TITLE_INDUSTRY_NEWS_META.preheader,
      html:      TITLE_INDUSTRY_NEWS_HTML,
    },
    market_update: {
      name:      MARKET_UPDATE_META.name,
      subject:   MARKET_UPDATE_META.subject,
      preheader: MARKET_UPDATE_META.preheader,
      html:      MARKET_UPDATE_HTML,
    },
    holidays: {
      name:      HOLIDAY_GREETING_META.name,
      subject:   HOLIDAY_GREETING_META.subject,
      preheader: HOLIDAY_GREETING_META.preheader,
      html:      HOLIDAY_GREETING_HTML,
    },
  }

  // Auto-sync the file → DB per template. The existing `cats` short-circuit
  // (category presence) is intentionally NOT used here anymore because it
  // prevented updates: once any row exists in a category, the seeder
  // skipped that category forever. We now operate per-template by `name`.
  //
  // Rules:
  //   - No row with this name  → INSERT (system-owned)
  //   - Row exists, updated_by='system'  → UPDATE html_content/subject/
  //     preheader/category (file is authoritative)
  //   - Row exists, updated_by anything else  → SKIP (admin customized
  //     it via the UI editor; respect their changes)
  //
  // `cats` is still inspected only to leave the legacy logging behavior
  // intact for any reader expecting it.
  void cats

  for (const [cat, d] of Object.entries(defaults)) {
    const existing = await db.query<{ id: number; updated_by: string | null }>(
      `SELECT id, updated_by FROM vcard_email_templates WHERE name = $1 LIMIT 1`,
      [d.name],
    )

    if (existing.rowCount === 0) {
      await db.query(
        `INSERT INTO vcard_email_templates (name, subject, preheader, html_content, category, created_by, updated_by)
         VALUES ($1, $2, $3, $4, $5, 'system', 'system')`,
        [d.name, d.subject, d.preheader, d.html, cat],
      )
      continue
    }

    const row = existing.rows[0]
    if (row.updated_by !== 'system') continue  // admin-owned — leave alone

    await db.query(
      `UPDATE vcard_email_templates
          SET html_content = $1,
              subject      = $2,
              preheader    = $3,
              category     = $4,
              updated_at   = NOW()
        WHERE id = $5`,
      [d.html, d.subject, d.preheader, cat, row.id],
    )
  }
}

export interface EmailCampaignLog {
  id: number
  name: string
  subject: string
  audience_id: string | null
  template_id: number | null
  mailchimp_campaign_id: string | null
  mailchimp_web_id: string | null
  status: string
  scheduled_at: string | null
  notes: string | null
  created_at: string
  batch_id?: string | null
  rep_slug?: string | null
  reply_to_mode?: string | null
}

export async function createEmailCampaignLog(input: {
  name: string
  subject: string
  audience_id?: string | null
  template_id?: number | null
  mailchimp_campaign_id?: string | null
  mailchimp_web_id?: string | null
  status: string
  scheduled_at?: string | null
  notes?: string | null
  batch_id?: string | null
  rep_slug?: string | null
  reply_to_mode?: string | null
}): Promise<EmailCampaignLog> {
  await ensureExtraTables()
  const db = getPool()
  const res = await db.query(`
    INSERT INTO vcard_email_campaigns
      (name, subject, audience_id, template_id, mailchimp_campaign_id, mailchimp_web_id,
       status, scheduled_at, notes, batch_id, rep_slug, reply_to_mode)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
    RETURNING id, name, subject, audience_id, template_id, mailchimp_campaign_id, mailchimp_web_id,
              status, scheduled_at::text, notes, created_at::text,
              batch_id::text AS batch_id, rep_slug, reply_to_mode
  `, [
    input.name,
    input.subject,
    input.audience_id || null,
    input.template_id || null,
    input.mailchimp_campaign_id || null,
    input.mailchimp_web_id || null,
    input.status,
    input.scheduled_at || null,
    input.notes || null,
    input.batch_id || null,
    input.rep_slug || null,
    input.reply_to_mode || null,
  ])
  return res.rows[0]
}

export async function getEmailCampaignLogs(limit = 50): Promise<EmailCampaignLog[]> {
  await ensureExtraTables()
  const db = getPool()
  const res = await db.query(`
    SELECT id, name, subject, audience_id, template_id, mailchimp_campaign_id, mailchimp_web_id,
           status, scheduled_at::text, notes, created_at::text,
           batch_id::text AS batch_id, rep_slug, reply_to_mode
    FROM vcard_email_campaigns
    ORDER BY created_at DESC
    LIMIT $1
  `, [limit])
  return res.rows
}

// ── Batch campaign helpers (multi-rep send) ──────────────────────

/** Summary row in the batches history list. */
export interface EmailCampaignBatchSummary {
  batch_id:            string | null    // null for "non-batch" tail entries
  first_campaign_name: string
  created_at:          string
  total:               number
  drafts:              number
  scheduled:           number
  sent:                number
  cancelled:           number
  next_send_time:      string | null
}

/**
 * Fetch batches plus optional non-batch tail (older single-campaign rows).
 * Returns `hasMore` so the caller can paginate.
 */
// Bounded reconcile cap — the hard ceiling on Mailchimp report calls
// per history-list load (see reconcileScheduledBatchRows).
const HISTORY_HEAL_CALL_CAP   = 30
const HISTORY_HEAL_CONCURRENCY = 5

/** Minimal concurrency worker pool (matches the send routes' shape). */
async function runReconcileConcurrency<TIn>(
  items:  TIn[],
  limit:  number,
  worker: (item: TIn) => Promise<void>,
): Promise<void> {
  let cursor = 0
  const workerCount = Math.max(1, Math.min(limit, items.length))
  const runners = Array.from({ length: workerCount }, async () => {
    while (cursor < items.length) {
      const idx = cursor++
      await worker(items[idx])
    }
  })
  await Promise.all(runners)
}

/**
 * Best-effort self-heal of stale 'scheduled' rows for the history list.
 *
 * Mailchimp doesn't push status back, so scheduled campaigns it has
 * already sent stay 'scheduled' locally. The list pills come from a SQL
 * aggregate (no per-row array to mutate like the detail heal), so we
 * reconcile the underlying rows in the DB FIRST, then the existing
 * aggregate reflects reality.
 *
 * HARD-BOUNDED so it never hammers Mailchimp or blocks the list:
 *   - PAGE-SCOPED: only candidates within the supplied page batch ids.
 *   - HARD CAP: at most HISTORY_HEAL_CALL_CAP (30) candidates per load.
 *   - CONCURRENCY: HISTORY_HEAL_CONCURRENCY (5).
 *   - SELF-EXTINGUISHING: healed rows leave the candidate set.
 *   - PER-ROW ISOLATED: one report failure skips that row only.
 * The caller wraps this in try/catch so any unexpected failure falls
 * through to the aggregate (the list still renders).
 */
async function reconcileScheduledBatchRows(pageBatchIds: string[]): Promise<void> {
  if (pageBatchIds.length === 0) return
  const db = getPool()
  const candRes = await db.query(
    `SELECT id, mailchimp_campaign_id
       FROM vcard_email_campaigns
      WHERE status = 'scheduled'
        AND scheduled_at < NOW()
        AND mailchimp_campaign_id IS NOT NULL
        AND batch_id = ANY($1::uuid[])
      ORDER BY scheduled_at DESC
      LIMIT ${HISTORY_HEAL_CALL_CAP}`,
    [pageBatchIds],
  )
  const candidates = candRes.rows as Array<{ id: number; mailchimp_campaign_id: string }>
  if (candidates.length === 0) return

  await runReconcileConcurrency(candidates, HISTORY_HEAL_CONCURRENCY, async (row) => {
    try {
      const report = await getCampaignReport(row.mailchimp_campaign_id)
      if (!report) return // unsent / no report yet → leave 'scheduled'
      await updateCampaignStatus(row.id, 'sent', {
        sentAt:          new Date(report.sendTime).toISOString(),
        onlyIfScheduled: true, // idempotent — concurrent heal is a no-op
      })
    } catch (err) {
      // Per-row isolation: one bad report never aborts the reconcile.
      console.warn('[history-list] reconcile skipped a row', {
        campaign_id: row.mailchimp_campaign_id,
        error:       err instanceof Error ? err.message : String(err),
      })
    }
  })
}

export async function getEmailCampaignBatches(
  opts: { limit?: number; offset?: number; includeNonBatch?: boolean } = {},
): Promise<{ batches: EmailCampaignBatchSummary[]; hasMore: boolean }> {
  await ensureExtraTables()
  const db = getPool()
  const limit  = Math.max(1, Math.min(opts.limit  ?? 50, 200))
  const offset = Math.max(0, opts.offset ?? 0)

  // ── Best-effort self-heal BEFORE the aggregate ──────────────────
  // Determine the visible page's batch ids (same ordering/limit/offset
  // as the aggregate), reconcile their stale 'scheduled' rows, THEN run
  // the unchanged aggregate so pills reflect reality. Wrapped so any
  // failure falls through to the aggregate — the list still renders.
  try {
    const pageIdsRes = await db.query(
      `SELECT batch_id::text AS batch_id
         FROM vcard_email_campaigns
        WHERE batch_id IS NOT NULL
        GROUP BY batch_id
        ORDER BY MIN(created_at) DESC
        LIMIT $1 OFFSET $2`,
      [limit, offset],
    )
    const pageBatchIds = (pageIdsRes.rows as Array<{ batch_id: string }>)
      .map((r) => r.batch_id)
      .filter(Boolean)
    await reconcileScheduledBatchRows(pageBatchIds)
  } catch (err) {
    console.warn('[history-list] self-heal reconcile failed (list still renders)', {
      error: err instanceof Error ? err.message : String(err),
    })
  }

  // Fetch limit+1 to detect whether there are more batches.
  const batchRes = await db.query(`
    SELECT
      batch_id::text                                            AS batch_id,
      MIN(name)                                                 AS first_campaign_name,
      MIN(created_at)::text                                     AS created_at,
      COUNT(*)::int                                             AS total,
      COUNT(*) FILTER (WHERE status = 'draft')::int             AS drafts,
      COUNT(*) FILTER (WHERE status = 'scheduled')::int         AS scheduled,
      COUNT(*) FILTER (WHERE status = 'sent')::int              AS sent,
      COUNT(*) FILTER (WHERE status = 'cancelled')::int         AS cancelled,
      MIN(scheduled_at)::text                                   AS next_send_time
    FROM vcard_email_campaigns
    WHERE batch_id IS NOT NULL
    GROUP BY batch_id
    ORDER BY MIN(created_at) DESC
    LIMIT $1 OFFSET $2
  `, [limit + 1, offset])

  const overFetched = batchRes.rows.length > limit
  const batches: EmailCampaignBatchSummary[] = batchRes.rows.slice(0, limit)

  // Optionally append legacy single-campaign (non-batch) rows for completeness.
  // We only do this on the first page (offset === 0) so pagination stays sane.
  if (opts.includeNonBatch && offset === 0) {
    const legacy = await db.query(`
      SELECT
        NULL::text                                              AS batch_id,
        name                                                    AS first_campaign_name,
        created_at::text                                        AS created_at,
        1                                                       AS total,
        (CASE WHEN status = 'draft'     THEN 1 ELSE 0 END)::int AS drafts,
        (CASE WHEN status = 'scheduled' THEN 1 ELSE 0 END)::int AS scheduled,
        (CASE WHEN status = 'sent'      THEN 1 ELSE 0 END)::int AS sent,
        (CASE WHEN status = 'cancelled' THEN 1 ELSE 0 END)::int AS cancelled,
        scheduled_at::text                                      AS next_send_time
      FROM vcard_email_campaigns
      WHERE batch_id IS NULL
      ORDER BY created_at DESC
      LIMIT 25
    `)
    batches.push(...legacy.rows)
  }

  return { batches, hasMore: overFetched }
}

/** Row shape used by the cancel + detail endpoints. */
export interface BatchCampaignRow {
  id:                    number
  batch_id:              string | null
  rep_slug:              string | null
  rep_name:              string | null
  name:                  string
  subject:               string
  audience_id:           string | null
  template_id:           number | null
  mailchimp_campaign_id: string | null
  mailchimp_web_id:      string | null
  status:                string
  scheduled_at:          string | null
  created_at:            string
  reply_to_mode:         string | null
}

/** Fetch every campaign in a batch, joined with rep name when possible. */
export async function getBatchCampaigns(batchId: string): Promise<BatchCampaignRow[]> {
  await ensureExtraTables()
  const db = getPool()
  const res = await db.query(`
    SELECT
      c.id,
      c.batch_id::text                                          AS batch_id,
      c.rep_slug,
      (e.first_name || ' ' || e.last_name)                      AS rep_name,
      c.name,
      c.subject,
      c.audience_id,
      c.template_id,
      c.mailchimp_campaign_id,
      c.mailchimp_web_id,
      c.status,
      c.scheduled_at::text                                      AS scheduled_at,
      c.created_at::text                                        AS created_at,
      c.reply_to_mode
    FROM vcard_email_campaigns c
    LEFT JOIN vcard_employees e ON e.slug = c.rep_slug
    WHERE c.batch_id = $1::uuid
    ORDER BY c.created_at ASC, c.id ASC
  `, [batchId])
  return res.rows
}

/**
 * Update one campaign's status (e.g. flip 'scheduled' → 'cancelled').
 *
 * Optional `opts`:
 *   - sentAt: ISO string to also stamp into sent_at (used by the
 *     self-heal sent-transition). Pass new Date(...).toISOString() —
 *     never a raw JS Date.
 *   - onlyIfScheduled: when true, the UPDATE only applies to rows still
 *     in 'scheduled' status (idempotent no-op once another view already
 *     healed the row). Used by the self-heal reconcile.
 *
 * The default two-arg call (e.g. the cancel flow's
 * updateCampaignStatus(id, 'cancelled')) is unchanged: no sent_at, no
 * status guard.
 */
export async function updateCampaignStatus(
  id: number,
  status: string,
  opts: { sentAt?: string; onlyIfScheduled?: boolean } = {},
): Promise<void> {
  await ensureExtraTables()
  const sets: string[]    = ['status = $1']
  const values: unknown[] = [status]
  let   idx               = 2
  if (opts.sentAt !== undefined) {
    sets.push(`sent_at = $${idx}::timestamptz`)
    values.push(opts.sentAt)
    idx++
  }
  const where: string[] = [`id = $${idx}`]
  values.push(id)
  idx++
  if (opts.onlyIfScheduled) {
    where.push(`status = 'scheduled'`)
  }
  await getPool().query(
    `UPDATE vcard_email_campaigns SET ${sets.join(', ')} WHERE ${where.join(' AND ')}`,
    values,
  )
}

export interface AssessmentRecord {
  id: number
  respondent_name: string
  respondent_email: string
  respondent_phone: string | null
  rep_id: string | null
  rep_name: string | null
  source_channel: string
  capability_score: number
  avg_confidence_score: number
  responses_json: Record<string, unknown>
  confidence_json: Record<string, unknown>
  user_agent: string | null
  submitted_at: string
}

export async function createAssessment(input: {
  respondent_name: string
  respondent_email: string
  respondent_phone?: string
  rep_id?: string
  rep_name?: string
  source_channel?: string
  capability_score: number
  avg_confidence_score: number
  responses_json: Record<string, unknown>
  confidence_json: Record<string, unknown>
  user_agent?: string
}): Promise<AssessmentRecord> {
  await ensureExtraTables()
  const db = getPool()
  const res = await db.query(`
    INSERT INTO vcard_assessments
      (respondent_name, respondent_email, respondent_phone, rep_id, rep_name, source_channel, capability_score, avg_confidence_score, responses_json, confidence_json, user_agent)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
    RETURNING id, respondent_name, respondent_email, respondent_phone, rep_id, rep_name, source_channel,
              capability_score::float, avg_confidence_score::float, responses_json, confidence_json, user_agent, submitted_at::text
  `, [
    input.respondent_name,
    input.respondent_email,
    input.respondent_phone || null,
    input.rep_id || null,
    input.rep_name || null,
    input.source_channel || 'web',
    input.capability_score,
    input.avg_confidence_score,
    JSON.stringify(input.responses_json),
    JSON.stringify(input.confidence_json),
    input.user_agent || null,
  ])
  return res.rows[0]
}

export async function getAssessments(limit = 200): Promise<AssessmentRecord[]> {
  await ensureExtraTables()
  const db = getPool()
  const res = await db.query(`
    SELECT id, respondent_name, respondent_email, respondent_phone, rep_id, rep_name, source_channel,
           capability_score::float, avg_confidence_score::float, responses_json, confidence_json, user_agent, submitted_at::text
    FROM vcard_assessments
    ORDER BY submitted_at DESC
    LIMIT $1
  `, [limit])
  return res.rows
}

// ============================================================
// Signature Center — staff_members / signature_templates / office_locations
// ============================================================
// Independent from vcard_employees. Sales reps may exist in both tables;
// that's acceptable for MVP. All DDL uses IF NOT EXISTS and all seeds use
// ON CONFLICT DO NOTHING so this is safe to run on every cold start.

let _signatureTablesReady = false
async function ensureSignatureTables(): Promise<void> {
  if (_signatureTablesReady) return
  const db = getPool()

  // 1. office_locations
  await db.query(`
    CREATE TABLE IF NOT EXISTS office_locations (
      id            SERIAL PRIMARY KEY,
      slug          TEXT NOT NULL UNIQUE,
      display_name  TEXT NOT NULL,
      address_line1 TEXT NOT NULL,
      address_line2 TEXT,
      city          TEXT NOT NULL,
      state         TEXT NOT NULL,
      zip           TEXT NOT NULL,
      main_phone    TEXT,
      toll_free     TEXT,
      fax           TEXT,
      active        BOOLEAN     NOT NULL DEFAULT true,
      display_order INTEGER     NOT NULL DEFAULT 0,
      created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `)

  // 2. signature_templates
  await db.query(`
    CREATE TABLE IF NOT EXISTS signature_templates (
      id            SERIAL PRIMARY KEY,
      name          TEXT NOT NULL UNIQUE,
      description   TEXT,
      html_template TEXT NOT NULL,
      active        BOOLEAN     NOT NULL DEFAULT true,
      is_default    BOOLEAN     NOT NULL DEFAULT false,
      created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `)
  // Partial unique index: at most one row may have is_default = true.
  await db.query(`
    CREATE UNIQUE INDEX IF NOT EXISTS idx_signature_templates_one_default
      ON signature_templates(is_default) WHERE is_default = true;
  `)

  // 3. staff_members
  await db.query(`
    CREATE TABLE IF NOT EXISTS staff_members (
      id                    SERIAL PRIMARY KEY,

      -- Identity
      first_name            TEXT NOT NULL,
      last_name             TEXT NOT NULL,
      full_legal_name       TEXT,

      -- Role
      title                 TEXT NOT NULL,
      department            TEXT,

      -- Contact
      email                 TEXT NOT NULL UNIQUE,
      office_direct         TEXT,
      cell_phone            TEXT,
      fax                   TEXT,

      -- Office (references office_locations.slug, denormalised for read performance)
      office_location       TEXT,

      -- Branding
      photo_url             TEXT,

      -- Compliance
      license_number        TEXT,

      -- Social
      linkedin_url          TEXT,
      instagram_url         TEXT,

      -- Marketing
      group_email           TEXT,
      signature_template_id INTEGER REFERENCES signature_templates(id) ON DELETE SET NULL,

      -- Flags
      active                BOOLEAN     NOT NULL DEFAULT true,
      part_time             BOOLEAN     NOT NULL DEFAULT false,

      -- Audit
      created_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      created_by            TEXT,
      updated_by            TEXT
    );
  `)
  await db.query(`
    CREATE INDEX IF NOT EXISTS idx_staff_members_email
      ON staff_members(LOWER(email));
  `)
  await db.query(`
    CREATE INDEX IF NOT EXISTS idx_staff_members_office
      ON staff_members(office_location);
  `)
  await db.query(`
    CREATE INDEX IF NOT EXISTS idx_staff_members_active
      ON staff_members(active) WHERE active = true;
  `)

  await seedOfficeLocations(db)
  await seedSignatureTemplates(db)

  _signatureTablesReady = true
}

// ── Seeders ──────────────────────────────────────────────────────

async function seedOfficeLocations(db: Pool): Promise<void> {
  const offices: Array<{
    slug:           string
    display_name:   string
    address_line1:  string
    city:           string
    state:          string
    zip:            string
    main_phone?:    string
    toll_free?:     string
    fax?:           string
    display_order:  number
  }> = [
    {
      slug:          'orange-hq',
      display_name:  'Orange HQ',
      address_line1: '1111 E. Katella Ave., Ste. 120',
      city:          'Orange',
      state:         'CA',
      zip:           '92867',
      main_phone:    '714.516.6700',
      toll_free:     '877.338.1108',
      display_order: 1,
    },
    {
      slug:          'glendale',
      display_name:  'Glendale',
      address_line1: '516 Burchett St.',
      city:          'Glendale',
      state:         'CA',
      zip:           '91203',
      main_phone:    '818.662.6700',
      toll_free:     '866.724.1050',
      display_order: 2,
    },
    {
      slug:          'ontario',
      display_name:  'Ontario',
      address_line1: '3200 Inland Empire Blvd., Ste. 235',
      city:          'Ontario',
      state:         'CA',
      zip:           '91764',
      main_phone:    '951.528.5915',
      display_order: 3,
    },
    {
      slug:          'porterville',
      display_name:  'Porterville',
      address_line1: '1150 W. Morton Ave., Ste. A',
      city:          'Porterville',
      state:         'CA',
      zip:           '93257',
      main_phone:    '559.833.2740',
      display_order: 4,
    },
    {
      slug:          'livermore-tsg',
      display_name:  'Livermore (TSG NorCal)',
      address_line1: '6111 Southfront Road, Suite F',
      city:          'Livermore',
      state:         'CA',
      zip:           '94551',
      main_phone:    '925.942.4040',
      display_order: 5,
    },
    {
      slug:          'las-vegas-tsg',
      display_name:  'Las Vegas (TSG NV)',
      address_line1: '930 S. 4th Street, Suite 210',
      city:          'Las Vegas',
      state:         'NV',
      zip:           '89101',
      display_order: 6,
    },
  ]

  for (const o of offices) {
    await db.query(
      `INSERT INTO office_locations
         (slug, display_name, address_line1, city, state, zip,
          main_phone, toll_free, fax, display_order)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
       ON CONFLICT (slug) DO NOTHING`,
      [
        o.slug,
        o.display_name,
        o.address_line1,
        o.city,
        o.state,
        o.zip,
        o.main_phone || null,
        o.toll_free  || null,
        o.fax        || null,
        o.display_order,
      ],
    )
  }
}

async function seedSignatureTemplates(db: Pool): Promise<void> {
  // The file (lib/signature-templates/corporate-standard.ts) is the source
  // of truth. On every cold start we UPSERT so the DB row always matches
  // the deployed code — no manual migration needed when the template HTML
  // changes. Only html_template, description, and updated_at are touched;
  // is_default and active are preserved on subsequent runs.
  await db.query(
    `INSERT INTO signature_templates (name, description, html_template, is_default)
     VALUES ($1, $2, $3, true)
     ON CONFLICT (name) DO UPDATE SET
       html_template = EXCLUDED.html_template,
       description   = EXCLUDED.description,
       updated_at    = NOW()`,
    [
      'Corporate Standard',
      'Default signature for all PCT employees',
      CORPORATE_STANDARD_HTML,
    ],
  )
}

// ── Office Locations ─────────────────────────────────────────────

export interface OfficeLocation {
  id:            number
  slug:          string
  display_name:  string
  address_line1: string
  address_line2: string | null
  city:          string
  state:         string
  zip:           string
  main_phone:    string | null
  toll_free:     string | null
  fax:           string | null
  active:        boolean
  display_order: number
}

export async function getAllOfficeLocations(): Promise<OfficeLocation[]> {
  await ensureSignatureTables()
  const db = getPool()
  const res = await db.query(`
    SELECT * FROM office_locations
    WHERE active = true
    ORDER BY display_order, display_name
  `)
  return res.rows
}

export async function getOfficeLocationBySlug(slug: string): Promise<OfficeLocation | null> {
  await ensureSignatureTables()
  const db = getPool()
  const res = await db.query(
    `SELECT * FROM office_locations WHERE slug = $1 LIMIT 1`,
    [slug],
  )
  return res.rows[0] || null
}

// ── Signature Templates ──────────────────────────────────────────

export interface SignatureTemplate {
  id:            number
  name:          string
  description:   string | null
  html_template: string
  active:        boolean
  is_default:    boolean
  created_at:    Date
  updated_at:    Date
}

export async function getAllSignatureTemplates(): Promise<SignatureTemplate[]> {
  await ensureSignatureTables()
  const db = getPool()
  const res = await db.query(`
    SELECT * FROM signature_templates
    WHERE active = true
    ORDER BY is_default DESC, name
  `)
  return res.rows
}

export async function getDefaultSignatureTemplate(): Promise<SignatureTemplate | null> {
  await ensureSignatureTables()
  const db = getPool()
  const res = await db.query(`
    SELECT * FROM signature_templates
    WHERE is_default = true AND active = true
    LIMIT 1
  `)
  return res.rows[0] || null
}

export async function getSignatureTemplateById(id: number): Promise<SignatureTemplate | null> {
  await ensureSignatureTables()
  const db = getPool()
  const res = await db.query(
    `SELECT * FROM signature_templates WHERE id = $1 LIMIT 1`,
    [id],
  )
  return res.rows[0] || null
}

// ── HR Employees (canonical roster — hr_employees) ────────────────
//
// The canonical HR core: the ~109-person union of vcard_employees +
// staff_members, populated by scripts/backfill-hr-employees.ts. This is
// HR's source of truth (the /admin/team/hr roster reads it). READ-ONLY
// from the app for now — create/deactivate tooling lands in a later
// phase. Distinct from vcard_employees (marketing/sales reps) and
// staff_members (signature center), both of which keep working as-is.

export interface HrEmployee {
  id:                 number
  first_name:         string
  last_name:          string
  full_legal_name:    string | null
  email:              string
  mobile:             string | null
  office_phone:       string | null
  title:              string | null
  department:         string | null
  office:             string | null
  photo_url:          string | null
  active:             boolean
  onboarding_type:    string   // 'sales_rep' | 'employee' — drives the onboarding checklist (inherited at onboarding time)
  is_new_hire:        boolean  // explicit new-hire flag; drives invite email tone
  employment_status:  string | null
  birthday:           string | null
  start_date:         string | null
  vcard_employee_id:  number | null
  staff_member_id:    number | null
  needs_dedup_review: boolean
  dedup_review_note:  string | null
  deactivated_at:     string | null
  created_at:         string
  updated_at:         string
}

export interface CreateHrEmployeeInput {
  first_name:      string
  last_name:       string
  email:           string            // required on add (decision: 2d); normalized lower/trim
  full_legal_name?: string | null
  title?:          string | null
  department?:     string | null
  office?:         string | null
  mobile?:         string | null
  office_phone?:   string | null
  start_date?:     string | null    // 'YYYY-MM-DD' or null; DATE column
  active?:         boolean
  onboarding_type?: string | null   // 'sales_rep' | 'employee'; defaults 'sales_rep'
  is_new_hire?:    boolean          // explicit new-hire flag; defaults true
  created_by?:     string | null
}

/**
 * Create a canonical hr_employees row (source FKs start NULL).
 *
 * email is required + normalized (lower/trim) and the UNIQUE constraint
 * applies — a duplicate throws a friendly 'already' error (the route
 * maps it to 409, never a 500).
 *
 * Layer 2 (create-time, sales_rep only, HR_SYNC_ENABLED-gated): after the
 * insert commits, maybeEnsureVcardForSalesRep links or creates a draft
 * vcard facet. Regular employees are untouched. Failures are swallowed
 * so the HR write never breaks (same discipline as Layer 1).
 */
export async function createHrEmployee(input: CreateHrEmployeeInput): Promise<HrEmployee> {
  const db = getPool()
  const first = input.first_name.trim()
  const last  = input.last_name.trim()
  if (!first || !last) throw new Error('first_name and last_name are required')

  const email = input.email.trim().toLowerCase()
  if (!email) throw new Error('email is required')

  // Friendly pre-check (the UNIQUE index is the real guard; this just
  // turns the common case into a clean message instead of a PG error).
  const dup = await db.query(`SELECT id FROM hr_employees WHERE email = $1 LIMIT 1`, [email])
  if (dup.rowCount && dup.rowCount > 0) {
    throw new Error(`An employee with email ${email} already exists.`)
  }

  let created: HrEmployee
  try {
    const res = await db.query(
      `INSERT INTO hr_employees (
         first_name, last_name, full_legal_name, email,
         mobile, office_phone, title, department, office,
         start_date, active, onboarding_type, is_new_hire, vcard_employee_id, staff_member_id,
         created_by, updated_by
       ) VALUES (
         $1,$2,$3,$4,$5,$6,$7,$8,$9,$10::date,$11,$12,$13,NULL,NULL,$14,$14
       )
       RETURNING *`,
      [
        first,
        last,
        input.full_legal_name?.trim() || null,
        email,
        input.mobile?.trim() || null,
        input.office_phone?.trim() || null,
        input.title?.trim() || null,
        input.department?.trim() || null,
        input.office?.trim() || null,
        input.start_date?.trim() || null,
        input.active === false ? false : true,
        normalizeOnboardingType(input.onboarding_type),
        input.is_new_hire === false ? false : true,
        input.created_by?.trim() || null,
      ],
    )
    created = res.rows[0] as HrEmployee
  } catch (err) {
    // Unique-violation safety net (race between the pre-check + insert).
    const code = (err as { code?: string })?.code
    if (code === '23505') {
      throw new Error(`An employee with email ${email} already exists.`)
    }
    throw err
  }

  // Layer 2 — AFTER the HR insert has committed. Lazy import avoids a
  // module cycle (ensure-vcard imports getPool/slug helpers from here).
  const { maybeEnsureVcardForSalesRep } = await import('@/lib/hr-sync/ensure-vcard')
  await maybeEnsureVcardForSalesRep(created, 'createHrEmployee')

  // Re-load so the returned row reflects vcard_employee_id when Layer 2 linked.
  return (await getHrEmployeeById(created.id)) ?? created
}

/**
 * Soft-deactivate or reactivate an HR employee. NEVER deletes.
 *   active=false → sets active=false, deactivated_at=NOW()
 *   active=true  → sets active=true,  deactivated_at=NULL (reactivate)
 *
 * Touches ONLY hr_employees — the linked vcard/staff facets are owned by
 * their teams and are left untouched.
 */
export async function setHrEmployeeActive(
  id: number,
  active: boolean,
  updatedBy?: string | null,
): Promise<HrEmployee | null> {
  const db = getPool()
  const res = await db.query(
    `UPDATE hr_employees
        SET active = $2,
            deactivated_at = CASE WHEN $2 = false THEN NOW() ELSE NULL END,
            updated_by = $3,
            updated_at = NOW()
      WHERE id = $1
      RETURNING *`,
    [id, active, updatedBy?.trim() || null],
  )
  const updated: HrEmployee | null = res.rows[0] || null

  // Live dedup recompute: active just changed, so recompute the flag for
  // this row's normalized-name group (active-duplicate rule). Deactivating
  // a duplicate clears the other row's stale badge; reactivating restores
  // it. Best-effort — never fails the active toggle.
  if (updated) {
    try {
      await recomputeHrDedupReview([normHrName(updated.first_name, updated.last_name)])
      const refreshed = (await db.query<HrEmployee>(
        `SELECT needs_dedup_review FROM hr_employees WHERE id = $1 LIMIT 1`,
        [id],
      )).rows[0]
      if (refreshed) updated.needs_dedup_review = refreshed.needs_dedup_review
    } catch (e) {
      console.error('recomputeHrDedupReview failed (setHrEmployeeActive):', e instanceof Error ? e.message : e)
    }
  }

  // §4e fire point — the active cascade (deactivate/reactivate). The HR
  // write has COMMITTED above; fire the sync AFTER, non-blocking +
  // flag-gated (OFF by default). A sync failure never affects this write.
  if (updated) await maybeSyncHrEmployeeDown(updated, 'setHrEmployeeActive')

  return updated
}

export interface HrDashboardStats {
  total:           number
  active:          number
  inactive:        number
  needsDedupReview: number
  recentAdditions: number   // created in the last 30 days (see caveat below)
  byDepartment:    Array<{ department: string; count: number }>
  byOffice:        Array<{ office: string; count: number }>
}

/**
 * At-a-glance HR aggregates for the HR dashboard. DB-light: all counts
 * computed with SQL aggregates (COUNT / GROUP BY) — never by loading all
 * rows and counting in JS. No external calls.
 *
 * CAVEAT — recentAdditions (created_at, last 30 days): immediately after
 * the 3b backfill this is ~the entire roster (every row was created the
 * same day). The dashboard labels it accordingly and does not headline
 * it; it becomes meaningful once organic adds/edits accrue (2d+).
 *
 * NOTE — no birthday/anniversary aggregates: birthday/start_date are
 * NULL until Phase 3 collects them, so there's nothing to aggregate yet.
 *
 * NULL handling: department/office can be NULL; they're bucketed under a
 * '(Unassigned)' label so the breakdowns always sum to the headcount.
 */
export async function getHrDashboardStats(): Promise<HrDashboardStats> {
  const db = getPool()

  const [headcount, byDept, byOffice] = await Promise.all([
    db.query(`
      SELECT
        COUNT(*)::int                                                   AS total,
        COUNT(*) FILTER (WHERE active = true)::int                      AS active,
        COUNT(*) FILTER (WHERE active = false)::int                     AS inactive,
        COUNT(*) FILTER (WHERE needs_dedup_review = true)::int          AS needs_dedup,
        COUNT(*) FILTER (WHERE created_at >= NOW() - INTERVAL '30 days')::int AS recent
      FROM hr_employees
    `),
    db.query(`
      SELECT COALESCE(NULLIF(TRIM(department), ''), '(Unassigned)') AS department,
             COUNT(*)::int AS count
      FROM hr_employees
      GROUP BY 1
      ORDER BY count DESC, department ASC
    `),
    db.query(`
      SELECT COALESCE(NULLIF(TRIM(office), ''), '(Unassigned)') AS office,
             COUNT(*)::int AS count
      FROM hr_employees
      GROUP BY 1
      ORDER BY count DESC, office ASC
    `),
  ])

  const h = headcount.rows[0]
  return {
    total:            h.total,
    active:           h.active,
    inactive:         h.inactive,
    needsDedupReview: h.needs_dedup,
    recentAdditions:  h.recent,
    byDepartment:     byDept.rows,
    byOffice:         byOffice.rows,
  }
}

/**
 * Fetch one canonical HR employee row. Returns null if no row.
 *
 * Intentionally HR-only: no marketing (vcard) / signature (staff) facet
 * lookups. The HR detail page is fully decoupled from those marketing-
 * owned tables in the UI, so there's nothing to join here. (Earlier this
 * fetched light facet summaries for cross-link panels; those panels were
 * removed, so the facet sub-selects went with them.)
 */
export async function getHrEmployeeById(id: number): Promise<HrEmployee | null> {
  const db = getPool()
  // ⚠️ DATE columns as ::text so birthday/start_date are ALWAYS strings
  // ('YYYY-MM-DD' | null), never JS Date objects. Consumers (e.g. the HR
  // detail page's toDateInput) call string ops like .slice on these — a
  // raw Date would crash. Overriding after * keeps the last-wins cast.
  const res = await db.query(
    `SELECT *,
            birthday::text   AS birthday,
            start_date::text AS start_date
       FROM hr_employees WHERE id = $1 LIMIT 1`,
    [id],
  )
  return res.rows[0] || null
}

export interface UpdateHrEmployeeInput {
  first_name?:   string
  last_name?:    string
  full_legal_name?: string | null
  title?:        string | null
  department?:   string | null
  office?:       string | null
  email?:        string
  mobile?:       string | null
  office_phone?: string | null
  active?:       boolean
  // T6 profile fields. birthday/start_date are DATE columns (not
  // timestamptz): pass a 'YYYY-MM-DD' string or null — never a raw JS Date.
  // photo_url is a LIVE shared sync field (in ACTIVE_SHARED_FIELDS), so
  // editing it here cascades to linked facets via maybeSyncHrEmployeeDown.
  birthday?:     string | null
  start_date?:   string | null
  photo_url?:    string | null
  updated_by?:   string | null
}

/**
 * Update an HR employee's core fields. Touches ONLY hr_employees.
 *
 * Reuses the 2d active/deactivated_at semantics: if `active` is included,
 * active=false stamps deactivated_at=NOW() and active=true clears it to
 * NULL — identical to setHrEmployeeActive, not a forked code path.
 *
 * email (if provided) is normalized lower/trim and the UNIQUE constraint
 * applies — a duplicate throws a friendly 'already' error (route → 409).
 * Returns null if the row doesn't exist.
 */
export async function updateHrEmployee(
  id: number,
  input: UpdateHrEmployeeInput,
): Promise<HrEmployee | null> {
  const db = getPool()

  // Capture the row BEFORE the edit so a rename can also clear the OLD
  // name-group (and so we know whether name/email/active actually changed).
  const before = (await db.query<HrEmployee>(`SELECT * FROM hr_employees WHERE id = $1 LIMIT 1`, [id])).rows[0] || null

  const sets: string[] = []
  const vals: unknown[] = []
  function add(col: string, value: unknown) {
    vals.push(value)
    sets.push(`${col} = $${vals.length}`)
  }

  if (input.first_name !== undefined)      add('first_name', input.first_name.trim())
  if (input.last_name !== undefined)       add('last_name', input.last_name.trim())
  if (input.full_legal_name !== undefined) add('full_legal_name', input.full_legal_name?.trim() || null)
  if (input.title !== undefined)           add('title', input.title?.trim() || null)
  if (input.department !== undefined)      add('department', input.department?.trim() || null)
  if (input.office !== undefined)          add('office', input.office?.trim() || null)
  if (input.mobile !== undefined)          add('mobile', input.mobile?.trim() || null)
  if (input.office_phone !== undefined)    add('office_phone', input.office_phone?.trim() || null)

  // T6 — DATE columns. The value is a 'YYYY-MM-DD' string (validated at the
  // route) or null; bound as a normal param + cast so PG parses it as DATE.
  // ⚠️ No raw JS Date into SQL (drizzle-timestamp-coercion). photo_url is a
  // plain text col but a SHARED sync field — its edit cascades post-commit.
  if (input.birthday !== undefined) {
    const v = input.birthday?.trim() || null
    vals.push(v)
    sets.push(`birthday = $${vals.length}::date`)
  }
  if (input.start_date !== undefined) {
    const v = input.start_date?.trim() || null
    vals.push(v)
    sets.push(`start_date = $${vals.length}::date`)
  }
  if (input.photo_url !== undefined)       add('photo_url', input.photo_url?.trim() || null)

  if (input.email !== undefined) {
    const email = input.email.trim().toLowerCase()
    if (!email) throw new Error('email cannot be blank')
    const dup = await db.query(
      `SELECT id FROM hr_employees WHERE email = $1 AND id <> $2 LIMIT 1`,
      [email, id],
    )
    if (dup.rowCount && dup.rowCount > 0) {
      throw new Error(`An employee with email ${email} already exists.`)
    }
    add('email', email)
  }

  // Reuse the 2d deactivate semantics for the active toggle: a single
  // bound param drives both `active` and the `deactivated_at` CASE, so
  // the behavior is identical to setHrEmployeeActive (not forked).
  if (input.active !== undefined) {
    vals.push(input.active)
    const p = `$${vals.length}`
    sets.push(`active = ${p}`)
    sets.push(`deactivated_at = CASE WHEN ${p} = false THEN NOW() ELSE NULL END`)
  }

  // Always stamp the actor + updated_at.
  add('updated_by', input.updated_by?.trim() || null)
  sets.push(`updated_at = NOW()`)

  if (sets.length === 0) {
    // Nothing to update — return the current row unchanged.
    const cur = await db.query(`SELECT * FROM hr_employees WHERE id = $1 LIMIT 1`, [id])
    return cur.rows[0] || null
  }

  vals.push(id)
  let updated: HrEmployee | null
  try {
    const res = await db.query(
      `UPDATE hr_employees SET ${sets.join(', ')} WHERE id = $${vals.length} RETURNING *`,
      vals,
    )
    updated = res.rows[0] || null
  } catch (err) {
    const code = (err as { code?: string })?.code
    if (code === '23505') {
      throw new Error('An employee with that email already exists.')
    }
    throw err
  }

  // Live dedup recompute: if name / email / active changed, recompute the
  // needs_dedup_review flag for the affected normalized-name group(s) —
  // both the OLD name (so a rename empties the prior group) and the NEW
  // name. Active-duplicate rule, reusing the backfill normalization. This
  // is the real fix: deactivating a duplicate now clears the other's flag.
  if (updated) {
    const nameOrEmailOrActiveChanged =
      input.first_name !== undefined ||
      input.last_name !== undefined ||
      input.email !== undefined ||
      input.active !== undefined
    if (nameOrEmailOrActiveChanged) {
      try {
        const names: string[] = []
        if (before) names.push(normHrName(before.first_name, before.last_name))
        names.push(normHrName(updated.first_name, updated.last_name))
        await recomputeHrDedupReview(names)
        // Reflect the recomputed flag on the returned row.
        const refreshed = (await db.query<HrEmployee>(
          `SELECT needs_dedup_review FROM hr_employees WHERE id = $1 LIMIT 1`,
          [id],
        )).rows[0]
        if (refreshed) updated.needs_dedup_review = refreshed.needs_dedup_review
      } catch (e) {
        // Recompute is best-effort; never fail the user's edit over it.
        console.error('recomputeHrDedupReview failed (updateHrEmployee):', e instanceof Error ? e.message : e)
      }
    }
  }

  // §4e fire point — the HR write has COMMITTED above. Fire the sync AFTER,
  // non-blocking + flag-gated (OFF by default). A sync failure is logged
  // and swallowed; it can never undo or fail this update (the row is
  // already returned-ready). Skipped entirely if the row vanished.
  if (updated) await maybeSyncHrEmployeeDown(updated, 'updateHrEmployee')

  return updated
}

/**
 * Read the full HR roster. Order: first name A-Z, case-insensitive,
 * then last name for ties. DB-light: a single indexed SELECT, no joins,
 * no external calls.
 */
export async function getAllHrEmployees(): Promise<HrEmployee[]> {
  const db = getPool()
  const res = await db.query(`
    SELECT id, first_name, last_name, full_legal_name, email,
           mobile, office_phone, title, department, office, photo_url,
           active, onboarding_type, employment_status, birthday, start_date,
           vcard_employee_id, staff_member_id,
           needs_dedup_review, dedup_review_note, deactivated_at,
           created_at, updated_at
      FROM hr_employees
     ORDER BY active DESC,
              LOWER(COALESCE(first_name, '')) ASC,
              LOWER(COALESCE(last_name,  '')) ASC,
              id ASC
  `)
  return res.rows
}

// ── HR Onboarding (Phase 4 — token issue/resolve) ─────────────────
//
// Modeled on issueOnboardingToken / resolveOnboardingByToken (rep flow),
// but isolated: HR's own token primitive (lib/hr-onboarding-token.ts) +
// its own table (hr_onboarding). WRITTEN FOR REVIEW (4a) — not wired to
// any route yet (4c does the public surface).

export interface HrOnboardingRecord {
  id:               number
  hr_employee_id:   number | null
  status:           string
  onboarding_type:  string   // 'employee' | 'sales_rep'
  invited_email:    string | null
  payload:          Record<string, unknown>
  created_by:       string | null
  created_at:       string
  updated_at:       string
  invited_at:       string | null
  submitted_at:     string | null
  finalized_at:     string | null
  intro_email_sent_at: string | null
}

// Columns safe to return to callers (auth-only token fields excluded).
const HR_ONBOARDING_COLS = `
  id, hr_employee_id, status, onboarding_type, invited_email, payload,
  created_by,
  created_at::text  AS created_at,
  updated_at::text  AS updated_at,
  invited_at::text  AS invited_at,
  submitted_at::text AS submitted_at,
  finalized_at::text AS finalized_at,
  intro_email_sent_at::text AS intro_email_sent_at
`

/**
 * Issue (or re-issue) a tokenized HR-onboarding link. Signs a fresh
 * token, stores sha256(token) + a 14-day expiry on the row, and returns
 * the RAW token (to be emailed — NEVER logged or stored raw).
 *
 * ⚠️ Overwrites any prior token_hash → re-issuing INVALIDATES old links
 * (the prior hash no longer matches). Returns null if the row is gone.
 */
export async function issueHrOnboardingToken(onboardingId: number): Promise<string | null> {
  const db = getPool()

  const token  = await signHrOnboardingToken(onboardingId)
  const hash   = hashHrOnboardingToken(token)
  // 30-day TTL — MUST match the JWT exp in lib/hr-onboarding-token.ts (EXPIRES).
  const expIso = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString()

  const res = await db.query(
    `UPDATE hr_onboarding
        SET token_hash       = $1,
            token_expires_at = $2::timestamptz,
            updated_at       = NOW()
      WHERE id = $3
      RETURNING id`,
    [hash, expIso, onboardingId],
  )
  if (!res.rows[0]) return null
  return token
}

/**
 * THE HR token gate (default-deny). Verifies, in order — ALL required:
 *   1. JWT signature + expiry + purpose==='hr_onboarding'
 *      (verifyHrOnboardingToken — also rejects rep tokens)
 *   2. the hr_onboarding row exists
 *   3. sha256(presentedToken) === stored token_hash
 *   4. stored token_expires_at is in the future (authoritative,
 *      revocable expiry — defense-in-depth beyond the JWT exp)
 * Returns the record on all-valid, else null. Never throws.
 */
export async function resolveHrOnboardingByToken(token: string): Promise<HrOnboardingRecord | null> {
  try {
    const verified = await verifyHrOnboardingToken(token)
    if (!verified) return null

    const db = getPool()
    const res = await db.query(
      `SELECT ${HR_ONBOARDING_COLS},
              token_hash,
              token_expires_at::text AS token_expires_at
         FROM hr_onboarding
        WHERE id = $1
        LIMIT 1`,
      [verified.hr_onboarding_id],
    )
    const row = res.rows[0] as
      (HrOnboardingRecord & { token_hash: string | null; token_expires_at: string | null })
      | undefined
    if (!row) return null

    if (!row.token_hash || row.token_hash !== hashHrOnboardingToken(token)) return null
    if (!row.token_expires_at || new Date(row.token_expires_at).getTime() <= Date.now()) return null

    const { token_hash: _h, token_expires_at: _e, ...record } = row
    void _h; void _e
    return record as HrOnboardingRecord
  } catch {
    return null
  }
}

// ── HR Onboarding — admin-side create / list (4b) ──────────────────
//
// Writes ONLY hr_onboarding. Reads hr_employees for the existing-
// employee path. Does NOT write hr_employees/vcard/staff (finalize, 4e,
// creates/updates hr_employees — not here).

// Onboarding statuses considered "in flight" for the dup-guard.
const HR_ONBOARDING_ACTIVE_STATUSES = ['draft', 'invited', 'in_progress', 'submitted']

export interface CreateHrOnboardingExisting {
  hr_employee_id:   number
  created_by?:      string | null
  // No onboarding_type: the existing-employee path ALWAYS derives the type
  // from the employee record (enforced in createHrOnboardingForExisting).
}
export interface CreateHrOnboardingShell {
  first_name:       string
  last_name:        string
  invited_email:    string
  created_by?:      string | null
  onboarding_type?: string | null
}

// Normalize an onboarding_type to a valid value, defaulting to 'sales_rep'
// (the safe, current-behavior fallback) on anything missing/invalid.
function normalizeOnboardingType(t: string | null | undefined): 'employee' | 'sales_rep' {
  return t === 'employee' ? 'employee' : 'sales_rep'
}

/**
 * Normalized full-name key for dedup — IDENTICAL rule to the backfill's
 * normName (scripts/backfill-hr-employees.ts): lower/trim first + last,
 * collapse internal whitespace. Keep these in lockstep so the live
 * recompute matches the original flagging logic.
 */
function normHrName(first: string | null | undefined, last: string | null | undefined): string {
  return `${(first ?? '').trim().toLowerCase()} ${(last ?? '').trim().toLowerCase()}`
    .replace(/\s+/g, ' ')
    .trim()
}

/**
 * Live recompute of needs_dedup_review for the normalized-name group(s)
 * touched by an employee mutation (active / name / email change).
 *
 * The backfill set the flag ONCE: a row needs review if it shares a
 * normalized full name with another row at a DIFFERENT email. That flag
 * was never recomputed, so deactivating a duplicate left a stale badge +
 * an inflated banner count.
 *
 * This recomputes the flag among ACTIVE employees only (the intent is
 * "active duplicates need review"). For every employee whose normalized
 * name matches one of `names`, set needs_dedup_review = true iff there is
 * another ACTIVE employee with the same normalized name but a different
 * email; false otherwise. Inactive rows are always cleared (they can't be
 * an active duplicate). Runs in one statement per group, no row-loading
 * in JS for the decision.
 *
 * `names` is the set of normalized names to recompute — typically the
 * row's name BEFORE and AFTER the edit (a rename can empty out the old
 * group and create/extend a new one).
 */
async function recomputeHrDedupReview(names: string[]): Promise<void> {
  const targets = [...new Set(names.map((n) => n.trim()).filter((n) => n.length > 0))]
  if (targets.length === 0) return
  const db = getPool()
  // Normalized name is computed inline with the SAME rule as normHrName:
  // lower(trim(first) || ' ' || trim(last)) with collapsed whitespace via
  // regexp_replace. Active-duplicate = another ACTIVE row, same normalized
  // name, different (lower/trimmed) email.
  await db.query(
    `
    WITH norm AS (
      SELECT
        id,
        active,
        regexp_replace(
          trim(lower(coalesce(first_name, '')) || ' ' || lower(coalesce(last_name, ''))),
          '\\s+', ' ', 'g'
        )                              AS name_key,
        lower(trim(coalesce(email, ''))) AS email_key
      FROM hr_employees
    ),
    flagged AS (
      SELECT
        n.id,
        (
          n.active = true
          AND EXISTS (
            SELECT 1 FROM norm o
             WHERE o.id <> n.id
               AND o.active = true
               AND o.name_key = n.name_key
               AND o.email_key <> n.email_key
          )
        ) AS should_flag
      FROM norm n
      WHERE n.name_key = ANY($1::text[])
    )
    UPDATE hr_employees e
       SET needs_dedup_review = f.should_flag,
           updated_at = e.updated_at
      FROM flagged f
     WHERE e.id = f.id
       AND e.needs_dedup_review IS DISTINCT FROM f.should_flag
    `,
    [targets],
  )
}

/**
 * Find an in-flight onboarding for an existing employee (by FK) or a
 * shell (by invited_email). Used as the dup-guard so HR doesn't silently
 * double-create. Returns the record or null.
 */
export async function findActiveHrOnboarding(opts: {
  hrEmployeeId?: number | null
  email?: string | null
}): Promise<HrOnboardingRecord | null> {
  const db = getPool()
  if (opts.hrEmployeeId != null) {
    const res = await db.query(
      `SELECT ${HR_ONBOARDING_COLS}
         FROM hr_onboarding
        WHERE hr_employee_id = $1
          AND status = ANY($2)
        ORDER BY id DESC LIMIT 1`,
      [opts.hrEmployeeId, HR_ONBOARDING_ACTIVE_STATUSES],
    )
    return res.rows[0] || null
  }
  const email = opts.email?.trim().toLowerCase()
  if (email) {
    const res = await db.query(
      `SELECT ${HR_ONBOARDING_COLS}
         FROM hr_onboarding
        WHERE LOWER(invited_email) = $1
          AND status = ANY($2)
        ORDER BY id DESC LIMIT 1`,
      [email, HR_ONBOARDING_ACTIVE_STATUSES],
    )
    return res.rows[0] || null
  }
  return null
}

/**
 * Thrown when an employee ALREADY has an open onboarding and a second
 * create is attempted. Distinct from a generic failure so callers can
 * treat it as a clean "skip" (same outcome as the findActiveHrOnboarding
 * check-guard) instead of surfacing a 500. Raised when the partial unique
 * index hr_onboarding_one_open_per_employee rejects a concurrent insert
 * (Postgres 23505).
 */
export class HrOnboardingOpenConflictError extends Error {
  constructor(message = 'Employee already has an open onboarding.') {
    super(message)
    this.name = 'HrOnboardingOpenConflictError'
  }
}

// Name of the partial unique index (migration 2026-07-09) enforcing
// "at most one open onboarding per employee-linked onboarding".
const HR_ONBOARDING_OPEN_INDEX = 'hr_onboarding_one_open_per_employee'

/**
 * Create an onboarding for an EXISTING employee. Sets hr_employee_id,
 * defaults invited_email from the employee, status='draft'. Validates
 * the employee exists. Writes only hr_onboarding.
 *
 * ⚠️ ATOMIC dup-guard: a partial unique index makes two OPEN onboardings
 * for the same employee structurally impossible. The check-then-insert in
 * callers handles the common case; here we CATCH the unique-violation
 * (23505 on that index) from the concurrent-race case and re-throw a
 * typed HrOnboardingOpenConflictError so callers funnel it to "skipped",
 * not a 500. (Belt + suspenders.)
 */
export async function createHrOnboardingForExisting(
  input: CreateHrOnboardingExisting,
): Promise<HrOnboardingRecord> {
  const db = getPool()
  const emp = await db.query(
    `SELECT id, first_name, last_name, email, onboarding_type FROM hr_employees WHERE id = $1 LIMIT 1`,
    [input.hr_employee_id],
  )
  if (!emp.rows[0]) throw new Error('Employee not found.')
  const e = emp.rows[0]

  const payload = {
    first_name: e.first_name,
    last_name:  e.last_name,
    email:      e.email,
  }

  // Type is ALWAYS INHERITED from the employee record (set on Add
  // Employee) — never from a caller-supplied override. The employee's
  // stored type is the single source of truth, so inheritance is enforced
  // here, not merely a UI convention.
  const onboardingType = normalizeOnboardingType(e.onboarding_type)

  let res
  try {
    res = await db.query(
      `INSERT INTO hr_onboarding (hr_employee_id, status, onboarding_type, invited_email, payload, created_by)
       VALUES ($1, 'draft', $2, $3, $4::jsonb, $5)
       RETURNING ${HR_ONBOARDING_COLS}`,
      [input.hr_employee_id, onboardingType, e.email?.trim().toLowerCase() || null, JSON.stringify(payload), input.created_by?.trim() || null],
    )
  } catch (err) {
    // 23505 on the partial unique index = a concurrent open onboarding
    // already won the race. Treat as a clean conflict (caller → skip).
    const code = (err as { code?: string })?.code
    const constraint = (err as { constraint?: string })?.constraint
    if (code === '23505' && (constraint === HR_ONBOARDING_OPEN_INDEX || constraint == null)) {
      throw new HrOnboardingOpenConflictError()
    }
    throw err
  }
  const row = res.rows[0] as HrOnboardingRecord
  // Seed the checklist (idempotent) from the explicitly-written type.
  await seedHrOnboardingItems(row.id, row.onboarding_type)
  return row
}

// Statuses of an open onboarding for which a (re)send is still meaningful —
// the employee HASN'T completed. submitted/finalized/cancelled are NOT
// re-sendable (submitted/finalized = done/mid-review; cancelled = dead).
export const HR_ONBOARDING_SENDABLE_STATUSES = ['draft', 'invited', 'in_progress'] as const

export interface BulkInviteEligibleRow {
  id:    number
  name:  string
  email: string
  /**
   * 'new'           → no open onboarding; bulk should CREATE + send.
   * 'existing_open' → already has a sendable open onboarding; bulk should
   *                   REUSE it + send (never create a duplicate).
   */
  category:            'new' | 'existing_open'
  /** Set for 'existing_open' — the onboarding to reuse for the send. */
  open_onboarding_id:  number | null
}

export interface BulkInviteEligibleResult {
  /** Send candidates: active existing staff w/ a work email, classified by
   *  their LATEST onboarding — 'new' (none, or a cancelled/unknown latest →
   *  create) or 'existing_open' (latest is draft/invited/in_progress →
   *  reuse + send). Anyone whose LATEST onboarding is submitted/finalized
   *  is EXCLUDED (done / mid-review). */
  excluded: Array<{ id: number; name: string; reason: string }>
  eligible: BulkInviteEligibleRow[]
  /** Excluded because they have no (blank) work email — REPORTED, not dropped. */
  skippedNoEmail: Array<{ id: number; name: string }>
  /** Convenience counts for the UI breakdown. */
  counts: { total: number; new: number; existingOpen: number }
}

/**
 * Eligible SEND set for the bulk invite. An employee is a send candidate
 * when ALL of:
 *   - active = true
 *   - is_new_hire = false            (true existing staff)
 *   - has a non-blank work email     (NULLIF(TRIM(email),'') IS NOT NULL)
 *
 * ⚠️ State is derived from the employee's SINGLE LATEST onboarding row —
 * NOT from independent "latest open" / "latest done" lookups (that older
 * shape mis-classified someone with an OLDER open row + a NEWER finalized
 * row as 'existing_open' and would have re-invited a completed employee;
 * the atomic index can't prevent it since finalized isn't an open status).
 *
 * Classification by latest_ob.status:
 *   - latest_ob IS NULL                          → 'new'          (create + send)
 *   - draft | invited | in_progress              → 'existing_open' (reuse + send)
 *   - submitted | finalized                      → EXCLUDED       (done / mid-review; never re-invite)
 *   - cancelled (or any other/unknown status)    → 'new'          (re-invitable — see below)
 *
 * ⚠️ CANCELLED-LATEST → 'new' (documented choice): a cancelled latest
 * onboarding means the prior link was voided and the employee has no
 * active/completed onboarding, so they are legitimately re-invitable. We
 * treat them as 'new' (create a fresh onboarding + send). The atomic
 * partial unique index only constrains OPEN statuses, so a new row
 * alongside a cancelled one is allowed. Any unexpected/unknown status
 * falls into this same re-invitable bucket (fail-open to re-invite is
 * safe — a duplicate OPEN row is still structurally impossible).
 *
 * ⚠️ ORDERING: "latest" = ORDER BY o.id DESC. hr_onboarding.id is a
 * monotonic SERIAL PK, so the highest id is unambiguously the most-recently
 * created row. This is preferred over created_at, which can tie to the
 * same timestamp for rows created in the same transaction/batch (id breaks
 * ties deterministically).
 *
 * Blank-work-email employees are returned in `skippedNoEmail` (reported).
 */
export async function getEmployeesEligibleForBulkInvite(): Promise<BulkInviteEligibleResult> {
  const db = getPool()
  const res = await db.query(
    `SELECT e.id, e.is_new_hire,
            TRIM(COALESCE(e.first_name,'') || ' ' || COALESCE(e.last_name,'')) AS name,
            NULLIF(TRIM(e.email), '') AS email,
            latest_ob.id     AS latest_onboarding_id,
            latest_ob.status AS latest_onboarding_status
       FROM hr_employees e
       LEFT JOIN LATERAL (
         SELECT o.id, o.status FROM hr_onboarding o
          WHERE o.hr_employee_id = e.id
          ORDER BY o.id DESC LIMIT 1
       ) latest_ob ON true
      WHERE e.active = true
      ORDER BY e.first_name ASC, e.last_name ASC, e.id ASC`,
  )

  const sendable = new Set<string>(HR_ONBOARDING_SENDABLE_STATUSES)
  const excluded: BulkInviteEligibleResult['excluded'] = []
  const eligible: BulkInviteEligibleRow[] = []
  const skippedNoEmail: Array<{ id: number; name: string }> = []
  for (const r of res.rows) {
    const name = String(r.name || '').trim() || `Employee #${r.id}`
    const status = r.latest_onboarding_status
    if (r.is_new_hire !== false || status === 'submitted' || status === 'finalized') {
      const reason = r.is_new_hire !== false ? 'New hire' :
        status === 'submitted' ? 'Submitted for HR review' : 'Onboarding finalized'
      excluded.push({ id: r.id, name, reason })
      continue
    }
    if (r.email == null) {
      excluded.push({ id: r.id, name, reason: 'Missing work email' })
      skippedNoEmail.push({ id: r.id, name })
      continue
    }
    const latestStatus = r.latest_onboarding_status as string | null
    const latestId = r.latest_onboarding_id != null ? Number(r.latest_onboarding_id) : null
    // 'existing_open' ONLY when the LATEST row is a sendable open status;
    // everything else that survived the SQL exclusion (no onboarding, or a
    // cancelled/unknown latest) is re-invitable → 'new'.
    const isExistingOpen = latestStatus != null && sendable.has(latestStatus)
    eligible.push({
      id: r.id,
      name,
      email: String(r.email).trim(),
      category: isExistingOpen ? 'existing_open' : 'new',
      open_onboarding_id: isExistingOpen ? latestId : null,
    })
  }
  const newCount = eligible.filter((e) => e.category === 'new').length
  return {
    eligible,
    excluded,
    skippedNoEmail,
    counts: { total: eligible.length, new: newCount, existingOpen: eligible.length - newCount },
  }
}

/**
 * Create an onboarding for a brand-NEW shell (no hr_employees row yet).
 * hr_employee_id stays NULL; name/email staged in payload + invited_email
 * for the invite + later finalize. Writes only hr_onboarding.
 */
export async function createHrOnboardingShell(
  input: CreateHrOnboardingShell,
): Promise<HrOnboardingRecord> {
  const db = getPool()
  const first = input.first_name.trim()
  const last  = input.last_name.trim()
  const email = input.invited_email.trim().toLowerCase()
  if (!first || !last) throw new Error('First name and last name are required.')
  if (!email) throw new Error('Invited email is required.')

  const payload = { first_name: first, last_name: last, email }

  const onboardingType = normalizeOnboardingType(input.onboarding_type)

  const res = await db.query(
    `INSERT INTO hr_onboarding (hr_employee_id, status, onboarding_type, invited_email, payload, created_by)
     VALUES (NULL, 'draft', $1, $2, $3::jsonb, $4)
     RETURNING ${HR_ONBOARDING_COLS}`,
    [onboardingType, email, JSON.stringify(payload), input.created_by?.trim() || null],
  )
  const row = res.rows[0] as HrOnboardingRecord
  // Seed the checklist (idempotent) from the explicitly-written type.
  await seedHrOnboardingItems(row.id, row.onboarding_type)
  return row
}

export interface HrOnboardingListRow extends HrOnboardingRecord {
  employee_name: string | null
  // Expiry timestamp for DISPLAY only (the token_hash is never exposed).
  token_expires_at: string | null
}

// o.-qualified version of HR_ONBOARDING_COLS for the JOINed list query.
// hr_employees (he) shares column names (id, created_at, created_by, …),
// so the onboarding columns MUST be table-qualified or Postgres raises
// 42702 "column reference 'id' is ambiguous" before reading any rows.
// Defined locally so the shared HR_ONBOARDING_COLS const stays intact for
// the single-table (non-join) callers. Field names/shape are identical.
const HR_ONBOARDING_COLS_QUALIFIED = `
  o.id, o.hr_employee_id, o.status, o.onboarding_type, o.invited_email, o.payload,
  o.created_by,
  o.created_at::text  AS created_at,
  o.updated_at::text  AS updated_at,
  o.invited_at::text  AS invited_at,
  o.submitted_at::text AS submitted_at,
  o.finalized_at::text AS finalized_at
`

/** List all onboardings (most recent first) with a display name. */
export async function getAllHrOnboardings(): Promise<HrOnboardingListRow[]> {
  const db = getPool()
  const res = await db.query(`
    SELECT ${HR_ONBOARDING_COLS_QUALIFIED},
           o.token_expires_at::text AS token_expires_at,
           COALESCE(
             he.first_name || ' ' || he.last_name,
             NULLIF(TRIM(COALESCE(o.payload->>'first_name','') || ' ' || COALESCE(o.payload->>'last_name','')), '')
           ) AS employee_name
      FROM hr_onboarding o
      LEFT JOIN hr_employees he ON he.id = o.hr_employee_id
     ORDER BY o.id DESC
  `)
  return res.rows
}

// HrOnboardingRecord + the expiry timestamp for DISPLAY (hash excluded).
export interface HrOnboardingDetail extends HrOnboardingRecord {
  token_expires_at: string | null
}

/** One onboarding by id (auth-only token HASH excluded; expiry exposed for display). */
export async function getHrOnboardingById(id: number): Promise<HrOnboardingDetail | null> {
  const db = getPool()
  const res = await db.query(
    `SELECT ${HR_ONBOARDING_COLS}, token_expires_at::text AS token_expires_at
       FROM hr_onboarding WHERE id = $1 LIMIT 1`,
    [id],
  )
  return res.rows[0] || null
}

// ── HR Onboarding CHECKLIST (hr_onboarding_items) ──────────────────
//
// Manual per-hire checklist on the Phase 4 spine. Writes ONLY
// hr_onboarding_items — never payload / hr_employees / facets. Status
// vocabulary matches the legacy rep flow (pending|in_progress|complete);
// `source` is the dormant 'manual'|'auto' seam (v1 all manual).

export interface HrOnboardingItem {
  id:            number
  onboarding_id: number
  item_key:      string
  label:         string
  category:      string
  status:        string   // 'pending' | 'in_progress' | 'complete'
  source:        string   // 'manual' | 'auto'
  sort_order:    number
  completed_at:  string | null
  completed_by:  string | null
  created_at:    string
  updated_at:    string
}

const HR_ONBOARDING_ITEM_COLS = `
  id, onboarding_id, item_key, label, category, status, source, sort_order,
  completed_at::text AS completed_at,
  completed_by,
  created_at::text   AS created_at,
  updated_at::text   AS updated_at
`

export const HR_ONBOARDING_TEMPLATE_TYPES = ['sales_rep', 'employee'] as const
export type HrOnboardingTemplateType = (typeof HR_ONBOARDING_TEMPLATE_TYPES)[number]

export const HR_ONBOARDING_CHECKLIST_CATEGORIES = [
  'administrative',
  'marketing',
  'customer-service',
  'it',
] as const
export type HrOnboardingChecklistCategory = (typeof HR_ONBOARDING_CHECKLIST_CATEGORIES)[number]

const HR_ONBOARDING_TEMPLATE_COLS = `
  id,
  onboarding_type,
  item_key,
  label,
  category,
  sort_order,
  active,
  created_at::text     AS created_at,
  updated_at::text     AS updated_at,
  created_by,
  updated_by,
  deactivated_at::text AS deactivated_at
`

export interface HrOnboardingChecklistTemplate {
  id:              number
  onboarding_type: HrOnboardingTemplateType
  item_key:        string
  label:           string
  category:        HrOnboardingChecklistCategory
  sort_order:      number
  active:          boolean
  created_at:      string
  updated_at:      string
  created_by:      string | null
  updated_by:      string | null
  deactivated_at:  string | null
}

export class HrChecklistTemplateError extends Error {
  status: number

  constructor(message: string, status = 400) {
    super(message)
    this.name = 'HrChecklistTemplateError'
    this.status = status
  }
}

function normalizeTemplateTypeForWrite(type: string | null | undefined): HrOnboardingTemplateType {
  if (type === 'sales_rep' || type === 'employee') return type
  throw new HrChecklistTemplateError('onboarding_type must be one of: sales_rep, employee')
}

function normalizeChecklistCategory(category: string | null | undefined): HrOnboardingChecklistCategory {
  if (HR_ONBOARDING_CHECKLIST_CATEGORIES.includes(category as HrOnboardingChecklistCategory)) {
    return category as HrOnboardingChecklistCategory
  }
  throw new HrChecklistTemplateError(
    `category must be one of: ${HR_ONBOARDING_CHECKLIST_CATEGORIES.join(', ')}`,
  )
}

function isUniqueTemplateKeyConflict(err: unknown): boolean {
  return (
    typeof err === 'object' &&
    err !== null &&
    'code' in err &&
    (err as { code?: string }).code === '23505'
  )
}

function cleanActor(actor: string | null | undefined): string | null {
  return actor?.trim() || null
}

async function resequenceChecklistTemplateIds(
  queryable: { query: (text: string, params?: unknown[]) => Promise<unknown> },
  ids: number[],
) {
  for (let i = 0; i < ids.length; i++) {
    await queryable.query(
      `UPDATE hr_onboarding_item_templates
          SET sort_order = $2,
              updated_at = NOW()
        WHERE id = $1`,
      [ids[i], i + 1],
    )
  }
}

/** All template rows for a type (active + inactive), in editor/display order. */
export async function getChecklistTemplates(
  onboarding_type: string,
): Promise<HrOnboardingChecklistTemplate[]> {
  const type = normalizeTemplateTypeForWrite(onboarding_type)
  const db = getPool()
  const res = await db.query(
    `SELECT ${HR_ONBOARDING_TEMPLATE_COLS}
       FROM hr_onboarding_item_templates
      WHERE onboarding_type = $1
      ORDER BY sort_order ASC, id ASC`,
    [type],
  )
  return res.rows as HrOnboardingChecklistTemplate[]
}

export async function addChecklistTemplateItem(
  onboarding_type: string,
  input: {
    item_key:    string
    label:       string
    category:    string
    sort_order?: number | null
  },
  actor?: string | null,
): Promise<HrOnboardingChecklistTemplate> {
  const type = normalizeTemplateTypeForWrite(onboarding_type)
  const itemKey = input.item_key.trim()
  const label = input.label.trim()
  const category = normalizeChecklistCategory(input.category)
  if (!itemKey) throw new HrChecklistTemplateError('item_key is required.')
  if (!label) throw new HrChecklistTemplateError('label is required.')

  const db = getPool()
  const client = await db.connect()
  try {
    await client.query('BEGIN')
    const existing = await client.query(
      `SELECT id
         FROM hr_onboarding_item_templates
        WHERE onboarding_type = $1
        ORDER BY sort_order ASC, id ASC
        FOR UPDATE`,
      [type],
    )
    const targetOrder = Number.isInteger(input.sort_order)
      ? Math.max(1, Math.min(Number(input.sort_order), existing.rows.length + 1))
      : existing.rows.length + 1

    if (targetOrder <= existing.rows.length) {
      await client.query(
        `UPDATE hr_onboarding_item_templates
            SET sort_order = sort_order + 1,
                updated_at = NOW()
          WHERE onboarding_type = $1
            AND sort_order >= $2`,
        [type, targetOrder],
      )
    }

    const res = await client.query(
      `INSERT INTO hr_onboarding_item_templates
         (onboarding_type, item_key, label, category, sort_order, active, created_by, updated_by)
       VALUES ($1, $2, $3, $4, $5, true, $6, $6)
       RETURNING ${HR_ONBOARDING_TEMPLATE_COLS}`,
      [type, itemKey, label, category, targetOrder, cleanActor(actor)],
    )
    await client.query('COMMIT')
    return res.rows[0] as HrOnboardingChecklistTemplate
  } catch (err) {
    await client.query('ROLLBACK')
    if (isUniqueTemplateKeyConflict(err)) {
      throw new HrChecklistTemplateError(
        `item_key "${itemKey}" already exists for ${type}. Choose a unique key.`,
        409,
      )
    }
    throw err
  } finally {
    client.release()
  }
}

export async function updateChecklistTemplateItem(
  id: number,
  input: {
    label?:      string
    category?:   string
    active?:     boolean
    sort_order?: number | null
  },
  actor?: string | null,
): Promise<HrOnboardingChecklistTemplate | null> {
  const db = getPool()
  const client = await db.connect()
  try {
    await client.query('BEGIN')
    const current = await client.query(
      `SELECT id, onboarding_type, sort_order
         FROM hr_onboarding_item_templates
        WHERE id = $1
        FOR UPDATE`,
      [id],
    )
    const row = current.rows[0] as { id: number; onboarding_type: HrOnboardingTemplateType; sort_order: number } | undefined
    if (!row) {
      await client.query('COMMIT')
      return null
    }

    const sets = ['updated_at = NOW()', 'updated_by = $2']
    const values: unknown[] = [id, cleanActor(actor)]
    let idx = 3

    if (input.label !== undefined) {
      const label = input.label.trim()
      if (!label) throw new HrChecklistTemplateError('label is required.')
      sets.push(`label = $${idx++}`)
      values.push(label)
    }
    if (input.category !== undefined) {
      sets.push(`category = $${idx++}`)
      values.push(normalizeChecklistCategory(input.category))
    }
    if (input.active !== undefined) {
      sets.push(`active = $${idx++}`)
      values.push(input.active)
      sets.push(`deactivated_at = CASE WHEN $${idx - 1} = false THEN COALESCE(deactivated_at, NOW()) ELSE NULL END`)
    }

    const updated = await client.query(
      `UPDATE hr_onboarding_item_templates
          SET ${sets.join(', ')}
        WHERE id = $1
        RETURNING ${HR_ONBOARDING_TEMPLATE_COLS}`,
      values,
    )

    let result = updated.rows[0] as HrOnboardingChecklistTemplate
    if (Number.isInteger(input.sort_order)) {
      const idsRes = await client.query(
        `SELECT id
           FROM hr_onboarding_item_templates
          WHERE onboarding_type = $1
          ORDER BY sort_order ASC, id ASC
          FOR UPDATE`,
        [row.onboarding_type],
      )
      const ids = idsRes.rows.map((r: { id: number }) => r.id).filter((templateId: number) => templateId !== id)
      const targetIndex = Math.max(0, Math.min(Number(input.sort_order) - 1, ids.length))
      ids.splice(targetIndex, 0, id)
      await resequenceChecklistTemplateIds(client, ids)
      const afterMove = await client.query(
        `SELECT ${HR_ONBOARDING_TEMPLATE_COLS}
           FROM hr_onboarding_item_templates
          WHERE id = $1`,
        [id],
      )
      result = afterMove.rows[0] as HrOnboardingChecklistTemplate
    }

    await client.query('COMMIT')
    return result
  } catch (err) {
    await client.query('ROLLBACK')
    throw err
  } finally {
    client.release()
  }
}

/** Hard-delete a template row only; stamped hr_onboarding_items are never touched. */
export async function deleteChecklistTemplateItem(id: number): Promise<boolean> {
  const db = getPool()
  const client = await db.connect()
  try {
    await client.query('BEGIN')
    const deleted = await client.query(
      `DELETE FROM hr_onboarding_item_templates
        WHERE id = $1
        RETURNING onboarding_type`,
      [id],
    )
    const row = deleted.rows[0] as { onboarding_type: HrOnboardingTemplateType } | undefined
    if (!row) {
      await client.query('COMMIT')
      return false
    }
    const idsRes = await client.query(
      `SELECT id
         FROM hr_onboarding_item_templates
        WHERE onboarding_type = $1
        ORDER BY sort_order ASC, id ASC
        FOR UPDATE`,
      [row.onboarding_type],
    )
    await resequenceChecklistTemplateIds(client, idsRes.rows.map((r: { id: number }) => r.id))
    await client.query('COMMIT')
    return true
  } catch (err) {
    await client.query('ROLLBACK')
    throw err
  } finally {
    client.release()
  }
}

export async function reorderChecklistTemplateItems(
  onboarding_type: string,
  orderedIds: number[],
  actor?: string | null,
): Promise<HrOnboardingChecklistTemplate[]> {
  const type = normalizeTemplateTypeForWrite(onboarding_type)
  if (orderedIds.length === 0) throw new HrChecklistTemplateError('orderedIds is required.')
  if (new Set(orderedIds).size !== orderedIds.length || orderedIds.some((id) => !Number.isInteger(id) || id <= 0)) {
    throw new HrChecklistTemplateError('orderedIds must contain unique positive integer ids.')
  }

  const db = getPool()
  const client = await db.connect()
  try {
    await client.query('BEGIN')
    const current = await client.query(
      `SELECT id
         FROM hr_onboarding_item_templates
        WHERE onboarding_type = $1
        ORDER BY sort_order ASC, id ASC
        FOR UPDATE`,
      [type],
    )
    const currentIds = current.rows.map((r: { id: number }) => r.id)
    const currentSet = new Set(currentIds)
    if (currentIds.length !== orderedIds.length || orderedIds.some((id) => !currentSet.has(id))) {
      throw new HrChecklistTemplateError('orderedIds must include every template item for the selected type exactly once.')
    }

    for (let i = 0; i < orderedIds.length; i++) {
      await client.query(
        `UPDATE hr_onboarding_item_templates
            SET sort_order = $2,
                updated_by = $3,
                updated_at = NOW()
          WHERE id = $1`,
        [orderedIds[i], i + 1, cleanActor(actor)],
      )
    }
    const res = await client.query(
      `SELECT ${HR_ONBOARDING_TEMPLATE_COLS}
         FROM hr_onboarding_item_templates
        WHERE onboarding_type = $1
        ORDER BY sort_order ASC, id ASC`,
      [type],
    )
    await client.query('COMMIT')
    return res.rows as HrOnboardingChecklistTemplate[]
  } catch (err) {
    await client.query('ROLLBACK')
    throw err
  } finally {
    client.release()
  }
}

// A resolved checklist item to stamp (DB template row OR code fallback).
interface ResolvedChecklistItem {
  item_key: string
  label:    string
  category: string
}

/**
 * Resolve the checklist items for a type, DB-FIRST with a code fallback.
 *
 * ⚠️ Reads the ACTIVE hr_onboarding_item_templates rows for the type
 * (ordered by sort_order). If the DB returns ZERO active rows (table
 * empty, all-deactivated, or — defensively — the table not yet migrated),
 * it FALLS BACK to the hardcoded list in seed-items.ts and LOGS LOUDLY.
 * This guarantees the caller always has a non-empty list (so the INSERT is
 * never malformed) as long as the code constant is non-empty.
 */
async function resolveChecklistItems(
  type: string | null | undefined,
): Promise<ResolvedChecklistItem[]> {
  const normalized = type === 'employee' ? 'employee' : 'sales_rep'
  const db = getPool()

  try {
    const res = await db.query(
      `SELECT item_key, label, category
         FROM hr_onboarding_item_templates
        WHERE onboarding_type = $1 AND active = true
        ORDER BY sort_order ASC, id ASC`,
      [normalized],
    )
    if (res.rows.length > 0) return res.rows as ResolvedChecklistItem[]
    console.error(
      `[hr-onboarding] checklist template empty for type ${normalized} — using code fallback`,
    )
  } catch (err) {
    // Table missing / query error → fall back rather than fail the create.
    console.error(
      `[hr-onboarding] checklist template read failed for type ${normalized} — using code fallback:`,
      err instanceof Error ? err.message : err,
    )
  }

  const { seedItemsForType } = await import('@/lib/hr-onboarding/seed-items')
  return seedItemsForType(normalized)
}

/**
 * Seed the checklist items for an onboarding from the DB template (with a
 * code fallback — see resolveChecklistItems). IDEMPOTENT: a no-op if items
 * already exist for this onboarding (safe on every create AND as a
 * backfill / seed-on-first-view). All items seed status='pending',
 * source='manual'. Returns the number of items inserted (0 if already
 * seeded or — defensively — if the resolved list is empty).
 */
export async function seedHrOnboardingItems(
  onboardingId: number,
  type: string | null | undefined,
): Promise<number> {
  const db = getPool()

  // Idempotency guard — don't double-seed.
  const existing = await db.query(
    `SELECT 1 FROM hr_onboarding_items WHERE onboarding_id = $1 LIMIT 1`,
    [onboardingId],
  )
  if (existing.rowCount && existing.rowCount > 0) return 0

  const items = await resolveChecklistItems(type)
  // ⚠️ Empty-guard: never emit a broken INSERT...VALUES on an empty list.
  if (items.length === 0) {
    console.error(
      `[hr-onboarding] no checklist items resolved for onboarding ${onboardingId} (type=${type}) — skipping seed`,
    )
    return 0
  }

  // Single multi-row INSERT.
  const values: unknown[] = []
  const tuples: string[] = []
  items.forEach((it, i) => {
    const base = i * 5
    tuples.push(`($${base + 1}, $${base + 2}, $${base + 3}, $${base + 4}, $${base + 5})`)
    values.push(onboardingId, it.item_key, it.label, it.category, i + 1)
  })
  await db.query(
    `INSERT INTO hr_onboarding_items
       (onboarding_id, item_key, label, category, sort_order)
     VALUES ${tuples.join(', ')}`,
    values,
  )
  return items.length
}

/** All checklist items for an onboarding, in display order. */
export async function getHrOnboardingItems(onboardingId: number): Promise<HrOnboardingItem[]> {
  const db = getPool()
  const res = await db.query(
    `SELECT ${HR_ONBOARDING_ITEM_COLS}
       FROM hr_onboarding_items
      WHERE onboarding_id = $1
      ORDER BY sort_order ASC, id ASC`,
    [onboardingId],
  )
  return res.rows
}

export interface HrDepartmentChecklistItem {
  id:           number
  item_key:     string
  label:        string
  category:     HrOnboardingChecklistCategory
  status:       string
  sort_order:   number
  completed_at: string | null
  completed_by: string | null
}

export interface HrDepartmentChecklistView {
  onboarding_id:   number
  category:        HrOnboardingChecklistCategory
  hire_name:       string
  status:          string
  items:           HrDepartmentChecklistItem[]
  department_note: string | null
}

export interface HrDepartmentKickoffState {
  category:        HrOnboardingChecklistCategory
  item_count:      number
  sent_to:         string | null
  sent_at:         string | null
  sent_by:         string | null
  department_note: string | null
}

/** HR-facing visibility into which departments have tasks and prior sends. */
export async function getHrDepartmentKickoffState(
  onboardingId: number,
): Promise<HrDepartmentKickoffState[]> {
  const db = getPool()
  const res = await db.query(
    `WITH categories(category) AS (
       VALUES ('administrative'), ('marketing'), ('customer-service'), ('it')
     ),
     item_counts AS (
       SELECT category, COUNT(*)::int AS item_count
         FROM hr_onboarding_items
        WHERE onboarding_id = $1
        GROUP BY category
     )
     SELECT c.category,
            COALESCE(ic.item_count, 0)::int AS item_count,
            t.sent_to,
            t.sent_at::text AS sent_at,
            t.sent_by,
            t.department_note
       FROM categories c
       LEFT JOIN item_counts ic ON ic.category = c.category
       LEFT JOIN hr_onboarding_department_tokens t
         ON t.onboarding_id = $1 AND t.category = c.category
      ORDER BY CASE c.category
        WHEN 'administrative' THEN 1
        WHEN 'marketing' THEN 2
        WHEN 'customer-service' THEN 3
        WHEN 'it' THEN 4
        ELSE 99
      END`,
    [onboardingId],
  )
  return res.rows as HrDepartmentKickoffState[]
}

export async function markHrDepartmentTokenSent(
  onboardingId: number,
  category: HrOnboardingChecklistCategory,
  sentTo: string,
  actor: string | null,
): Promise<void> {
  const db = getPool()
  await db.query(
    `UPDATE hr_onboarding_department_tokens
        SET sent_to = $3,
            sent_at = NOW(),
            sent_by = $4,
            updated_at = NOW()
      WHERE onboarding_id = $1 AND category = $2`,
    [onboardingId, category, sentTo.trim(), actor?.trim() || null],
  )
}

/**
 * Token-facing department view. PII boundary: returns only a display name
 * and checklist item task fields for the token's category; never payload,
 * documents, upload keys, or HR review data.
 */
export async function getHrDepartmentChecklistView(
  onboardingId: number,
  category: HrOnboardingChecklistCategory,
): Promise<HrDepartmentChecklistView | null> {
  const db = getPool()
  const header = await db.query(
    `SELECT o.id,
            o.status,
            COALESCE(
              NULLIF(TRIM(COALESCE(he.first_name, '') || ' ' || COALESCE(he.last_name, '')), ''),
              NULLIF(TRIM(COALESCE(o.payload->>'first_name', '') || ' ' || COALESCE(o.payload->>'last_name', '')), ''),
              'New hire'
            ) AS hire_name
       FROM hr_onboarding o
       LEFT JOIN hr_employees he ON he.id = o.hr_employee_id
      WHERE o.id = $1
      LIMIT 1`,
    [onboardingId],
  )
  const row = header.rows[0] as { id: number; status: string; hire_name: string } | undefined
  if (!row || row.status === 'cancelled') return null

  const items = await db.query(
    `SELECT id, item_key, label, category, status, sort_order,
            completed_at::text AS completed_at,
            completed_by
       FROM hr_onboarding_items
      WHERE onboarding_id = $1 AND category = $2
      ORDER BY sort_order ASC, id ASC`,
    [onboardingId, category],
  )

  const noteRow = await db.query(
    `SELECT department_note
       FROM hr_onboarding_department_tokens
      WHERE onboarding_id = $1 AND category = $2
      LIMIT 1`,
    [onboardingId, category],
  )

  return {
    onboarding_id: row.id,
    category,
    hire_name: row.hire_name || 'New hire',
    status: row.status,
    items: items.rows as HrDepartmentChecklistItem[],
    department_note: (noteRow.rows[0]?.department_note ?? null) as string | null,
  }
}

/**
 * Save a department's free-text note back to HR. Token-gated at the route;
 * here we just write ONLY the (onboarding, category) row's note + stamp.
 * The note is trimmed/capped by the caller. Returns the stored note (or
 * null if no such department-token row exists).
 */
export async function setHrDepartmentNote(
  onboardingId: number,
  category: HrOnboardingChecklistCategory,
  note: string | null,
): Promise<{ department_note: string | null; department_note_updated_at: string | null } | null> {
  const db = getPool()
  const value = note && note.trim() !== '' ? note.trim() : null
  const res = await db.query(
    `UPDATE hr_onboarding_department_tokens
        SET department_note = $3,
            department_note_updated_at = NOW(),
            updated_at = NOW()
      WHERE onboarding_id = $1 AND category = $2
      RETURNING department_note,
                department_note_updated_at::text AS department_note_updated_at`,
    [onboardingId, category, value],
  )
  return res.rows[0] || null
}

/** Fetch just the stored note for one (onboarding, category). */
export async function getHrDepartmentNote(
  onboardingId: number,
  category: HrOnboardingChecklistCategory,
): Promise<string | null> {
  const db = getPool()
  const res = await db.query(
    `SELECT department_note FROM hr_onboarding_department_tokens
      WHERE onboarding_id = $1 AND category = $2 LIMIT 1`,
    [onboardingId, category],
  )
  return (res.rows[0]?.department_note ?? null) as string | null
}

export async function setHrDepartmentChecklistItemStatus(
  onboardingId: number,
  category: HrOnboardingChecklistCategory,
  itemId: number,
  status: 'pending' | 'in_progress' | 'complete',
): Promise<HrDepartmentChecklistItem | null> {
  const db = getPool()
  const actor = `department:${category}`
  const res = await db.query(
    `UPDATE hr_onboarding_items i
        SET status       = $4,
            completed_at = CASE WHEN $4 = 'complete' THEN NOW() ELSE NULL END,
            completed_by = CASE WHEN $4 = 'complete' THEN $5 ELSE NULL END,
            updated_at   = NOW()
       FROM hr_onboarding o
      WHERE i.id = $3
        AND i.onboarding_id = $1
        AND i.category = $2
        AND o.id = i.onboarding_id
        AND o.status IN ('submitted','finalized')
      RETURNING i.id, i.item_key, i.label, i.category, i.status, i.sort_order,
                i.completed_at::text AS completed_at,
                i.completed_by`,
    [onboardingId, category, itemId, status, actor],
  )
  return (res.rows[0] as HrDepartmentChecklistItem | undefined) || null
}

export interface HrDepartmentCategoryProgress {
  total:    number
  complete: number
  allDone:  boolean
}

/**
 * Progress for ONE department category on an onboarding. allDone is true
 * only when the category has at least one item AND every item is complete.
 */
export async function getHrDepartmentCategoryProgress(
  onboardingId: number,
  category: HrOnboardingChecklistCategory,
): Promise<HrDepartmentCategoryProgress> {
  const db = getPool()
  const res = await db.query(
    `SELECT COUNT(*)::int AS total,
            COUNT(*) FILTER (WHERE status = 'complete')::int AS complete
       FROM hr_onboarding_items
      WHERE onboarding_id = $1 AND category = $2`,
    [onboardingId, category],
  )
  const total = Number(res.rows[0]?.total ?? 0)
  const complete = Number(res.rows[0]?.complete ?? 0)
  return { total, complete, allDone: total > 0 && complete === total }
}

/**
 * Notify-once claim for a department completing all its items.
 *
 * Atomically stamps completed_notified_at = NOW() for (onboarding,
 * category) ONLY IF it is currently NULL. Returns true if THIS call won
 * the claim (caller should send the HR email); false if already stamped
 * (someone already notified — do NOT re-send). This makes notify-once safe
 * even under concurrent completions and prevents toggle-back-and-forth
 * spam (the stamp is never cleared).
 *
 * ⚠️ The caller must first confirm the department is actually all-complete
 * (getHrDepartmentCategoryProgress) — this only guards the once-ness.
 */
export async function claimHrDepartmentCompletedNotification(
  onboardingId: number,
  category: HrOnboardingChecklistCategory,
): Promise<boolean> {
  const db = getPool()
  const res = await db.query(
    `UPDATE hr_onboarding_department_tokens
        SET completed_notified_at = NOW(),
            updated_at = NOW()
      WHERE onboarding_id = $1
        AND category = $2
        AND completed_notified_at IS NULL
      RETURNING id`,
    [onboardingId, category],
  )
  return (res.rowCount ?? 0) > 0
}

/**
 * Send-once claim for the new-hire intro email (system action). Atomically
 * stamps hr_onboarding.intro_email_sent_at = NOW() ONLY IF currently NULL.
 * Returns true if THIS call won the claim (caller should send). A
 * re-kickoff finds it already stamped → returns false → no re-send.
 */
export async function claimHrOnboardingIntroEmail(
  onboardingId: number,
): Promise<boolean> {
  const db = getPool()
  const res = await db.query(
    `UPDATE hr_onboarding
        SET intro_email_sent_at = NOW(),
            updated_at = NOW()
      WHERE id = $1
        AND intro_email_sent_at IS NULL
      RETURNING id`,
    [onboardingId],
  )
  return (res.rowCount ?? 0) > 0
}

/** Clear the intro-email claim (used only to roll back a failed send). */
export async function clearHrOnboardingIntroEmail(onboardingId: number): Promise<void> {
  const db = getPool()
  await db.query(
    `UPDATE hr_onboarding SET intro_email_sent_at = NULL, updated_at = NOW() WHERE id = $1`,
    [onboardingId],
  )
}

/** Clear a department completed-notification claim (rollback on send fail). */
export async function clearHrDepartmentCompletedNotification(
  onboardingId: number,
  category: HrOnboardingChecklistCategory,
): Promise<void> {
  const db = getPool()
  await db.query(
    `UPDATE hr_onboarding_department_tokens
        SET completed_notified_at = NULL, updated_at = NOW()
      WHERE onboarding_id = $1 AND category = $2`,
    [onboardingId, category],
  )
}

/**
 * Manually set ONE item's status (HR tick). Sets completed_at/completed_by
 * when → 'complete', clears them otherwise. ⚠️ Touches ONLY
 * hr_onboarding_items — never payload / employee / facets. The item must
 * belong to the given onboarding (scoping guard). Returns the row or null.
 */
export async function setHrOnboardingItemStatus(
  onboardingId: number,
  itemId: number,
  status: 'pending' | 'in_progress' | 'complete',
  actor: string | null,
): Promise<HrOnboardingItem | null> {
  const db = getPool()
  const res = await db.query(
    `UPDATE hr_onboarding_items
        SET status       = $3,
            completed_at  = CASE WHEN $3 = 'complete' THEN NOW() ELSE NULL END,
            completed_by  = CASE WHEN $3 = 'complete' THEN $4 ELSE NULL END,
            updated_at    = NOW()
      WHERE id = $2 AND onboarding_id = $1
      RETURNING ${HR_ONBOARDING_ITEM_COLS}`,
    [onboardingId, itemId, status, actor?.trim() || null],
  )
  return res.rows[0] || null
}

export interface HrOnboardingItemProgress {
  total:    number
  complete: number
}

/** Per-onboarding {total, complete} progress, keyed by onboarding_id. */
export async function getHrOnboardingItemProgress(
  onboardingIds: number[],
): Promise<Record<number, HrOnboardingItemProgress>> {
  const out: Record<number, HrOnboardingItemProgress> = {}
  if (onboardingIds.length === 0) return out
  const db = getPool()
  const res = await db.query(
    `SELECT onboarding_id,
            COUNT(*)::int                                   AS total,
            COUNT(*) FILTER (WHERE status = 'complete')::int AS complete
       FROM hr_onboarding_items
      WHERE onboarding_id = ANY($1)
      GROUP BY onboarding_id`,
    [onboardingIds],
  )
  for (const r of res.rows) {
    out[r.onboarding_id] = { total: r.total, complete: r.complete }
  }
  return out
}

export interface HrOnboardingPipelineStats {
  draft:       number
  invited:     number
  inProgress:  number
  submitted:   number   // ⚠️ "awaiting review" — the actionable bucket
  finalized:   number
  cancelled:   number
  total:       number
}

/**
 * Onboarding-pipeline counts by status for the HR dashboard. SQL
 * aggregate (COUNT FILTER), read-only — never JS-counted. Mirrors the 2c
 * getHrDashboardStats style; a separate query so the existing dashboard
 * stats are untouched.
 */
export async function getHrOnboardingPipelineStats(): Promise<HrOnboardingPipelineStats> {
  const db = getPool()
  const res = await db.query(`
    SELECT
      COUNT(*) FILTER (WHERE status = 'draft')::int       AS draft,
      COUNT(*) FILTER (WHERE status = 'invited')::int     AS invited,
      COUNT(*) FILTER (WHERE status = 'in_progress')::int AS in_progress,
      COUNT(*) FILTER (WHERE status = 'submitted')::int   AS submitted,
      COUNT(*) FILTER (WHERE status = 'finalized')::int   AS finalized,
      COUNT(*) FILTER (WHERE status = 'cancelled')::int   AS cancelled,
      COUNT(*)::int                                       AS total
    FROM hr_onboarding
  `)
  const r = res.rows[0]
  return {
    draft:      r.draft,
    invited:    r.invited,
    inProgress: r.in_progress,
    submitted:  r.submitted,
    finalized:  r.finalized,
    cancelled:  r.cancelled,
    total:      r.total,
  }
}

/**
 * Cancel an onboarding → status='cancelled'. ⚠️ Guard: a finalized
 * onboarding CANNOT be cancelled (the canonical write already happened).
 * Writes ONLY hr_onboarding.status. A cancelled invite's public link
 * then dead-links (4c already locks cancelled). Returns the record, or
 * null if gone / already finalized (the route maps that to 409).
 */
export async function cancelHrOnboarding(
  id: number,
  updatedBy?: string | null,
): Promise<HrOnboardingRecord | null> {
  const db = getPool()
  const res = await db.query(
    `UPDATE hr_onboarding
        SET status = 'cancelled', updated_at = NOW(),
            created_by = COALESCE(created_by, $2)
      WHERE id = $1 AND status <> 'finalized'
      RETURNING ${HR_ONBOARDING_COLS}`,
    [id, updatedBy?.trim() || null],
  )
  return res.rows[0] || null
}

/** Stamp status='invited' + invited_at=NOW() after a successful send. */
export async function markHrOnboardingInvited(
  id: number,
  invitedEmail?: string | null,
): Promise<HrOnboardingRecord | null> {
  const db = getPool()
  // When an explicit recipient is provided (the send-time personal-email
  // modal), persist it as invited_email so the record reflects who the
  // invite actually went to. Otherwise leave invited_email untouched.
  const email = invitedEmail?.trim().toLowerCase() || null
  const res = await db.query(
    `UPDATE hr_onboarding
        SET status = 'invited',
            invited_at = NOW(),
            updated_at = NOW(),
            invited_email = COALESCE($2, invited_email)
      WHERE id = $1
      RETURNING ${HR_ONBOARDING_COLS}`,
    [id, email],
  )
  return res.rows[0] || null
}

// ── HR Onboarding — PUBLIC (employee-facing) writes (4c) ───────────
//
// ⚠️ These back the UNAUTHENTICATED public route. They write ONLY to
// hr_onboarding (payload jsonb + status/timestamps) and are always
// scoped to a SINGLE id resolved from the token by the caller. They
// NEVER write hr_employees/vcard/staff and NEVER finalize (4e/HR only).

/**
 * Flip a draft/invited onboarding to 'in_progress' on first open. Idempotent:
 * only advances from draft/invited (won't downgrade submitted/finalized/
 * cancelled). Returns the (possibly unchanged) record.
 */
export async function markHrOnboardingInProgress(id: number): Promise<HrOnboardingRecord | null> {
  const db = getPool()
  await db.query(
    `UPDATE hr_onboarding
        SET status = 'in_progress', updated_at = NOW()
      WHERE id = $1 AND status IN ('draft','invited')`,
    [id],
  )
  return getHrOnboardingById(id)
}

/**
 * Merge an ALREADY-ALLOWLISTED, ALREADY-VALIDATED set of fields into
 * hr_onboarding.payload (jsonb) for the given id. The caller (the public
 * route) is responsible for the allowlist + validation; this helper only
 * performs the scoped jsonb merge + updated_at bump.
 *
 * ⚠️ Refuses to write once submitted/finalized/cancelled (the public
 * caller can't edit a locked record). Returns the updated record, or
 * null if the row is gone OR is locked.
 */
export async function mergeHrOnboardingPayload(
  id: number,
  fields: Record<string, string>,
): Promise<HrOnboardingRecord | null> {
  const db = getPool()
  const res = await db.query(
    `UPDATE hr_onboarding
        SET payload = payload || $2::jsonb,
            updated_at = NOW()
      WHERE id = $1
        AND status IN ('draft','invited','in_progress')
      RETURNING ${HR_ONBOARDING_COLS}`,
    [id, JSON.stringify(fields)],
  )
  return res.rows[0] || null
}

/**
 * Employee marks their packet submitted → status='submitted' +
 * submitted_at. Only from an editable state; a submitted/finalized
 * record is not re-submitted. ⚠️ Does NOT write hr_employees (HR
 * finalizes in 4e). Returns the record, or null if gone/locked.
 */
export async function markHrOnboardingSubmitted(id: number): Promise<HrOnboardingRecord | null> {
  const db = getPool()
  const res = await db.query(
    `UPDATE hr_onboarding
        SET status = 'submitted', submitted_at = NOW(), updated_at = NOW()
      WHERE id = $1
        AND status IN ('draft','invited','in_progress')
      RETURNING ${HR_ONBOARDING_COLS}`,
    [id],
  )
  return res.rows[0] || null
}

// ── HR Onboarding — DOCUMENTS (4d) ────────────────────────────────
//
// ⚠️ PII: these rows reference files in R2 by PRIVATE key only. The R2
// object is NEVER public — file_key is the ONLY locator stored, and it
// is NEVER returned to a public caller. HR reads bytes server-side via
// downloadFromR2(file_key) through the hr-tools-gated retrieval route.

export interface HrOnboardingDocument {
  id:            number
  onboarding_id: number
  doc_type:      string
  file_key:      string
  file_name:     string | null
  uploaded_by:   string | null
  uploaded_at:   string
}

// ⚠️ file_key is selected here because HR retrieval needs it server-side,
// but callers MUST NOT serialize file_key to any client. The list helper
// below strips it; the single-doc helper keeps it for the server stream.
const HR_DOC_COLS = `
  id, onboarding_id, doc_type, file_key, file_name, uploaded_by,
  uploaded_at::text AS uploaded_at
`

/**
 * Insert a document row for an onboarding. Stores ONLY the R2 key (never
 * a public URL). Also bumps hr_onboarding.updated_at. Scoped to the
 * caller-resolved onboarding id.
 */
export async function insertHrOnboardingDocument(input: {
  onboardingId: number
  docType:      string
  fileKey:      string
  fileName:     string | null
  uploadedBy:   string
}): Promise<HrOnboardingDocument> {
  const db = getPool()
  const res = await db.query(
    `INSERT INTO hr_onboarding_documents
       (onboarding_id, doc_type, file_key, file_name, uploaded_by)
     VALUES ($1, $2, $3, $4, $5)
     RETURNING ${HR_DOC_COLS}`,
    [input.onboardingId, input.docType, input.fileKey, input.fileName, input.uploadedBy],
  )
  await db.query(`UPDATE hr_onboarding SET updated_at = NOW() WHERE id = $1`, [input.onboardingId])
  return res.rows[0]
}

/**
 * List a single onboarding's documents for HR. ⚠️ Strips file_key — the
 * private R2 key is NEVER sent to any client. HR streams the bytes via
 * the gated [docId] route, which looks up the key server-side.
 */
export async function getHrOnboardingDocuments(
  onboardingId: number,
): Promise<Omit<HrOnboardingDocument, 'file_key'>[]> {
  const db = getPool()
  const res = await db.query(
    `SELECT id, onboarding_id, doc_type, file_name, uploaded_by,
            uploaded_at::text AS uploaded_at
       FROM hr_onboarding_documents
      WHERE onboarding_id = $1
      ORDER BY uploaded_at DESC, id DESC`,
    [onboardingId],
  )
  return res.rows
}

/**
 * Fetch ONE document, verifying it belongs to the given onboarding id
 * (no cross-access). Returns null if not found or not owned. Includes
 * file_key for the SERVER-SIDE stream only.
 */
export async function getHrOnboardingDocument(
  onboardingId: number,
  docId: number,
): Promise<HrOnboardingDocument | null> {
  const db = getPool()
  const res = await db.query(
    `SELECT ${HR_DOC_COLS}
       FROM hr_onboarding_documents
      WHERE id = $1 AND onboarding_id = $2`,
    [docId, onboardingId],
  )
  return res.rows[0] || null
}

// T7 — a single document's listing shape for the HR employee profile.
// ⚠️ onboarding_id is included because the gated retrieval route is keyed
// by it (GET .../onboarding/[onboarding_id]/documents/[id]). file_key is
// NEVER included — the bytes flow only through the authenticated route.
export interface HrEmployeeDocument {
  id:            number
  onboarding_id: number
  doc_type:      string
  file_name:     string | null
  uploaded_at:   string
}

/**
 * T7 — list ALL onboarding documents for an hr_employees row by following
 * the chain hr_employees.id → hr_onboarding.hr_employee_id →
 * hr_onboarding_documents.onboarding_id.
 *
 * An employee may have multiple onboardings (e.g. re-invited): this returns
 * the flat list of their docs across ALL linked onboardings, most-recent
 * first. Returns [] when the employee was never onboarded / has no docs.
 *
 * ⚠️ Returns metadata + ids ONLY — NO file_key / R2 path ever reaches the
 * client. Viewing a doc goes through the gated [docId] retrieval route,
 * which resolves the key server-side.
 */
export async function getHrEmployeeDocuments(
  hrEmployeeId: number,
): Promise<HrEmployeeDocument[]> {
  const db = getPool()
  const res = await db.query(
    `SELECT d.id, d.onboarding_id, d.doc_type, d.file_name,
            d.uploaded_at::text AS uploaded_at
       FROM hr_onboarding_documents d
       JOIN hr_onboarding o ON o.id = d.onboarding_id
      WHERE o.hr_employee_id = $1
      ORDER BY d.uploaded_at DESC, d.id DESC`,
    [hrEmployeeId],
  )
  return res.rows
}

// ── HR Onboarding — REVIEW + FINALIZE (4e) ────────────────────────

/**
 * HR requests changes on a submitted onboarding: status → 'in_progress'
 * so the employee can edit again (and the link can be re-sent). Only
 * advances from 'submitted'. Returns the record, or null if gone/not
 * in submitted state.
 */
export async function requestHrOnboardingChanges(
  id: number,
  updatedBy?: string | null,
): Promise<HrOnboardingRecord | null> {
  const db = getPool()
  await db.query(
    `UPDATE hr_onboarding
        SET status = 'in_progress', updated_at = NOW(),
            created_by = COALESCE(created_by, $2)
      WHERE id = $1 AND status = 'submitted'`,
    [id, updatedBy?.trim() || null],
  )
  return getHrOnboardingById(id)
}

/** Thrown by finalizeHrOnboarding so the route can map it to a 409. */
export class HrOnboardingFinalizeError extends Error {
  status: number
  constructor(message: string, status = 409) {
    super(message)
    this.name = 'HrOnboardingFinalizeError'
    this.status = status
  }
}

// Per-field caps for the finalize mapping (defense-in-depth: payload is
// employee-entered, treated as untrusted even though HR reviewed it).
const FINALIZE_MAX_LEN: Record<string, number> = {
  first_name: 80, last_name: 80, full_legal_name: 160, email: 160,
  title: 120, department: 120, office: 120, mobile: 40, office_phone: 40,
}

function payloadStr(payload: Record<string, unknown>, key: string): string {
  const v = payload[key]
  return typeof v === 'string' ? v.trim() : ''
}

/**
 * FINALIZE — ⚠️ the ONLY place staged onboarding data crosses into the
 * canonical hr_employees roster (4e).
 *
 * Guards status==='submitted', then in a SINGLE TRANSACTION (all-or-
 * nothing) maps the reviewed payload → hr_employees (per the 4a design),
 * creates (new hire, FKs NULL) OR updates (pre-linked shell) the row,
 * links hr_onboarding.hr_employee_id, and stamps status='finalized' +
 * finalized_at. If ANY step fails the whole thing rolls back.
 *
 * ⚠️ Reuses 2d's email-409 contract: the INSERT/UPDATE here mirror
 * createHrEmployee/updateHrEmployee EXACTLY (same columns, same friendly
 * 'already exists' message + 23505 net) — the SQL is inlined ONLY
 * because 2d's helpers run on getPool() (auto-commit) and cannot enlist
 * in this transaction; the contract is not forked.
 *
 * ⚠️ Writes ONLY hr_employees + hr_onboarding — never vcard_employees/
 * staff_members (decoupled HR-only row). Unmapped payload fields
 * (emergency_contact_*, home_address_*, pronouns, t_shirt_size,
 * dietary_restrictions, preferred_name) are LEFT in payload untouched —
 * preserved, never dropped, never invented into columns.
 */
export async function finalizeHrOnboarding(
  id: number,
  actor: string | null,
): Promise<{ onboarding: HrOnboardingRecord; employeeId: number }> {
  const db = getPool()

  // Load + guard BEFORE opening the transaction.
  const current = await getHrOnboardingById(id)
  if (!current) throw new HrOnboardingFinalizeError('Onboarding not found.', 404)
  if (current.status !== 'submitted') {
    throw new HrOnboardingFinalizeError(
      `Only a submitted onboarding can be finalized (current status: ${current.status}).`,
      409,
    )
  }

  const payload = (current.payload ?? {}) as Record<string, unknown>

  // Map + validate the reviewed payload → hr_employees columns.
  const first = payloadStr(payload, 'first_name')
  const last  = payloadStr(payload, 'last_name')
  if (!first || !last) {
    throw new HrOnboardingFinalizeError('Submitted onboarding is missing a first or last name.', 422)
  }

  // Email: payload.email is the canonical email home; fall back to the
  // invite address if the employee didn't restate it.
  let email = payloadStr(payload, 'email').toLowerCase()
  if (!email) email = (current.invited_email || '').trim().toLowerCase()
  if (!email) {
    throw new HrOnboardingFinalizeError('Submitted onboarding is missing an email.', 422)
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new HrOnboardingFinalizeError('Submitted onboarding has an invalid email.', 422)
  }

  // Optional mapped fields — sanitize + length-cap (untrusted input).
  const fields: Record<string, string | null> = {
    full_legal_name: payloadStr(payload, 'full_legal_name') || null,
    title:           payloadStr(payload, 'title') || null,
    department:      payloadStr(payload, 'department') || null,
    office:          payloadStr(payload, 'office') || null,
    mobile:          payloadStr(payload, 'mobile') || null,
    office_phone:    payloadStr(payload, 'office_phone') || null,
  }
  const lenChecks: Array<[string, string | null]> = [
    ['first_name', first], ['last_name', last], ['email', email],
    ...Object.entries(fields),
  ]
  for (const [k, v] of lenChecks) {
    const cap = FINALIZE_MAX_LEN[k]
    if (cap && v && v.length > cap) {
      throw new HrOnboardingFinalizeError(`Field "${k}" is too long to finalize.`, 422)
    }
  }

  // Dates: validate ISO format if present (DATE columns).
  for (const dk of ['birthday', 'start_date']) {
    const dv = payloadStr(payload, dk)
    if (dv && !/^\d{4}-\d{2}-\d{2}$/.test(dv)) {
      throw new HrOnboardingFinalizeError(`Field "${dk}" must be a valid date to finalize.`, 422)
    }
  }
  const birthday  = payloadStr(payload, 'birthday') || null
  const startDate = payloadStr(payload, 'start_date') || null

  const client = await db.connect()
  let result: { onboarding: HrOnboardingRecord; employeeId: number }
  try {
    await client.query('BEGIN')

    let employeeId: number

    if (current.hr_employee_id == null) {
      // ── NEW HIRE → INSERT (mirrors createHrEmployee: FKs NULL) ──
      // Friendly pre-check (same as 2d) — turn the common dup into a
      // clean 409 instead of a raw PG error.
      const dup = await client.query(
        `SELECT id FROM hr_employees WHERE email = $1 LIMIT 1`,
        [email],
      )
      if (dup.rowCount && dup.rowCount > 0) {
        throw new HrOnboardingFinalizeError(`An employee with email ${email} already exists.`, 409)
      }

      // ⚠️ FULL field set — mirror createHrEmployee so a finalize-created
      // row isn't thinner than an Add-Employee row. onboarding_type comes
      // from the onboarding record; is_new_hire is true (finalize is
      // creating a brand-new employee with no prior Add-Employee row).
      // active defaults true; photo_url/employment_status take their
      // column defaults (createHrEmployee also leaves those to defaults).
      const insOnboardingType = normalizeOnboardingType(current.onboarding_type)
      const ins = await client.query(
        `INSERT INTO hr_employees (
           first_name, last_name, full_legal_name, email,
           mobile, office_phone, title, department, office,
           birthday, start_date,
           active, onboarding_type, is_new_hire, vcard_employee_id, staff_member_id,
           created_by, updated_by
         ) VALUES (
           $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,true,$12,true,NULL,NULL,$13,$13
         )
         RETURNING id`,
        [
          first, last, fields.full_legal_name, email,
          fields.mobile, fields.office_phone, fields.title, fields.department, fields.office,
          birthday, startDate,
          insOnboardingType,
          actor?.trim() || null,
        ],
      )
      employeeId = ins.rows[0].id

      await client.query(
        `UPDATE hr_onboarding SET hr_employee_id = $2 WHERE id = $1`,
        [id, employeeId],
      )
    } else {
      // ── EXISTING SHELL → UPDATE (mirrors updateHrEmployee) ──
      employeeId = current.hr_employee_id
      const dup = await client.query(
        `SELECT id FROM hr_employees WHERE email = $1 AND id <> $2 LIMIT 1`,
        [email, employeeId],
      )
      if (dup.rowCount && dup.rowCount > 0) {
        throw new HrOnboardingFinalizeError(`An employee with email ${email} already exists.`, 409)
      }

      // ⚠️ PRESERVE-IF-BLANK: finalize FILLS from the wizard, it must
      // NEVER ERASE existing employee data with a blank/absent payload
      // value. first_name/last_name/email are wizard-collected + already
      // validated non-blank above, so they update normally. Everything
      // else — full_legal_name, mobile, office_phone, and especially
      // title/department/office (which the wizard NEVER collects) — is
      // COALESCE(NULLIF(new,''), existing): a real value updates, a
      // blank/null preserves the current column. (fields.* are already
      // blank→null, and NULLIF(NULL,'')=NULL, so COALESCE keeps existing.)
      const upd = await client.query(
        `UPDATE hr_employees SET
           first_name = $2, last_name = $3,
           full_legal_name = COALESCE(NULLIF($4, ''), full_legal_name),
           email = $5,
           mobile = COALESCE(NULLIF($6, ''), mobile),
           office_phone = COALESCE(NULLIF($7, ''), office_phone),
           title = COALESCE(NULLIF($8, ''), title),
           department = COALESCE(NULLIF($9, ''), department),
           office = COALESCE(NULLIF($10, ''), office),
           birthday = COALESCE($11, birthday), start_date = COALESCE($12, start_date),
           updated_by = $13, updated_at = NOW()
         WHERE id = $1
         RETURNING id`,
        [
          employeeId, first, last, fields.full_legal_name, email,
          fields.mobile, fields.office_phone, fields.title, fields.department, fields.office,
          birthday, startDate,
          actor?.trim() || null,
        ],
      )
      if (upd.rowCount === 0) {
        throw new HrOnboardingFinalizeError('Linked employee record no longer exists.', 409)
      }
    }

    // Stamp the onboarding finalized (only from 'submitted' — re-guarded
    // inside the TXN to defend against a concurrent finalize).
    const fin = await client.query(
      `UPDATE hr_onboarding
          SET status = 'finalized', finalized_at = NOW(), updated_at = NOW(),
              created_by = COALESCE(created_by, $2)
        WHERE id = $1 AND status = 'submitted'
        RETURNING ${HR_ONBOARDING_COLS}`,
      [id, actor?.trim() || null],
    )
    if (fin.rowCount === 0) {
      throw new HrOnboardingFinalizeError('Onboarding is no longer in a finalizable state.', 409)
    }

    await client.query('COMMIT')
    result = { onboarding: fin.rows[0] as HrOnboardingRecord, employeeId }
  } catch (err) {
    await client.query('ROLLBACK')
    // Unique-violation safety net (race between pre-check + write) — same
    // friendly 409 contract as 2d.
    const code = (err as { code?: string })?.code
    if (code === '23505') {
      throw new HrOnboardingFinalizeError(`An employee with email ${email} already exists.`, 409)
    }
    throw err
  } finally {
    client.release()
  }

  // §4e fire point — fires ONLY after the transaction COMMITTED + the
  // client was released (OUTSIDE the txn, so a sync failure can never roll
  // back the finalize). Non-blocking + flag-gated (OFF by default). Only
  // matters if the finalized employee has facets; null-FK = no-op anyway.
  try {
    const finalizedHr = await getHrEmployeeById(result.employeeId)
    if (finalizedHr) await maybeSyncHrEmployeeDown(finalizedHr, 'finalizeHrOnboarding')
  } catch (err) {
    // Belt-and-suspenders: even loading the row for the sync must not
    // surface as a finalize failure (the finalize already committed).
    console.error(
      '[hr-sync] post-finalize sync skipped (finalize unaffected)',
      JSON.stringify({ employeeId: result.employeeId, error: err instanceof Error ? err.message : String(err) }),
    )
  }

  return result
}

// ── HR Onboarding — FINALIZE mapping DESIGN (4a; implemented in 4e) ──
//
// ⚠️ DESIGN ONLY — not executed here. This documents how a REVIEWED
// hr_onboarding.payload (jsonb) maps into hr_employees when HR approves,
// so 4e's live commit is groundable. 4e will wrap this in a transaction,
// set finalized_at + status='finalized', and link hr_employee_id.
//
// PAYLOAD KEY → hr_employees COLUMN (direct, already-have-a-home):
//   payload.first_name      → first_name      (required)
//   payload.last_name       → last_name       (required)
//   payload.full_legal_name → full_legal_name
//   payload.email           → email           (required; normalized lower/trim, UNIQUE)
//   payload.title           → title
//   payload.department      → department
//   payload.office          → office
//   payload.mobile          → mobile
//   payload.office_phone    → office_phone
//   payload.birthday        → birthday        (DATE; the Phase-3 column)
//   payload.start_date      → start_date      (DATE; the Phase-3 column)
//   (active defaults true; employment_status optionally set by HR at review)
//
// CREATE-vs-UPDATE:
//   - New hire (hr_onboarding.hr_employee_id IS NULL): INSERT a new
//     hr_employees row (FKs vcard/staff NULL — a decoupled HR-only
//     record, exactly like 2d's createHrEmployee), then set
//     hr_onboarding.hr_employee_id to the new id.
//   - Pre-linked shell (hr_employee_id IS NOT NULL): UPDATE that
//     hr_employees row with the reviewed fields (via 2d/2b's
//     updateHrEmployee), preserving anything HR didn't change.
//
// EMAIL-UNIQUE graceful path:
//   Reuse 2d's 409 contract — createHrEmployee/updateHrEmployee already
//   throw a friendly 'already exists' error on a duplicate email (and a
//   23505 safety net); 4e's route maps that to 409, never a 500.
//
// DOCUMENTS:
//   Uploaded files live in hr_onboarding_documents (R2 file_key +
//   doc_type), attached to the onboarding_id during the employee flow
//   (4d uploads). Finalize does NOT move files; the documents stay
//   associated to the onboarding record (auditable trail). A later
//   schema add could link key documents onto hr_employees if needed.
//
// ⚠️ PAYLOAD FIELDS WITH NO hr_employees HOME YET (need a schema add
// before 4e can persist them — flagged for review):
//   - emergency_contact_name / _phone / _relationship
//   - home_address (street/city/state/zip)
//   - t_shirt_size, dietary, pronouns, preferred_name (HR-soft fields)
//   - tax/eligibility docs → belong in hr_onboarding_documents, NOT as
//     hr_employees columns (PII — keep out of the roster table).
//   These either get dedicated hr_employees columns in a follow-up
//   migration, or remain in hr_onboarding.payload as the system of
//   record. Decision deferred to 4e planning; NOT created here.
//
// (No runnable code in this block by design — see 4e for the live commit.)

// ── Staff Members ────────────────────────────────────────────────

export interface StaffMember {
  id:                    number
  first_name:            string
  last_name:             string
  full_legal_name:       string | null
  title:                 string
  department:            string | null
  email:                 string
  office_direct:         string | null
  cell_phone:            string | null
  fax:                   string | null
  office_location:       string | null
  photo_url:             string | null
  license_number:        string | null
  linkedin_url:          string | null
  instagram_url:         string | null
  group_email:           string | null
  signature_template_id: number | null
  active:                boolean
  part_time:             boolean
  created_at:            Date
  updated_at:            Date
  created_by:            string | null
  updated_by:            string | null
}

export interface StaffMemberInput {
  first_name:             string
  last_name:              string
  full_legal_name?:       string | null
  title:                  string
  department?:            string | null
  email:                  string
  office_direct?:         string | null
  cell_phone?:            string | null
  fax?:                   string | null
  office_location?:       string | null
  photo_url?:             string | null
  license_number?:        string | null
  linkedin_url?:          string | null
  instagram_url?:         string | null
  group_email?:           string | null
  signature_template_id?: number | null
  active?:                boolean
  part_time?:             boolean
}

// Whitelist of columns the caller is allowed to set via updateStaffMember.
// Prevents accidental updates to id / created_at / created_by via spread payloads.
// ⚠️ HR-sync Stage 7 (design §5): the SHARED identity columns —
// first_name, last_name, full_legal_name, title, department, email,
// office_direct, cell_phone, office_location, photo_url, license_number,
// active — are managed in HR and are REMOVED from this updatable set, so
// updateStaffMember() (the signature-edit PATCH path) can never write them
// even if a key slips past the route schema. HR is the sole editor; values
// flow DOWN via the sync engine (which uses its own raw UPDATE, not this
// helper). Only the signature SECTION columns remain updatable here.
// NOTE: the HR sync-down engine and finalizeHrOnboarding write staff rows
// via their OWN SQL, NOT through updateStaffMember — this set does not gate
// them. The import (bulkCreateStaffMembers) is handled separately below.
const STAFF_UPDATABLE_COLUMNS = new Set<keyof StaffMemberInput>([
  'fax', 'linkedin_url', 'instagram_url', 'group_email',
  'signature_template_id', 'part_time',
])

export async function getAllStaffMembers(
  options?: { activeOnly?: boolean },
): Promise<StaffMember[]> {
  await ensureSignatureTables()
  const db = getPool()
  const where = options?.activeOnly ? 'WHERE active = true' : ''
  const res = await db.query(`
    SELECT * FROM staff_members
    ${where}
    ORDER BY last_name, first_name
  `)
  return res.rows
}

export async function getStaffMemberById(id: number): Promise<StaffMember | null> {
  await ensureSignatureTables()
  const db = getPool()
  const res = await db.query(
    `SELECT * FROM staff_members WHERE id = $1 LIMIT 1`,
    [id],
  )
  return res.rows[0] || null
}

export async function getStaffMemberByEmail(email: string): Promise<StaffMember | null> {
  await ensureSignatureTables()
  const db = getPool()
  const res = await db.query(
    `SELECT * FROM staff_members WHERE LOWER(email) = LOWER($1) LIMIT 1`,
    [email],
  )
  return res.rows[0] || null
}

export async function createStaffMember(
  input: StaffMemberInput,
  createdBy: string,
): Promise<StaffMember> {
  await ensureSignatureTables()
  const db = getPool()
  const res = await db.query(
    `INSERT INTO staff_members (
       first_name, last_name, full_legal_name, title, department,
       email, office_direct, cell_phone, fax,
       office_location, photo_url, license_number,
       linkedin_url, instagram_url, group_email,
       signature_template_id, active, part_time,
       created_by, updated_by
     ) VALUES (
       $1, $2, $3, $4, $5,
       $6, $7, $8, $9,
       $10, $11, $12,
       $13, $14, $15,
       $16, $17, $18,
       $19, $19
     )
     RETURNING *`,
    [
      input.first_name,
      input.last_name,
      input.full_legal_name || null,
      input.title,
      input.department || null,
      input.email,
      input.office_direct || null,
      input.cell_phone || null,
      input.fax || null,
      input.office_location || null,
      input.photo_url || null,
      input.license_number || null,
      input.linkedin_url || null,
      input.instagram_url || null,
      input.group_email || null,
      input.signature_template_id ?? null,
      input.active ?? true,
      input.part_time ?? false,
      createdBy,
    ],
  )
  return res.rows[0]
}

export async function updateStaffMember(
  id:        number,
  input:     Partial<StaffMemberInput>,
  updatedBy: string,
): Promise<StaffMember | null> {
  await ensureSignatureTables()
  const db = getPool()

  // Build dynamic UPDATE using only whitelisted columns.
  const fields: string[]    = []
  const values: unknown[]   = []
  let   idx                 = 1

  for (const [key, value] of Object.entries(input)) {
    if (value === undefined) continue
    if (!STAFF_UPDATABLE_COLUMNS.has(key as keyof StaffMemberInput)) continue
    fields.push(`${key} = $${idx}`)
    values.push(value)
    idx++
  }

  if (fields.length === 0) return getStaffMemberById(id)

  fields.push(`updated_at = NOW()`)
  fields.push(`updated_by = $${idx}`)
  values.push(updatedBy)
  idx++
  values.push(id)

  const res = await db.query(
    `UPDATE staff_members
        SET ${fields.join(', ')}
      WHERE id = $${idx}
      RETURNING *`,
    values,
  )
  return res.rows[0] || null
}

export async function deleteStaffMember(id: number): Promise<boolean> {
  await ensureSignatureTables()
  const db = getPool()
  const res = await db.query(
    `DELETE FROM staff_members WHERE id = $1`,
    [id],
  )
  return (res.rowCount ?? 0) > 0
}

/**
 * Bulk insert/upsert for CSV imports. Wrapped in a single transaction;
 * per-row failures are collected and the surviving rows are committed.
 * Conflict on email triggers an UPDATE of mutable fields (created_by /
 * created_at are preserved on re-import).
 */
export async function bulkCreateStaffMembers(
  inputs:    StaffMemberInput[],
  createdBy: string,
): Promise<{ created: number; errors: Array<{ row: number; error: string }> }> {
  await ensureSignatureTables()
  const db = getPool()
  const client = await db.connect()

  let created = 0
  const errors: Array<{ row: number; error: string }> = []

  try {
    await client.query('BEGIN')

    for (let i = 0; i < inputs.length; i++) {
      // Per-row SAVEPOINT keeps the outer transaction healthy when a single
      // row violates a constraint. Without this, the first failing row would
      // poison every subsequent INSERT inside the same transaction.
      const savepointName = `sp_row_${i}`

      try {
        await client.query(`SAVEPOINT ${savepointName}`)

        // LAYER 2: import can still CREATE new staff with shared fields —
        // create policy deferred. The INSERT column list below sets shared
        // identity fields for a BRAND-NEW row; whether the import may mint
        // new staff identities (and how those link to HR) is a Layer 2
        // create-policy decision. Behavior on the INSERT branch is
        // intentionally UNCHANGED this stage — only the ON CONFLICT
        // (existing-row) update was narrowed to section fields above.
        await client.query(
          `INSERT INTO staff_members (
             first_name, last_name, full_legal_name, title, department,
             email, office_direct, cell_phone, fax,
             office_location, photo_url, license_number,
             linkedin_url, instagram_url, group_email,
             signature_template_id, active, part_time,
             created_by, updated_by
           ) VALUES (
             $1, $2, $3, $4, $5,
             $6, $7, $8, $9,
             $10, $11, $12,
             $13, $14, $15,
             $16, $17, $18,
             $19, $19
           )
           -- ⚠️ HR-sync Stage 7 (design §5): the CSV-import BACKDOOR is
           -- closed. On EMAIL-CONFLICT (an EXISTING staff row) we update
           -- ONLY the signature SECTION fields (fax, group_email,
           -- linkedin_url, instagram_url, part_time). The SHARED identity
           -- fields (name, full_legal_name, title, department,
           -- office_direct, cell_phone, office_location, license_number,
           -- photo_url, active) are managed in HR and are NO LONGER
           -- overwritten by a spreadsheet — otherwise the read-only edit
           -- forms would be defeated by an import. (The INSERT branch above
           -- is the create path — LAYER 2, left AS-IS; see comment below.)
           ON CONFLICT (email) DO UPDATE SET
             fax             = EXCLUDED.fax,
             group_email     = EXCLUDED.group_email,
             linkedin_url    = EXCLUDED.linkedin_url,
             instagram_url   = EXCLUDED.instagram_url,
             part_time       = EXCLUDED.part_time,
             updated_at      = NOW(),
             updated_by      = $19`,
          [
            inputs[i].first_name,
            inputs[i].last_name,
            inputs[i].full_legal_name || null,
            inputs[i].title,
            inputs[i].department || null,
            inputs[i].email,
            inputs[i].office_direct || null,
            inputs[i].cell_phone || null,
            inputs[i].fax || null,
            inputs[i].office_location || null,
            inputs[i].photo_url || null,
            inputs[i].license_number || null,
            inputs[i].linkedin_url || null,
            inputs[i].instagram_url || null,
            inputs[i].group_email || null,
            inputs[i].signature_template_id ?? null,
            inputs[i].active ?? true,
            inputs[i].part_time ?? false,
            createdBy,
          ],
        )

        await client.query(`RELEASE SAVEPOINT ${savepointName}`)
        created++
      } catch (err) {
        // Roll back ONLY this row's savepoint so the transaction stays
        // alive for the remaining rows.
        try {
          await client.query(`ROLLBACK TO SAVEPOINT ${savepointName}`)
          await client.query(`RELEASE SAVEPOINT ${savepointName}`)
        } catch (cleanupErr) {
          console.warn(
            `[bulkCreateStaffMembers] savepoint cleanup failed for row ${i + 1}:`,
            cleanupErr instanceof Error ? cleanupErr.message : cleanupErr,
          )
        }

        errors.push({
          row: i + 1,
          error: err instanceof Error ? err.message : String(err),
        })
      }
    }

    await client.query('COMMIT')
  } catch (err) {
    await client.query('ROLLBACK')
    throw err
  } finally {
    client.release()
  }

  return { created, errors }
}

// ============================================================
// Asset Delivery — batches / files / sends / templates
// ============================================================
// New feature: marketing uploads personalised files, sends to all active
// sales reps as email attachments. Schema is independent of every other
// table here. All DDL is idempotent (IF NOT EXISTS) and the template seed
// uses ON CONFLICT … DO UPDATE so re-running this module updates the
// canonical HTML if the source file changes.

let _assetDeliveryTablesReady = false
async function ensureAssetDeliveryTables(): Promise<void> {
  if (_assetDeliveryTablesReady) return
  const db = getPool()

  // 1. asset_delivery_templates
  await db.query(`
    CREATE TABLE IF NOT EXISTS asset_delivery_templates (
      id            SERIAL PRIMARY KEY,
      slug          TEXT NOT NULL UNIQUE,
      name          TEXT NOT NULL,
      description   TEXT,
      html_template TEXT NOT NULL,
      is_default    BOOLEAN     NOT NULL DEFAULT false,
      active        BOOLEAN     NOT NULL DEFAULT true,
      created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `)
  // At most one row may carry is_default = true.
  await db.query(`
    CREATE UNIQUE INDEX IF NOT EXISTS idx_asset_delivery_templates_one_default
      ON asset_delivery_templates(is_default) WHERE is_default = true;
  `)

  // 2. asset_delivery_batches
  await db.query(`
    CREATE TABLE IF NOT EXISTS asset_delivery_batches (
      id               SERIAL PRIMARY KEY,
      batch_id         UUID NOT NULL UNIQUE,
      campaign_slug    TEXT NOT NULL,
      campaign_name    TEXT NOT NULL,
      lane             TEXT,
      email_subject    TEXT NOT NULL,
      template_id      INTEGER REFERENCES asset_delivery_templates(id) ON DELETE SET NULL,
      status           TEXT     NOT NULL DEFAULT 'draft',
      total_recipients INTEGER  NOT NULL DEFAULT 0,
      total_files      INTEGER  NOT NULL DEFAULT 0,
      total_bytes      BIGINT   NOT NULL DEFAULT 0,
      sent_at          TIMESTAMPTZ,
      created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      created_by       TEXT,
      updated_by       TEXT
    );
  `)
  // Additive column for the wizard's "About this campaign" field. Persists
  // the operator's description so AI intro generation (both preview and
  // real send) gets the same input. See FIX 5 in the pre-launch report.
  await db.query(`
    ALTER TABLE asset_delivery_batches
    ADD COLUMN IF NOT EXISTS description TEXT
  `)
  await db.query(`CREATE INDEX IF NOT EXISTS idx_asset_delivery_batches_status        ON asset_delivery_batches(status);`)
  await db.query(`CREATE INDEX IF NOT EXISTS idx_asset_delivery_batches_created_at    ON asset_delivery_batches(created_at DESC);`)
  await db.query(`CREATE INDEX IF NOT EXISTS idx_asset_delivery_batches_campaign_slug ON asset_delivery_batches(campaign_slug);`)

  // 3. asset_delivery_files (one row per uploaded file)
  await db.query(`
    CREATE TABLE IF NOT EXISTS asset_delivery_files (
      id                SERIAL PRIMARY KEY,
      batch_id          UUID NOT NULL REFERENCES asset_delivery_batches(batch_id) ON DELETE CASCADE,
      rep_email         TEXT NOT NULL,
      format            TEXT NOT NULL,
      original_filename TEXT NOT NULL,
      r2_key            TEXT NOT NULL,
      r2_url            TEXT NOT NULL,
      file_size_bytes   INTEGER NOT NULL,
      mime_type         TEXT,
      uploaded_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `)
  await db.query(`CREATE INDEX IF NOT EXISTS idx_asset_delivery_files_batch_id  ON asset_delivery_files(batch_id);`)
  await db.query(`CREATE INDEX IF NOT EXISTS idx_asset_delivery_files_rep_email ON asset_delivery_files(rep_email);`)

  // 4. asset_delivery_sends (one row per rep per batch)
  await db.query(`
    CREATE TABLE IF NOT EXISTS asset_delivery_sends (
      id                     SERIAL PRIMARY KEY,
      batch_id               UUID NOT NULL REFERENCES asset_delivery_batches(batch_id) ON DELETE CASCADE,
      rep_id                 INTEGER,
      rep_email              TEXT NOT NULL,
      rep_name               TEXT NOT NULL,
      send_status            TEXT    NOT NULL DEFAULT 'pending',
      attachment_count       INTEGER NOT NULL DEFAULT 0,
      attachment_total_bytes INTEGER NOT NULL DEFAULT 0,
      ai_generated_intro     TEXT,
      sendgrid_message_id    TEXT,
      sent_at                TIMESTAMPTZ,
      error_message          TEXT,
      created_at             TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at             TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `)
  // Additive column so test-mode sends don't pollute the audit/count
  // tiles. Default false keeps existing rows correct. Partial index keeps
  // the common "real sends only" filter cheap. See FIX 4.
  await db.query(`
    ALTER TABLE asset_delivery_sends
    ADD COLUMN IF NOT EXISTS is_test BOOLEAN NOT NULL DEFAULT false
  `)
  await db.query(`CREATE INDEX IF NOT EXISTS idx_asset_delivery_sends_batch_id ON asset_delivery_sends(batch_id);`)
  await db.query(`CREATE INDEX IF NOT EXISTS idx_asset_delivery_sends_status   ON asset_delivery_sends(send_status);`)
  await db.query(`CREATE INDEX IF NOT EXISTS idx_asset_delivery_sends_sent_at  ON asset_delivery_sends(sent_at DESC);`)
  await db.query(`CREATE INDEX IF NOT EXISTS idx_asset_delivery_sends_real     ON asset_delivery_sends(is_test) WHERE is_test = false;`)

  await seedAssetDeliveryTemplate(db)

  _assetDeliveryTablesReady = true
}

async function seedAssetDeliveryTemplate(db: Pool): Promise<void> {
  await db.query(
    `INSERT INTO asset_delivery_templates (slug, name, description, html_template, is_default)
     VALUES ($1, $2, $3, $4, true)
     ON CONFLICT (slug) DO UPDATE SET
       html_template = EXCLUDED.html_template,
       description   = EXCLUDED.description,
       updated_at    = NOW()`,
    [
      'asset-delivery-default',
      'Personalized Asset Delivery',
      'Default template for delivering personalized marketing pieces to reps',
      ASSET_DELIVERY_HTML,
    ],
  )
}

// ── Types ────────────────────────────────────────────────────────

export type AssetDeliveryBatchStatus =
  | 'draft' | 'ready' | 'sending' | 'sent' | 'failed' | 'archived'

export type AssetDeliverySendStatus =
  | 'pending' | 'sending' | 'sent' | 'failed' | 'skipped'

export interface AssetDeliveryTemplate {
  id:            number
  slug:          string
  name:          string
  description:   string | null
  html_template: string
  is_default:    boolean
  active:        boolean
  created_at:    Date
  updated_at:    Date
}

export interface AssetDeliveryBatch {
  id:               number
  batch_id:         string
  campaign_slug:    string
  campaign_name:    string
  lane:             string | null
  email_subject:    string
  description:      string | null
  template_id:      number | null
  status:           AssetDeliveryBatchStatus
  total_recipients: number
  total_files:      number
  total_bytes:      number
  sent_at:          Date | null
  created_at:       Date
  updated_at:       Date
  created_by:       string | null
  updated_by:       string | null
}

export interface AssetDeliveryFile {
  id:                number
  batch_id:          string
  rep_email:         string
  format:            string
  original_filename: string
  r2_key:            string
  r2_url:            string
  file_size_bytes:   number
  mime_type:         string | null
  uploaded_at:       Date
}

export interface AssetDeliverySend {
  id:                     number
  batch_id:               string
  rep_id:                 number | null
  rep_email:              string
  rep_name:               string
  send_status:            AssetDeliverySendStatus
  attachment_count:       number
  attachment_total_bytes: number
  ai_generated_intro:     string | null
  sendgrid_message_id:    string | null
  sent_at:                Date | null
  error_message:          string | null
  is_test:                boolean
  created_at:             Date
  updated_at:             Date
}

// ── Template helpers ─────────────────────────────────────────────

export async function getDefaultAssetDeliveryTemplate(): Promise<AssetDeliveryTemplate | null> {
  await ensureAssetDeliveryTables()
  const db = getPool()
  const res = await db.query(`
    SELECT * FROM asset_delivery_templates
    WHERE is_default = true AND active = true
    LIMIT 1
  `)
  return res.rows[0] || null
}

export async function getAssetDeliveryTemplateBySlug(slug: string): Promise<AssetDeliveryTemplate | null> {
  await ensureAssetDeliveryTables()
  const db = getPool()
  const res = await db.query(
    `SELECT * FROM asset_delivery_templates WHERE slug = $1 LIMIT 1`,
    [slug],
  )
  return res.rows[0] || null
}

// ── Batch helpers ────────────────────────────────────────────────

/**
 * The pg driver returns BIGINT columns as JavaScript strings to preserve
 * precision beyond 2^53. asset_delivery_batches.total_bytes is the only
 * BIGINT in this domain — every other count is INTEGER and comes through
 * as a number. Coerce here so TypeScript's `total_bytes: number` type
 * matches runtime reality and downstream arithmetic / .toFixed() calls
 * don't silently break.
 */
function coerceBatchRow(row: AssetDeliveryBatch): AssetDeliveryBatch {
  if (!row) return row
  const raw = (row as unknown as { total_bytes: number | string | null }).total_bytes
  const coerced =
    typeof raw === 'string' ? Number(raw) : (raw ?? 0)
  return { ...row, total_bytes: Number.isFinite(coerced) ? coerced : 0 }
}

export interface AssetDeliveryBatchInput {
  campaign_slug:     string
  campaign_name:     string
  lane?:             string | null
  email_subject:     string
  description?:      string | null
  template_id?:      number | null
  status?:           AssetDeliveryBatchStatus
  total_recipients?: number
  total_files?:      number
  total_bytes?:      number
}

export interface AssetDeliveryBatchUpdate {
  campaign_slug?:    string
  campaign_name?:    string
  lane?:             string | null
  email_subject?:    string
  description?:      string | null
  template_id?:      number | null
  status?:           AssetDeliveryBatchStatus
  total_recipients?: number
  total_files?:      number
  total_bytes?:      number
  sent_at?:          Date | string | null
}

const BATCH_UPDATABLE = new Set<keyof AssetDeliveryBatchUpdate>([
  'campaign_slug', 'campaign_name', 'lane', 'email_subject', 'description',
  'template_id', 'status', 'total_recipients', 'total_files', 'total_bytes',
  'sent_at',
])

export async function getAllAssetDeliveryBatches(
  options?: { status?: AssetDeliveryBatchStatus; limit?: number },
): Promise<AssetDeliveryBatch[]> {
  await ensureAssetDeliveryTables()
  const db = getPool()
  const limit  = Math.max(1, Math.min(options?.limit ?? 50, 200))
  const where: string[]   = []
  const values: unknown[] = []
  if (options?.status) {
    where.push(`status = $${values.length + 1}`)
    values.push(options.status)
  }
  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : ''
  values.push(limit)
  const res = await db.query(
    `SELECT * FROM asset_delivery_batches
       ${whereSql}
       ORDER BY created_at DESC
       LIMIT $${values.length}`,
    values,
  )
  return res.rows.map(coerceBatchRow)
}

export async function getAssetDeliveryBatchById(batchId: string): Promise<AssetDeliveryBatch | null> {
  await ensureAssetDeliveryTables()
  const db = getPool()
  const res = await db.query(
    `SELECT * FROM asset_delivery_batches WHERE batch_id = $1::uuid LIMIT 1`,
    [batchId],
  )
  return res.rows[0] ? coerceBatchRow(res.rows[0]) : null
}

export async function createAssetDeliveryBatch(
  input:     AssetDeliveryBatchInput,
  createdBy: string,
): Promise<AssetDeliveryBatch> {
  await ensureAssetDeliveryTables()
  const db = getPool()
  const batchId = randomUUID()
  const res = await db.query(
    `INSERT INTO asset_delivery_batches (
       batch_id, campaign_slug, campaign_name, lane, email_subject, description, template_id,
       status, total_recipients, total_files, total_bytes,
       created_by, updated_by
     ) VALUES (
       $1::uuid, $2, $3, $4, $5, $6, $7,
       $8, $9, $10, $11,
       $12, $12
     )
     RETURNING *`,
    [
      batchId,
      input.campaign_slug,
      input.campaign_name,
      input.lane ?? null,
      input.email_subject,
      input.description ?? null,
      input.template_id ?? null,
      input.status           ?? 'draft',
      input.total_recipients ?? 0,
      input.total_files      ?? 0,
      input.total_bytes      ?? 0,
      createdBy,
    ],
  )
  return coerceBatchRow(res.rows[0])
}

export async function updateAssetDeliveryBatch(
  batchId:   string,
  updates:   AssetDeliveryBatchUpdate,
  updatedBy: string,
): Promise<AssetDeliveryBatch | null> {
  await ensureAssetDeliveryTables()
  const db = getPool()

  const fields: string[]    = []
  const values: unknown[]   = []
  let   idx                 = 1
  for (const [key, value] of Object.entries(updates)) {
    if (value === undefined) continue
    if (!BATCH_UPDATABLE.has(key as keyof AssetDeliveryBatchUpdate)) continue
    fields.push(`${key} = $${idx}`)
    values.push(value)
    idx++
  }
  if (fields.length === 0) return getAssetDeliveryBatchById(batchId)

  fields.push(`updated_at = NOW()`)
  fields.push(`updated_by = $${idx}`)
  values.push(updatedBy)
  idx++
  values.push(batchId)

  const res = await db.query(
    `UPDATE asset_delivery_batches
        SET ${fields.join(', ')}
      WHERE batch_id = $${idx}::uuid
      RETURNING *`,
    values,
  )
  return res.rows[0] ? coerceBatchRow(res.rows[0]) : null
}

export async function deleteAssetDeliveryBatch(batchId: string): Promise<boolean> {
  await ensureAssetDeliveryTables()
  const db = getPool()
  const res = await db.query(
    `DELETE FROM asset_delivery_batches WHERE batch_id = $1::uuid`,
    [batchId],
  )
  // CASCADE removes asset_delivery_files / asset_delivery_sends.
  return (res.rowCount ?? 0) > 0
}

// ── File helpers ─────────────────────────────────────────────────

export interface AssetDeliveryFileInput {
  batch_id:          string
  rep_email:         string
  format:            string
  original_filename: string
  r2_key:            string
  r2_url:            string
  file_size_bytes:   number
  mime_type?:        string | null
}

export async function addAssetDeliveryFile(input: AssetDeliveryFileInput): Promise<AssetDeliveryFile> {
  await ensureAssetDeliveryTables()
  const db = getPool()
  const res = await db.query(
    `INSERT INTO asset_delivery_files (
       batch_id, rep_email, format, original_filename,
       r2_key, r2_url, file_size_bytes, mime_type
     ) VALUES (
       $1::uuid, $2, $3, $4,
       $5, $6, $7, $8
     )
     RETURNING *`,
    [
      input.batch_id,
      input.rep_email,
      input.format,
      input.original_filename,
      input.r2_key,
      input.r2_url,
      input.file_size_bytes,
      input.mime_type ?? null,
    ],
  )
  return res.rows[0]
}

export async function getFilesByBatchId(batchId: string): Promise<AssetDeliveryFile[]> {
  await ensureAssetDeliveryTables()
  const db = getPool()
  const res = await db.query(
    `SELECT * FROM asset_delivery_files
       WHERE batch_id = $1::uuid
       ORDER BY rep_email ASC, uploaded_at ASC, id ASC`,
    [batchId],
  )
  return res.rows
}

export async function getFilesByRepEmail(
  batchId:  string,
  repEmail: string,
): Promise<AssetDeliveryFile[]> {
  await ensureAssetDeliveryTables()
  const db = getPool()
  const res = await db.query(
    `SELECT * FROM asset_delivery_files
       WHERE batch_id = $1::uuid AND LOWER(rep_email) = LOWER($2)
       ORDER BY uploaded_at ASC, id ASC`,
    [batchId, repEmail],
  )
  return res.rows
}

export async function getAssetDeliveryFileById(fileId: number): Promise<AssetDeliveryFile | null> {
  await ensureAssetDeliveryTables()
  const db = getPool()
  const res = await db.query(
    `SELECT * FROM asset_delivery_files WHERE id = $1 LIMIT 1`,
    [fileId],
  )
  return res.rows[0] || null
}

export async function deleteAssetDeliveryFile(fileId: number): Promise<boolean> {
  await ensureAssetDeliveryTables()
  const db = getPool()
  const res = await db.query(
    `DELETE FROM asset_delivery_files WHERE id = $1`,
    [fileId],
  )
  return (res.rowCount ?? 0) > 0
}

/**
 * Atomically adjust a batch's running totals. Used when uploading or
 * removing individual files so the batch row reflects current state without
 * a full recount. Positive deltas add, negative deltas subtract (clamped at
 * zero so a buggy caller can't drive totals negative).
 */
export async function incrementBatchCounts(
  batchId:    string,
  fileDelta:  number,
  bytesDelta: number,
  updatedBy:  string,
): Promise<AssetDeliveryBatch | null> {
  await ensureAssetDeliveryTables()
  const db = getPool()
  const res = await db.query(
    `UPDATE asset_delivery_batches
        SET total_files = GREATEST(0, total_files + $1),
            total_bytes = GREATEST(0, total_bytes + $2),
            updated_at  = NOW(),
            updated_by  = $3
      WHERE batch_id = $4::uuid
      RETURNING *`,
    [fileDelta, bytesDelta, updatedBy, batchId],
  )
  return res.rows[0] ? coerceBatchRow(res.rows[0]) : null
}

// ── Send helpers ─────────────────────────────────────────────────

export interface AssetDeliverySendInput {
  batch_id:                string
  rep_id?:                 number | null
  rep_email:               string
  rep_name:                string
  send_status?:            AssetDeliverySendStatus
  attachment_count?:       number
  attachment_total_bytes?: number
  ai_generated_intro?:     string | null
  sendgrid_message_id?:    string | null
  sent_at?:                Date | string | null
  error_message?:          string | null
  /** True when this send was produced by the "Send Test" path. Defaults
   * to false so audit counts reflect real production sends only. */
  is_test?:                boolean
}

export interface AssetDeliverySendUpdate {
  send_status?:            AssetDeliverySendStatus
  attachment_count?:       number
  attachment_total_bytes?: number
  ai_generated_intro?:     string | null
  sendgrid_message_id?:    string | null
  sent_at?:                Date | string | null
  error_message?:          string | null
}

const SEND_UPDATABLE = new Set<keyof AssetDeliverySendUpdate>([
  'send_status', 'attachment_count', 'attachment_total_bytes',
  'ai_generated_intro', 'sendgrid_message_id', 'sent_at', 'error_message',
])

export async function createAssetDeliverySend(input: AssetDeliverySendInput): Promise<AssetDeliverySend> {
  await ensureAssetDeliveryTables()
  const db = getPool()
  const res = await db.query(
    `INSERT INTO asset_delivery_sends (
       batch_id, rep_id, rep_email, rep_name,
       send_status, attachment_count, attachment_total_bytes,
       ai_generated_intro, sendgrid_message_id, sent_at, error_message, is_test
     ) VALUES (
       $1::uuid, $2, $3, $4,
       $5, $6, $7,
       $8, $9, $10, $11, $12
     )
     RETURNING *`,
    [
      input.batch_id,
      input.rep_id ?? null,
      input.rep_email,
      input.rep_name,
      input.send_status            ?? 'pending',
      input.attachment_count       ?? 0,
      input.attachment_total_bytes ?? 0,
      input.ai_generated_intro     ?? null,
      input.sendgrid_message_id    ?? null,
      input.sent_at                ?? null,
      input.error_message          ?? null,
      input.is_test                ?? false,
    ],
  )
  return res.rows[0]
}

export async function updateAssetDeliverySend(
  sendId:  number,
  updates: AssetDeliverySendUpdate,
): Promise<AssetDeliverySend | null> {
  await ensureAssetDeliveryTables()
  const db = getPool()

  const fields: string[]    = []
  const values: unknown[]   = []
  let   idx                 = 1
  for (const [key, value] of Object.entries(updates)) {
    if (value === undefined) continue
    if (!SEND_UPDATABLE.has(key as keyof AssetDeliverySendUpdate)) continue
    fields.push(`${key} = $${idx}`)
    values.push(value)
    idx++
  }
  if (fields.length === 0) {
    const cur = await db.query(`SELECT * FROM asset_delivery_sends WHERE id = $1 LIMIT 1`, [sendId])
    return cur.rows[0] || null
  }

  fields.push(`updated_at = NOW()`)
  values.push(sendId)

  const res = await db.query(
    `UPDATE asset_delivery_sends
        SET ${fields.join(', ')}
      WHERE id = $${idx}
      RETURNING *`,
    values,
  )
  return res.rows[0] || null
}

export async function getSendsByBatchId(batchId: string): Promise<AssetDeliverySend[]> {
  await ensureAssetDeliveryTables()
  const db = getPool()
  const res = await db.query(
    `SELECT * FROM asset_delivery_sends
       WHERE batch_id = $1::uuid
       ORDER BY rep_name ASC, id ASC`,
    [batchId],
  )
  return res.rows
}

// ============================================================
// Marketing Recap — recipients / upcoming / drafts / sends
// ============================================================
// Phase A foundation for the Weekly Marketing Recap email feature.
// All DDL is idempotent (IF NOT EXISTS) and seeds use ON CONFLICT DO NOTHING.
// Counts are INTEGER (no >2GB recipient counts; avoids the pg-string-coercion
// gotcha we hit on Asset Delivery's BIGINT total_bytes). UUIDs are TEXT,
// generated via crypto.randomUUID() in app code rather than the DB.
// No FK constraints — draft_id is joined conceptually as TEXT.

let _marketingRecapTablesReady = false
export async function ensureMarketingRecapTables(): Promise<void> {
  if (_marketingRecapTablesReady) return
  // Set the guard BEFORE the work (not after). This is convenience
  // schema-maintenance, not a read prerequisite; if a statement throws,
  // the caller's defensive wrap lets the read proceed, and we must not
  // re-attempt ~20 DDL queries on every subsequent request in the
  // process (the prior end-of-function placement caused exactly that
  // retry storm during the 42710 incident).
  _marketingRecapTablesReady = true
  const db = getPool()

  // Idempotent constraint (re)creation. DROP IF EXISTS + ADD already
  // makes this re-runnable within one connection, but concurrent
  // serverless cold starts can still race (another connection ADDs
  // between this connection's DROP and ADD), surfacing 42710
  // (duplicate_object). A constraint already existing IS the desired
  // end state, so 42710 is treated as success. Scope is TIGHT: only
  // 42710 is benign here; every other code re-throws.
  const ensureConstraint = async (dropSql: string, addSql: string, name: string) => {
    try {
      await db.query(dropSql)
      await db.query(addSql)
    } catch (err) {
      const code = (err as { code?: string })?.code
      if (code === '42710') {
        const constraint = (err as { constraint?: string })?.constraint
        console.warn(
          `[ensureMarketingRecapTables] constraint already exists (42710), treating as success: ${constraint ?? name}`,
        )
      } else {
        throw err
      }
    }
  }

  // ── 1. marketing_recap_recipients ───────────────────────────────
  await db.query(`
    CREATE TABLE IF NOT EXISTS marketing_recap_recipients (
      id         SERIAL PRIMARY KEY,
      email      TEXT NOT NULL,
      name       TEXT NOT NULL,
      role       TEXT NOT NULL,
      notes      TEXT,
      active     BOOLEAN     NOT NULL DEFAULT true,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      created_by TEXT,
      updated_by TEXT
    );
  `)
  // Partial unique on lower(email) WHERE active — keeps the soft-delete
  // pattern compatible with re-adding a previously-deactivated email.
  await db.query(`
    CREATE UNIQUE INDEX IF NOT EXISTS idx_recap_recipients_email
      ON marketing_recap_recipients (LOWER(email))
      WHERE active = true;
  `)
  await db.query(`
    CREATE INDEX IF NOT EXISTS idx_recap_recipients_active
      ON marketing_recap_recipients (active);
  `)
  await db.query(`
    INSERT INTO marketing_recap_recipients (email, name, role, created_by, updated_by)
    VALUES
      ('rudy@pct.com',      'Rudy Cortez',      'Super Admin', 'system', 'system'),
      ('bheethuis@pct.com', 'Brandon Heethuis', 'Super Admin', 'system', 'system')
    ON CONFLICT DO NOTHING;
  `)

  // ── 2. marketing_upcoming ───────────────────────────────────────
  await db.query(`
    CREATE TABLE IF NOT EXISTS marketing_upcoming (
      id                  SERIAL PRIMARY KEY,
      scheduled_date      DATE NOT NULL,
      title               TEXT NOT NULL,
      lane                TEXT NOT NULL DEFAULT 'other',
      description         TEXT,
      asset_count_planned INTEGER,
      notes               TEXT,
      active              BOOLEAN     NOT NULL DEFAULT true,
      created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      created_by          TEXT,
      updated_by          TEXT
    );
  `)
  // Additive: status column for Stage H1. Three values — 'planned'
  // (default), 'shipped', 'cancelled'. Backfills existing rows to
  // 'planned'. Matches the TEXT-with-CHECK pattern used by the other
  // status-bearing tables in this file (no pg ENUM type — type-safety
  // lives in the TS union and the Zod schema at the route layer).
  await db.query(`
    ALTER TABLE marketing_upcoming
    ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'planned'
  `)
  await ensureConstraint(
    `ALTER TABLE marketing_upcoming
       DROP CONSTRAINT IF EXISTS marketing_upcoming_status_check`,
    `ALTER TABLE marketing_upcoming
       ADD CONSTRAINT marketing_upcoming_status_check
       CHECK (status IN ('planned', 'shipped', 'cancelled'))`,
    'marketing_upcoming_status_check',
  )
  // Additive: owner column for Stage H2. Optional free-text — whoever's
  // responsible for the item. Nullable (NULL = "unset"); empty string
  // normalizes to NULL at the API layer. No CHECK (free-text — nothing
  // to constrain beyond the length cap, which lives in the Zod schemas
  // at the route layer). No FK to vcard_employees (decision locked).
  await db.query(`
    ALTER TABLE marketing_upcoming
    ADD COLUMN IF NOT EXISTS owner TEXT
  `)
  // Additive: asset_delivery_batch_id FK for Stage H3 — links an
  // upcoming item to the batch that fulfilled it. Nullable (NULL =
  // "no link"). ON DELETE SET NULL so deleting a batch nulls the link
  // rather than cascading or blocking. Setting the link auto-flips
  // status to 'shipped' (in the DB helpers, not here). FK added with a
  // defensive DROP-IF-EXISTS first so re-runs are safe; partial index
  // because Postgres doesn't auto-index FK columns.
  //
  // The FK references asset_delivery_batches, which lives in its own
  // ensure-block. Guarantee that table exists first so a cold start
  // (recap tables initialized before asset-delivery tables) can't fail
  // the ADD CONSTRAINT.
  await ensureAssetDeliveryTables()
  await db.query(`
    ALTER TABLE marketing_upcoming
    ADD COLUMN IF NOT EXISTS asset_delivery_batch_id INTEGER
  `)
  await ensureConstraint(
    `ALTER TABLE marketing_upcoming
       DROP CONSTRAINT IF EXISTS marketing_upcoming_asset_link_fk`,
    `ALTER TABLE marketing_upcoming
       ADD CONSTRAINT marketing_upcoming_asset_link_fk
       FOREIGN KEY (asset_delivery_batch_id)
       REFERENCES asset_delivery_batches(id)
       ON DELETE SET NULL`,
    'marketing_upcoming_asset_link_fk',
  )
  await db.query(`
    CREATE INDEX IF NOT EXISTS marketing_upcoming_asset_link_idx
      ON marketing_upcoming(asset_delivery_batch_id)
      WHERE asset_delivery_batch_id IS NOT NULL;
  `)
  // Additive: recurrence columns for Stage H4. recurrence_pattern is a
  // five-value TEXT enum (same TEXT-with-CHECK idiom as H1's status);
  // recurrence_until is an optional end date. Default 'none' keeps every
  // existing row non-recurring → fully backward-compatible. Partial index
  // on recurring rows feeds the expander's "all active recurring" query.
  await db.query(`
    ALTER TABLE marketing_upcoming
    ADD COLUMN IF NOT EXISTS recurrence_pattern TEXT NOT NULL DEFAULT 'none'
  `)
  await db.query(`
    ALTER TABLE marketing_upcoming
    ADD COLUMN IF NOT EXISTS recurrence_until DATE
  `)
  // Defensive backfill — matches the standalone migration script so the
  // self-heal path can't leave NULL/invalid patterns before the CHECK is
  // (re)attached below (Reviewer's F note).
  await db.query(`
    UPDATE marketing_upcoming
       SET recurrence_pattern = 'none'
     WHERE recurrence_pattern IS NULL
        OR recurrence_pattern NOT IN ('none','weekly','biweekly','monthly_day','monthly_weekday')
  `)
  await ensureConstraint(
    `ALTER TABLE marketing_upcoming
       DROP CONSTRAINT IF EXISTS marketing_upcoming_recurrence_pattern_check`,
    `ALTER TABLE marketing_upcoming
       ADD CONSTRAINT marketing_upcoming_recurrence_pattern_check
       CHECK (recurrence_pattern IN ('none','weekly','biweekly','monthly_day','monthly_weekday'))`,
    'marketing_upcoming_recurrence_pattern_check',
  )
  await db.query(`
    CREATE INDEX IF NOT EXISTS marketing_upcoming_recurrence_idx
      ON marketing_upcoming(recurrence_pattern)
      WHERE recurrence_pattern <> 'none';
  `)
  await db.query(`
    CREATE INDEX IF NOT EXISTS idx_upcoming_date
      ON marketing_upcoming (scheduled_date);
  `)
  await db.query(`
    CREATE INDEX IF NOT EXISTS idx_upcoming_active_date
      ON marketing_upcoming (active, scheduled_date)
      WHERE active = true;
  `)

  // ── 3. marketing_recap_drafts ───────────────────────────────────
  await db.query(`
    CREATE TABLE IF NOT EXISTS marketing_recap_drafts (
      id               SERIAL PRIMARY KEY,
      draft_id         TEXT NOT NULL,
      week_start_date  DATE NOT NULL,
      week_end_date    DATE NOT NULL,
      status           TEXT NOT NULL DEFAULT 'draft',
      subject          TEXT NOT NULL,
      html_content     TEXT NOT NULL,
      context_json     JSONB,
      recipient_count  INTEGER     NOT NULL DEFAULT 0,
      successful_sends INTEGER     NOT NULL DEFAULT 0,
      failed_sends     INTEGER     NOT NULL DEFAULT 0,
      sent_at          TIMESTAMPTZ,
      error_summary    TEXT,
      is_test          BOOLEAN     NOT NULL DEFAULT false,
      created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      created_by       TEXT,
      updated_by       TEXT
    );
  `)
  await db.query(`
    CREATE UNIQUE INDEX IF NOT EXISTS idx_recap_drafts_draft_id
      ON marketing_recap_drafts (draft_id);
  `)
  await db.query(`
    CREATE INDEX IF NOT EXISTS idx_recap_drafts_week_start
      ON marketing_recap_drafts (week_start_date DESC);
  `)
  await db.query(`
    CREATE INDEX IF NOT EXISTS idx_recap_drafts_status
      ON marketing_recap_drafts (status);
  `)

  // ── 4. marketing_recap_sends ────────────────────────────────────
  await db.query(`
    CREATE TABLE IF NOT EXISTS marketing_recap_sends (
      id                  SERIAL PRIMARY KEY,
      draft_id            TEXT NOT NULL,
      recipient_email     TEXT NOT NULL,
      recipient_name      TEXT NOT NULL,
      recipient_role      TEXT,
      recipient_source    TEXT NOT NULL,
      is_cc               BOOLEAN     NOT NULL DEFAULT false,
      send_status         TEXT        NOT NULL DEFAULT 'pending',
      sendgrid_message_id TEXT,
      sent_at             TIMESTAMPTZ,
      error_message       TEXT,
      is_test             BOOLEAN     NOT NULL DEFAULT false,
      created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `)
  await db.query(`
    CREATE INDEX IF NOT EXISTS idx_recap_sends_draft_id
      ON marketing_recap_sends (draft_id);
  `)
  await db.query(`
    CREATE INDEX IF NOT EXISTS idx_recap_sends_status
      ON marketing_recap_sends (draft_id, send_status);
  `)

  // ── 5. marketing_rep_recap_drafts ───────────────────────────────
  // SEPARATE storage for the rep-facing "Week Ahead" email (Phase 1).
  // Parallels marketing_recap_drafts (the manager draft) but is its own
  // table so the working manager flow is never touched. Forward-only:
  // week_start_date/week_end_date anchor the NEXT week (the manager
  // table anchors the prior week). Status carries a CHECK constraint
  // (TEXT-with-CHECK idiom used by the other status-bearing tables in
  // this file) and adds 'cancelled' so a draft can be discarded.
  await db.query(`
    CREATE TABLE IF NOT EXISTS marketing_rep_recap_drafts (
      id               SERIAL PRIMARY KEY,
      draft_id         TEXT NOT NULL,
      week_start_date  DATE NOT NULL,
      week_end_date    DATE NOT NULL,
      status           TEXT NOT NULL DEFAULT 'draft',
      subject          TEXT NOT NULL,
      html_content     TEXT NOT NULL,
      context_json     JSONB,
      recipient_count  INTEGER     NOT NULL DEFAULT 0,
      successful_sends INTEGER     NOT NULL DEFAULT 0,
      failed_sends     INTEGER     NOT NULL DEFAULT 0,
      sent_at          TIMESTAMPTZ,
      error_summary    TEXT,
      created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      created_by       TEXT,
      updated_by       TEXT
    );
  `)
  await ensureConstraint(
    `ALTER TABLE marketing_rep_recap_drafts
       DROP CONSTRAINT IF EXISTS marketing_rep_recap_drafts_status_check`,
    `ALTER TABLE marketing_rep_recap_drafts
       ADD CONSTRAINT marketing_rep_recap_drafts_status_check
       CHECK (status IN ('draft','sending','sent','failed','cancelled'))`,
    'marketing_rep_recap_drafts_status_check',
  )
  await db.query(`
    CREATE UNIQUE INDEX IF NOT EXISTS idx_rep_recap_drafts_draft_id
      ON marketing_rep_recap_drafts (draft_id);
  `)
  await db.query(`
    CREATE INDEX IF NOT EXISTS idx_rep_recap_drafts_week_start
      ON marketing_rep_recap_drafts (week_start_date DESC);
  `)
  await db.query(`
    CREATE INDEX IF NOT EXISTS idx_rep_recap_drafts_status
      ON marketing_rep_recap_drafts (status);
  `)
  // (Guard already set at the top — see the note there.)
}

// ── Types ────────────────────────────────────────────────────────

export type RecapDraftStatus = 'draft' | 'sending' | 'sent' | 'failed'
export type RecapSendStatus  = 'pending' | 'sent' | 'failed'
export type RecapRecipientSource = 'recipients_table' | 'sales_manager_flag'

export interface RecapRecipient {
  id:         number
  email:      string
  name:       string
  role:       string
  notes:      string | null
  active:     boolean
  created_at: string
  updated_at: string
  created_by: string | null
  updated_by: string | null
}

/**
 * Per-item state for marketing_upcoming. H1 is manual-only — admin
 * sets via the edit form. H3 will auto-derive 'shipped' from a linked
 * asset_delivery batch; the manual control stays as an override.
 * 'cancelled' is orthogonal to soft-delete (active=false): cancelled
 * items remain visible (with a visual cue); soft-deleted items are
 * hidden by activeOnly.
 */
export type UpcomingStatus = 'planned' | 'shipped' | 'cancelled'

export const UPCOMING_STATUSES: readonly UpcomingStatus[] = [
  'planned', 'shipped', 'cancelled',
] as const

/**
 * Max length for the free-text owner field (Stage H2). Exported so the
 * route-layer Zod schemas share a single source of truth with the DB
 * helpers. Client maxLength mirrors this value.
 */
export const OWNER_MAX = 100

// Recurrence types (H4) are defined in the pure lib/marketing-recurrence
// module (no DB deps); re-exported here so callers can import from either.
export { RECURRENCE_PATTERNS }
export type { RecurrencePattern }

/**
 * Normalize a free-text owner value: trim whitespace, collapse empty
 * string → null. NULL and empty string are equivalent "no owner set"
 * representations; we store NULL.
 */
export function normalizeOwner(value: string | null | undefined): string | null {
  if (value == null) return null
  const trimmed = value.trim()
  return trimmed === '' ? null : trimmed
}

export interface UpcomingItem {
  id:                  number
  scheduled_date:      string
  title:               string
  lane:                string
  description:         string | null
  asset_count_planned: number | null
  notes:               string | null
  active:              boolean
  status:              UpcomingStatus
  owner:               string | null
  asset_delivery_batch_id:    number | null
  asset_delivery_batch_label: string | null
  recurrence_pattern:  RecurrencePattern
  recurrence_until:    string | null
  /**
   * H4 follow-up: the rule's TRUE anchor date, computed (not stored).
   * - non-recurring rows  → null (n/a)
   * - recurring rows      → the DB row's scheduled_date (the anchor),
   *                         even after expansion rewrites scheduled_date
   *                         to an occurrence date.
   * The edit form sources the anchor from here so editing a non-anchor
   * occurrence can never PATCH the stored anchor to the occurrence date.
   */
  anchor_date:         string | null
  created_at:          string
  updated_at:          string
  created_by:          string | null
  updated_by:          string | null
}

export interface RecapDraft {
  id:               number
  draft_id:         string
  week_start_date:  string
  week_end_date:    string
  status:           RecapDraftStatus
  subject:          string
  html_content:     string
  context_json:     unknown
  recipient_count:  number
  successful_sends: number
  failed_sends:     number
  sent_at:          string | null
  error_summary:    string | null
  is_test:          boolean
  created_at:       string
  updated_at:       string
  created_by:       string | null
  updated_by:       string | null
}

export interface RecapSend {
  id:                  number
  draft_id:            string
  recipient_email:     string
  recipient_name:      string
  recipient_role:      string | null
  recipient_source:    RecapRecipientSource
  is_cc:               boolean
  send_status:         RecapSendStatus
  sendgrid_message_id: string | null
  sent_at:             string | null
  error_message:       string | null
  is_test:             boolean
  created_at:          string
  updated_at:          string
}

// ── Recipients CRUD ──────────────────────────────────────────────

export async function getRecapRecipients(activeOnly = true): Promise<RecapRecipient[]> {
  await ensureMarketingRecapTables()
  const db = getPool()
  const where = activeOnly ? 'WHERE active = true' : ''
  const res = await db.query(
    `SELECT id, email, name, role, notes, active,
            created_at::text, updated_at::text, created_by, updated_by
       FROM marketing_recap_recipients
       ${where}
       ORDER BY name ASC`,
  )
  return res.rows
}

export async function getRecapRecipientById(id: number): Promise<RecapRecipient | null> {
  await ensureMarketingRecapTables()
  const db = getPool()
  const res = await db.query(
    `SELECT id, email, name, role, notes, active,
            created_at::text, updated_at::text, created_by, updated_by
       FROM marketing_recap_recipients
       WHERE id = $1
       LIMIT 1`,
    [id],
  )
  return res.rows[0] || null
}

export interface RecapRecipientCreateInput {
  email:       string
  name:        string
  role:        string
  notes?:      string | null
  created_by:  string
}

export async function createRecapRecipient(input: RecapRecipientCreateInput): Promise<RecapRecipient> {
  await ensureMarketingRecapTables()
  const db = getPool()
  const res = await db.query(
    `INSERT INTO marketing_recap_recipients
       (email, name, role, notes, created_by, updated_by)
     VALUES ($1, $2, $3, $4, $5, $5)
     RETURNING id, email, name, role, notes, active,
               created_at::text, updated_at::text, created_by, updated_by`,
    [input.email, input.name, input.role, input.notes ?? null, input.created_by],
  )
  return res.rows[0]
}

export interface RecapRecipientUpdate {
  email?:      string
  name?:       string
  role?:       string
  notes?:      string | null
  active?:     boolean
  updated_by:  string
}

const RECIPIENT_UPDATABLE = new Set<keyof RecapRecipientUpdate>([
  'email', 'name', 'role', 'notes', 'active',
])

export async function updateRecapRecipient(
  id:      number,
  updates: RecapRecipientUpdate,
): Promise<RecapRecipient> {
  await ensureMarketingRecapTables()
  const db = getPool()

  const fields: string[]  = []
  const values: unknown[] = []
  let   idx               = 1
  for (const [key, value] of Object.entries(updates)) {
    if (value === undefined) continue
    if (key === 'updated_by') continue
    if (!RECIPIENT_UPDATABLE.has(key as keyof RecapRecipientUpdate)) continue
    fields.push(`${key} = $${idx}`)
    values.push(value)
    idx++
  }
  fields.push(`updated_at = NOW()`)
  fields.push(`updated_by = $${idx}`)
  values.push(updates.updated_by)
  idx++
  values.push(id)

  const res = await db.query(
    `UPDATE marketing_recap_recipients
        SET ${fields.join(', ')}
      WHERE id = $${idx}
      RETURNING id, email, name, role, notes, active,
                created_at::text, updated_at::text, created_by, updated_by`,
    values,
  )
  return res.rows[0]
}

/** Soft-delete: flip active=false. Caller supplies updated_by. */
export async function deleteRecapRecipient(id: number, updatedBy = 'system'): Promise<void> {
  await ensureMarketingRecapTables()
  const db = getPool()
  await db.query(
    `UPDATE marketing_recap_recipients
        SET active = false, updated_at = NOW(), updated_by = $2
      WHERE id = $1`,
    [id, updatedBy],
  )
}

// ── Upcoming items CRUD ──────────────────────────────────────────

export interface UpcomingItemQueryOpts {
  fromDate?:   string
  toDate?:     string
  activeOnly?: boolean
  /**
   * H4: when true AND a [fromDate, toDate] range is given, recurring
   * items are expanded into one row per occurrence in the window (the
   * calendar + recap want occurrences). When false (default), recurring
   * items appear once at their anchor date — the table is a view of
   * rules, not occurrences, so it must NOT expand. Backward-compatible:
   * existing callers that omit this get the non-expanded behavior.
   */
  expandRecurring?: boolean
}

/**
 * Shared SELECT projection for upcoming items. Aliases the table as `u`
 * and LEFT JOINs asset_delivery_batches as `b` (the join is 1:1 — the
 * FK references the unique PK, so no row multiplication). Columns are
 * qualified because created_at/updated_at/id exist in both tables.
 * asset_delivery_batch_label is denormalized here so the UI doesn't
 * need a second fetch.
 */
const UPCOMING_SELECT_COLS = `
  u.id, u.scheduled_date::text, u.title, u.lane, u.description,
  u.asset_count_planned, u.notes, u.active, u.status, u.owner,
  u.asset_delivery_batch_id,
  CASE
    WHEN b.id IS NULL THEN NULL
    ELSE 'Batch #' || b.id || ' — ' || b.campaign_name
  END AS asset_delivery_batch_label,
  u.recurrence_pattern, u.recurrence_until::text,
  u.created_at::text, u.updated_at::text, u.created_by, u.updated_by
`

/**
 * Populate the computed anchor_date on a raw DB row. anchor_date is NOT
 * a column — for recurring rows it mirrors the stored scheduled_date
 * (the rule anchor); for non-recurring rows it's null (n/a). Called on
 * the unexpanded path; the expansion path sets anchor_date explicitly
 * because it rewrites scheduled_date to the occurrence date.
 */
function withAnchorDate(row: UpcomingItem): UpcomingItem {
  const isRecurring = row.recurrence_pattern != null && row.recurrence_pattern !== 'none'
  return { ...row, anchor_date: isRecurring ? row.scheduled_date : null }
}

export async function getUpcomingItems(opts: UpcomingItemQueryOpts = {}): Promise<UpcomingItem[]> {
  // DECOUPLED: ensureMarketingRecapTables is convenience schema-maintenance
  // that auto-applies columns/constraints on cold start. It is NOT a
  // prerequisite for reading existing data — production's schema is
  // already current. If the self-heal throws (e.g. a 42710 constraint race
  // on concurrent cold starts), log it but PROCEED with the read; a
  // schema-maintenance failure must never 500 a data fetch (this read path
  // backs the calendar grid, the completion card, AND the Monday recap
  // cron). Note: this catches ALL self-heal errors at the caller, whereas
  // the self-heal internally only treats 42710 as benign — two different
  // scopes by design.
  try {
    await ensureMarketingRecapTables()
  } catch (err) {
    console.error('[getUpcomingItems] self-heal failed; proceeding with read (schema assumed already current):', err)
  }
  const db = getPool()
  const activeOnly = opts.activeOnly ?? true
  const hasRange = Boolean(opts.fromDate && opts.toDate)

  // ── Non-expanding path (default; table view / no range) ──────────
  // Single query, exactly as before H4 — recurring rows appear once at
  // their anchor date. Backward-compatible for every existing caller.
  if (!opts.expandRecurring || !hasRange) {
    const where: string[]  = []
    const values: unknown[] = []
    if (opts.fromDate) {
      where.push(`u.scheduled_date >= $${values.length + 1}::date`)
      values.push(opts.fromDate)
    }
    if (opts.toDate) {
      where.push(`u.scheduled_date <= $${values.length + 1}::date`)
      values.push(opts.toDate)
    }
    if (activeOnly) where.push(`u.active = true`)
    const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : ''
    const res = await db.query(
      `SELECT ${UPCOMING_SELECT_COLS}
         FROM marketing_upcoming u
         LEFT JOIN asset_delivery_batches b ON b.id = u.asset_delivery_batch_id
         ${whereSql}
         ORDER BY u.scheduled_date ASC, u.id ASC`,
      values,
    )
    // Recurring rows here are unexpanded (table view) → anchor_date =
    // scheduled_date; non-recurring → null.
    return (res.rows as UpcomingItem[]).map(withAnchorDate)
  }

  // ── Expanding path (calendar / recap with a window) ──────────────
  // Two queries unioned (locked decision #3):
  //   A) non-recurring items in [from, to] — same as today
  //   B) ALL active recurring items (no date filter), expanded to their
  //      occurrences in the window via the shared pure expander.
  const fromISO = opts.fromDate as string
  const toISO   = opts.toDate as string
  const activeClause = activeOnly ? 'AND u.active = true' : ''

  const nonRecurring = await db.query(
    `SELECT ${UPCOMING_SELECT_COLS}
       FROM marketing_upcoming u
       LEFT JOIN asset_delivery_batches b ON b.id = u.asset_delivery_batch_id
      WHERE u.recurrence_pattern = 'none'
        AND u.scheduled_date >= $1::date
        AND u.scheduled_date <= $2::date
        ${activeClause}`,
    [fromISO, toISO],
  )

  const recurring = await db.query(
    `SELECT ${UPCOMING_SELECT_COLS}
       FROM marketing_upcoming u
       LEFT JOIN asset_delivery_batches b ON b.id = u.asset_delivery_batch_id
      WHERE u.recurrence_pattern <> 'none'
        ${activeClause}`,
  )

  const expanded: UpcomingItem[] = []
  for (const row of recurring.rows as UpcomingItem[]) {
    const occurrences = expandRecurrenceInWindow({
      anchorISO: row.scheduled_date,
      pattern:   row.recurrence_pattern,
      untilISO:  row.recurrence_until,
      fromISO,
      toISO,
    })
    for (const occ of occurrences) {
      // scheduled_date = occurrence (for placement); anchor_date = the
      // DB row's original scheduled_date (the true rule anchor).
      expanded.push({ ...row, scheduled_date: occ, anchor_date: row.scheduled_date })
    }
  }

  // Non-recurring rows in the window carry anchor_date = null.
  const union = [
    ...(nonRecurring.rows as UpcomingItem[]).map(withAnchorDate),
    ...expanded,
  ]
  union.sort((a, b) =>
    a.scheduled_date.localeCompare(b.scheduled_date) || a.id - b.id,
  )
  return union
}

export async function getUpcomingItemById(id: number): Promise<UpcomingItem | null> {
  await ensureMarketingRecapTables()
  const db = getPool()
  const res = await db.query(
    `SELECT ${UPCOMING_SELECT_COLS}
       FROM marketing_upcoming u
       LEFT JOIN asset_delivery_batches b ON b.id = u.asset_delivery_batch_id
       WHERE u.id = $1
       LIMIT 1`,
    [id],
  )
  return res.rows[0] ? withAnchorDate(res.rows[0] as UpcomingItem) : null
}

export interface UpcomingItemCreateInput {
  scheduled_date:       string
  title:                string
  lane?:                string
  description?:         string | null
  asset_count_planned?: number | null
  notes?:               string | null
  /** Defaults to 'planned' on the DB side when omitted. */
  status?:              UpcomingStatus
  /** Free-text owner (H2). Empty string normalizes to null. */
  owner?:               string | null
  /** FK to asset_delivery_batches (H3). Setting it auto-flips status. */
  asset_delivery_batch_id?: number | null
  /** Recurrence rule (H4). Defaults to 'none' (non-recurring). */
  recurrence_pattern?:  RecurrencePattern
  /** Optional recurrence end date (H4), YYYY-MM-DD or null. */
  recurrence_until?:    string | null
  created_by:           string
}

export async function createUpcomingItem(input: UpcomingItemCreateInput): Promise<UpcomingItem> {
  await ensureMarketingRecapTables()
  const db = getPool()

  // Auto-flip (H3): if a batch link is being set AND the caller did NOT
  // explicitly provide a status, derive status='shipped'. Explicit
  // admin intent (any provided status) always wins.
  const linkSet = input.asset_delivery_batch_id != null
  const status =
    input.status !== undefined ? input.status
    : linkSet               ? 'shipped'
    :                         'planned'

  const res = await db.query(
    `INSERT INTO marketing_upcoming
       (scheduled_date, title, lane, description, asset_count_planned, notes, status, owner, asset_delivery_batch_id, recurrence_pattern, recurrence_until, created_by, updated_by)
     VALUES ($1::date, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11::date, $12, $12)
     RETURNING id`,
    [
      input.scheduled_date,
      input.title,
      input.lane ?? 'other',
      input.description ?? null,
      input.asset_count_planned ?? null,
      input.notes ?? null,
      status,
      normalizeOwner(input.owner),
      input.asset_delivery_batch_id ?? null,
      input.recurrence_pattern ?? 'none',
      input.recurrence_until ?? null,
      input.created_by,
    ],
  )
  // Re-fetch through the joined projection so the returned row carries
  // asset_delivery_batch_label.
  const created = await getUpcomingItemById(res.rows[0].id)
  return created as UpcomingItem
}

export interface UpcomingItemUpdate {
  scheduled_date?:      string
  title?:               string
  lane?:                string
  description?:         string | null
  asset_count_planned?: number | null
  notes?:               string | null
  active?:              boolean
  status?:              UpcomingStatus
  owner?:               string | null
  asset_delivery_batch_id?: number | null
  recurrence_pattern?:  RecurrencePattern
  recurrence_until?:    string | null
  updated_by:           string
}

const UPCOMING_UPDATABLE = new Set<keyof UpcomingItemUpdate>([
  'scheduled_date', 'title', 'lane', 'description',
  'asset_count_planned', 'notes', 'active', 'status', 'owner',
  'asset_delivery_batch_id', 'recurrence_pattern', 'recurrence_until',
])

export async function updateUpcomingItem(
  id:      number,
  updates: UpcomingItemUpdate,
): Promise<UpcomingItem> {
  await ensureMarketingRecapTables()
  const db = getPool()

  const fields: string[]  = []
  const values: unknown[] = []
  let   idx               = 1
  for (const [key, value] of Object.entries(updates)) {
    if (value === undefined) continue
    if (key === 'updated_by') continue
    if (!UPCOMING_UPDATABLE.has(key as keyof UpcomingItemUpdate)) continue
    // DATE columns — cast string input so we don't accept TIMESTAMPTZ
    // accidentally. recurrence_until may be null (clears the end date).
    if (key === 'scheduled_date' || key === 'recurrence_until') {
      fields.push(`${key} = $${idx}::date`)
    } else {
      fields.push(`${key} = $${idx}`)
    }
    // owner is free-text: normalize empty string → null at the DB layer
    // too (the route Zod transform already does this, but a direct
    // helper caller should get the same behavior).
    values.push(key === 'owner' ? normalizeOwner(value as string | null) : value)
    idx++
  }

  // Auto-flip (H3): if this update SETS a batch link (non-null
  // asset_delivery_batch_id) AND status is NOT in the update body,
  // also set status='shipped'. Explicit status in the body always wins
  // (admin intent overrides auto-flip). Removing the link (explicit
  // null) does NOT touch status — no auto-revert, no silent data loss.
  const linkBeingSet =
    updates.asset_delivery_batch_id !== undefined &&
    updates.asset_delivery_batch_id !== null
  if (linkBeingSet && updates.status === undefined) {
    fields.push(`status = $${idx}`)
    values.push('shipped')
    idx++
  }

  fields.push(`updated_at = NOW()`)
  fields.push(`updated_by = $${idx}`)
  values.push(updates.updated_by)
  idx++
  values.push(id)

  await db.query(
    `UPDATE marketing_upcoming
        SET ${fields.join(', ')}
      WHERE id = $${idx}`,
    values,
  )
  // Re-fetch through the joined projection so the returned row carries
  // asset_delivery_batch_label.
  const updated = await getUpcomingItemById(id)
  return updated as UpcomingItem
}

/** Soft-delete: flip active=false. */
export async function deleteUpcomingItem(id: number, updatedBy = 'system'): Promise<void> {
  await ensureMarketingRecapTables()
  const db = getPool()
  await db.query(
    `UPDATE marketing_upcoming
        SET active = false, updated_at = NOW(), updated_by = $2
      WHERE id = $1`,
    [id, updatedBy],
  )
}

// ── Batch picker (H3) ────────────────────────────────────────────

/**
 * Lightweight row for the asset-link picker. Only what the combobox
 * needs — id, a human-readable label, the creation date for sorting/
 * display, and status (shown as a subtle hint; the picker does NOT
 * filter on it, per the locked decision).
 */
export interface BatchPickerRow {
  id:         number
  label:      string
  created_at: string
  status:     string
}

/** All batches, most-recent first, shaped for the asset-link picker. */
export async function listBatchesForPicker(): Promise<BatchPickerRow[]> {
  await ensureAssetDeliveryTables()
  const db = getPool()
  const res = await db.query(
    `SELECT id,
            ('Batch #' || id || ' — ' || campaign_name) AS label,
            created_at::text AS created_at,
            status
       FROM asset_delivery_batches
      ORDER BY created_at DESC, id DESC`,
  )
  return res.rows
}

// ── Drafts ───────────────────────────────────────────────────────

export interface RecapDraftQueryOpts {
  status?: RecapDraftStatus
  limit?:  number
}

export async function getRecapDrafts(opts: RecapDraftQueryOpts = {}): Promise<RecapDraft[]> {
  await ensureMarketingRecapTables()
  const db = getPool()
  const limit  = Math.max(1, Math.min(opts.limit ?? 50, 200))
  const where: string[]  = []
  const values: unknown[] = []
  if (opts.status) {
    where.push(`status = $${values.length + 1}`)
    values.push(opts.status)
  }
  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : ''
  values.push(limit)
  const res = await db.query(
    `SELECT id, draft_id, week_start_date::text, week_end_date::text,
            status, subject, html_content, context_json,
            recipient_count, successful_sends, failed_sends,
            sent_at::text, error_summary, is_test,
            created_at::text, updated_at::text, created_by, updated_by
       FROM marketing_recap_drafts
       ${whereSql}
       ORDER BY week_start_date DESC, id DESC
       LIMIT $${values.length}`,
    values,
  )
  return res.rows
}

export async function getRecapDraftByDraftId(draftId: string): Promise<RecapDraft | null> {
  await ensureMarketingRecapTables()
  const db = getPool()
  const res = await db.query(
    `SELECT id, draft_id, week_start_date::text, week_end_date::text,
            status, subject, html_content, context_json,
            recipient_count, successful_sends, failed_sends,
            sent_at::text, error_summary, is_test,
            created_at::text, updated_at::text, created_by, updated_by
       FROM marketing_recap_drafts
       WHERE draft_id = $1
       LIMIT 1`,
    [draftId],
  )
  return res.rows[0] || null
}

export interface RecapDraftCreateInput {
  draft_id:        string
  week_start_date: string
  week_end_date:   string
  subject:         string
  html_content:    string
  context_json:    unknown
  is_test?:        boolean
  created_by:      string
}

export async function createRecapDraft(input: RecapDraftCreateInput): Promise<RecapDraft> {
  await ensureMarketingRecapTables()
  const db = getPool()
  const res = await db.query(
    `INSERT INTO marketing_recap_drafts
       (draft_id, week_start_date, week_end_date, status, subject,
        html_content, context_json, is_test, created_by, updated_by)
     VALUES ($1, $2::date, $3::date, 'draft', $4,
             $5, $6, $7, $8, $8)
     RETURNING id, draft_id, week_start_date::text, week_end_date::text,
               status, subject, html_content, context_json,
               recipient_count, successful_sends, failed_sends,
               sent_at::text, error_summary, is_test,
               created_at::text, updated_at::text, created_by, updated_by`,
    [
      input.draft_id,
      input.week_start_date,
      input.week_end_date,
      input.subject,
      input.html_content,
      input.context_json !== undefined ? JSON.stringify(input.context_json) : null,
      input.is_test ?? false,
      input.created_by,
    ],
  )
  return res.rows[0]
}

export interface RecapDraftStatusUpdate {
  successful_sends?: number
  failed_sends?:     number
  recipient_count?:  number
  sent_at?:          string
  error_summary?:    string
  updated_by:        string
}

export async function updateRecapDraftStatus(
  draftId: string,
  status:  'sending' | 'sent' | 'failed',
  updates: RecapDraftStatusUpdate,
): Promise<RecapDraft | null> {
  await ensureMarketingRecapTables()
  const db = getPool()

  const sets: string[]   = ['status = $1']
  const values: unknown[] = [status]
  let   idx               = 2
  const push = (col: string, value: unknown, cast = '') => {
    sets.push(`${col} = $${idx}${cast}`)
    values.push(value)
    idx++
  }
  if (updates.successful_sends !== undefined) push('successful_sends', updates.successful_sends)
  if (updates.failed_sends     !== undefined) push('failed_sends',     updates.failed_sends)
  if (updates.recipient_count  !== undefined) push('recipient_count',  updates.recipient_count)
  if (updates.sent_at          !== undefined) push('sent_at',          updates.sent_at, '::timestamptz')
  if (updates.error_summary    !== undefined) push('error_summary',    updates.error_summary)

  sets.push('updated_at = NOW()')
  sets.push(`updated_by = $${idx}`)
  values.push(updates.updated_by)
  idx++
  values.push(draftId)

  const res = await db.query(
    `UPDATE marketing_recap_drafts
        SET ${sets.join(', ')}
      WHERE draft_id = $${idx}
      RETURNING id, draft_id, week_start_date::text, week_end_date::text,
                status, subject, html_content, context_json,
                recipient_count, successful_sends, failed_sends,
                sent_at::text, error_summary, is_test,
                created_at::text, updated_at::text, created_by, updated_by`,
    values,
  )
  return res.rows[0] || null
}

// ── Rep "Week Ahead" drafts (separate from the manager drafts) ────
//
// Backs the rep-facing weekly "What's Coming This Week" email. Storage
// is fully SEPARATE from marketing_recap_drafts so the manager flow is
// never touched. Forward-only: week_start/week_end anchor the NEXT week.

export type RepRecapDraftStatus = 'draft' | 'sending' | 'sent' | 'failed' | 'cancelled'

export interface RepRecapDraft {
  id:               number
  draft_id:         string
  week_start_date:  string
  week_end_date:    string
  status:           RepRecapDraftStatus
  subject:          string
  html_content:     string
  context_json:     unknown
  recipient_count:  number
  successful_sends: number
  failed_sends:     number
  sent_at:          string | null
  error_summary:    string | null
  created_at:       string
  updated_at:       string
  created_by:       string | null
  updated_by:       string | null
}

const REP_RECAP_DRAFT_COLS = `
  id, draft_id, week_start_date::text, week_end_date::text,
  status, subject, html_content, context_json,
  recipient_count, successful_sends, failed_sends,
  sent_at::text, error_summary,
  created_at::text, updated_at::text, created_by, updated_by`

/**
 * Renders the forward-only rep template against the already-computed
 * forward-looking context and persists a new 'draft' row. Mirrors
 * createRecapDraft's structure but renders internally (the rep subject
 * + html are derived from the context, so the cron step is one call).
 * The week anchor is the NEXT week (next_week_start/next_week_end).
 */
export async function createRepRecapDraft(
  context: MarketingRecapContext,
  opts:    { created_by?: string } = {},
): Promise<RepRecapDraft> {
  await ensureMarketingRecapTables()
  const db          = getPool()
  const draftId     = randomUUID()
  const subject     = buildRepWeekAheadSubject(context)
  const htmlContent = renderRepWeekAhead(REP_WEEK_AHEAD_TEMPLATE, context)
  const createdBy   = opts.created_by ?? 'cron@pct.com'
  const res = await db.query(
    `INSERT INTO marketing_rep_recap_drafts
       (draft_id, week_start_date, week_end_date, status, subject,
        html_content, context_json, created_by, updated_by)
     VALUES ($1, $2::date, $3::date, 'draft', $4,
             $5, $6, $7, $7)
     RETURNING ${REP_RECAP_DRAFT_COLS}`,
    [
      draftId,
      context.next_week_start,
      context.next_week_end,
      subject,
      htmlContent,
      JSON.stringify(context),
      createdBy,
    ],
  )
  return res.rows[0]
}

export interface RepRecapDraftQueryOpts {
  status?: RepRecapDraftStatus
  limit?:  number
}

/** Recent rep "week ahead" drafts, newest first. Parallels getRecapDrafts. */
export async function getRepRecapDrafts(opts: RepRecapDraftQueryOpts = {}): Promise<RepRecapDraft[]> {
  await ensureMarketingRecapTables()
  const db = getPool()
  const limit  = Math.max(1, Math.min(opts.limit ?? 20, 200))
  const where: string[]   = []
  const values: unknown[] = []
  if (opts.status) {
    where.push(`status = $${values.length + 1}`)
    values.push(opts.status)
  }
  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : ''
  values.push(limit)
  const res = await db.query(
    `SELECT ${REP_RECAP_DRAFT_COLS}
       FROM marketing_rep_recap_drafts
       ${whereSql}
       ORDER BY week_start_date DESC, id DESC
       LIMIT $${values.length}`,
    values,
  )
  return res.rows
}

export async function getRepRecapDraftByDraftId(draftId: string): Promise<RepRecapDraft | null> {
  await ensureMarketingRecapTables()
  const db = getPool()
  const res = await db.query(
    `SELECT ${REP_RECAP_DRAFT_COLS}
       FROM marketing_rep_recap_drafts
      WHERE draft_id = $1
      LIMIT 1`,
    [draftId],
  )
  return res.rows[0] || null
}

export interface RepRecapDraftStatusUpdate {
  successful_sends?: number
  failed_sends?:     number
  recipient_count?:  number
  sent_at?:          string
  error_summary?:    string
  updated_by:        string
}

export async function updateRepRecapDraftStatus(
  draftId: string,
  status:  'sending' | 'sent' | 'failed' | 'cancelled',
  updates: RepRecapDraftStatusUpdate,
): Promise<RepRecapDraft | null> {
  await ensureMarketingRecapTables()
  const db = getPool()

  const sets: string[]    = ['status = $1']
  const values: unknown[] = [status]
  let   idx               = 2
  const push = (col: string, value: unknown, cast = '') => {
    sets.push(`${col} = $${idx}${cast}`)
    values.push(value)
    idx++
  }
  if (updates.successful_sends !== undefined) push('successful_sends', updates.successful_sends)
  if (updates.failed_sends     !== undefined) push('failed_sends',     updates.failed_sends)
  if (updates.recipient_count  !== undefined) push('recipient_count',  updates.recipient_count)
  if (updates.sent_at          !== undefined) push('sent_at',          updates.sent_at, '::timestamptz')
  if (updates.error_summary    !== undefined) push('error_summary',    updates.error_summary)

  sets.push('updated_at = NOW()')
  sets.push(`updated_by = $${idx}`)
  values.push(updates.updated_by)
  idx++
  values.push(draftId)

  const res = await db.query(
    `UPDATE marketing_rep_recap_drafts
        SET ${sets.join(', ')}
      WHERE draft_id = $${idx}
      RETURNING ${REP_RECAP_DRAFT_COLS}`,
    values,
  )
  return res.rows[0] || null
}

// ── Sends ────────────────────────────────────────────────────────

export interface RecapSendCreateInput {
  draft_id:         string
  recipient_email:  string
  recipient_name:   string
  recipient_role?:  string
  recipient_source: RecapRecipientSource
  is_cc?:           boolean
  is_test?:         boolean
}

export async function createRecapSend(input: RecapSendCreateInput): Promise<RecapSend> {
  await ensureMarketingRecapTables()
  const db = getPool()
  const res = await db.query(
    `INSERT INTO marketing_recap_sends
       (draft_id, recipient_email, recipient_name, recipient_role,
        recipient_source, is_cc, send_status, is_test)
     VALUES ($1, $2, $3, $4, $5, $6, 'pending', $7)
     RETURNING id, draft_id, recipient_email, recipient_name, recipient_role,
               recipient_source, is_cc, send_status, sendgrid_message_id,
               sent_at::text, error_message, is_test,
               created_at::text, updated_at::text`,
    [
      input.draft_id,
      input.recipient_email,
      input.recipient_name,
      input.recipient_role ?? null,
      input.recipient_source,
      input.is_cc   ?? false,
      input.is_test ?? false,
    ],
  )
  return res.rows[0]
}

export interface RecapSendStatusUpdate {
  sendgrid_message_id?: string
  sent_at?:             string
  error_message?:       string
}

export async function updateRecapSendStatus(
  id:      number,
  status:  'sent' | 'failed',
  updates: RecapSendStatusUpdate = {},
): Promise<RecapSend> {
  await ensureMarketingRecapTables()
  const db = getPool()

  const sets: string[]   = ['send_status = $1']
  const values: unknown[] = [status]
  let   idx               = 2
  if (updates.sendgrid_message_id !== undefined) {
    sets.push(`sendgrid_message_id = $${idx}`); values.push(updates.sendgrid_message_id); idx++
  }
  if (updates.sent_at !== undefined) {
    sets.push(`sent_at = $${idx}::timestamptz`); values.push(updates.sent_at); idx++
  }
  if (updates.error_message !== undefined) {
    sets.push(`error_message = $${idx}`); values.push(updates.error_message); idx++
  }
  sets.push('updated_at = NOW()')
  values.push(id)

  const res = await db.query(
    `UPDATE marketing_recap_sends
        SET ${sets.join(', ')}
      WHERE id = $${idx}
      RETURNING id, draft_id, recipient_email, recipient_name, recipient_role,
                recipient_source, is_cc, send_status, sendgrid_message_id,
                sent_at::text, error_message, is_test,
                created_at::text, updated_at::text`,
    values,
  )
  return res.rows[0]
}

export async function getRecapSendsByDraftId(draftId: string): Promise<RecapSend[]> {
  await ensureMarketingRecapTables()
  const db = getPool()
  const res = await db.query(
    `SELECT id, draft_id, recipient_email, recipient_name, recipient_role,
            recipient_source, is_cc, send_status, sendgrid_message_id,
            sent_at::text, error_message, is_test,
            created_at::text, updated_at::text
       FROM marketing_recap_sends
       WHERE draft_id = $1
       ORDER BY is_cc ASC, recipient_name ASC, id ASC`,
    [draftId],
  )
  return res.rows
}

// ── Sales managers (for recipient resolution) ────────────────────

export interface ActiveSalesManager {
  email:      string
  first_name: string
  last_name:  string
  sms_code:   string | null
}

export async function getActiveSalesManagers(): Promise<ActiveSalesManager[]> {
  // No ensureMarketingRecapTables() needed — this reads from vcard_employees,
  // which is unrelated. Kept here because the recap resolver is the only
  // caller and co-locating with the rest of the recap helpers improves
  // discoverability.
  const db = getPool()
  const res = await db.query(`
    SELECT email, first_name, last_name, sms_code
      FROM vcard_employees
     WHERE active = true AND sales_manager = true
     ORDER BY first_name ASC
  `)
  return res.rows
}

// ═══════════════════════════════════════════════════════════════
// New-rep onboarding (Phase 1 — data model + admin checklist)
// ═══════════════════════════════════════════════════════════════

export type OnboardingStatus     = 'not_started' | 'in_progress' | 'complete'
export type OnboardingItemStatus = 'pending' | 'in_progress' | 'complete'
export type OnboardingCategory   = 'administrative' | 'marketing' | 'customer-service'

/**
 * The fixed PCT New Rep Checklist items. The item_key values are
 * STABLE slugs referenced by later phases — do not change them.
 * sort_order drives the checklist's natural rendering order.
 */
export interface OnboardingSeedItem {
  item_key:   string
  category:   OnboardingCategory
  label:      string
  sort_order: number
}

export const ONBOARDING_SEED_ITEMS: readonly OnboardingSeedItem[] = [
  // Administrative
  { item_key: 'sales-agreement',          category: 'administrative',    label: 'Sales Agreement',                                                              sort_order: 1 },
  { item_key: 'license-live-scan',        category: 'administrative',    label: 'Marketing Sales Rep License & Live Scan',                                       sort_order: 2 },
  { item_key: 'hr-packet',                category: 'administrative',    label: 'HR Packet (Background Check, Direct Deposit, Company Policies, etc.)',          sort_order: 3 },
  // Marketing
  { item_key: 'headshot-bio-client-list', category: 'marketing',         label: 'Headshot, Bio, and Client List',                                                sort_order: 4 },
  { item_key: 'business-cards',           category: 'marketing',         label: 'Business Cards & Contact Cards & Name Tag',                                      sort_order: 5 },
  { item_key: 'email-banner',             category: 'marketing',         label: 'Email Banner & Announcement',                                                   sort_order: 6 },
  { item_key: 'ratesheets',               category: 'marketing',         label: 'Ratesheets & Ratebooks',                                                        sort_order: 7 },
  { item_key: 'agent-one',                category: 'marketing',         label: 'Pacific Coast Agent One: App & Dashboard',                                      sort_order: 8 },
  { item_key: 'instant-profile',          category: 'marketing',         label: 'Pacific Coast Instant Profile: Setup',                                          sort_order: 9 },
  { item_key: 'title-toolbox',            category: 'marketing',         label: 'PCT Title Toolbox',                                                             sort_order: 10 },
  { item_key: 'title-sphere',             category: 'marketing',         label: 'Title Sphere',                                                                  sort_order: 11 },
  { item_key: 'rea-reports',              category: 'marketing',         label: 'REA Reports: Setup',                                                            sort_order: 12 },
  { item_key: 'mailchimp',                category: 'marketing',         label: 'Mailchimp Email Marketing: Setup',                                              sort_order: 13 },
  // Customer Service
  { item_key: 'farms-report-ordering',    category: 'customer-service',  label: 'Farms & Report Ordering Protocol',                                              sort_order: 14 },
  { item_key: 'open-order',               category: 'customer-service',  label: 'Open Order Form & Protocol',                                                    sort_order: 15 },
  { item_key: 'nationwide-order',         category: 'customer-service',  label: 'Nationwide Order Protocol',                                                     sort_order: 16 },
] as const

// The seed array is the authoritative set of checklist rows; progress
// is reported as X / N where N = ONBOARDING_SEED_ITEMS.length, so the
// count is never hardcoded and adding/removing an item stays correct.
export const ONBOARDING_ITEM_COUNT = ONBOARDING_SEED_ITEMS.length

// ── Schema (house migration style; mirrors ensureMarketingRecapTables) ──

let _onboardingTablesReady = false
export async function ensureOnboardingTables(): Promise<void> {
  if (_onboardingTablesReady) return
  // Guard set BEFORE the work (matches the recap pattern): this is
  // convenience schema-maintenance, not a read prerequisite, and we
  // must not re-run the DDL on every request in the process.
  _onboardingTablesReady = true
  const db = getPool()

  // 42710 (duplicate_object) is the benign "constraint already exists"
  // race on concurrent cold starts — treat as success, re-throw else.
  const ensureConstraint = async (dropSql: string, addSql: string, name: string) => {
    try {
      await db.query(dropSql)
      await db.query(addSql)
    } catch (err) {
      const code = (err as { code?: string })?.code
      if (code === '42710') {
        console.warn(`[ensureOnboardingTables] constraint already exists (42710), ok: ${name}`)
      } else {
        throw err
      }
    }
  }

  // ── 1. rep_onboarding (one per rep) ─────────────────────────────
  await db.query(`
    CREATE TABLE IF NOT EXISTS rep_onboarding (
      id           SERIAL PRIMARY KEY,
      rep_id       INTEGER NOT NULL REFERENCES vcard_employees(id) ON DELETE CASCADE,
      rep_slug     TEXT,
      status       TEXT NOT NULL DEFAULT 'not_started',
      started_at   TIMESTAMPTZ,
      completed_at TIMESTAMPTZ,
      created_by   TEXT,
      created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `)
  // Phase 2a token mechanism (additive, idempotent). The raw token is
  // NEVER stored — only its sha256 hash. token_expires_at is the
  // authoritative (revocable) expiry. info_verified_at is written in 2c.
  await db.query(`ALTER TABLE rep_onboarding ADD COLUMN IF NOT EXISTS access_token_hash TEXT`)
  await db.query(`ALTER TABLE rep_onboarding ADD COLUMN IF NOT EXISTS token_expires_at TIMESTAMPTZ`)
  await db.query(`ALTER TABLE rep_onboarding ADD COLUMN IF NOT EXISTS info_verified_at TIMESTAMPTZ`)
  // Phase 2e welcome email — when the admin last sent the onboarding link.
  await db.query(`ALTER TABLE rep_onboarding ADD COLUMN IF NOT EXISTS welcome_sent_at TIMESTAMPTZ`)
  await ensureConstraint(
    `ALTER TABLE rep_onboarding DROP CONSTRAINT IF EXISTS rep_onboarding_status_check`,
    `ALTER TABLE rep_onboarding ADD CONSTRAINT rep_onboarding_status_check
       CHECK (status IN ('not_started','in_progress','complete'))`,
    'rep_onboarding_status_check',
  )
  // At most one onboarding record per rep — makes "Start" idempotent.
  await ensureConstraint(
    `ALTER TABLE rep_onboarding DROP CONSTRAINT IF EXISTS rep_onboarding_rep_id_unique`,
    `ALTER TABLE rep_onboarding ADD CONSTRAINT rep_onboarding_rep_id_unique UNIQUE (rep_id)`,
    'rep_onboarding_rep_id_unique',
  )

  // ── 2. rep_onboarding_items (per-item status) ───────────────────
  await db.query(`
    CREATE TABLE IF NOT EXISTS rep_onboarding_items (
      id            SERIAL PRIMARY KEY,
      onboarding_id INTEGER NOT NULL REFERENCES rep_onboarding(id) ON DELETE CASCADE,
      item_key      TEXT NOT NULL,
      category      TEXT NOT NULL,
      label         TEXT NOT NULL,
      status        TEXT NOT NULL DEFAULT 'pending',
      completed_by  TEXT,
      completed_at  TIMESTAMPTZ,
      notes         TEXT,
      sort_order    INTEGER
    );
  `)
  await ensureConstraint(
    `ALTER TABLE rep_onboarding_items DROP CONSTRAINT IF EXISTS rep_onboarding_items_category_check`,
    `ALTER TABLE rep_onboarding_items ADD CONSTRAINT rep_onboarding_items_category_check
       CHECK (category IN ('administrative','marketing','customer-service'))`,
    'rep_onboarding_items_category_check',
  )
  await ensureConstraint(
    `ALTER TABLE rep_onboarding_items DROP CONSTRAINT IF EXISTS rep_onboarding_items_status_check`,
    `ALTER TABLE rep_onboarding_items ADD CONSTRAINT rep_onboarding_items_status_check
       CHECK (status IN ('pending','in_progress','complete'))`,
    'rep_onboarding_items_status_check',
  )
  await ensureConstraint(
    `ALTER TABLE rep_onboarding_items DROP CONSTRAINT IF EXISTS rep_onboarding_items_unique`,
    `ALTER TABLE rep_onboarding_items ADD CONSTRAINT rep_onboarding_items_unique
       UNIQUE (onboarding_id, item_key)`,
    'rep_onboarding_items_unique',
  )
  await db.query(`
    CREATE INDEX IF NOT EXISTS idx_rep_onboarding_items_onboarding
      ON rep_onboarding_items (onboarding_id);
  `)

  // ── 3. rep_onboarding_assets (Phase 2 placeholder — unused now) ──
  await db.query(`
    CREATE TABLE IF NOT EXISTS rep_onboarding_assets (
      id            SERIAL PRIMARY KEY,
      onboarding_id INTEGER NOT NULL REFERENCES rep_onboarding(id) ON DELETE CASCADE,
      kind          TEXT,
      r2_key        TEXT,
      file_name     TEXT,
      content_type  TEXT,
      text_value    TEXT,
      uploaded_at   TIMESTAMPTZ
    );
  `)
  await ensureConstraint(
    `ALTER TABLE rep_onboarding_assets DROP CONSTRAINT IF EXISTS rep_onboarding_assets_kind_check`,
    `ALTER TABLE rep_onboarding_assets ADD CONSTRAINT rep_onboarding_assets_kind_check
       CHECK (kind IN ('headshot','bio','client_list'))`,
    'rep_onboarding_assets_kind_check',
  )
  // (Guard already set at the top.)
}

// ── Types ────────────────────────────────────────────────────────

export interface OnboardingRecord {
  id:           number
  rep_id:       number
  rep_slug:     string | null
  status:       OnboardingStatus
  started_at:   string | null
  completed_at: string | null
  info_verified_at: string | null
  welcome_sent_at:  string | null
  created_by:   string | null
  created_at:   string
  updated_at:   string
}

export interface OnboardingItem {
  id:            number
  onboarding_id: number
  item_key:      string
  category:      OnboardingCategory
  label:         string
  status:        OnboardingItemStatus
  completed_by:  string | null
  completed_at:  string | null
  notes:         string | null
  sort_order:    number | null
}

export interface OnboardingWithItems {
  onboarding: OnboardingRecord
  items:      OnboardingItem[]
}

export interface OnboardingListRow {
  id:             number
  rep_id:         number
  rep_slug:       string | null
  rep_name:       string | null
  status:         OnboardingStatus
  started_at:     string | null
  completed_at:   string | null
  total_items:    number
  complete_items: number
}

const ONBOARDING_COLS = `
  id, rep_id, rep_slug, status,
  started_at::text, completed_at::text, info_verified_at::text,
  welcome_sent_at::text, created_by,
  created_at::text, updated_at::text`

const ONBOARDING_ITEM_COLS = `
  id, onboarding_id, item_key, category, label, status,
  completed_by, completed_at::text, notes, sort_order`

// ── Helpers ──────────────────────────────────────────────────────

async function fetchOnboardingItems(onboardingId: number): Promise<OnboardingItem[]> {
  const db = getPool()
  const res = await db.query(
    `SELECT ${ONBOARDING_ITEM_COLS}
       FROM rep_onboarding_items
      WHERE onboarding_id = $1
      ORDER BY sort_order ASC, id ASC`,
    [onboardingId],
  )
  return res.rows
}

/**
 * Idempotently start onboarding for a rep. If a record already exists
 * (UNIQUE(rep_id)) it's returned untouched; otherwise a new
 * 'in_progress' record is created and the fixed checklist items are
 * seeded ('pending'). Returns the record + its items.
 */
export async function startOnboarding(
  repId:      number,
  repSlug:    string | null,
  adminEmail: string,
): Promise<OnboardingWithItems> {
  await ensureOnboardingTables()
  const db = getPool()

  const existing = await db.query(
    `SELECT ${ONBOARDING_COLS} FROM rep_onboarding WHERE rep_id = $1 LIMIT 1`,
    [repId],
  )
  if (existing.rows[0]) {
    const rec = existing.rows[0] as OnboardingRecord
    return { onboarding: rec, items: await fetchOnboardingItems(rec.id) }
  }

  const nowIso = new Date().toISOString()
  const created = await db.query(
    `INSERT INTO rep_onboarding (rep_id, rep_slug, status, started_at, created_by)
     VALUES ($1, $2, 'in_progress', $3::timestamptz, $4)
     ON CONFLICT (rep_id) DO NOTHING
     RETURNING ${ONBOARDING_COLS}`,
    [repId, repSlug, nowIso, adminEmail],
  )

  // If the INSERT lost a race (ON CONFLICT DO NOTHING → 0 rows), the
  // other request created it — fetch and return that instead.
  let record: OnboardingRecord
  if (created.rows[0]) {
    record = created.rows[0]
    // Seed the fixed checklist items for the freshly-created record.
    const values: string[]   = []
    const params: unknown[]  = [record.id]
    let   p                  = 2
    for (const item of ONBOARDING_SEED_ITEMS) {
      values.push(`($1, $${p}, $${p + 1}, $${p + 2}, 'pending', $${p + 3})`)
      params.push(item.item_key, item.category, item.label, item.sort_order)
      p += 4
    }
    await db.query(
      `INSERT INTO rep_onboarding_items
         (onboarding_id, item_key, category, label, status, sort_order)
       VALUES ${values.join(', ')}
       ON CONFLICT (onboarding_id, item_key) DO NOTHING`,
      params,
    )
  } else {
    const again = await db.query(
      `SELECT ${ONBOARDING_COLS} FROM rep_onboarding WHERE rep_id = $1 LIMIT 1`,
      [repId],
    )
    record = again.rows[0]
  }

  return { onboarding: record, items: await fetchOnboardingItems(record.id) }
}

/** Fetch one rep's onboarding (by rep_id) + items, or null if none. */
export async function getOnboarding(repId: number): Promise<OnboardingWithItems | null> {
  await ensureOnboardingTables()
  const db = getPool()
  const res = await db.query(
    `SELECT ${ONBOARDING_COLS} FROM rep_onboarding WHERE rep_id = $1 LIMIT 1`,
    [repId],
  )
  const record = res.rows[0] as OnboardingRecord | undefined
  if (!record) return null
  return { onboarding: record, items: await fetchOnboardingItems(record.id) }
}

/** Admin overview: every onboarding record + rep name + progress. */
export async function getOnboardingList(): Promise<OnboardingListRow[]> {
  await ensureOnboardingTables()
  const db = getPool()
  const res = await db.query(`
    SELECT
      o.id,
      o.rep_id,
      o.rep_slug,
      (e.first_name || ' ' || e.last_name)                               AS rep_name,
      o.status,
      o.started_at::text                                                 AS started_at,
      o.completed_at::text                                               AS completed_at,
      COUNT(i.id)::int                                                   AS total_items,
      COUNT(i.id) FILTER (WHERE i.status = 'complete')::int              AS complete_items
    FROM rep_onboarding o
    LEFT JOIN vcard_employees e      ON e.id = o.rep_id
    LEFT JOIN rep_onboarding_items i ON i.onboarding_id = o.id
    GROUP BY o.id, e.first_name, e.last_name
    ORDER BY o.created_at DESC, o.id DESC
  `)
  return res.rows
}

/**
 * Update one checklist item's status, then roll the parent record's
 * status up: 'complete' when ALL items are complete, else 'in_progress'.
 * completed_by/completed_at are stamped on complete and cleared
 * otherwise. Returns the refreshed record + items, or null if the item
 * doesn't exist.
 */
export async function setOnboardingItemStatus(
  itemId:     number,
  status:     OnboardingItemStatus,
  adminEmail: string,
): Promise<OnboardingWithItems | null> {
  await ensureOnboardingTables()
  const db = getPool()

  const isComplete = status === 'complete'
  const upd = await db.query(
    `UPDATE rep_onboarding_items
        SET status       = $1,
            completed_by  = ${isComplete ? '$2' : 'NULL'},
            completed_at  = ${isComplete ? 'NOW()' : 'NULL'}
      WHERE id = $3
      RETURNING onboarding_id`,
    isComplete ? [status, adminEmail, itemId] : [status, itemId],
  )
  const onboardingId = (upd.rows[0] as { onboarding_id?: number } | undefined)?.onboarding_id
  if (!onboardingId) return null

  return rollUpAndReturnOnboarding(onboardingId)
}

/**
 * Recompute rep_onboarding.status from its item set ('complete' when
 * ALL items are complete, else 'in_progress') and return the refreshed
 * record + items. Shared by the admin (itemId) and rep-actor (item_key)
 * item-status setters so the roll-up logic lives in one place.
 */
async function rollUpAndReturnOnboarding(onboardingId: number): Promise<OnboardingWithItems> {
  const db = getPool()
  const agg = await db.query(
    `SELECT COUNT(*)::int AS total,
            COUNT(*) FILTER (WHERE status = 'complete')::int AS complete
       FROM rep_onboarding_items
      WHERE onboarding_id = $1`,
    [onboardingId],
  )
  const total    = Number(agg.rows[0]?.total ?? 0)
  const complete = Number(agg.rows[0]?.complete ?? 0)
  const parentStatus: OnboardingStatus =
    total > 0 && complete === total ? 'complete' : 'in_progress'

  await db.query(
    `UPDATE rep_onboarding
        SET status       = $1,
            completed_at  = ${parentStatus === 'complete' ? 'NOW()' : 'NULL'},
            updated_at    = NOW()
      WHERE id = $2`,
    [parentStatus, onboardingId],
  )

  const recRes = await db.query(
    `SELECT ${ONBOARDING_COLS} FROM rep_onboarding WHERE id = $1 LIMIT 1`,
    [onboardingId],
  )
  const record = recRes.rows[0] as OnboardingRecord
  return { onboarding: record, items: await fetchOnboardingItems(onboardingId) }
}

/**
 * Rep-actor variant of setOnboardingItemStatus, keyed by
 * (onboarding_id, item_key) instead of a raw item id (the rep never
 * sees item ids). Used by the 2d upload flow. completedBy defaults to
 * 'rep-self-serve'. Reuses the shared parent-status roll-up. Returns
 * null if the item row doesn't exist for that onboarding.
 */
export async function setOnboardingItemStatusByKey(
  onboardingId: number,
  itemKey:      string,
  status:       OnboardingItemStatus,
  completedBy:  string = 'rep-self-serve',
): Promise<OnboardingWithItems | null> {
  await ensureOnboardingTables()
  const db = getPool()

  const isComplete = status === 'complete'
  const upd = await db.query(
    `UPDATE rep_onboarding_items
        SET status       = $1,
            completed_by  = ${isComplete ? '$2' : 'NULL'},
            completed_at  = ${isComplete ? 'NOW()' : 'NULL'}
      WHERE onboarding_id = ${isComplete ? '$3' : '$2'}
        AND item_key      = ${isComplete ? '$4' : '$3'}
      RETURNING id`,
    isComplete ? [status, completedBy, onboardingId, itemKey] : [status, onboardingId, itemKey],
  )
  if (!upd.rows[0]) return null

  return rollUpAndReturnOnboarding(onboardingId)
}

export type OnboardingAssetKind = 'headshot' | 'bio' | 'client_list'

/**
 * Upsert an onboarding asset by (onboarding_id, kind) — re-uploading a
 * kind REPLACES the prior row (one current headshot, one current client
 * list). Stores metadata ONLY; for the client list the bytes live in R2
 * and are never read back here. Done as delete-then-insert (the Phase 1
 * table has no unique(onboarding_id, kind) constraint).
 */
export async function upsertOnboardingAsset(input: {
  onboardingId: number
  kind:         OnboardingAssetKind
  r2_key?:      string | null
  file_name?:   string | null
  content_type?: string | null
  text_value?:  string | null
}): Promise<void> {
  await ensureOnboardingTables()
  const db = getPool()
  await db.query(
    `DELETE FROM rep_onboarding_assets WHERE onboarding_id = $1 AND kind = $2`,
    [input.onboardingId, input.kind],
  )
  await db.query(
    `INSERT INTO rep_onboarding_assets
       (onboarding_id, kind, r2_key, file_name, content_type, text_value, uploaded_at)
     VALUES ($1, $2, $3, $4, $5, $6, NOW())`,
    [
      input.onboardingId, input.kind,
      input.r2_key ?? null, input.file_name ?? null,
      input.content_type ?? null, input.text_value ?? null,
    ],
  )
}

/** The set of asset kinds currently present for an onboarding record. */
export async function getOnboardingAssetKinds(onboardingId: number): Promise<OnboardingAssetKind[]> {
  await ensureOnboardingTables()
  const db = getPool()
  const res = await db.query(
    `SELECT DISTINCT kind FROM rep_onboarding_assets WHERE onboarding_id = $1`,
    [onboardingId],
  )
  return res.rows.map((r) => r.kind as OnboardingAssetKind)
}

// ── Phase 2a: rep-onboarding token mechanism ─────────────────────

/**
 * Issue a fresh signed onboarding link token for a record. Computes
 * its sha256 hash + a 14-day expiry and writes BOTH onto the row,
 * overwriting any prior token (so a resend invalidates the old link).
 * Returns the RAW token for the caller to email — only the hash is
 * persisted. (Built for 2e; nothing calls it yet in 2a.)
 */
export async function issueOnboardingToken(onboardingId: number): Promise<string | null> {
  await ensureOnboardingTables()
  const db = getPool()

  const token   = await signOnboardingToken(onboardingId)
  const hash    = hashToken(token)
  const expIso  = new Date(Date.now() + 14 * 24 * 60 * 60 * 1000).toISOString()

  const res = await db.query(
    `UPDATE rep_onboarding
        SET access_token_hash = $1,
            token_expires_at  = $2::timestamptz,
            updated_at        = NOW()
      WHERE id = $3
      RETURNING id`,
    [hash, expIso, onboardingId],
  )
  if (!res.rows[0]) return null
  return token
}

/**
 * THE token gate. Verifies, in order:
 *   1. JWT signature + expiry + purpose (verifyOnboardingToken)
 *   2. the onboarding row exists
 *   3. sha256(presentedToken) === stored access_token_hash
 *   4. stored token_expires_at is in the future (authoritative,
 *      revocable expiry — defense-in-depth beyond the JWT exp)
 * Returns the onboarding record on all-valid, else null. Never throws.
 */
export async function resolveOnboardingByToken(token: string): Promise<OnboardingRecord | null> {
  try {
    const verified = await verifyOnboardingToken(token)
    if (!verified) return null

    await ensureOnboardingTables()
    const db = getPool()
    const res = await db.query(
      `SELECT ${ONBOARDING_COLS},
              access_token_hash,
              token_expires_at::text AS token_expires_at
         FROM rep_onboarding
        WHERE id = $1
        LIMIT 1`,
      [verified.onboarding_id],
    )
    const row = res.rows[0] as
      (OnboardingRecord & { access_token_hash: string | null; token_expires_at: string | null })
      | undefined
    if (!row) return null

    if (!row.access_token_hash || row.access_token_hash !== hashToken(token)) return null
    if (!row.token_expires_at || new Date(row.token_expires_at).getTime() <= Date.now()) return null

    // Strip the auth-only fields before returning the record.
    const { access_token_hash: _h, token_expires_at: _e, ...record } = row
    void _h; void _e
    return record as OnboardingRecord
  } catch {
    return null
  }
}

/**
 * Stamp info_verified_at = now on the onboarding row (set when a rep
 * saves/verifies their profile in 2c). Returns the ISO timestamp set,
 * or null if the row is gone. Idempotent — re-verifying updates it.
 */
export async function markOnboardingInfoVerified(onboardingId: number): Promise<string | null> {
  await ensureOnboardingTables()
  const db = getPool()
  const nowIso = new Date().toISOString()
  const res = await db.query(
    `UPDATE rep_onboarding
        SET info_verified_at = $1::timestamptz,
            updated_at       = NOW()
      WHERE id = $2
      RETURNING id`,
    [nowIso, onboardingId],
  )
  return res.rows[0] ? nowIso : null
}

/** Stamp welcome_sent_at when the admin sends the onboarding welcome email. */
export async function markOnboardingWelcomeSent(onboardingId: number): Promise<string | null> {
  await ensureOnboardingTables()
  const db = getPool()
  const nowIso = new Date().toISOString()
  const res = await db.query(
    `UPDATE rep_onboarding
        SET welcome_sent_at = $1::timestamptz,
            updated_at      = NOW()
      WHERE id = $2
      RETURNING id`,
    [nowIso, onboardingId],
  )
  return res.rows[0] ? nowIso : null
}

/** Revoke any active link by nulling the stored hash + expiry. */
export async function revokeOnboardingToken(onboardingId: number): Promise<void> {
  await ensureOnboardingTables()
  const db = getPool()
  await db.query(
    `UPDATE rep_onboarding
        SET access_token_hash = NULL,
            token_expires_at  = NULL,
            updated_at        = NOW()
      WHERE id = $1`,
    [onboardingId],
  )
}
