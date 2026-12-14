'use server'

// ← ADDED (new file): server actions for the App Connect key page.
//
// Keys live in app_connect_agent_keys, which only the service role can read
// or write (RLS on, no access for normal logins). Every action below checks
// who is asking before it uses the service role client:
//   • anyone signed in (active, in an active company) → their own key
//   • Company Admin → keys of users in their own company
//   • Super Admin   → keys of every user
import { getCurrentUser, getCurrentProfile } from '../lib/supabase-server'
import { createSupabaseAdmin } from '../lib/supabase-admin'
import { newAppConnectKey } from '../lib/app-connect-keys'
import { roleLabel } from '../lib/roles'

export type AppConnectKeyInfo = {
  prefix: string
  createdAt: string
  lastUsedAt: string | null
}

export type AppConnectTeamRow = {
  userId: string
  name: string
  email: string
  role: string
  company: string
  key: AppConnectKeyInfo | null
}

export type AppConnectPageData = {
  ok: boolean
  message?: string
  selfId: string
  myKey: AppConnectKeyInfo | null
  canManage: boolean
  isSuperAdmin: boolean
  team: AppConnectTeamRow[]
}

type Me = { id: string; tenantId: string; roleKey: string }

async function whoAmI(): Promise<Me | null> {
  const { data: { user } } = await getCurrentUser()
  if (!user) return null
  const { data: me } = await getCurrentProfile(user.id)
  if (!me || me.status !== 'active' || !me.tenant_id) return null
  if (me.tenants && me.tenants.status !== 'active') return null
  return { id: me.id, tenantId: me.tenant_id, roleKey: me.roles?.key ?? '' }
}

function keyInfo(row: { key_prefix: string; created_at: string; last_used_at: string | null } | null | undefined): AppConnectKeyInfo | null {
  if (!row) return null
  return { prefix: row.key_prefix, createdAt: row.created_at, lastUsedAt: row.last_used_at }
}

function adminClient() {
  try {
    return createSupabaseAdmin()
  } catch {
    return null
  }
}

export async function getAppConnectPageData(): Promise<AppConnectPageData> {
  const empty: AppConnectPageData = { ok: false, selfId: '', myKey: null, canManage: false, isSuperAdmin: false, team: [] }
  const me = await whoAmI()
  if (!me) return { ...empty, message: 'Not signed in.' }
  empty.selfId = me.id
  const admin = adminClient()
  if (!admin) return { ...empty, message: 'The server is missing SUPABASE_SERVICE_ROLE_KEY.' }

  const isSuperAdmin = me.roleKey === 'super_admin'
  const canManage = isSuperAdmin || me.roleKey === 'company_admin'

  const { data: mine, error: mineError } = await admin
    .from('app_connect_agent_keys')
    .select('key_prefix, created_at, last_used_at')
    .eq('user_id', me.id)
    .is('revoked_at', null)
    .maybeSingle()
  if (mineError) return { ...empty, message: 'Could not load your key. Has the Step 3 SQL been run?' }

  let team: AppConnectTeamRow[] = []
  if (canManage) {
    let usersQuery = admin
      .from('users')
      .select('id, full_name, email, status, roles(key, level), tenants(name)')
      .eq('status', 'active')
      .limit(2000)
    if (!isSuperAdmin) usersQuery = usersQuery.eq('tenant_id', me.tenantId)
    let keysQuery = admin
      .from('app_connect_agent_keys')
      .select('user_id, key_prefix, created_at, last_used_at')
      .is('revoked_at', null)
      .limit(5000)
    if (!isSuperAdmin) keysQuery = keysQuery.eq('tenant_id', me.tenantId)
    const [{ data: users }, { data: keys }] = await Promise.all([usersQuery, keysQuery])
    const keyByUser = new Map((keys ?? []).map((k) => [k.user_id as string, k]))
    team = ((users ?? []) as unknown as Array<{
      id: string; full_name: string | null; email: string | null
      roles: { key: string; level: number } | null; tenants: { name: string } | null
    }>)
      .map((u) => ({
        level: u.roles?.level ?? 999,
        row: {
          userId: u.id,
          name: u.full_name?.trim() || u.email || 'Unknown',
          email: u.email ?? '',
          role: roleLabel(u.roles?.key),
          company: u.tenants?.name ?? '',
          key: keyInfo(keyByUser.get(u.id) as never),
        },
      }))
      .sort((a, b) => a.row.company.localeCompare(b.row.company) || a.level - b.level || a.row.name.localeCompare(b.row.name))
      .map((entry) => entry.row)
  }

  return { ok: true, selfId: me.id, myKey: keyInfo(mine), canManage, isSuperAdmin, team }
}

// Creates a new key for the signed-in user and revokes the old one.
// The plain key is returned ONCE, to this response only. It is never stored.
export async function generateMyAppConnectKey(): Promise<{ ok: boolean; message?: string; key?: string; info?: AppConnectKeyInfo }> {
  const me = await whoAmI()
  if (!me) return { ok: false, message: 'Not signed in.' }
  const admin = adminClient()
  if (!admin) return { ok: false, message: 'The server is missing SUPABASE_SERVICE_ROLE_KEY.' }

  const now = new Date().toISOString()
  const { error: revokeError } = await admin
    .from('app_connect_agent_keys')
    .update({ revoked_at: now, revoked_by: me.id })
    .eq('user_id', me.id)
    .is('revoked_at', null)
  if (revokeError) return { ok: false, message: 'Could not replace your old key. Please try again.' }

  const { key, hash, prefix } = newAppConnectKey()
  const { data, error } = await admin
    .from('app_connect_agent_keys')
    .insert({ user_id: me.id, tenant_id: me.tenantId, key_hash: hash, key_prefix: prefix, created_by: me.id })
    .select('key_prefix, created_at, last_used_at')
    .single()
  if (error || !data) {
    // Unique "one active key per user": another tab created one at the same moment.
    return { ok: false, message: 'Could not create the key (it may have been created in another tab). Reload the page and try again.' }
  }
  return { ok: true, key, info: keyInfo(data) ?? undefined }
}

// Revokes a user's active key: your own, a colleague's (Company Admin,
// same company) or anyone's (Super Admin). App Connect stops working for
// that user at their next call.
export async function revokeAppConnectKey(targetUserId: string): Promise<{ ok: boolean; message?: string }> {
  const me = await whoAmI()
  if (!me) return { ok: false, message: 'Not signed in.' }
  if (typeof targetUserId !== 'string' || !/^[0-9a-f-]{36}$/i.test(targetUserId)) {
    return { ok: false, message: 'Unknown user.' }
  }
  const admin = adminClient()
  if (!admin) return { ok: false, message: 'The server is missing SUPABASE_SERVICE_ROLE_KEY.' }

  if (targetUserId !== me.id) {
    if (me.roleKey !== 'super_admin' && me.roleKey !== 'company_admin') {
      return { ok: false, message: 'You can only revoke your own key.' }
    }
    if (me.roleKey === 'company_admin') {
      const { data: target } = await admin.from('users').select('tenant_id').eq('id', targetUserId).maybeSingle()
      if (!target || target.tenant_id !== me.tenantId) {
        return { ok: false, message: 'You can only revoke keys of users in your company.' }
      }
    }
  }

  const { error } = await admin
    .from('app_connect_agent_keys')
    .update({ revoked_at: new Date().toISOString(), revoked_by: me.id })
    .eq('user_id', targetUserId)
    .is('revoked_at', null)
  if (error) return { ok: false, message: 'Could not revoke the key. Please try again.' }
  return { ok: true }
}
