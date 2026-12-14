import { allRows, getPracticeNavigation } from '../../../lib/practice-navigation'
import Link from 'next/link'
import OrgRoster from '../../OrgRoster'
import Worksheet from '../../Worksheet'
import { createSupabaseServer, getCurrentUser, getCurrentProfile } from '../../../lib/supabase-server'
import { roleLabel } from '../../../lib/roles'
import AppShell from '../../AppShell'
import SectionTabs from '../../SectionTabs'
import EmailWorksheet, { type EmailHistoryItem, type EmailWorksheetInitial } from './EmailWorksheet' // ← ADDED
import { getEmailReports } from '../../email-worksheet-actions' // ← ADDED: Email Sheet Report navigation
import { leadReturn } from '../../../lib/lead-return'
import { isMipsLead } from '../../../lib/mips-lead' // ← ADDED: MIPS layout for every MIPS lead
import { npiLabel } from '../../../lib/npi-label'
import { normalizeZone, zoneForState, utcToZonedWallTime } from '../../../lib/us-time' // ← ADDED
import RingCentralDialButton from '../../RingCentralDialButton'
import { practiceLocations } from '../../../lib/practice-locations' // ← ADDED // ← ADDED: show NPI instead of PR-
import { getLeadNavigation, leadProfileKey, resolveLeadNavigation } from '../../../lib/lead-snapshots'
import { getNotWorkedLeadNavigation } from '../../../lib/lead-navigation'
import LeadPager from './LeadPager' // ← ADDED: pager that keeps the Leads Engine filter
import { choosePracticeCopy, companyWorksheetCopyIds } from '../../../lib/lead-access' // ← ADDED: same copy rule as saves
import PracticeCalls from './PracticeCalls' // ← ADDED: RingCentral calls (AI notes + transcript)

const ZONE_BY_STATE: Record<string, string> = {
  CT: 'EST', DE: 'EST', FL: 'EST', GA: 'EST', ME: 'EST', MD: 'EST', MA: 'EST', NH: 'EST',
  NJ: 'EST', NY: 'EST', NC: 'EST', OH: 'EST', PA: 'EST', RI: 'EST', SC: 'EST', VT: 'EST',
  VA: 'EST', WV: 'EST', DC: 'EST', MI: 'EST', IN: 'EST', KY: 'EST',
  AL: 'CST', AR: 'CST', IL: 'CST', IA: 'CST', KS: 'CST', LA: 'CST', MN: 'CST', MS: 'CST',
  MO: 'CST', NE: 'CST', ND: 'CST', OK: 'CST', SD: 'CST', TN: 'CST', TX: 'CST', WI: 'CST',
  AZ: 'MST', CO: 'MST', ID: 'MST', MT: 'MST', NM: 'MST', UT: 'MST', WY: 'MST',
  CA: 'PST', NV: 'PST', OR: 'PST', WA: 'PST',
  AK: 'Other', HI: 'Other',
}

function hasRealMips(reportingOption?: string | null): boolean {
  const v = (reportingOption ?? '').toString().trim().toLowerCase()
  if (!v) return false
  if (v.includes('individual')) return true
  if (v.includes('group')) return true
  if (v.includes('apm')) return true
  return false
}
function mipsBucket(reportingOption?: string | null): 'individual' | 'group' | 'non' {
  const v = (reportingOption ?? '').toString().trim().toLowerCase()
  if (v.includes('individual')) return 'individual'
  if (v.includes('group') || v.includes('apm')) return 'group'
  return 'non'
}

function mips2026(reportingOption?: string | null): string {
  if (!reportingOption) return ''
  const text = reportingOption.toString()
  if (!text.includes('2026')) return ''
  const match = text.match(/2026\s*[-:]?\s*([^|;\n]+)/i)
  if (match && match[1]) return match[1].trim()
  return 'Yes'
}

export default async function PracticeDetail({
  params,
  searchParams,
}: {
  params: Promise<{ code: string }>
  searchParams: Promise<{ from?: string; company?: string; view?: string; snapshot?: string; nav?: string; pool?: string; pos?: string; cat?: string }>
}) {
  const { code } = await params
  const { from, company, view, snapshot, nav, pool, pos, cat } = await searchParams
  // Where "Back" goes and the query kept on Previous / Next and related
  // links — one shared rule for every page that opens a lead (lib/lead-return).
  const back = leadReturn({ from, company, view, snapshot, nav, pool, pos, cat })
  // ← ADDED: opened from the Lead Pool's MIPS category. Only then the header
  // shows the Authorized Official as the title (organization name and the
  // practice profile IDs underneath) and the Practice Profile rows are hidden.
  const openedFromMipsTab = from === 'leads' && cat === 'mips' // ← CHANGED: the MIPS view itself is decided below from the lead's own MIPS data
  const navQuery = back.query
  // Opened from Active Email → Previous / Next move through its leads only.
  const fromEmailReport = from === 'email-reports'

  const supabase = await createSupabaseServer()

  let currentUser: { full_name: string; role: string; company: string } | null = null
  let isSuperAdmin = false
  let myTenantId: string | null = null
  let myUserId: string | null = null
  let myAuthUserId: string | null = null
  let myProfileKey: string | null = null
  let roleKey = ''
  let showTransfers = false
  let canManageUsers = false
  try {
    const { data: { user: authUser } } = await getCurrentUser()
    if (authUser) {
      myAuthUserId = authUser.id
      const { data: me } = await getCurrentProfile(authUser.id)
      if (me) {
        myProfileKey = leadProfileKey(me)
        currentUser = {
          full_name: (me as any).full_name,
          role: roleLabel((me as any).roles?.key),
          company: (me as any).tenants?.name ?? '',
        }
        roleKey = (me as any).roles?.key ?? ''
        isSuperAdmin = roleKey === 'super_admin'
        myTenantId = (me as any).tenant_id ?? null
        myUserId = (me as any).id ?? null
        showTransfers = true
        canManageUsers = isSuperAdmin || ['company_admin', 'manager', 'team_lead'].includes(roleKey)
      }
    }
  } catch {
  }

  let query = supabase
    .from('master_practices')
    .select(`
      id, practice_code, name, state, city, postal, specialty, phone,
      owner_tenant_id, deleted_at,
      practice_providers (
        providers (
          *,
          provider_signals ( ccm, pcm, awv, tcm, bhi, rpm, rcm_fit, cms_category ),
          provider_mips ( performance_year, status, reporting_option )
        )
      )
    `)
    .eq('practice_code', code)

  if (isSuperAdmin) {
    query = query.is('deleted_at', null)
  }

  // Permission inputs depend on the verified profile, not on the practice query.
  const personalScope = !!myUserId && (roleKey === 'agent' || roleKey === 'closer')
  const [{ data: candidates, error }, { data: myAssignments }, { data: myTransfers }] = await Promise.all([
    query,
    personalScope ? allRows<{ practice_id: string }>(() => supabase.from('lead_assignments').select('practice_id')
      .eq('assigned_to', myUserId!).eq('status', 'active').order('practice_id')).then(data => ({ data })) : Promise.resolve({ data: [] }),
    personalScope && roleKey === 'closer' ? allRows<{ practice_id: string }>(() => supabase.from('lead_transfers').select('practice_id')
      .eq('to_user_id', myUserId!).order('practice_id').order('id')).then(data => ({ data })) : Promise.resolve({ data: [] }),
  ])
  const rows = (candidates ?? []) as any[]

  // ← CHANGED: an NPI can exist more than once (e.g. a Platform copy and a
  // company copy). The page now picks the copy with the SAME rule as every
  // save (lib/lead-access.ts → choosePracticeCopy), so the worksheet an agent
  // saves is the one shown here when they come back. One extra small read,
  // only for NPIs that have more than one copy.
  let practice: any = null
  if (rows.length > 0) {
    const tenantForCopy = isSuperAdmin ? null : myTenantId ?? null
    const worksheetIds = rows.length > 1 ? await companyWorksheetCopyIds(supabase, rows.map((r) => r.id), tenantForCopy) : []
    const mineIds = personalScope ? [...(myAssignments ?? []), ...(myTransfers ?? [])].map((row) => row.practice_id) : []
    practice = choosePracticeCopy(rows, { tenantId: tenantForCopy, worksheetIds, mineIds }) ?? rows[0]
  }

  let authorized = false
  if (practice) {
    if (isSuperAdmin) {
      authorized = true
    } else if (roleKey === 'agent' || roleKey === 'closer') {
      const idSet = new Set<string>()
      if (myUserId) {
        for (const a of (myAssignments ?? []) as any[]) if (a.practice_id) idSet.add(a.practice_id)
        for (const t of (myTransfers ?? []) as any[]) if (t.practice_id) idSet.add(t.practice_id)
      }
      authorized = rows.some((r) => idSet.has(r.id))

      // Roster access: if this practice is a roster member, the agent/closer may
      // open it when they're assigned/transferred the ANCHOR that shares its
      // org_pac_id (same organization). So they can work an anchor's roster too.
      if (!authorized && idSet.size > 0) {
        const viewedOrgPac = rows
          .map((r: any) => r.practice_providers?.[0]?.providers?.org_pac_id)
          .find((o: any) => o)
        if (viewedOrgPac) {
          // Which anchor practices share this org_pac_id?
          const { data: sameOrg } = await supabase
            .from('providers')
            .select('id, practice_providers(practice_id)')
            .eq('org_pac_id', viewedOrgPac)
          const orgPracticeIds = new Set<string>()
          for (const pr of (sameOrg ?? []) as any[]) {
            for (const link of (pr.practice_providers ?? [])) {
              if (link.practice_id) orgPracticeIds.add(link.practice_id)
            }
          }
          // Authorized if any of MY assigned practices is in this org.
          for (const assignedId of idSet) {
            if (orgPracticeIds.has(assignedId)) { authorized = true; break }
          }
        }
      }
    } else if (myTenantId) {
      const ownsIt = rows.some((r) => r.owner_tenant_id === myTenantId)
      // ← CHANGED: ask only about the practice codes we need, instead of
      // reading every allocation of the company (~24 requests / ~5 s for a
      // Company Admin). Same rule: a code is "allocated to me" when any
      // practice with that code has an active allocation to my company.
      const allocatedCodesFor = async (codes: string[]) => {
        const found = new Set<string>()
        const unique = [...new Set(codes.filter(Boolean))]
        for (let i = 0; i < unique.length; i += 200) {
          const { data: allocs } = await supabase
            .from('lead_allocations')
            .select('id, master_practices!inner(practice_code)')
            .eq('tenant_id', myTenantId)
            .eq('status', 'active')
            .in('master_practices.practice_code', unique.slice(i, i + 200))
          for (const a of (allocs ?? []) as any[]) {
            if (a.master_practices?.practice_code) found.add(a.master_practices.practice_code)
          }
        }
        return found
      }
      const allocatedToMe = !ownsIt && (await allocatedCodesFor([code])).has(code)
      authorized = ownsIt || allocatedToMe

      // Roster access for company roles: if this is a roster member, allow it
      // when the company owns OR is allocated an ANCHOR in the same organization
      // (same org_pac_id). So managers/TL/admin can review roster leads their
      // agents/closers are working.
      if (!authorized) {
        const viewedOrgPac = rows
          .map((r: any) => r.practice_providers?.[0]?.providers?.org_pac_id)
          .find((o: any) => o)
        if (viewedOrgPac) {
          // All practice_codes in this org.
          const { data: sameOrg } = await supabase
            .from('providers')
            .select('practice_providers(master_practices(practice_code, owner_tenant_id))')
            .eq('org_pac_id', viewedOrgPac)
          const orgCodes: { code: string; owner: string | null }[] = []
          for (const pr of (sameOrg ?? []) as any[]) {
            for (const link of (pr.practice_providers ?? [])) {
              const mp = link.master_practices
              if (mp?.practice_code) orgCodes.push({ code: mp.practice_code, owner: mp.owner_tenant_id ?? null })
            }
          }
          // Owns any anchor in this org?
          if (orgCodes.some((c) => c.owner === myTenantId)) authorized = true
          // Or is allocated any anchor in this org?
          if (!authorized && orgCodes.length) {
            const allocatedCodes = await allocatedCodesFor(orgCodes.map((c) => c.code)) // ← CHANGED: only this org's codes
            if (orgCodes.some((c) => allocatedCodes.has(c.code))) authorized = true
          }
        }
      }
    }
  }

  if (!authorized) practice = null

  // A qualifying worksheet save reserves the lead for one company. Enforce
  // that on direct URLs as well as in the lead list.
  if (practice && !isSuperAdmin && myTenantId) {
    const { data: activeClaim } = await supabase.from('lead_company_claims')
      .select('tenant_id').eq('practice_id', practice.id).eq('status', 'active')
      .limit(1).maybeSingle()
    if (activeClaim && (activeClaim as any).tenant_id !== myTenantId) practice = null
  }

  if (error || !practice) {
    return (
      <AppShell title="Practice not found" currentUser={currentUser} active="/" showAdmin={isSuperAdmin} showTransfers={showTransfers} canManageUsers={canManageUsers}>
        <div className="card" style={{ maxWidth: 600 }}>
          <Link prefetch={false} href={back.href}>← {back.label}</Link>
          <h1 style={{ color: 'var(--danger)', marginTop: 20, fontSize: 20 }}>Practice not found</h1>
          <p className="subtle" style={{ marginTop: 12 }}>
            {error
              ? 'Something went wrong looking this practice up. Please try again, or contact support if it persists.'
              : `No practice with code "${code}" is visible to you. It may not be allocated or assigned to you, may have been permanently deleted, or the link is incorrect.`}
          </p>
        </div>
      </AppShell>
    )
  }

  const pr = practice as any
  const providerLinks = (pr.practice_providers ?? []) as any[]
  const providersList = providerLinks.map((pl) => pl.providers).filter(Boolean)
  const primaryProvider = providersList[0]
  const locations = practiceLocations(primaryProvider, practice) // ← ADDED: Locations box

  let worksheetQuery = supabase.from('lead_worksheets').select(`
    call_details, additional_phone, email, concerned_person, direct_line,
    callback_at, timezone, disposition, updated_at, updated_by, users!lead_worksheets_updated_by_fkey(full_name)
  `).eq('practice_id', practice.id).order('updated_at', { ascending: false }).limit(1)
  if (!isSuperAdmin && myTenantId) worksheetQuery = worksheetQuery.eq('tenant_id', myTenantId)
  let activityQuery = supabase.from('lead_activity')
    .select('disposition, note, created_at, users(full_name)')
    .eq('practice_id', practice.id)
  if (!isSuperAdmin && myTenantId) activityQuery = activityQuery.eq('tenant_id', myTenantId)
  let transferQuery = supabase.from('lead_transfers')
    .select('to_user_id, note, created_at, users!lead_transfers_to_user_id_fkey(full_name)')
    .eq('practice_id', practice.id)
  if (!isSuperAdmin && myTenantId) transferQuery = transferQuery.eq('tenant_id', myTenantId)

  // ← ADDED: Email lead? (Lead_Category = Email) + its email worksheet and
  // history for the viewer's company (Super Admin: latest from any company).
  // Each read fails soft, so the page still works before email-leads.sql runs.
  const emailInfoRead = (async () => {
    const { data: cat, error: catError } = await supabase.from('master_practices').select('lead_category').eq('id', practice.id).maybeSingle()
    if (catError || (cat?.lead_category ?? '').toString().toLowerCase() !== 'email') return null
    let sheetQuery = supabase.from('lead_email_worksheets')
      .select('email, response, note, updated_at, users(full_name)')
      .eq('practice_id', practice.id).order('updated_at', { ascending: false }).limit(1)
    let historyQuery = supabase.from('lead_email_activity')
      .select('email, response, note, created_at, users(full_name)')
      .eq('practice_id', practice.id).order('created_at', { ascending: false }).limit(50)
    if (!isSuperAdmin && myTenantId) {
      sheetQuery = sheetQuery.eq('tenant_id', myTenantId)
      historyQuery = historyQuery.eq('tenant_id', myTenantId)
    }
    const [{ data: sheet }, { data: hist }] = await Promise.all([sheetQuery.maybeSingle(), historyQuery])
    type SheetRow = { email: string | null; response: string | null; note: string | null; updated_at: string | null; users: { full_name: string | null } | null }
    type HistoryRow = { email: string | null; response: string; note: string | null; created_at: string; users: { full_name: string | null } | null }
    const sheetRow = sheet as unknown as SheetRow | null
    return {
      initial: sheetRow ? {
        email: sheetRow.email ?? null, response: sheetRow.response ?? null, note: sheetRow.note ?? null,
        updatedAt: sheetRow.updated_at ?? null, updatedBy: sheetRow.users?.full_name ?? null,
      } as EmailWorksheetInitial : null,
      history: ((hist ?? []) as unknown as HistoryRow[]).map((h) => ({
        at: h.created_at, by: h.users?.full_name ?? null, email: h.email ?? null, response: h.response, note: h.note ?? null,
      })) as EmailHistoryItem[],
    }
  })().catch(() => null)

  const orgPac = primaryProvider?.org_pac_id
  const [navigationCodes, { data: activity }, { count: rosterCount }, { data: transferRow }, { data: worksheetRow }, { data: orgProvs }] = await Promise.all([
    // ← CHANGED: from the Email Sheet Report, navigate the report's leads (same
    // order and visibility as the report); otherwise the Leads Engine list.
    fromEmailReport
      ? getEmailReports().then((res) => res.ok ? Array.from(new Set(res.rows.map((r) => r.practiceCode))) : null).catch(() => null)
      : from === 'leads'
        ? (async () => {
            const cached = snapshot && nav && myAuthUserId
              ? getLeadNavigation(snapshot, nav, myAuthUserId, myProfileKey)
              : null
            if (cached) return cached
            return pool === 'not-worked' && myAuthUserId
              ? getNotWorkedLeadNavigation(myAuthUserId)
              : getPracticeNavigation(supabase, {
                  role: roleKey, userId: myUserId, tenantId: myTenantId,
                  personalIds: personalScope ? [...(myAssignments ?? []), ...(myTransfers ?? [])].map(row => row.practice_id) : undefined,
                })
          })().catch(() => null)
        : getPracticeNavigation(supabase, { role: roleKey, userId: myUserId, tenantId: myTenantId,
          personalIds: personalScope ? [...(myAssignments ?? []), ...(myTransfers ?? [])].map(row => row.practice_id) : undefined })
          .catch(() => null),
    activityQuery.order('created_at', { ascending: false }).limit(20),
    primaryProvider?.org_pac_id
      ? supabase
          .from('providers')
          .select('id', { count: 'exact', head: true })
          .eq('org_pac_id', primaryProvider.org_pac_id)
      : Promise.resolve({ count: null }),
    transferQuery.order('created_at', { ascending: false })
      .limit(1).maybeSingle(),
    worksheetQuery.maybeSingle(),
    // Previously awaited on its own after this batch — one extra round trip.
    orgPac
      ? supabase.from('providers')
          .select('npi, provider_signals(ccm), provider_mips(reporting_option)')
          .eq('org_pac_id', orgPac)
      : Promise.resolve({ data: null as any[] | null }),
  ])
  const emailInfo = await emailInfoRead // ← ADDED (ran in parallel with the reads above)
  const codesList = navigationCodes ?? []
  const requestedPosition = /^\d{1,6}$/.test(pos ?? '') ? Number(pos) : 0
  const navigation = resolveLeadNavigation(codesList, code, requestedPosition)
  const { currentIndex, previousCode: prevCode, nextCode } = navigation
  const totalCount = codesList.length
  const navigationQueryForPosition = (position: number | null) => {
    if (from !== 'leads' || position === null) return navQuery
    const params = new URLSearchParams(navQuery.slice(1))
    params.set('pos', String(position))
    return `?${params.toString()}`
  }

  const orgName: string | null = providersList
    .map((prov: any) => (prov?.org_name ?? '').toString().trim())
    .find((n: string) => n.length > 0) || null
  const displayTitle = orgName || practice.name

  let totalProviders = providersList.length
  if (rosterCount && rosterCount > totalProviders) totalProviders = rosterCount

  const entityTypeRaw = (primaryProvider?.entity_type ?? '').toString().trim().toLowerCase()
  const isAnchor      = !!primaryProvider?.is_anchor

  let isNpiType2 = false
  let isNpiType1 = false
  if (entityTypeRaw) {
    isNpiType2 = entityTypeRaw.includes('2') || entityTypeRaw.includes('org')
    isNpiType1 = entityTypeRaw.includes('1') || entityTypeRaw.includes('ind')
  } else if (primaryProvider) {
    isNpiType2 = isAnchor
    isNpiType1 = !isAnchor
  }
  const npiType2Value = isNpiType2 ? (primaryProvider?.npi ?? 'N/A') : 'N/A'
  const npiType1Value = isNpiType1 ? (primaryProvider?.npi ?? 'N/A') : 'N/A'
  const isIndividualNpi = isNpiType1 && !isNpiType2 // ← ADDED: for the Authorized Official panel
  const authOfficialName: string | null = (primaryProvider?.auth_official_name || (isIndividualNpi ? primaryProvider?.name : null) || '').toString().trim() || null // ← ADDED
  const orgPacId: string = primaryProvider?.org_pac_id || 'N/A' // ← ADDED
  // ← ADDED: MIPS layout — the official's name is the title; with no official
  // on file the organization name stays the title (nothing is lost).
  // ← CHANGED: MIPS layout whenever this lead is a MIPS lead (same rule as the
  // Lead Pool's MIPS tab), however it was opened — MIPS tab, New / any other
  // filter, or search. Non-MIPS leads keep the normal layout.
  const mipsRowsForView: any[] = Array.isArray(primaryProvider?.provider_mips)
    ? primaryProvider.provider_mips
    : (primaryProvider?.provider_mips ? [primaryProvider.provider_mips] : [])
  const mipsView = openedFromMipsTab || isMipsLead(mipsRowsForView)
  const mipsTitle = mipsView && authOfficialName ? authOfficialName : displayTitle
  // ← ADDED: Credentialing badge follows the CSV's Record_Source column — the
  // same rule as the Lead Pool's Credentialing tab ("NPPES - Found" = yes,
  // "NPPES - Not Found" or empty = no).
  const recordSourceLower = (primaryProvider?.record_source ?? '').toString().trim().toLowerCase()
  const isCredentialingLead = recordSourceLower.includes('found') && !recordSourceLower.includes('not found')

  const primaryMipsRows: any[] = Array.isArray(primaryProvider?.provider_mips)
    ? primaryProvider.provider_mips
    : (primaryProvider?.provider_mips ? [primaryProvider.provider_mips] : [])
  const primaryReportingOption = primaryMipsRows[0]?.reporting_option
  const mips2026Value = mips2026(primaryReportingOption) || '—'

  // ← ADDED: money from the lead file ("135115", "$135,115.50", "1.10E+08")
  // shown as "$135,115". Anything that isn't a number is shown as it is.
  const formatMoney = (raw: unknown): string => {
    const text = (raw ?? '').toString().trim()
    if (!text) return '—'
    const n = Number(text.replace(/[$,\s]/g, ''))
    if (!Number.isFinite(n)) return text
    const digits = Math.abs(n).toLocaleString('en-US', { maximumFractionDigits: 2 })
    return n < 0 ? `-$${digits}` : `$${digits}`
  }
  // ← ADDED: percentage from the lead file ("-9", "1.69", "-9%") shown as "-9%".
  const formatPercent = (raw: unknown): string => {
    const text = (raw ?? '').toString().trim()
    if (!text) return '—'
    if (text.endsWith('%')) return text
    const n = Number(text.replace(/,/g, ''))
    return Number.isFinite(n) ? `${n.toLocaleString('en-US', { maximumFractionDigits: 2 })}%` : text
  }

  // Penalty: the CSV "Panelty" / "Penelty" value for this lead, shown with a $ sign.
  const penaltyValue = formatMoney(primaryProvider?.penalty) // ← CHANGED: "$1,234" in the file no longer shows "$NaN"
  // ← ADDED: "Allowed Charges" and "payment adjustment percentage" from the lead file.
  const allowedChargesValue = formatMoney(primaryProvider?.allowed_charges_2024)
  const paymentAdjustmentValue = formatPercent(primaryProvider?.payment_adj_pct || primaryProvider?.payment_adj_2026_pct)

  // ← ADDED: MIPS view only — the CMS figures from the lead file, shown
  // exactly as they are in the CSV (no rounding or reformatting). Each value
  // is read from the provider row by its column name.
  const providerField = (keys: string[]): string => {
    for (const key of keys) {
      const value = primaryProvider?.[key]
      if (value !== null && value !== undefined && String(value).trim() !== '') return String(value).trim()
    }
    return ''
  }
  // ← ADDED: Excel saves big numbers as "1.10E+08". Show them as plain digits
  // ("110000000"), like Excel does when you click into the cell. Every other
  // value is shown exactly as in the CSV.
  const plainNumber = (raw: string): string => {
    if (!/^[-+]?(\d+\.?\d*|\.\d+)e[-+]?\d+$/i.test(raw)) return raw
    const n = Number(raw)
    return Number.isFinite(n) ? n.toLocaleString('en-US', { useGrouping: false, maximumFractionDigits: 20 }) : raw
  }
  const mipsStats: { label: string; value: string }[] = [
    { label: 'MIPS Score 2024', value: providerField(['mips_score_2024', 'MIPS_Score_2024']) },
    { label: 'Payment Adj 2026 %', value: providerField(['payment_adj_2026_pct', 'payment_adj_2026', 'Payment_Adj_2026_%', 'payment_adj_pct']) }, // ← CHANGED: + "payment adjustment percentage" column
    { label: 'Allowed Charges 2024', value: providerField(['allowed_charges_2024', 'Allowed_Charges_2024']) },
    { label: 'Est Penalty 2026 $', value: providerField(['est_penalty_2026', 'est_penalty_2026_usd', 'Est_Penalty_2026_$', 'penalty']) }, // ← CHANGED: + "Penelty" column
    // ← CHANGED: Medicare Patients replaces Payment Adj % (needs database/mips-medicare-patients.sql)
    { label: 'Medicare Patients', value: providerField(['medicare_patients', 'medicare patients']) },
  ].map((stat) => ({ ...stat, value: plainNumber(stat.value) }))

  // MIPS eligibility across the WHOLE organization roster (all clinicians
  // sharing this org's PAC id), classified purely from the MIPS 2026 text:
  //   has Individual AND Group -> Group + Individual
  //   only Individual          -> Individual
  //   only Group               -> Group
  //   neither                  -> Non Eligible
  let mipsIndividual = 0, mipsGroup = 0, mipsBoth = 0, mipsNonEligible = 0
  let anyCcm = false
  let rosterClinicianCount = 0

  let rosterProviders: any[] = providersList
  if (orgProvs && orgProvs.length) rosterProviders = orgProvs

  const seenNpi = new Set<string>()
  for (const prov of rosterProviders) {
    if (prov.npi && seenNpi.has(prov.npi)) continue
    if (prov.npi) seenNpi.add(prov.npi)
    rosterClinicianCount++
    const mipsRows: any[] = Array.isArray(prov.provider_mips) ? prov.provider_mips : (prov.provider_mips ? [prov.provider_mips] : [])
    const reportingOption = mipsRows[0]?.reporting_option
    const s = mips2026(reportingOption).toLowerCase()
    const hasInd = s.includes('individual')
    const hasGrp = s.includes('group') || s.includes('apm')
    if (hasInd && hasGrp) mipsBoth++
    else if (hasInd) mipsIndividual++
    else if (hasGrp) mipsGroup++
    else mipsNonEligible++
    const sig = prov.provider_signals
    if (sig?.ccm || (Array.isArray(sig) && sig[0]?.ccm)) anyCcm = true
  }
  if (rosterClinicianCount === 0) rosterClinicianCount = providersList.length

  const zone = practice.state ? (ZONE_BY_STATE[practice.state] ?? 'Other') : null
  const companyWorksheet = worksheetRow as any
  const statusLabel = companyWorksheet?.disposition || 'New'

  const updatedByName: string | null = companyWorksheet?.users?.full_name ?? null

  // Has this lead already been transferred once? If so, the Worksheet's
  // transfer section shows that history. But whether it's actually LOCKED
  // for the person looking at it right now depends on who they are: the
  // closer it was transferred TO still owns this lead and must be able to
  // keep working it. It's everyone else — most importantly the original
  // agent who gave it away — who gets the read-only view.
  let existingTransfer: { closerName: string; handoffStatus: string | null; transferredAt: string; toUserId: string | null } | null = null
  {
    if (transferRow) {
      const closerName = (transferRow as any).users?.full_name ?? 'Unknown'
      existingTransfer = {
        closerName,
        handoffStatus: (transferRow as any).note ?? null,
        transferredAt: (transferRow as any).created_at,
        toUserId: (transferRow as any).to_user_id ?? null,
      }
    }
  }
  // Only lock the worksheet for viewers who AREN'T the closer it now
  // belongs to. Super Admin can also still edit — matches their oversight
  // access everywhere else in the app.
  const worksheetLocked = !!existingTransfer && existingTransfer.toUserId !== myUserId && !isSuperAdmin
  // ← CHANGED: a saved callback is shown on the PRACTICE'S clock in its saved
  // zone (it used to use the server's own clock). With no saved zone, the
  // practice's zone from its state is pre-selected.
  const practiceZone = zoneForState(practice.state)
  const savedZone = normalizeZone(companyWorksheet?.timezone) ?? practiceZone
  const worksheetInitial = {
    callDetails: companyWorksheet?.call_details ?? '',
    additionalPhone: companyWorksheet?.additional_phone ?? '',
    email: companyWorksheet?.email ?? '',
    concernedPerson: companyWorksheet?.concerned_person ?? '',
    directLine: companyWorksheet?.direct_line ?? '',
    callbackAt: utcToZonedWallTime(companyWorksheet?.callback_at ?? null, savedZone), // ← CHANGED
    timezone: savedZone, // ← CHANGED
    disposition: companyWorksheet?.disposition ?? 'New',
    updatedByName,
    updatedAt: companyWorksheet?.updated_at ?? null,
  }

  // ← ADDED: the practice profile column (profile, authorized official, CCM,
  // locations, MIPS, providers, roster) — shown on the Call Notes tab and, for
  // Email leads, on the Email Worksheet tab as well.
  const profileAside = (
              <aside style={{ display: 'flex', flexDirection: 'column', gap: 20, minWidth: 0 }}>
                <div className="lead-card">
                  {/* ← CHANGED: in the MIPS view these IDs are shown in the
                      header under the organization name instead. */}
                  {!mipsView && (
                    <>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderBottom: '1px solid var(--border)', paddingBottom: 8, marginBottom: 12 }}>
                        <h4 style={{ margin: 0, border: 'none', padding: 0 }}>
                          <svg aria-hidden="true" focusable="false" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round"><path d="M16 20V4a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v16" /><rect width="20" height="14" x="2" y="6" rx="2" /></svg>
                          Practice Profile
                        </h4>
                      </div>

                      <div className="lead-kv"><span>NPI Type 1</span><span className="mono">{npiType1Value}</span></div>
                      <div className="lead-kv"><span>NPI Type 2</span><span className="mono">{npiType2Value}</span></div>
                      <div className="lead-kv"><span>Org PAC ID</span><span className="mono">{orgPacId}</span></div>
                    </>
                  )}

                  <div className="lead-divider" style={mipsView ? { borderTop: 'none', paddingTop: 0, marginTop: 0 } : undefined}>
                    <span className="lead-subhead">Authorized Official</span>
                    {/* ← CHANGED: shows the NPPES Authorized Official columns from
                        the CSV. An individual (NPI-1) has no separate official,
                        so their own name and phone are shown instead. */}
                    <div className="lead-kv"><span>Name</span><span>{authOfficialName || '—'}</span></div>
                    <div className="lead-kv"><span>Title</span><span>{primaryProvider?.auth_official_title || '—'}</span></div>
                    {primaryProvider?.auth_official_credential && <div className="lead-kv"><span>Credential</span><span>{primaryProvider.auth_official_credential}</span></div>}
                    <div className="lead-kv">
                      <span>Phone</span>
                      <span className="mono">
                        <RingCentralDialButton
                          phoneNumber={primaryProvider?.auth_official_phone || (isIndividualNpi ? (primaryProvider?.phone ?? practice.phone) : null)}
                        />
                      </span>
                    </div>
                  </div>

                  <div className="lead-divider">
                    <span className="lead-subhead">CCM Details</span>
                    <div className="lead-kv">
                      <span>Qualified</span>
                      <span className={`lead-pill-sm ${anyCcm ? 'lead-pill-good' : 'lead-pill-neutral'}`}>
                        {anyCcm ? 'Yes' : 'No'}
                      </span>
                    </div>
                    <div className="lead-kv"><span>CCM Opportunity</span><span style={{ color: 'var(--ok)' }}>—</span></div>
                  </div>

                  <div className="lead-divider">
                    <span className="lead-subhead">Locations</span>
                    {/* ← CHANGED: primary, mailing and secondary addresses from
                        NPPES, each shown once (duplicates merged, e.g.
                        "Primary · Mailing"), with their phone numbers. */}
                    {locations.length === 0 ? <span style={{ fontSize: 12, color: 'var(--muted)' }}>—</span> : (
                      <div style={{ display: 'grid', gap: 10 }}>
                        {locations.map((loc) => (
                          <div key={loc.address} style={{ display: 'flex', alignItems: 'flex-start', gap: 6, fontSize: 12 }}>
                            <svg aria-hidden="true" focusable="false" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" width={14} height={14} style={{ color: 'var(--accent)', flexShrink: 0, marginTop: 1 }}><path d="M20 10c0 4.993-5.539 10.193-7.399 11.799a1 1 0 0 1-1.202 0C9.539 20.193 4 14.993 4 10a8 8 0 0 1 16 0" /><circle cx="12" cy="10" r="3" /></svg>
                            <div style={{ minWidth: 0 }}>
                              <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 6 }}>
                                <span style={{ fontWeight: 700, color: 'var(--ink-strong)', overflowWrap: 'anywhere' }}>{loc.address}</span>
                                <span className="lead-pill-sm lead-pill-neutral" style={{ fontSize: 9 }}>{loc.labels.join(' · ')}</span>
                              </div>
                              {loc.phones.length > 0 && (
                                <div className="mono" style={{ marginTop: 2, color: 'var(--muted)', fontSize: 11.5 }}>
                                  {loc.phones.map((phone, phoneIndex) => (
                                    <span key={`${phone}-${phoneIndex}`}>
                                      {phoneIndex > 0 && ' · '}
                                      <RingCentralDialButton phoneNumber={phone} />
                                    </span>
                                  ))}
                                </div>
                              )}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="lead-divider">
                    <span className="lead-subhead">MIPS History</span>
                    <p style={{ color: 'var(--muted)', fontSize: 11, fontStyle: 'italic', margin: 0 }}>No MIPS history — enrich via CMS APIs to pull QPP data.</p>
                  </div>

                  <div className="lead-divider">
                    <span className="lead-subhead">MIPS Eligibility ({rosterClinicianCount} Clinicians)</span>
                    <div className="lead-mips-grid">
                      <div className="lead-mips-cell good">
                        <span className="n">{mipsIndividual}</span>
                        <span className="l">Individual</span>
                      </div>
                      <div className="lead-mips-cell warn">
                        <span className="n">{mipsGroup}</span>
                        <span className="l">Group</span>
                      </div>
                      <div className="lead-mips-cell good">
                        <span className="n">{mipsBoth}</span>
                        <span className="l">Group + Individual</span>
                      </div>
                      <div className="lead-mips-cell bad">
                        <span className="n">{mipsNonEligible}</span>
                        <span className="l">Non Eligible</span>
                      </div>
                    </div>
                  </div>
                </div>

                {providersList.length > 0 && (
                  <div className="lead-providers-grid">
                    {providersList.map((prov: any) => {
                      const mipsRows: any[] = Array.isArray(prov.provider_mips) ? prov.provider_mips : (prov.provider_mips ? [prov.provider_mips] : [])
                      const reportingOption = mipsRows[0]?.reporting_option
                      const status2026 = mips2026(reportingOption).toLowerCase()
                      const eligible = status2026.includes('individual') || status2026.includes('group') || status2026.includes('apm')
                      return (
                        <div key={prov.npi} className="lead-provider-card">
                          <div className="lead-provider-top">
                            <span className="lead-provider-name">{prov.name}</span>
                            <span className={`lead-pill-sm ${eligible ? 'lead-pill-good' : 'lead-pill-bad'}`} style={{ fontSize: 8 }}>
                              {eligible ? 'Eligible' : 'Non Eligible'}
                            </span>
                          </div>
                          <div className="lead-provider-sub">{prov.taxonomy_desc || '—'} | 0 pts | Score: —</div>
                          <div className="lead-provider-npi">{prov.npi}</div>
                        </div>
                      )
                    })}
                  </div>
                )}

                {primaryProvider?.npi && <OrgRoster key={primaryProvider.npi} npi={primaryProvider.npi} linkQuery={navQuery} />}
              </aside>
  )

  return (
    <AppShell
      title="Practice Detail"
      subtitle={displayTitle}
      currentUser={currentUser}
      active={fromEmailReport ? '/email-reports' : '/'} // ← CHANGED
      showAdmin={isSuperAdmin}
      showTransfers={showTransfers}
      canManageUsers={canManageUsers}
    >
      <div className="lead-page">
        <div className="lead-card">
          <div className="lead-header-row">
            <div className="lead-header-left">
              <Link prefetch={false} href={back.href} className="lead-back-btn" title={back.label}>
                <svg aria-hidden="true" focusable="false" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round"><path d="m15 18-6-6 6-6" /></svg>
              </Link>
              {/* ← CHANGED: Previous / count / Next — stays on the Leads Engine filter (see LeadPager.tsx) */}
              <LeadPager
                currentCode={code}
                navId={from === 'leads' && typeof nav === 'string' ? nav : null}
                navQuery={navQuery}
                serverPrevHref={prevCode ? `/practice/${encodeURIComponent(prevCode)}${navigationQueryForPosition(navigation.previousPosition)}` : null}
                serverNextHref={nextCode ? `/practice/${encodeURIComponent(nextCode)}${navigationQueryForPosition(navigation.nextPosition)}` : null}
                serverCount={navigationCodes === null ? 'Count unavailable' : currentIndex >= 0 ? `${currentIndex + 1} / ${totalCount}` : from === 'leads' && navigation.nextPosition !== null ? `Next ${navigation.nextPosition + 1} / ${totalCount}` : `${totalCount} ${fromEmailReport ? 'email leads' : 'available leads'}`}
              />
              <div>
                <div className="lead-title-row">
                  <h2 className="lead-title">{mipsTitle}</h2>{/* ← CHANGED: Authorized Official in the MIPS view */}
                  <span className="lead-code">{npiLabel(practice.practice_code)}</span>
                  <span className="lead-badge"><span className="lead-badge-dot" />{statusLabel}</span>
                  {practice.specialty && <span className="lead-badge">{practice.specialty}</span>}
                  {zone && <span className="lead-badge">{zone}</span>}
                  {mipsView && isCredentialingLead && <span className="lead-badge">Credentialing</span>}{/* ← CHANGED: MIPS view, and only when the CSV marks the lead as Credentialing */}
                  {/* <span className="lead-badge">{providersList.length} Providers</span> */}
                </div>
                {/* ← ADDED: MIPS view — organization name (small) with the
                    practice profile IDs that used to be in the side card. */}
                {mipsView && (
                  <p className="lead-org-sub">
                    {mipsTitle !== displayTitle && <span className="lead-org-sub-name">{displayTitle}</span>}
                    <span>NPI Type 1: <span className="mono">{npiType1Value}</span></span>
                    <span>NPI Type 2: <span className="mono">{npiType2Value}</span></span>
                    <span>Org PAC ID: <span className="mono">{orgPacId}</span></span>
                  </p>
                )}
                <div className="lead-meta">
                  <svg aria-hidden="true" focusable="false" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round"><path d="M20 10c0 4.993-5.539 10.193-7.399 11.799a1 1 0 0 1-1.202 0C9.539 20.193 4 14.993 4 10a8 8 0 0 1 16 0" /><circle cx="12" cy="10" r="3" /></svg>
                  <span>{[practice.city, practice.state, practice.postal].filter(Boolean).join(', ') || practice.city || '—'}</span>
                  {practice.phone && (
                    <>
                      <span className="lead-meta-sep">|</span>
                      <svg aria-hidden="true" focusable="false" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round"><path d="M13.832 16.568a1 1 0 0 0 1.213-.303l.355-.465A2 2 0 0 1 17 15h3a2 2 0 0 1 2 2v3a2 2 0 0 1-2 2A18 18 0 0 1 2 4a2 2 0 0 1 2-2h3a2 2 0 0 1 2 2v3a2 2 0 0 1-.8 1.6l-.468.351a1 1 0 0 0-.292 1.233 14 14 0 0 0 6.392 6.384" /></svg>
                      <RingCentralDialButton phoneNumber={practice.phone} />
                    </>
                  )}
                </div>
              </div>
            </div>
          </div>

          <div className="lead-fields-panel" style={{ marginTop: 16 }}>
            <div className="lead-fields-grid">
              {/* <div>
                <span className="lead-field-label">Additional Phone</span>
                <div className="lead-field-value">{primaryProvider?.phone || '—'}</div>
              </div> */}
              <div>
                <span className="lead-field-label">NPPES_Status</span>
                <div className="lead-field-value">{primaryProvider?.status || '—'}</div>
              </div>
              <div>
                <span className="lead-field-label">NPPES_PrimaryTaxonomyCode</span>
                <div className="lead-field-value">{primaryProvider?.taxonomy_code || '—'}</div>
              </div>
              <div>
                <span className="lead-field-label">Contact Phone</span>
                <div className="lead-field-value">
                  <RingCentralDialButton phoneNumber={primaryProvider?.mailing_phone || practice.phone} />
                </div>
              </div>
              <div>
                <span className="lead-field-label">NPPES_LastUpdated</span>
                <div className="lead-field-value">{primaryProvider?.nppes_last_updated || '—'}</div>
              </div>
              <div>
                <span className="lead-field-label">NPPES_EnumerationDate</span>
                <div className="lead-field-value">{primaryProvider?.enumeration_date || '—'}</div>
              </div>
            </div>
          </div>
        </div>

        <div className="lead-stats-grid">
          <div className="lead-stat" title={mips2026Value}>
            <span
              className="lead-stat-value"
              style={{
                fontSize: mips2026Value.length > 12 ? 11 : undefined,
                lineHeight: 1.3,
                whiteSpace: 'normal',
                overflow: 'visible',
                textOverflow: 'clip',
                display: 'block',
                textAlign: 'center',
                fontWeight: 700,
              }}
            >
              {mips2026Value}
            </span>
            <span className="lead-stat-label">MIPS 2026</span>
          </div>
          {/* ← CHANGED: MIPS view shows Est Penalty 2026 $ instead of this box. */}
          {!mipsView && (
            <div className="lead-stat">
              <span className="lead-stat-value">{penaltyValue}</span>
              <span className="lead-stat-label">Penalty</span>
            </div>
          )}
          {/* ← ADDED: Allowed Charges + Payment Adjustment from the lead file
              (the MIPS view already shows them in its own boxes). */}
          {!mipsView && (
            <div className="lead-stat" title={allowedChargesValue}>
              <span className="lead-stat-value">{allowedChargesValue}</span>
              <span className="lead-stat-label">Allowed Charges</span>
            </div>
          )}
          {!mipsView && (
            <div className="lead-stat" title={paymentAdjustmentValue}>
              <span className="lead-stat-value">{paymentAdjustmentValue}</span>
              <span className="lead-stat-label">Payment Adjustment</span>
            </div>
          )}
          <div className="lead-stat">
            <span className="lead-stat-value">{totalProviders}</span>
            <span className="lead-stat-label">Providers</span>
          </div>
          <div className="lead-stat">
            <span className={`lead-stat-value${anyCcm ? ' good' : ''}`}>{anyCcm ? 'Yes' : 'No'}</span>
            <span className="lead-stat-label">CCM</span>
          </div>
          {/* ← ADDED: MIPS view only — CMS figures from the lead file. */}
          {mipsView && mipsStats.map((stat) => (
            <div className="lead-stat" key={stat.label} title={stat.value || undefined}>
              {/* ← CHANGED: full value, wrapped onto a second line if needed — never cut off with "…" */}
              <span className="lead-stat-value" style={{ whiteSpace: 'normal', overflow: 'visible', textOverflow: 'clip', overflowWrap: 'anywhere', lineHeight: 1.2 }}>{stat.value || '—'}</span>
              <span className="lead-stat-label">{stat.label}</span>
            </div>
          ))}
        </div>

        <SectionTabs label="Lead details" sections={[
          // ← ADDED: Email leads open on the Email Worksheet (visible to every
          // role; saving is checked by the database like the call worksheet).
          ...(emailInfo ? [{ label: 'Email Worksheet', content: (
            // ← CHANGED: same lead details as the call tab on the left, email
            // worksheet + history on the right.
            <div className="lead-2col">
              {profileAside}
              <div style={{ minWidth: 0 }}>
                <EmailWorksheet
                  key={`${code}-email`}
                  practiceId={practice.id}
                  initial={emailInfo.initial}
                  history={emailInfo.history}
                  canSave={!worksheetLocked}
                  lockedMessage={worksheetLocked ? 'This lead was transferred — only the receiving closer or a manager can save.' : null}
                />
              </div>
            </div>
          ) }] : []),
          // ← CHANGED: for Email leads the call tab loads only when opened, so
          // the shared profile column (and its roster) isn't loaded twice.
          { label: 'Call Notes & Worksheet', lazy: Boolean(emailInfo), content: (
            <div className="lead-2col">
              {profileAside}{/* ← CHANGED: shared with the Email Worksheet tab */}
              <div style={{ minWidth: 0 }}>
                <Worksheet key={code} practiceCode={code} initial={worksheetInitial} existingTransfer={existingTransfer} locked={worksheetLocked} defaultTimezone={practiceZone} />
              </div>
            </div>
          ) },
          // ← CHANGED: lazy, so the RingCentral calls load only when this tab is opened.
          { label: 'Activity History & Call Logs', lazy: true, content: (
            <>
            <PracticeCalls practiceCode={code} />{/* ← ADDED: RingCentral calls with AI notes + transcript */}
            <div className="lead-card">
              <h4>Activity History &amp; Call Logs</h4>
              {(!activity || activity.length === 0) ? (
                <p className="lead-activity-empty">No prior logs or activities recorded.</p>
              ) : activity.map((a: any, i) => (
                <div key={i} className="lead-activity-row">
                  <div style={{ fontSize: 13 }}>
                    {a.disposition && <strong style={{ color: 'var(--accent)' }}>{a.disposition}</strong>}
                    {a.note && <span style={{ color: 'var(--ink)' }}> — {a.note}</span>}
                  </div>
                  <div style={{ fontSize: 12, color: 'var(--muted)', marginTop: 2 }}>
                    {a.users?.full_name ?? 'Someone'} · {new Date(a.created_at).toLocaleString()}
                  </div>
                </div>
              ))}
            </div>
            </>
          ) },
        ]} />
      </div>
    </AppShell>
  )
}