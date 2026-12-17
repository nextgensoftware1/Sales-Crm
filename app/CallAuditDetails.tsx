'use client'

// AI call audit — shown under each RingCentral call (practice page, Active
// Call pop-up) and on the Call Audit page.
// ← CHANGED (v2): calls audited with the HBS rulebook show the service, call
// type, score band, FAILED, stage-by-stage results with the agent's words,
// red flags, wrong information, missed opportunities and recommendations.
// Calls audited with the old rules keep the old view.
//   <AuditBlock>    short result + "Show audit details" (loads on click)
//   <AuditDetails>  scorecard, coaching tips, red flags, email, callback
import { useEffect, useState } from 'react'
import { getCallAuditDetail, type CallAuditDetail } from './call-audit-actions'
import type { PracticeCallAudit } from './practice-calls-actions'

const FLAG_LABELS: Record<string, string> = {
  rude: 'Rude',
  wrong_information: 'Wrong information',
  risky_promise: 'Risky promise',
  compliance_miss: 'Compliance miss',
}
export const flagLabel = (type: string) => FLAG_LABELS[type] ?? type

// ← ADDED (v2): HBS score bands and call types
export function bandClass(band: string | null): string {
  switch ((band ?? '').toLowerCase()) {
    case 'excellent': case 'good': return 'badge badge-green'
    case 'acceptable': return 'badge badge-blue'
    case 'needs improvement': return 'badge badge-amber'
    case 'poor': return 'badge badge-red'
    default: return 'badge badge-grey'
  }
}
const CALL_TYPES: Record<string, string> = {
  live: 'Live call',
  voicemail: 'Voicemail',
  voicemail_no_message: 'Voicemail – No Message Left',
  no_conversation: 'No conversation',
}
export const callTypeLabel = (t: string | null) => (t ? CALL_TYPES[t] ?? t : '—')
export const isScoredType = (t: string | null) => t === 'live' || t === 'voicemail'
const NEXT_ACTION: Record<string, string> = { callback: 'Callback', appointment: 'Appointment', transfer: 'Transfer', send_info: 'Send information', other: 'Other', none: 'None' }

export function scoreClass(score: number | null): string {
  if (score === null) return 'badge badge-grey'
  return score >= 80 ? 'badge badge-green' : score >= 50 ? 'badge badge-amber' : 'badge badge-red'
}

const EMAIL_STATUS: Record<string, { text: string; cls: string }> = {
  valid: { text: 'valid', cls: 'badge badge-green' },
  unverified: { text: 'not verified', cls: 'badge badge-amber' },
  invalid: { text: 'invalid domain', cls: 'badge badge-red' },
}
export function EmailBadge({ status }: { status: string | null }) {
  const s = status ? EMAIL_STATUS[status] : null
  return s ? <span className={s.cls}>{s.text}</span> : null
}

const small = { fontSize: 11, fontWeight: 700, letterSpacing: '.04em', textTransform: 'uppercase' as const, color: 'var(--muted)' }
const RESULT: Record<string, { mark: string; color: string; label: string }> = {
  pass: { mark: '✓', color: 'var(--ok, #16a34a)', label: 'Pass' },
  fail: { mark: '✗', color: 'var(--danger, #ef4444)', label: 'Fail' },
  'n/a': { mark: '–', color: 'var(--muted)', label: 'Not applicable' },
}

const STAGE_MARK: Record<string, { mark: string; color: string; label: string }> = {
  full: { mark: '✓', color: 'var(--ok, #16a34a)', label: 'Full' },
  partial: { mark: '◐', color: 'var(--warn, #d97706)', label: 'Partial' },
  zero: { mark: '✗', color: 'var(--danger, #ef4444)', label: 'Zero' },
  'n/a': { mark: '–', color: 'var(--muted)', label: 'Not applicable' },
}

// ← ADDED (v2): audit against the HBS rulebook
function RulebookDetails({ audit }: { audit: CallAuditDetail }) {
  const callback = audit.callbackWall
    ? `${audit.callbackWall.replace('T', ' at ')}${audit.callbackZone ? ` (${audit.callbackZone})` : ''}`
    : null
  const scored = isScoredType(audit.callType)
  return (
    <div style={{ display: 'grid', gap: 12, fontSize: 13, lineHeight: 1.5 }}>
      {audit.criticalFail && (
        <div role="alert" style={{ padding: '8px 12px', borderRadius: 8, background: 'color-mix(in srgb, var(--danger, #ef4444) 12%, transparent)', color: 'var(--danger, #ef4444)', fontWeight: 700 }}>
          FAILED — critical compliance violation (see red flags). The call fails whatever its score.
        </div>
      )}

      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
        {audit.primaryService && <span className="badge badge-blue">{audit.primaryService}</span>}
        {audit.otherServices.map((sv) => <span key={sv} className="badge badge-grey">also: {sv}</span>)}
        <span className="badge badge-grey">{callTypeLabel(audit.callType)}</span>
        {audit.full && (scored
          ? <span className={bandClass(audit.qualityBand)}>{audit.callType === 'voicemail' ? 'Voicemail score' : 'Quality'} {audit.qualityScore ?? '—'}/100 · {audit.qualityBand ?? '—'}</span>
          : <span className="badge badge-grey">Not scored</span>)}
        {audit.inCrm === false && <span className="badge badge-amber" title="The number did not match a CRM lead: figures could not be verified">Not in CRM</span>}
      </div>

      <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap' }}>
        {audit.decisionMakerReached !== null && <span><span className="subtle">Decision maker reached:</span> {audit.decisionMakerReached ? 'Yes' : 'No'}</span>}
        {audit.interestScore !== null && <span><span className="subtle">Prospect interest:</span> {audit.interestScore}/100</span>}
        {audit.nextAction && audit.nextAction !== 'none' && <span><span className="subtle">Next action:</span> {NEXT_ACTION[audit.nextAction] ?? audit.nextAction}</span>}
        {callback && <span><span className="subtle">When:</span> {callback}</span>}
        {audit.callbackPromised && <span className="subtle">Agent promised a callback</span>}
        {audit.concernedPerson && <span><span className="subtle">Contact:</span> {audit.concernedPerson}</span>}
        {audit.directLine && <span><span className="subtle">Direct line:</span> {audit.directLine}</span>}
      </div>

      {audit.contacts.length > 0 && (
        <div><span className="subtle">Contacts collected:</span> {audit.contacts.map((c) => [c.name, c.role, c.phone].filter(Boolean).join(', ')).join(' · ')}</div>
      )}

      {audit.email && (
        <div>
          <span className="subtle">Email:</span> <strong>{audit.email}</strong> <EmailBadge status={audit.emailStatus} />
          {audit.emailConfidence !== null && <span className="subtle"> · confidence {Math.round(audit.emailConfidence * 100)}%</span>}
          {audit.emailOwner && <span className="subtle"> · {audit.emailOwner}</span>}
          {audit.emailClientWords && <div className="subtle" style={{ fontSize: 12 }}>Client said: “{audit.emailClientWords}”{audit.emailReadback === 'different' ? ' — the agent read it back differently' : audit.emailReadback === 'not_read_back' ? ' — not read back' : ''}</div>}
        </div>
      )}

      {audit.violations.length > 0 && (
        <div>
          <div style={small}>Red flags</div>
          <ul style={{ margin: '4px 0 0 18px', padding: 0, display: 'grid', gap: 4 }}>
            {audit.violations.map((v, i) => (
              <li key={i}>
                <span className={v.level === 'critical' ? 'badge badge-red' : 'badge badge-amber'}>{v.level === 'critical' ? 'Critical' : 'Serious'}</span>{' '}
                <strong>{v.text || v.id}</strong>{v.explanation ? ` — ${v.explanation}` : ''}
                {v.evidence && <div className="subtle" style={{ fontSize: 12 }}>Agent: “{v.evidence}”</div>}
              </li>
            ))}
          </ul>
        </div>
      )}

      {audit.wrongInfo.length > 0 && (
        <div>
          <div style={small}>Information to check</div>
          <ul style={{ margin: '4px 0 0 18px', padding: 0, display: 'grid', gap: 4 }}>
            {audit.wrongInfo.map((w, i) => (
              <li key={i}>
                <span className={w.status === 'wrong' ? 'badge badge-red' : 'badge badge-amber'}>{w.status === 'wrong' ? 'Wrong' : 'Requires review'}</span>{' '}
                “{w.statement}”{w.reason ? <span className="subtle"> — {w.reason}</span> : null}
              </li>
            ))}
          </ul>
        </div>
      )}

      {audit.stages.length > 0 && (
        <div>
          <div style={small}>{audit.callType === 'voicemail' ? 'Voicemail checklist' : 'Call stages'}</div>
          <table className="tbl" style={{ width: '100%', marginTop: 4 }}>
            <thead>
              <tr><th style={{ width: 28 }} aria-label="Result" /><th>Stage</th><th style={{ whiteSpace: 'nowrap' }}>Points</th><th>Reason and agent&apos;s words</th></tr>
            </thead>
            <tbody>
              {audit.stages.map((st) => {
                const m = STAGE_MARK[st.result] ?? STAGE_MARK['n/a']
                return (
                  <tr key={st.id}>
                    <td style={{ color: m.color, fontWeight: 700 }} title={m.label} aria-label={m.label}>{m.mark}</td>
                    <td>{st.name}</td>
                    <td style={{ whiteSpace: 'nowrap' }}>{st.result === 'n/a' ? <span className="subtle">n/a</span> : `${st.earned}/${st.points}`}</td>
                    <td>
                      {st.reason}
                      {st.evidence && <div className="subtle" style={{ fontSize: 12 }}>“{st.evidence}”</div>}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
          <p className="subtle" style={{ fontSize: 11, margin: '4px 0 0' }}>Score = points earned ÷ points of the stages that applied × 100. Stages marked n/a are left out.</p>
        </div>
      )}

      {audit.missedOpportunities.length > 0 && (
        <div>
          <div style={small}>Missed opportunities</div>
          <ul style={{ margin: '4px 0 0 18px', padding: 0 }}>{audit.missedOpportunities.map((m, i) => <li key={i}>{m}</li>)}</ul>
        </div>
      )}
      {audit.recommendations.length > 0 && (
        <div>
          <div style={small}>Recommendations</div>
          <ol style={{ margin: '4px 0 0 18px', padding: 0 }}>{audit.recommendations.map((t, i) => <li key={i}>{t}</li>)}</ol>
        </div>
      )}
      {audit.objections.length > 0 && <div><span className="subtle">Objections:</span> {audit.objections.join(' · ')}</div>}

      {!audit.full
        ? <p className="subtle" style={{ fontSize: 12, margin: 0 }}>Scores, stages and coaching are shown only to managers and the agent who made the call.</p>
        : <p className="subtle" style={{ fontSize: 11, margin: 0 }}>Audited with HBS rulebook {audit.rulebookVersion}.</p>}
    </div>
  )
}

export function AuditDetails({ audit }: { audit: CallAuditDetail }) {
  if (audit.rulebookVersion) return <RulebookDetails audit={audit} /> // ← ADDED (v2)
  const callback = audit.callbackWall
    ? `${audit.callbackWall.replace('T', ' at ')}${audit.callbackZone ? ` (${audit.callbackZone})` : ''}`
    : null
  return (
    <div style={{ display: 'grid', gap: 10, fontSize: 13, lineHeight: 1.5 }}>
      <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap' }}>
        {audit.concernedPerson && <span><span className="subtle">Contact:</span> {audit.concernedPerson}</span>}
        {audit.decisionMakerReached !== null && <span><span className="subtle">Decision maker reached:</span> {audit.decisionMakerReached ? 'Yes' : 'No'}</span>}
        {audit.disposition === 'Voicemail' && audit.voicemailMessageLeft !== null && (
          <span><span className="subtle">Message left:</span> {audit.voicemailMessageLeft ? 'Yes' : 'No'}</span>
        )}
        {callback && <span><span className="subtle">Callback:</span> {callback}</span>}
        {audit.directLine && <span><span className="subtle">Direct line:</span> {audit.directLine}</span>}
        {audit.interestScore !== null && <span><span className="subtle">Interest:</span> {audit.interestScore}/100</span>}
      </div>

      {audit.email && (
        <div>
          <span className="subtle">Email:</span> <strong>{audit.email}</strong> <EmailBadge status={audit.emailStatus} />
          {audit.emailConfidence !== null && <span className="subtle"> · confidence {Math.round(audit.emailConfidence * 100)}%</span>}
          {audit.emailOwner && <span className="subtle"> · {audit.emailOwner}</span>}
          {audit.emailClientWords && <div className="subtle" style={{ fontSize: 12 }}>Client said: “{audit.emailClientWords}”{audit.emailReadback === 'different' ? ' — the agent read it back differently' : audit.emailReadback === 'not_read_back' ? ' — not read back' : ''}</div>}
        </div>
      )}

      {audit.objections.length > 0 && (
        <div><span className="subtle">Objections:</span> {audit.objections.join(' · ')}</div>
      )}

      {audit.redFlags.length > 0 && (
        <div>
          <div style={small}>Red flags</div>
          <ul style={{ margin: '4px 0 0 18px', padding: 0 }}>
            {audit.redFlags.map((f, i) => <li key={i}><span className="badge badge-red">{flagLabel(f.type)}</span> {f.note}</li>)}
          </ul>
        </div>
      )}

      {audit.scorecard.length > 0 && (
        <div>
          <div style={small}>Scorecard</div>
          <table className="tbl" style={{ width: '100%', marginTop: 4 }}>
            <tbody>
              {audit.scorecard.map((item) => {
                const r = RESULT[item.result]
                return (
                  <tr key={item.key}>
                    <td style={{ width: 28, color: r.color, fontWeight: 700 }} aria-label={r.label} title={r.label}>{r.mark}</td>
                    <td style={{ whiteSpace: 'nowrap' }}>{item.label}</td>
                    <td className="subtle">{item.note}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}

      {audit.coachingTips.length > 0 && (
        <div>
          <div style={small}>Coaching tips</div>
          <ol style={{ margin: '4px 0 0 18px', padding: 0 }}>{audit.coachingTips.map((t, i) => <li key={i}>{t}</li>)}</ol>
        </div>
      )}

      {!audit.full && <p className="subtle" style={{ fontSize: 12, margin: 0 }}>Scores and coaching are shown only to managers and the agent who made the call.</p>}
    </div>
  )
}

/** Loads and shows the full audit of one call when asked. */
export function AuditDetailsLoader({ callId, startOpen = false }: { callId: string; startOpen?: boolean }) {
  const [state, setState] = useState<{ loading: boolean; error: string; audit: CallAuditDetail | null; loaded: boolean }>({ loading: startOpen, error: '', audit: null, loaded: false })
  const [open, setOpen] = useState(startOpen)
  // Opened from the start (Call Audit page): load once.
  useEffect(() => {
    if (!startOpen) return
    let active = true
    getCallAuditDetail(callId)
      .then((r) => { if (active) setState({ loading: false, loaded: true, audit: r.audit, error: r.ok ? '' : r.message ?? 'Could not load the audit.' }) })
      .catch(() => { if (active) setState({ loading: false, loaded: false, audit: null, error: 'Could not load the audit.' }) })
    return () => { active = false }
  }, [startOpen, callId])
  const toggle = () => {
    const next = !open
    setOpen(next)
    if (next && !state.loaded && !state.loading) {
      setState((s) => ({ ...s, loading: true, error: '' }))
      getCallAuditDetail(callId)
        .then((r) => setState({ loading: false, loaded: true, audit: r.audit, error: r.ok ? '' : r.message ?? 'Could not load the audit.' }))
        .catch(() => setState({ loading: false, loaded: false, audit: null, error: 'Could not load the audit.' }))
    }
  }
  return (
    <div>
      <button type="button" className="btn" onClick={toggle} aria-expanded={open} style={{ padding: '3px 10px', minHeight: 0, fontSize: 12 }}>
        {open ? 'Hide audit details' : 'Show audit details'}
      </button>
      {open && (
        <div style={{ marginTop: 8 }}>
          {state.loading && <p className="subtle" style={{ fontSize: 13 }}>Loading audit…</p>}
          {state.error && <p style={{ fontSize: 13, color: 'var(--danger, #ef4444)' }}>{state.error}</p>}
          {state.audit && <AuditDetails audit={state.audit} />}
        </div>
      )}
    </div>
  )
}

/** Short audit result under a call, with the details on click. */
export function AuditBlock({ callId, audit }: { callId: string; audit: PracticeCallAudit | null }) {
  const head = <div style={small}>AI audit</div>
  if (!audit || audit.status === 'pending' || audit.status === 'processing') {
    return <div style={{ marginTop: 8 }}>{head}<p className="subtle" style={{ fontSize: 13, margin: '2px 0 0' }}>Waiting — calls are audited every 5 minutes once RingCentral&apos;s transcript arrives.</p></div>
  }
  if (audit.status === 'skipped') {
    return <div style={{ marginTop: 8 }}>{head}<p className="subtle" style={{ fontSize: 13, margin: '2px 0 0' }}>Not audited — the call was shorter than 20 seconds.</p></div>
  }
  if (audit.status === 'failed') {
    return <div style={{ marginTop: 8 }}>{head}<p style={{ fontSize: 13, margin: '2px 0 0', color: 'var(--danger, #ef4444)' }}>The AI could not analyse this call (tried 3 times).</p></div>
  }
  if (audit.mode === 'email_only') {
    return (
      <div style={{ marginTop: 8 }}>
        {head}
        <p style={{ fontSize: 13, margin: '2px 0 0' }}>
          Short call — email check only: {audit.email ? <><strong>{audit.email}</strong> <EmailBadge status={audit.emailStatus} /></> : <span className="subtle">no email given</span>}
        </p>
      </div>
    )
  }
  if (audit.rulebookVersion) {
    // ← ADDED (v2): HBS rulebook short form
    const scored = isScoredType(audit.callType)
    return (
      <div style={{ marginTop: 8 }}>
        {head}
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center', margin: '4px 0' }}>
          {audit.criticalFail && <span className="badge badge-red">FAILED</span>}
          {audit.disposition && <span className="badge badge-blue">{audit.disposition}</span>}
          {audit.service && audit.service !== 'Not identified' && <span className="badge badge-grey">{audit.service}</span>}
          <span className="badge badge-grey">{callTypeLabel(audit.callType)}</span>
          {audit.qualityBand !== null && (scored
            ? <span className={bandClass(audit.qualityBand)}>{audit.auditScore ?? '—'}/100 · {audit.qualityBand}</span>
            : null)}
          {(audit.redFlagCount ?? 0) > 0 && <span className="badge badge-red">{audit.redFlagCount} red flag{audit.redFlagCount === 1 ? '' : 's'}</span>}
          {audit.email && <span style={{ fontSize: 12 }}>✉ {audit.email} <EmailBadge status={audit.emailStatus} /></span>}
        </div>
        {audit.summary && <p style={{ fontSize: 13, margin: '0 0 6px' }}>{audit.summary}</p>}
        <AuditDetailsLoader callId={callId} />
      </div>
    )
  }
  return (
    <div style={{ marginTop: 8 }}>
      {head}
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center', margin: '4px 0' }}>
        {audit.disposition && <span className="badge badge-blue">{audit.disposition}</span>}
        {audit.auditScore !== null && <span className={scoreClass(audit.auditScore)}>Score {audit.auditScore}/100</span>}
        {(audit.redFlagCount ?? 0) > 0 && <span className="badge badge-red">{audit.redFlagCount} red flag{audit.redFlagCount === 1 ? '' : 's'}</span>}
        {audit.email && <span style={{ fontSize: 12 }}>✉ {audit.email} <EmailBadge status={audit.emailStatus} /></span>}
      </div>
      {audit.summary && <p style={{ fontSize: 13, margin: '0 0 6px' }}>{audit.summary}</p>}
      <AuditDetailsLoader callId={callId} />
    </div>
  )
}
