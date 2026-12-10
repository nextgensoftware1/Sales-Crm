import type { SupabaseClient } from '@supabase/supabase-js'
import type { CurrentProfile } from './supabase-server'

type PracticeCandidate = {
  id: string
  practice_code: string
  owner_tenant_id: string | null
  deleted_at: string | null
  practice_providers: Array<{ providers: { org_pac_id: string | null } | null }> | null
}

export type AuthorizedPractice = { id: string; practiceCode: string }

// ← ADDED: ONE rule for "which copy of this NPI" — used by every save
// (authorizePractice below) AND by the Practice page, so both always work on
// the same copy. Before, the page showed the copy owned by the company while
// a save could write onto whichever copy the database returned first — the
// saved worksheet then showed on Active Call but the Practice page looked
// empty ("New"). Preference, among copies that are not deleted:
//   1. the copy where this company already has a saved worksheet (newest)
//   2. (Agent / Closer) a copy assigned or transferred to this person
//   3. the copy owned by this company
//   4. the Platform (unowned) copy
//   5. otherwise always the same copy (fixed order), never "whichever came first".
export type CopyCandidate = { id: string; owner_tenant_id: string | null; deleted_at?: string | null }

export function choosePracticeCopy<T extends CopyCandidate>(candidates: T[], options: {
  tenantId: string | null
  /** Copies with this company's worksheet, newest first. */
  worksheetIds?: string[]
  /** Copies assigned / transferred to this person (Agent / Closer). */
  mineIds?: Iterable<string>
}): T | null {
  const live = candidates.filter((c) => !c.deleted_at)
  const pool = (live.length ? live : candidates).slice().sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
  if (!pool.length) return null
  if (pool.length === 1) return pool[0]
  const byId = new Map(pool.map((c) => [c.id, c]))
  for (const id of options.worksheetIds ?? []) { const c = byId.get(id); if (c) return c }
  const mine = new Set(options.mineIds ?? [])
  const assigned = pool.find((c) => mine.has(c.id)); if (assigned) return assigned
  if (options.tenantId) { const owned = pool.find((c) => c.owner_tenant_id === options.tenantId); if (owned) return owned }
  return pool.find((c) => !c.owner_tenant_id) ?? pool[0]
}

/** ← ADDED: the copies (of these) where this company has a worksheet, newest first. One small read. */
export async function companyWorksheetCopyIds(db: SupabaseClient, candidateIds: string[], tenantId: string | null): Promise<string[]> {
  if (!tenantId || candidateIds.length < 2) return []
  const { data } = await db.from('lead_worksheets').select('practice_id')
    .eq('tenant_id', tenantId).in('practice_id', candidateIds).order('updated_at', { ascending: false })
  return ((data ?? []) as Array<{ practice_id: string }>).map((row) => row.practice_id)
}

// ← ADDED: the chosen copy as the result shape every action expects.
async function chosenCopy(db: SupabaseClient, candidates: PracticeCandidate[], tenantId: string | null, mineIds?: Iterable<string>): Promise<AuthorizedPractice> {
  const worksheetIds = candidates.length > 1 ? await companyWorksheetCopyIds(db, candidates.map((c) => c.id), tenantId) : []
  const pick = choosePracticeCopy(candidates, { tenantId, worksheetIds, mineIds }) ?? candidates[0]
  return { id: pick.id, practiceCode: pick.practice_code }
}

const COMPANY_ROLES = ['company_admin', 'manager', 'team_lead']

async function claimAllows(db: SupabaseClient, practiceIds: string[], tenantId: string): Promise<boolean> {
  const { data } = await db.from('lead_company_claims').select('tenant_id')
    .in('practice_id', practiceIds).eq('status', 'active').limit(1).maybeSingle()
  return !data || (data as { tenant_id: string }).tenant_id === tenantId
}

async function organizationPracticeIds(db: SupabaseClient, candidates: PracticeCandidate[]): Promise<string[]> {
  const orgIds = [...new Set(candidates.flatMap((practice) =>
    (practice.practice_providers ?? []).map((link) => link.providers?.org_pac_id).filter((id): id is string => Boolean(id))
  ))]
  if (orgIds.length === 0) return []

  const { data } = await db.from('providers')
    .select('practice_providers(practice_id)')
    .in('org_pac_id', orgIds)
  const rows = (data ?? []) as unknown as Array<{ practice_providers: Array<{ practice_id: string }> | null }>
  return [...new Set(rows.flatMap((row) => (row.practice_providers ?? []).map((link) => link.practice_id).filter(Boolean)))]
}

/** Server-side lead authorization shared by every write action. */
export async function authorizePractice(
  db: SupabaseClient,
  profile: CurrentProfile,
  practiceCode: string,
): Promise<AuthorizedPractice | null> {
  const code = practiceCode.trim()
  if (!code) return null

  const { data } = await db.from('master_practices')
    .select('id, practice_code, owner_tenant_id, deleted_at, practice_providers(providers(org_pac_id))')
    .eq('practice_code', code)
    .is('deleted_at', null)
  const candidates = (data ?? []) as unknown as PracticeCandidate[]
  if (candidates.length === 0) return null

  const role = profile.roles?.key ?? ''
  if (role === 'super_admin') return chosenCopy(db, candidates, null) // ← CHANGED: same copy rule as the Practice page
  if (!profile.tenant_id) return null

  const directIds = candidates.map((practice) => practice.id)
  const orgIds = await organizationPracticeIds(db, candidates)
  const accessibleIds = [...new Set([...directIds, ...orgIds])]

  if (role === 'agent' || role === 'closer') {
    const [{ data: assignments }, { data: transfers }] = await Promise.all([
      db.from('lead_assignments').select('practice_id')
        .eq('assigned_to', profile.id).eq('status', 'active').in('practice_id', accessibleIds),
      role === 'closer'
        ? db.from('lead_transfers').select('practice_id').eq('to_user_id', profile.id).in('practice_id', accessibleIds)
        : Promise.resolve({ data: [] }),
    ])
    const allowedIds = new Set([
      ...((assignments ?? []) as Array<{ practice_id: string }>).map((row) => row.practice_id),
      ...((transfers ?? []) as Array<{ practice_id: string }>).map((row) => row.practice_id),
    ])
    if (allowedIds.size === 0 || !(await claimAllows(db, accessibleIds, profile.tenant_id))) return null
    return chosenCopy(db, candidates, profile.tenant_id, allowedIds) // ← CHANGED: same copy rule as the Practice page
  }

  if (COMPANY_ROLES.includes(role)) {
    const owned = candidates.find((practice) => practice.owner_tenant_id === profile.tenant_id)
    if (owned) return chosenCopy(db, candidates, profile.tenant_id) // ← CHANGED: same copy rule as the Practice page

    const [{ data: organizationOwned }, { data: allocations }] = await Promise.all([
      orgIds.length
        ? db.from('master_practices').select('id').eq('owner_tenant_id', profile.tenant_id).in('id', orgIds)
        : Promise.resolve({ data: [] }),
      db.from('lead_allocations').select('practice_id')
        .eq('tenant_id', profile.tenant_id).eq('status', 'active').in('practice_id', accessibleIds),
    ])
    if (((organizationOwned ?? []).length > 0 || (allocations ?? []).length > 0)
        && await claimAllows(db, accessibleIds, profile.tenant_id)) {
      return chosenCopy(db, candidates, profile.tenant_id) // ← CHANGED: same copy rule as the Practice page
    }
  }

  return null
}
