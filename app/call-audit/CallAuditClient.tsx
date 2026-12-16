'use client'

// ← ADDED (new file): Call Audit page — the AI audit of every call, with
// filters (agent, date, score, red flags, AI disposition). Click a row for the
// scorecard, coaching tips and red flags. Data: getCallAudits (server).
import Link from 'next/link'
import { Fragment, useEffect, useMemo, useState } from 'react'
import { getCallAudits, type CallAuditFilters, type CallAuditPage, type CallAuditRow } from '../call-audit-actions'
import { AuditDetailsLoader, EmailBadge, flagLabel, scoreClass } from '../CallAuditDetails'
import { DISPOSITIONS } from '../../lib/dispositions'

// Calls with no real conversation — left out of the average score.
const NO_CONVERSATION = new Set(['No Answer', 'Voicemail', 'Hung up', 'Wrong Number', 'Disconnected Number', 'Offc Perm Closed'])

function localDay(offsetDays = 0): string {
  const d = new Date()
  d.setDate(d.getDate() + offsetDays)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}
/** "YYYY-MM-DD" on this computer's clock → ISO; `next` = the following midnight. */
function dayIso(day: string, next = false): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return null
  const d = new Date(`${day}T00:00`)
  if (next) d.setDate(d.getDate() + 1)
  return Number.isNaN(d.getTime()) ? null : d.toISOString()
}
function when(iso: string | null): string {
  if (!iso) return '—'
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? '—' : d.toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
}
function length(sec: number | null): string {
  if (sec === null || !Number.isFinite(sec)) return '—'
  return `${Math.floor(sec / 60)}:${String(Math.round(sec % 60)).padStart(2, '0')}`
}

export default function CallAuditClient({ personal, showCompany }: { personal: boolean; showCompany: boolean }) {
  const [fromDay, setFromDay] = useState(localDay(-6))
  const [toDay, setToDay] = useState(localDay(0))
  const [agentId, setAgentId] = useState('')
  const [score, setScore] = useState<CallAuditFilters['score']>('')
  const [redFlag, setRedFlag] = useState<CallAuditFilters['redFlag']>('')
  const [disposition, setDisposition] = useState('')
  const [result, setResult] = useState<{ key: string; page: CallAuditPage } | null>(null)
  const [open, setOpen] = useState<string | null>(null)
  const [agents, setAgents] = useState<Array<{ id: string; name: string }>>([])

  const filters: CallAuditFilters = useMemo(() => ({
    fromIso: dayIso(fromDay), toIso: dayIso(toDay, true), agentId: agentId || null, score, redFlag, disposition: disposition || null,
  }), [fromDay, toDay, agentId, score, redFlag, disposition])
  const key = JSON.stringify(filters)

  useEffect(() => {
    let active = true
    const timer = setTimeout(() => {
      getCallAudits(JSON.parse(key) as CallAuditFilters)
        .then((page) => {
          if (!active) return
          setResult({ key, page })
          if (page.agents.length) setAgents((prev) => (prev.length >= page.agents.length ? prev : page.agents))
        })
        .catch(() => { if (active) setResult({ key, page: { ok: false, message: 'Could not load call audits.', rows: [], truncated: false, agents: [], personal } }) })
    }, 250)
    return () => { active = false; clearTimeout(timer) }
  }, [key, personal])

  const loading = !result || result.key !== key
  const page = result?.page
  const rows: CallAuditRow[] = useMemo(() => page?.rows ?? [], [page])

  // Summary for the rows shown.
  const stats = useMemo(() => {
    const conversations = rows.filter((r) => r.aiDisposition && !NO_CONVERSATION.has(r.aiDisposition) && r.auditScore !== null)
    const avg = conversations.length ? Math.round(conversations.reduce((s, r) => s + (r.auditScore ?? 0), 0) / conversations.length) : null
    const compared = rows.filter((r) => r.agentDisposition && r.savedAfterCall)
    const matched = compared.filter((r) => r.agentDisposition?.toLowerCase() === r.aiDisposition?.toLowerCase()).length
    return {
      calls: rows.length,
      avg,
      conversations: conversations.length,
      withFlags: rows.filter((r) => r.redFlagCount > 0).length,
      compared: compared.length,
      matched,
      emails: rows.filter((r) => r.email).length,
    }
  }, [rows])

  const reset = () => { setFromDay(localDay(-6)); setToDay(localDay(0)); setAgentId(''); setScore(''); setRedFlag(''); setDisposition('') }
  const colSpan = 9 + (showCompany ? 1 : 0) + (personal ? 0 : 1)

  return (
    <div>
      <div className="report-filters" style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'flex-end', marginBottom: 14, padding: 14, border: '1px solid var(--border)', borderRadius: 'var(--radius-lg)' }}>
        <label className="filter-control"><span>From</span>
          <input type="date" className="input" value={fromDay} max={toDay || undefined} onChange={(e) => setFromDay(e.target.value)} />
        </label>
        <label className="filter-control"><span>To</span>
          <input type="date" className="input" value={toDay} min={fromDay || undefined} onChange={(e) => setToDay(e.target.value)} />
        </label>
        {!personal && (
          <label className="filter-control"><span>Agent</span>
            <select className="input" value={agentId} onChange={(e) => setAgentId(e.target.value)}>
              <option value="">All agents</option>
              {agents.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
            </select>
          </label>
        )}
        <label className="filter-control"><span>Audit score</span>
          <select className="input" value={score} onChange={(e) => setScore(e.target.value as CallAuditFilters['score'])}>
            <option value="">Any score</option>
            <option value="low">Below 50</option>
            <option value="mid">50 – 79</option>
            <option value="high">80 and above</option>
          </select>
        </label>
        <label className="filter-control"><span>Red flags</span>
          <select className="input" value={redFlag} onChange={(e) => setRedFlag(e.target.value as CallAuditFilters['redFlag'])}>
            <option value="">Any</option>
            <option value="any">With red flags</option>
            <option value="none">No red flags</option>
            <option value="rude">Rude</option>
            <option value="wrong_information">Wrong information</option>
            <option value="risky_promise">Risky promise</option>
            <option value="compliance_miss">Compliance miss</option>
          </select>
        </label>
        <label className="filter-control"><span>AI disposition</span>
          <select className="input" value={disposition} onChange={(e) => setDisposition(e.target.value)}>
            <option value="">All</option>
            {DISPOSITIONS.filter((d) => d !== 'New').map((d) => <option key={d} value={d}>{d}</option>)}
          </select>
        </label>
        <button type="button" className="btn" onClick={reset}>Reset</button>
      </div>

      {/* Summary */}
      {page?.ok && (
        <div style={{ display: 'flex', gap: 18, flexWrap: 'wrap', fontSize: 13, marginBottom: 12 }}>
          <span><strong>{stats.calls}</strong> audited call{stats.calls === 1 ? '' : 's'}</span>
          <span title="Average over real conversations only (No Answer, Voicemail, Hung up, Wrong / Disconnected Number and Office Closed are left out)">
            Average score: <strong>{stats.avg ?? '—'}</strong>{stats.conversations ? <span className="subtle"> ({stats.conversations} conversations)</span> : null}
          </span>
          <span>With red flags: <strong>{stats.withFlags}</strong></span>
          <span title="Calls whose worksheet was saved after the call">AI = agent disposition: <strong>{stats.compared ? `${stats.matched} of ${stats.compared}` : '—'}</strong></span>
          <span>Emails found: <strong>{stats.emails}</strong></span>
          {loading && <span className="subtle">Updating…</span>}
        </div>
      )}

      {loading && !page && <p className="subtle">Loading call audits…</p>}
      {page && !page.ok && <p className="subtle">{page.message}</p>}
      {page?.ok && page.truncated && <p className="subtle" style={{ fontSize: 12 }}>Showing the newest 500 calls — narrow the dates to see older ones.</p>}
      {page?.ok && rows.length === 0 && !loading && <p className="subtle">No audited calls match these filters.</p>}

      {rows.length > 0 && (
        <div style={{ overflowX: 'auto' }}>
          <table className="tbl" style={{ width: '100%' }}>
            <thead>
              <tr>
                <th>Call time</th>
                {!personal && <th>Agent</th>}
                {showCompany && <th>Company</th>}
                <th>Practice</th>
                <th>Length</th>
                <th>AI disposition</th>
                <th>Agent disposition</th>
                <th>Score</th>
                <th>Red flags</th>
                <th>Email</th>
                <th aria-label="Details" />
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const differs = r.agentDisposition && r.savedAfterCall && r.agentDisposition.toLowerCase() !== r.aiDisposition?.toLowerCase()
                const isOpen = open === r.callId
                return (
                  <Fragment key={r.callId}>
                    <tr>
                      <td style={{ whiteSpace: 'nowrap' }}>{when(r.startTime)}</td>
                      {!personal && <td>{r.agentName ?? '—'}</td>}
                      {showCompany && <td>{r.companyName ?? '—'}</td>}
                      <td>{r.practiceCode ? <Link href={`/practice/${encodeURIComponent(r.practiceCode)}`}>{r.practiceName ?? r.practiceCode}</Link> : (r.practiceName ?? 'Not in CRM')}</td>
                      <td>{length(r.durationSec)}</td>
                      <td>{r.aiDisposition ? <span className="badge badge-blue">{r.aiDisposition}</span> : '—'}</td>
                      <td title={r.agentDisposition && !r.savedAfterCall ? 'Saved before this call — the agent has not saved this call yet' : undefined}>
                        {r.agentDisposition
                          ? <span className={differs ? 'badge badge-amber' : 'badge badge-grey'}>{r.agentDisposition}{r.savedAfterCall ? '' : ' (earlier)'}</span>
                          : <span className="subtle">not saved</span>}
                      </td>
                      <td>{r.aiDisposition && NO_CONVERSATION.has(r.aiDisposition)
                        ? <span className="subtle" title="No real conversation">n/a</span>
                        : <span className={scoreClass(r.auditScore)}>{r.auditScore ?? '—'}</span>}</td>
                      <td>{r.redFlagCount > 0
                        ? r.redFlagTypes.map((t) => <span key={t} className="badge badge-red" style={{ marginRight: 4 }}>{flagLabel(t)}</span>)
                        : <span className="subtle">—</span>}</td>
                      <td>{r.email ? <span style={{ whiteSpace: 'nowrap' }}>{r.email} <EmailBadge status={r.emailStatus} /></span> : <span className="subtle">—</span>}</td>
                      <td>
                        <button type="button" className="btn" style={{ padding: '3px 10px', minHeight: 0, fontSize: 12 }}
                          onClick={() => setOpen(isOpen ? null : r.callId)} aria-expanded={isOpen}>
                          {isOpen ? 'Close' : 'Details'}
                        </button>
                      </td>
                    </tr>
                    {isOpen && (
                      <tr>
                        <td colSpan={colSpan} style={{ background: 'var(--surface-2)', padding: '12px 14px' }}>
                          {r.summary && <p style={{ margin: '0 0 8px', fontSize: 13 }}>{r.summary}</p>}
                          <OpenDetails callId={r.callId} />
                        </td>
                      </tr>
                    )}
                  </Fragment>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}

// Opens the details straight away.
function OpenDetails({ callId }: { callId: string }) {
  return <AuditDetailsLoader key={callId} callId={callId} startOpen />
}
