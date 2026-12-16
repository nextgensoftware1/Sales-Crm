'use client'

// ← ADDED (new file): RingCentral calls saved by App Connect, shown in the
// practice page's "Activity History & Call Logs" tab. Loads when the tab is
// first opened; each transcript loads only when someone clicks it.
import { useEffect, useState, type ReactNode } from 'react'
import { getCallTranscript, getPracticeCalls, type PracticeCall } from '../../practice-calls-actions'
import { AuditBlock } from '../../CallAuditDetails' // ← ADDED: AI call audit

function when(iso: string | null) {
  if (!iso) return '—'
  const date = new Date(iso)
  return Number.isNaN(date.getTime()) ? '—' : date.toLocaleString()
}

function duration(sec: number | null) {
  if (sec === null || sec === undefined) return '—'
  const m = Math.floor(sec / 60)
  const s = sec % 60
  return `${m}:${String(s).padStart(2, '0')}`
}

// "**bold**" inside a line → <strong>. No HTML is ever injected.
function inline(text: string): ReactNode[] {
  return text.split(/(\*\*[^*]+\*\*)/g).filter(Boolean).map((part, i) =>
    part.startsWith('**') && part.endsWith('**') ? <strong key={i}>{part.slice(2, -2)}</strong> : <span key={i}>{part}</span>)
}

// RingCentral's notes: a bold summary line, then short bold headings
// ("Recap", "Tasks", …) each followed by one item per line.
function Notes({ text }: { text: string }) {
  const out: ReactNode[] = []
  let items: string[] = []
  const flush = () => {
    if (items.length) out.push(<ul key={`ul-${out.length}`} style={{ margin: '4px 0 8px 18px', padding: 0 }}>{items.map((item, i) => <li key={i}>{inline(item)}</li>)}</ul>)
    items = []
  }
  let inSection = false
  for (const raw of text.split('\n')) {
    const line = raw.trim()
    if (!line) continue
    const whole = line.match(/^\*\*(.+)\*\*$/)
    if (whole && whole[1].length <= 40) {
      flush()
      out.push(<div key={`h-${out.length}`} style={{ fontWeight: 700, marginTop: 8 }}>{whole[1]}</div>)
      inSection = true
    } else if (inSection) {
      items.push(line.replace(/^[-*•]\s+/, ''))
    } else {
      flush()
      out.push(<p key={`p-${out.length}`} style={{ margin: '0 0 6px' }}>{inline(line)}</p>)
    }
  }
  flush()
  return <div style={{ fontSize: 13, lineHeight: 1.5 }}>{out}</div>
}

function Transcript({ text }: { text: string }) {
  return (
    <div style={{ fontSize: 13, lineHeight: 1.55, background: 'var(--surface-2, rgba(127,127,127,.08))', borderRadius: 6, padding: '10px 12px', marginTop: 6, maxHeight: 360, overflowY: 'auto' }}>
      {text.split('\n').filter((line) => line.trim()).map((line, i) => {
        const at = line.indexOf(':')
        return at > 0 && at < 40
          ? <div key={i}><strong>{line.slice(0, at)}:</strong>{line.slice(at + 1)}</div>
          : <div key={i}>{line}</div>
      })}
    </div>
  )
}

// ← CHANGED: exported for the Active Call pop-up. `worksheet` lets that page
// open transcripts under its own access rule; `startOpen` opens the transcript
// right away; `showNotes={false}` hides the notes (transcript view).
export function CallItem({ call, worksheet, startOpen = false, showNotes = true }: {
  call: PracticeCall
  worksheet?: { tenantId: string; practiceId: string }
  startOpen?: boolean
  showNotes?: boolean
}) {
  const autoOpen = startOpen && call.hasTranscript
  const [open, setOpen] = useState(autoOpen)
  const [loading, setLoading] = useState(autoOpen)
  const [transcript, setTranscript] = useState<string | null>(null)
  const [error, setError] = useState('')
  const wsTenant = worksheet?.tenantId
  const wsPractice = worksheet?.practiceId

  async function toggle() {
    if (open) { setOpen(false); return }
    setOpen(true)
    if (transcript !== null) return
    setLoading(true)
    setError('')
    const result = await getCallTranscript(call.id, worksheet)
    setLoading(false)
    if (!result.ok) { setError(result.message ?? 'Could not load the transcript.'); return }
    setTranscript(result.transcript)
  }

  // Load the transcript straight away when it starts open (Active Call → Transcript).
  useEffect(() => {
    if (!autoOpen) return
    let active = true
    const ctx = wsTenant && wsPractice ? { tenantId: wsTenant, practiceId: wsPractice } : undefined
    getCallTranscript(call.id, ctx).then((result) => {
      if (!active) return
      setLoading(false)
      if (!result.ok) setError(result.message ?? 'Could not load the transcript.')
      else setTranscript(result.transcript)
    }).catch(() => { if (active) { setLoading(false); setError('Could not load the transcript.') } })
    return () => { active = false }
  }, [autoOpen, call.id, wsTenant, wsPractice])

  return (
    <div className="lead-activity-row">
      <div style={{ fontSize: 13 }}>
        <strong style={{ color: 'var(--accent)' }}>{call.direction === 'Inbound' ? 'Inbound call' : 'Outbound call'}</strong>
        <span> · {duration(call.durationSec)}</span>
        {call.result && <span> · {call.result}</span>}
        {call.otherNumber && <span style={{ color: 'var(--muted)' }}> · {call.otherNumber}</span>}
      </div>
      <div style={{ fontSize: 12, color: 'var(--muted)', marginTop: 2 }}>
        {call.agentName ?? 'Unknown agent'} · {when(call.startTime)}
        {call.recordingLink && <> · <a href={call.recordingLink} target="_blank" rel="noopener noreferrer">Recording</a></>}
      </div>

      {showNotes && (
        <div style={{ marginTop: 8 }}>
          <div style={{ fontSize: 11, fontWeight: 700, letterSpacing: '.04em', textTransform: 'uppercase', color: 'var(--muted)' }}>AI notes</div>
          {call.notes ? <Notes text={call.notes} /> : <p className="subtle" style={{ fontSize: 13, margin: '2px 0 0' }}>No AI notes for this call.</p>}
          <AuditBlock callId={call.id} audit={call.audit} />{/* ← ADDED */}
        </div>
      )}

      {call.hasTranscript && (
        <div style={{ marginTop: 6 }}>
          <button className="btn" type="button" onClick={toggle} aria-expanded={open}>
            {open ? 'Hide transcript' : 'Show transcript'}
          </button>
          {open && loading && <p className="subtle" style={{ fontSize: 13 }}>Loading transcript…</p>}
          {open && error && <p style={{ fontSize: 13, color: 'var(--danger, #ef4444)' }}>{error}</p>}
          {open && transcript !== null && (transcript ? <Transcript text={transcript} /> : <p className="subtle" style={{ fontSize: 13 }}>The transcript is empty.</p>)}
        </div>
      )}
    </div>
  )
}

export default function PracticeCalls({ practiceCode }: { practiceCode: string }) {
  const [calls, setCalls] = useState<PracticeCall[] | null>(null)
  const [message, setMessage] = useState('')

  useEffect(() => {
    let active = true
    getPracticeCalls(practiceCode).then((result) => {
      if (!active) return
      setCalls(result.calls)
      setMessage(result.ok ? '' : result.message ?? 'Could not load RingCentral calls.')
    }).catch(() => { if (active) { setCalls([]); setMessage('Could not load RingCentral calls.') } })
    return () => { active = false }
  }, [practiceCode])

  return (
    <div className="lead-card" style={{ marginBottom: 16 }}>
      <h4>RingCentral calls</h4>
      {calls === null && <p className="lead-activity-empty">Loading saved calls…</p>}{/* ← CHANGED: read from Supabase, not RingCentral */}
      {message && <p className="lead-activity-empty">{message}</p>}
      {calls !== null && !message && calls.length === 0 && (
        <p className="lead-activity-empty">No RingCentral calls saved for this lead yet. Calls made through App Connect appear here.</p>
      )}
      {calls?.map((call) => <CallItem key={call.id} call={call} />)}
    </div>
  )
}
