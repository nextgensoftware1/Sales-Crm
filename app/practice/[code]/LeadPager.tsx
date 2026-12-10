'use client'

// ← ADDED (new file) — the Practice page's Previous / count / Next.
//
// The server works out the pager as before. When the lead was opened from the
// Leads Engine and this browser saved that filtered list (lib/lead-nav-store),
// the saved list is used instead — so after saving a worksheet (or 30+ minutes
// later, or on another server) the pager stays on the agent's filter
// ("2 / 79"), never jumping to the whole pool. Nothing changes until the user
// changes or clears the filter on the Leads Engine.

import Link from 'next/link'
import { useMemo, useSyncExternalStore } from 'react'
import { readLeadNavRaw, parseLeadNav } from '../../../lib/lead-nav-store'

const subscribe = (onChange: () => void) => {
  window.addEventListener('storage', onChange)
  return () => window.removeEventListener('storage', onChange)
}

const Arrow = ({ dir }: { dir: 'prev' | 'next' }) => (
  <svg aria-hidden="true" focusable="false" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
    <path d={dir === 'prev' ? 'm15 18-6-6 6-6' : 'm9 18 6-6-6-6'} />
  </svg>
)

export default function LeadPager({ currentCode, navId, navQuery, serverPrevHref, serverNextHref, serverCount }: {
  currentCode: string
  /** The Leads Engine list id (only when opened from the Leads Engine). */
  navId: string | null
  /** The query kept on Previous / Next (from=leads&snapshot=…&nav=…&pool=…&pos=…). */
  navQuery: string
  serverPrevHref: string | null
  serverNextHref: string | null
  serverCount: string
}) {
  const raw = useSyncExternalStore(subscribe, () => readLeadNavRaw(navId), () => null)
  const saved = useMemo(() => {
    const codes = parseLeadNav(raw)
    const index = codes ? codes.indexOf(currentCode) : -1
    if (!codes || index < 0) return null
    const href = (position: number) => {
      const params = new URLSearchParams(navQuery.startsWith('?') ? navQuery.slice(1) : navQuery)
      params.set('pos', String(position))
      return `/practice/${encodeURIComponent(codes[position])}?${params.toString()}`
    }
    return {
      prev: index > 0 ? href(index - 1) : null,
      next: index < codes.length - 1 ? href(index + 1) : null,
      count: `${index + 1} / ${codes.length}`,
    }
  }, [raw, currentCode, navQuery])

  const prev = saved ? saved.prev : serverPrevHref
  const next = saved ? saved.next : serverNextHref
  const count = saved ? saved.count : serverCount

  return (
    <div className="lead-pager">
      {prev
        ? <Link prefetch={false} href={prev} title="Previous Lead"><Arrow dir="prev" /></Link>
        : <span className="lead-pager-disabled"><Arrow dir="prev" /></span>}
      <span className="lead-pager-count">{count}</span>
      {next
        ? <Link prefetch={false} href={next} title="Next Lead"><Arrow dir="next" /></Link>
        : <span className="lead-pager-disabled"><Arrow dir="next" /></span>}
    </div>
  )
}
