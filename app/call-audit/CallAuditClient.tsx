'use client'

// Call Audit page — the AI audit of every call. Click a row for the details.
// Data: getCallAudits (server).
// ← CHANGED (v2, HBS rulebook):
//   * columns: Service, Call type, Score + band (Excellent … Poor), FAILED,
//     red flags by level, Review (wrong info / requires review / worksheet
//     differs / callback not saved)
//   * filters: service, call type, band, red flag (any / none / critical /
//     one flag), needs review — plus date, agent, AI disposition as before
//   * averages: live calls and voicemails kept separate
//   * calls audited with the old rules show "old rules" until re-audited
import Link from 'next/link'
import { Fragment, useEffect, useMemo, useState } from 'react'
import { getCallAudits, type AuditOptions, type CallAuditFilters, type CallAuditPage, type CallAuditRow } from '../call-audit-actions'
import { AuditDetailsLoader, EmailBadge, bandClass, callTypeLabel, isScoredType } from '../CallAuditDetails'
import { DISPOSITIONS } from '../../lib/dispositions'

const BANDS = ['Excellent', 'Good', 'Acceptable', 'Needs improvement', 'Poor'] // ← ADDED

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
const avg = (list: number[]) => (list.length ? Math.round(list.reduce((s, n) => s + n, 0) / list.length) : null)

export default function CallAuditClient({ personal, showCompany, options }: { personal: boolean; showCompany: boolean; options: AuditOptions }) { // ← CHANGED: + options
  const [fromDay, setFromDay] = useState(localDay(-6))
  const [toDay, setToDay] = useState(localDay(0))
  const [agentId, setAgentId] = useState('')
  const [service, setService] = useState('')                                   // ← ADDED
  const [callType, setCallType] = useState<CallAuditFilters['callType']>('')    // ← ADDED
  const [band, setBand] = useState('')                                         // ← CHANGED (was score bucket)
  const [redFlag, setRedFlag] = useState('')
  const [review, setReview] = useState<CallAuditFilters['review']>('')          // ← ADDED
  const [disposition, setDisposition] = useState('')
  const [result, setResult] = useState<{ key: string; page: CallAuditPage } | null>(null)
  const [open, setOpen] = useState<string | null>(null)
  const [agents, setAgents] = useState<Array<{ id: string; name: string }>>([])

  const filters: CallAuditFilters = useMemo(() => ({
    fromIso: dayIso(fromDay), toIso: dayIso(toDay, true), agentId: agentId || null,
    service: service || null, callType, band: band || null, redFlag: redFlag || null, review, disposition: disposition || null,
  }), [fromDay, toDay, agentId, service, callType, band, redFlag, review, disposition])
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

  // ← CHANGED (v2): summary — live and voicemail averages kept separate.
  const stats = useMemo(() => {
    const v2 = rows.filter((r) => r.rulebookVersion)
    const live = v2.filter((r) => r.callType === 'live' && r.qualityScore !== null).map((r) => r.qualityScore as number)
    const vm = v2.filter((r) => r.callType === 'voicemail' && r.qualityScore !== null).map((r) => r.qualityScore as number)
    const compared = rows.filter((r) => r.agentDisposition && r.savedAfterCall)
    const matched = compared.filter((r) => r.agentDisposition?.toLowerCase() === r.aiDisposition?.toLowerCase()).length
    return {
      calls: rows.length,
      oldRules: rows.length - v2.length,
      liveAvg: avg(live), liveCount: live.length,
      vmAvg: avg(vm), vmCount: vm.length,
      failed: v2.filter((r) => r.criticalFail).length,
      withFlags: rows.filter((r) => r.redFlagCount > 0).length,
      needsReview: v2.filter((r) => r.wrongCount > 0 || r.reviewCount > 0 || r.worksheetDiffers || r.callbackNotRecorded).length,
      compared: compared.length,
      matched,
    }
  }, [rows])

  const reset = () => {
    setFromDay(localDay(-6)); setToDay(localDay(0)); setAgentId(''); setService(''); setCallType('')
    setBand(''); setRedFlag(''); setReview(''); setDisposition('')
  }
  const colSpan = 11 + (showCompany ? 1 : 0) + (personal ? 0 : 1)
  const flagText = useMemo(() => new Map(options.flags.map((f) => [f.id, f.text])), [options.flags])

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
        {/* ← ADDED (v2) */}
        <label className="filter-control"><span>Service</span>
          <select className="input" value={service} onChange={(e) => setService(e.target.value)}>
            <option value="">All services</option>
            {options.services.map((sv) => <option key={sv} value={sv}>{sv}</option>)}
          </select>
        </label>
        <label className="filter-control"><span>Call type</span>
          <select className="input" value={callType} onChange={(e) => setCallType(e.target.value as CallAuditFilters['callType'])}>
            <option value="">All</option>
            <option value="live">Live calls</option>
            <option value="voicemail">Voicemails left</option>
            <option value="not_scored">Not scored</option>
          </select>
        </label>
        <label className="filter-control"><span>Score band</span>
          <select className="input" value={band} onChange={(e) => setBand(e.target.value)}>
            <option value="">Any</option>
            {BANDS.map((b) => <option key={b} value={b}>{b}</option>)}
          </select>
        </label>
        <label className="filter-control"><span>Red flags</span>
          <select className="input" value={redFlag} onChange={(e) => setRedFlag(e.target.value)}>
            <option value="">Any</option>
            <option value="any">With red flags</option>
            <option value="none">No red flags</option>
            <option value="critical">FAILED (critical)</option>
            {options.flags.map((f) => <option key={f.id} value={f.id}>{f.level === 'critical' ? 'Critical: ' : 'Serious: '}{f.text}</option>)}
          </select>
        </label>
        <label className="filter-control"><span>Review</span>
          <select className="input" value={review} onChange={(e) => setReview(e.target.value as CallAuditFilters['review'])}>
            <option value="">All calls</option>
            <option value="any">Needs review</option>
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
          <span><strong>{stats.calls}</strong> audited call{stats.calls === 1 ? '' : 's'}{stats.oldRules ? <span className="subtle"> ({stats.oldRules} still on old rules)</span> : null}</span>
          <span>Live call average: <strong>{stats.liveAvg ?? '—'}</strong>{stats.liveCount ? <span className="subtle"> ({stats.liveCount})</span> : null}</span>
          <span>Voicemail average: <strong>{stats.vmAvg ?? '—'}</strong>{stats.vmCount ? <span className="subtle"> ({stats.vmCount})</span> : null}</span>
          <span>FAILED: <strong>{stats.failed}</strong></span>
          <span>With red flags: <strong>{stats.withFlags}</strong></span>
          <span title="Wrong or unverifiable information, worksheet differs from the audit, or a promised callback not saved">Needs review: <strong>{stats.needsReview}</strong></span>
          <span title="Calls whose worksheet was saved after the call">AI = agent disposition: <strong>{stats.compared ? `${stats.matched} of ${stats.compared}` : '—'}</strong></span>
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
                <th>Service</th>{/* ← ADDED */}
                <th>Call type</th>{/* ← ADDED */}
                <th>Score</th>
                <th>AI disposition</th>
                <th>Agent disposition</th>
                <th>Red flags</th>
                <th>Review</th>{/* ← ADDED */}
                <th aria-label="Details" />
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const isOpen = open === r.callId
                const critical = r.violations.filter((v) => v.level === 'critical').length
                const serious = r.violations.length - critical
                const reviewNotes = [
                  r.wrongCount ? `${r.wrongCount} wrong` : '',
                  r.reviewCount ? `${r.reviewCount} to verify` : '',
                  r.worksheetDiffers ? 'worksheet differs' : '',
                  r.callbackNotRecorded ? 'callback not saved' : '',
                ].filter(Boolean)
                return (
                  <Fragment key={r.callId}>
                    <tr>
                      <td style={{ whiteSpace: 'nowrap' }}>{when(r.startTime)}</td>
                      {!personal && <td>{r.agentName ?? '—'}</td>}
                      {showCompany && <td>{r.companyName ?? '—'}</td>}
                      <td>{r.practiceCode ? <Link href={`/practice/${encodeURIComponent(r.practiceCode)}`}>{r.practiceName ?? r.practiceCode}</Link> : <span className="subtle">{r.practiceName ?? 'Not in CRM'}</span>}</td>
                      <td>{length(r.durationSec)}</td>
                      <td>{r.service && r.service !== 'Not identified' ? r.service : <span className="subtle">—</span>}</td>
                      <td style={{ whiteSpace: 'nowrap' }}>{r.rulebookVersion ? callTypeLabel(r.callType) : <span className="subtle">—</span>}</td>
                      <td style={{ whiteSpace: 'nowrap' }}>
                        {!r.rulebookVersion
                          ? <span className="subtle" title="Audited with the old rules — will be re-audited">old rules</span>
                          : isScoredType(r.callType)
                            ? <span className={bandClass(r.qualityBand)} title={r.qualityBand ?? undefined}>{r.qualityScore ?? '—'} · {r.qualityBand ?? '—'}</span>
                            : <span className="subtle" title="No conversation or no voicemail message — not scored">N/A</span>}
                        {r.criticalFail && <> <span className="badge badge-red">FAILED</span></>}
                      </td>
                      <td>{r.aiDisposition ? <span className="badge badge-blue">{r.aiDisposition}</span> : '—'}</td>
                      <td title={r.agentDisposition && !r.savedAfterCall ? 'Saved before this call — the agent has not saved this call yet' : undefined}>
                        {r.agentDisposition
                          ? <span className={r.worksheetDiffers ? 'badge badge-amber' : 'badge badge-grey'}>{r.agentDisposition}{r.savedAfterCall ? '' : ' (earlier)'}</span>
                          : <span className="subtle">not saved</span>}
                      </td>
                      <td style={{ whiteSpace: 'nowrap' }} title={r.violations.map((v) => flagText.get(v.id) ?? v.id).join('\n') || undefined}>
                        {r.rulebookVersion
                          ? (r.violations.length
                            ? <>{critical > 0 && <span className="badge badge-red">{critical} critical</span>} {serious > 0 && <span className="badge badge-amber">{serious} serious</span>}</>
                            : <span className="subtle">—</span>)
                          : (r.redFlagCount > 0 ? <span className="badge badge-grey">{r.redFlagCount}</span> : <span className="subtle">—</span>)}
                      </td>
                      <td style={{ fontSize: 12 }}>{reviewNotes.length ? <span className="badge badge-amber" title={reviewNotes.join(', ')}>{reviewNotes.join(' · ')}</span> : <span className="subtle">—</span>}</td>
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
                          {r.email && <p style={{ margin: '0 0 8px', fontSize: 13 }}>✉ {r.email} <EmailBadge status={r.emailStatus} /></p>}
                          {r.callbackNotRecorded && <p style={{ margin: '0 0 8px', fontSize: 13, color: 'var(--warn, #d97706)' }}>The agent promised a callback on this call, but no callback is saved on the worksheet (HBS rule: promising a callback without recording it).</p>}
                          {r.worksheetDiffers && <p style={{ margin: '0 0 8px', fontSize: 13, color: 'var(--warn, #d97706)' }}>Requires review: the agent saved “{r.agentDisposition}”, the audit found “{r.aiDisposition}”.</p>}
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
