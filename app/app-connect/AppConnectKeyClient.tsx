'use client'

// ← ADDED (new file): screen for the App Connect key page.
// The new key is kept only in this component's memory and shown once.
import { useState } from 'react'
import {
  generateMyAppConnectKey, revokeAppConnectKey,
  type AppConnectKeyInfo, type AppConnectPageData, type AppConnectTeamRow,
} from '../app-connect-actions'

function when(iso: string | null | undefined) {
  if (!iso) return '—'
  const date = new Date(iso)
  return Number.isNaN(date.getTime()) ? '—' : date.toLocaleString()
}

export default function AppConnectKeyClient({ initial }: { initial: AppConnectPageData }) {
  const [myKey, setMyKey] = useState<AppConnectKeyInfo | null>(initial.myKey)
  const [team, setTeam] = useState<AppConnectTeamRow[]>(initial.team)
  const [newKey, setNewKey] = useState('')
  const [copied, setCopied] = useState(false)
  const [confirming, setConfirming] = useState<'replace' | 'revoke' | null>(null)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState(initial.ok ? '' : initial.message ?? 'Could not load this page.')

  const updateTeamRow = (userId: string, key: AppConnectKeyInfo | null) => {
    setTeam((rows) => rows.map((row) => (row.userId === userId ? { ...row, key } : row)))
  }

  async function generate() {
    setBusy(true)
    setMessage('')
    setConfirming(null)
    const result = await generateMyAppConnectKey()
    setBusy(false)
    if (!result.ok || !result.key || !result.info) {
      setMessage(result.message ?? 'Could not create the key.')
      return
    }
    setNewKey(result.key)
    setCopied(false)
    setMyKey(result.info)
    updateTeamRow(initial.selfId, result.info)
  }

  async function revokeMine() {
    setBusy(true)
    setMessage('')
    setConfirming(null)
    const result = await revokeAppConnectKey(initial.selfId)
    setBusy(false)
    if (!result.ok) {
      setMessage(result.message ?? 'Could not revoke the key.')
      return
    }
    setMyKey(null)
    setNewKey('')
    updateTeamRow(initial.selfId, null)
  }

  async function revokeFor(row: AppConnectTeamRow) {
    setBusy(true)
    setMessage('')
    const result = await revokeAppConnectKey(row.userId)
    setBusy(false)
    if (!result.ok) {
      setMessage(result.message ?? 'Could not revoke the key.')
      return
    }
    updateTeamRow(row.userId, null)
    if (row.userId === initial.selfId) setMyKey(null)
  }

  async function copyKey() {
    try {
      await navigator.clipboard.writeText(newKey)
      setCopied(true)
    } catch {
      setMessage('Copy did not work. Select the key and press Ctrl+C.')
    }
  }

  return (
    <div style={{ display: 'grid', gap: 16, maxWidth: 980 }}>
      {message && (
        <div className="card" role="alert" style={{ borderColor: 'var(--danger, #ef4444)' }}>
          <p style={{ margin: 0 }}>{message}</p>
        </div>
      )}

      <div className="card">
        <h2 style={{ marginTop: 0 }}>Your App Connect key</h2>
        <p className="subtle" style={{ marginTop: 0 }}>
          RingCentral App Connect uses this key to save your calls, transcripts and AI notes under your name in the CRM.
          Keep it private — anyone with your key can save calls as you.
        </p>

        {newKey && (
          <div style={{ border: '2px solid var(--accent, #00bd96)', borderRadius: 8, padding: 14, margin: '12px 0' }}>
            <strong>Copy your key now. It will not be shown again.</strong>
            <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginTop: 10, flexWrap: 'wrap' }}>
              <code style={{ fontSize: 13, padding: '8px 10px', background: 'var(--surface-2, #f1f5f9)', borderRadius: 6, wordBreak: 'break-all', flex: '1 1 320px' }}>
                {newKey}
              </code>
              <button className="btn btn-primary" type="button" onClick={copyKey}>{copied ? 'Copied' : 'Copy key'}</button>
              <button className="btn" type="button" onClick={() => setNewKey('')}>I have saved it</button>
            </div>
            <p className="subtle" style={{ marginBottom: 0 }}>
              Paste it into App Connect when it asks for your CRM key. If you lose it, create a new one here.
            </p>
          </div>
        )}

        {myKey ? (
          <p>
            <span className="badge badge-green">Active</span>{' '}
            <code>{myKey.prefix}…</code>
            <span className="subtle"> · created {when(myKey.createdAt)} · last used {myKey.lastUsedAt ? when(myKey.lastUsedAt) : 'not yet'}</span>
          </p>
        ) : (
          <p><span className="badge badge-grey">No key</span> <span className="subtle">You don&apos;t have a key yet.</span></p>
        )}

        {confirming ? (
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
            <span>
              {confirming === 'replace'
                ? 'Your current key will stop working in App Connect until you paste the new one. Continue?'
                : 'App Connect will stop saving your calls until you create a new key. Continue?'}
            </span>
            <button
              className="btn btn-primary" type="button" disabled={busy}
              onClick={() => (confirming === 'replace' ? generate() : revokeMine())}
            >
              Yes, {confirming === 'replace' ? 'create a new key' : 'revoke'}
            </button>
            <button className="btn" type="button" disabled={busy} onClick={() => setConfirming(null)}>Cancel</button>
          </div>
        ) : (
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button
              className="btn btn-primary" type="button" disabled={busy || !initial.ok}
              onClick={() => (myKey ? setConfirming('replace') : generate())}
            >
              {busy ? 'Working…' : myKey ? 'Create a new key' : 'Create my key'}
            </button>
            {myKey && (
              <button className="btn" type="button" disabled={busy} onClick={() => setConfirming('revoke')}>Revoke my key</button>
            )}
          </div>
        )}
      </div>

      {initial.canManage && (
        <div className="card">
          <h2 style={{ marginTop: 0 }}>{initial.isSuperAdmin ? 'All users' : 'Your team'}</h2>
          <p className="subtle" style={{ marginTop: 0 }}>
            Who has an App Connect key. Revoking a key stops App Connect saving calls for that person right away.
            Keys can only be created by each person on this page.
          </p>
          {team.length === 0 ? (
            <p className="subtle">No active users.</p>
          ) : (
            <div style={{ overflowX: 'auto' }}>
              <table className="tbl" style={{ width: '100%' }}>
                <thead>
                  <tr>
                    <th>Name</th>
                    <th>Role</th>
                    {initial.isSuperAdmin && <th>Company</th>}
                    <th>Key</th>
                    <th>Created</th>
                    <th>Last used</th>
                    <th aria-label="Actions" />
                  </tr>
                </thead>
                <tbody>
                  {team.map((row) => (
                    <tr key={row.userId}>
                      <td>{row.name}<div className="subtle" style={{ fontSize: 11 }}>{row.email}</div></td>
                      <td>{row.role}</td>
                      {initial.isSuperAdmin && <td>{row.company}</td>}
                      <td>{row.key ? <code>{row.key.prefix}…</code> : <span className="subtle">No key</span>}</td>
                      <td>{row.key ? when(row.key.createdAt) : '—'}</td>
                      <td>{row.key ? (row.key.lastUsedAt ? when(row.key.lastUsedAt) : 'not yet') : '—'}</td>
                      <td>
                        {row.key && (
                          <button className="btn" type="button" disabled={busy} onClick={() => revokeFor(row)}>Revoke</button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </div>
  )
}
