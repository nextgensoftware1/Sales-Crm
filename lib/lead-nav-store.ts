// ← ADDED (new file) — keeps the Leads Engine's filtered list ("1 / 79") in
// this browser, so the Practice page's Previous / Next / count stay on that
// list until the user changes or clears the filter.
//
// Why: the same list is also kept in the server's memory (lib/lead-snapshots),
// but that copy disappears after 30 minutes, when newer lists push it out, or
// when a request lands on a different server (Vercel). The page then fell back
// to the whole pool — e.g. after saving a worksheet. The browser copy does not
// expire like that.
//
// Stored in localStorage under 'lead-nav:<id>' (the last 5 lists only) and
// cleared at sign-in / sign-out (lib/reset-saved-filters.ts), so the next
// person on a shared computer never sees it. Every access is guarded: if
// storage is unavailable, the page simply works as before.

const PREFIX = 'lead-nav:'
const INDEX_KEY = 'lead-nav-index'
const KEEP = 5
const ID_RE = /^[0-9a-f-]{36}$/i

function storage(): Storage | null {
  try { return typeof window === 'undefined' ? null : window.localStorage } catch { return null }
}

/** Save the ordered lead codes of one filtered list. */
export function saveLeadNav(navId: string, codes: string[]): void {
  const s = storage()
  if (!s || !ID_RE.test(navId) || !Array.isArray(codes) || !codes.length) return
  try {
    const key = PREFIX + navId
    if (s.getItem(key) !== null) return // same list already saved
    let index: string[] = []
    try { index = JSON.parse(s.getItem(INDEX_KEY) ?? '[]') } catch { index = [] }
    if (!Array.isArray(index)) index = []
    index = index.filter((id) => typeof id === 'string' && id !== navId)
    while (index.length >= KEEP) s.removeItem(PREFIX + index.shift())
    s.setItem(key, JSON.stringify(codes))
    s.setItem(INDEX_KEY, JSON.stringify([...index, navId]))
  } catch { /* storage full or blocked: the server copy is still used */ }
}

/** The saved list as stored text (stable value for useSyncExternalStore), or null. */
export function readLeadNavRaw(navId: string | null | undefined): string | null {
  const s = storage()
  if (!s || !navId || !ID_RE.test(navId)) return null
  try { return s.getItem(PREFIX + navId) } catch { return null }
}

/** Parse what readLeadNavRaw returned. */
export function parseLeadNav(raw: string | null): string[] | null {
  if (!raw) return null
  try {
    const codes = JSON.parse(raw)
    return Array.isArray(codes) && codes.every((c) => typeof c === 'string') ? codes : null
  } catch { return null }
}
