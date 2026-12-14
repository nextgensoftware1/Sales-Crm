// ← ADDED (new file): /app-connect — personal App Connect key page.
import { redirect } from 'next/navigation'
import AppShell from '../AppShell'
import { getCurrentUser, getCurrentProfile } from '../../lib/supabase-server'
import { roleLabel } from '../../lib/roles'
import { getAppConnectPageData } from '../app-connect-actions'
import AppConnectKeyClient from './AppConnectKeyClient'

export const dynamic = 'force-dynamic'

export default async function AppConnectPage() {
  const { data: { user } } = await getCurrentUser()
  if (!user) redirect('/login')
  const { data: me } = await getCurrentProfile(user.id)
  const roleKey = me?.roles?.key ?? ''
  const currentUser = me ? {
    full_name: me.full_name,
    role: roleLabel(me.roles?.key),
    company: me.tenants?.name ?? '',
  } : null

  const data = await getAppConnectPageData()

  return (
    <AppShell
      title="App Connect"
      subtitle="Your personal key for RingCentral App Connect"
      currentUser={currentUser}
      active="/app-connect"
      showAdmin={roleKey === 'super_admin'}
      canManageUsers={['company_admin', 'manager', 'team_lead'].includes(roleKey)}
      showTransfers // everyone signed in can view transfers (scoped by role inside that page)
    >
      <AppConnectKeyClient initial={data} />
    </AppShell>
  )
}
