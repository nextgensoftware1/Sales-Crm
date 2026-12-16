'use client'

// ← ADDED (new file): Active Call pop-up showing a lead's RingCentral calls —
// "Notes" (AI notes of every call) or "Transcript" (transcripts, newest open).
// Uses the same look and behaviour as the Worksheet details pop-up.
import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { X } from 'lucide-react'
import { getWorksheetCalls, type PracticeCall } from '../practice-calls-actions'
import { CallItem } from '../practice/[code]/PracticeCalls'
import type { WorksheetReportRow } from '../worksheet-reports-actions'
import { lockPageScroll, unlockPageScroll } from '../../lib/scroll-lock'
import { npiLabel } from '../../lib/npi-label'

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'

export default function CallInsightsModal({ row, mode, onClose }: {
  row: WorksheetReportRow
  mode: 'notes' | 'transcript'
  onClose: () => void
}) {
  const [calls, setCalls] = useState<PracticeCall[] | null>(null)
  const [message, setMessage] = useState('')
  const dialogRef = useRef<HTMLDivElement>(null)
  const title = row.providerName ?? row.practiceName

  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null
    lockPageScroll()
    dialogRef.current?.focus()
    return () => { unlockPageScroll(); opener?.focus?.() }
  }, [])

  // Escape closes; Tab stays inside the pop-up.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.preventDefault(); onClose(); return }
      if (e.key !== 'Tab' || !dialogRef.current) return
      const items = Array.from(dialogRef.current.querySelectorAll<HTMLElement>(FOCUSABLE))
      if (!items.length) return
      const first = items[0]
      const last = items[items.length - 1]
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus() }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus() }
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [onClose])

  useEffect(() => {
    let active = true
    getWorksheetCalls(row.tenantId, row.practiceId).then((result) => {
      if (!active) return
      setCalls(result.calls)
      setMessage(result.ok ? '' : result.message ?? 'Could not load RingCentral calls.')
    }).catch(() => { if (active) { setCalls([]); setMessage('Could not load RingCentral calls.') } })
    return () => { active = false }
  }, [row.tenantId, row.practiceId])

  const shown = mode === 'transcript' ? (calls ?? []).filter((c) => c.hasTranscript) : (calls ?? [])
  const worksheet = { tenantId: row.tenantId, practiceId: row.practiceId }

  return createPortal(
    <div className="wsm-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose() }}>
      <div className="wsm-dialog" role="dialog" aria-modal="true" aria-labelledby="cim-title" tabIndex={-1} ref={dialogRef}>
        <header className="wsm-head">
          <div className="wsm-head-text">
            <span className="wsm-kicker">{mode === 'notes' ? 'RingCentral AI notes' : 'RingCentral transcript'}</span>
            <h2 id="cim-title">{title}</h2>
            <div className="wsm-chips">
              <span className="wsm-chip mono">{npiLabel(row.practiceCode)}</span>
              {row.companyName && <span className="wsm-chip">{row.companyName}</span>}
            </div>
          </div>
          <button type="button" className="wsm-icon-btn" onClick={onClose} aria-label="Close"><X size={18} /></button>
        </header>

        <div className="wsm-body">
          <section className="wsm-section">
            {calls === null && <p className="subtle">Loading saved calls…</p>}{/* ← CHANGED: read from Supabase, not RingCentral */}
            {message && <p className="subtle">{message}</p>}
            {calls !== null && !message && shown.length === 0 && (
              <p className="subtle">{mode === 'notes' ? 'No RingCentral calls saved for this lead yet.' : 'No transcript saved for this lead yet.'}</p>
            )}
            {shown.map((call, index) => (
              <CallItem
                key={call.id}
                call={call}
                worksheet={worksheet}
                showNotes={mode === 'notes'}
                startOpen={mode === 'transcript' && index === 0}
              />
            ))}
          </section>
        </div>

        <footer className="wsm-foot">
          <span className="wsm-foot-meta">{calls && calls.length > 0 ? `${calls.length} call${calls.length === 1 ? '' : 's'} from App Connect` : ''}</span>
          <div className="wsm-foot-actions">
            <button type="button" className="btn" onClick={onClose}>Close</button>
          </div>
        </footer>
      </div>
    </div>,
    document.body,
  )
}
