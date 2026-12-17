// /call-audit — AI audit of every RingCentral call.
// Managers (Company Admin / Manager / Team Lead) see their company's calls,
// Super Admin every company's, Agents and Closers only their own.
import { redirect } from 'next/navigation'
import AppShell from '../AppShell'
import { getCurrentUser, getCurrentProfile } from '../../lib/supabase-server'
import { roleLabel } from '../../lib/roles'
import CallAuditClient from './CallAuditClient'
import { getAuditOptions } from '../call-audit-actions' // ← ADDED (v2): services + red flags for the filters

export const dynamic = 'force-dynamic'

export default async function CallAuditPage() {
  const { data: { user } } = await getCurrentUser()
  if (!user) redirect('/login')
  const { data: me } = await getCurrentProfile(user.id)
  const roleKey = me?.roles?.key ?? ''
  const isSuperAdmin = roleKey === 'super_admin'
  const canManageUsers = ['super_admin', 'company_admin', 'manager', 'team_lead'].includes(roleKey)
  const personal = !canManageUsers
  const options = await getAuditOptions() // ← ADDED (v2)
  const currentUser = me ? {
    full_name: me.full_name,
    role: roleLabel(me.roles?.key),
    company: me.tenants?.name ?? '',
  } : null

  return (
    <AppShell
      title="Call Audit"
      subtitle={isSuperAdmin ? 'Platform-wide — every company' : personal ? 'Your own calls' : `Scoped to ${me?.tenants?.name ?? 'your company'}`}
      currentUser={currentUser}
      active="/call-audit"
      showAdmin={isSuperAdmin}
      canManageUsers={canManageUsers}
      showTransfers
    >
      <div className="card">
        <CallAuditClient personal={personal} showCompany={isSuperAdmin} options={options} />{/* ← CHANGED: + options */}
      </div>
    </AppShell>
  )
}
