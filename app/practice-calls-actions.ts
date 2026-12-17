'use server'

// ← ADDED (new file): RingCentral calls (from App Connect) for the practice
// page — call details, RingCentral's AI notes, and the transcript.
//
// rc_calls / call_transcripts are readable only with the service role, so
// every action first checks, with the signed-in user's own session, that the
// user may open this lead (the same rule as saving its worksheet), and then
// reads only their own company's calls (Super Admin: every company's).
import { createSupabaseServer, getCurrentUser, getCurrentProfile } from '../lib/supabase-server'
import { createSupabaseAdmin } from '../lib/supabase-admin'
import { authorizePractice } from '../lib/lead-access'

export type PracticeCall = {
  id: string
  startTime: string | null
  direction: string | null
  otherNumber: string | null
  durationSec: number | null
  result: string | null
  agentName: string | null
  recordingLink: string | null
  notes: string | null          // RingCentral AI notes (summary, recap, tasks)
  hasTranscript: boolean
  audit: PracticeCallAudit | null // ← ADDED: the AI call audit, short form (details load on click)
}

// ← ADDED: the AI audit of one call, short form. Scores are null when the
// viewer is another agent (only managers and the call's own agent see them).
export type PracticeCallAudit = {
  status: string                 // pending / processing / done / failed / skipped
  mode: string                   // audit / email_only / skipped
  disposition: string | null
  summary: string | null
  auditScore: number | null
  redFlagCount: number | null
  email: string | null
  emailStatus: string | null
  // ← ADDED (v2, HBS rulebook). rulebookVersion null = audited with the old rules.
  rulebookVersion: string | null
  service: string | null
  callType: string | null
  qualityBand: string | null      // null for other agents' calls
  criticalFail: boolean | null    // null for other agents' calls
}
type Viewer = { id: string; fullAudit: (agentUserId: string | null) => boolean } // ← ADDED

type CallRow = {
  id: string
  start_time: string | null
  direction: string | null
  from_number: string | null
  to_number: string | null
  duration_sec: number | null
  result: string | null
  recording_link: string | null
  agent_user_id: string | null
  call_transcripts: Array<{ source: string; ai_summary: string | null }> | null
}

async function signedIn() {
  const { data: { user } } = await getCurrentUser()
  if (!user) return null
  const { data: me } = await getCurrentProfile(user.id)
  if (!me || me.status !== 'active') return null
  return me
}

function adminClient() {
  try { return createSupabaseAdmin() } catch { return null }
}

// The ids of every copy of this practice (company copies and the Platform copy).
async function practiceCopyIds(admin: NonNullable<ReturnType<typeof adminClient>>, practiceCode: string) {
  const { data } = await admin.from('master_practices').select('id').eq('practice_code', practiceCode)
  return ((data ?? []) as Array<{ id: string }>).map((row) => row.id)
}

type Admin = NonNullable<ReturnType<typeof adminClient>>

// ← ADDED: shared by the practice page and Active Call. tenantId null = every company (Super Admin).
async function loadCalls(admin: Admin, copyIds: string[], tenantId: string | null, viewer: Viewer): Promise<{ ok: boolean; message?: string; calls: PracticeCall[] }> { // ← CHANGED: + viewer
  let query = admin
    .from('rc_calls')
    // Notes are short and come with the list; transcripts are loaded only
    // when someone opens one (getCallTranscript).
    .select('id, start_time, direction, from_number, to_number, duration_sec, result, recording_link, agent_user_id, call_transcripts(source, ai_summary)')
    .in('practice_id', copyIds)
    .order('start_time', { ascending: false, nullsFirst: false })
    .limit(50)
  if (tenantId) query = query.eq('tenant_id', tenantId)
  const { data, error } = await query
  if (error) return { ok: false, message: 'Could not load RingCentral calls.', calls: [] }
  const rows = (data ?? []) as unknown as CallRow[]

  // Which calls have a transcript (ids only — not the text).
  const withTranscript = new Set<string>()
  const audits = new Map<string, Record<string, unknown>>() // ← ADDED
  if (rows.length) {
    const ids = rows.map((row) => row.id)
    const [{ data: tx }, { data: au }] = await Promise.all([
      admin.from('call_transcripts').select('call_id')
        .in('call_id', ids).eq('source', 'app_connect').not('transcript', 'is', null),
      // ← ADDED: AI audits (if the call_ai_audits table is missing, this is simply empty)
      admin.from('call_ai_audits').select('call_id, status, mode, disposition, summary, audit_score, red_flag_count, email, email_status, rulebook_version, primary_service, call_type, quality_band, critical_fail') // ← CHANGED: + v2
        .in('call_id', ids),
    ])
    for (const t of (tx ?? []) as Array<{ call_id: string }>) withTranscript.add(t.call_id)
    for (const a of (au ?? []) as Array<Record<string, unknown>>) audits.set(String(a.call_id), a)
  }

  const agentIds = [...new Set(rows.map((row) => row.agent_user_id).filter((id): id is string => Boolean(id)))]
  const names = new Map<string, string>()
  if (agentIds.length) {
    const { data: users } = await admin.from('users').select('id, full_name, email').in('id', agentIds)
    for (const u of (users ?? []) as Array<{ id: string; full_name: string | null; email: string | null }>) {
      names.set(u.id, u.full_name?.trim() || u.email || 'Unknown')
    }
  }

  const calls: PracticeCall[] = rows.map((row) => {
    const ai = (row.call_transcripts ?? []).find((t) => t.source === 'app_connect') ?? null
    const inbound = row.direction === 'Inbound'
    return {
      id: row.id,
      startTime: row.start_time,
      direction: row.direction,
      otherNumber: inbound ? row.from_number : row.to_number,
      durationSec: row.duration_sec,
      result: row.result,
      agentName: row.agent_user_id ? names.get(row.agent_user_id) ?? null : null,
      recordingLink: row.recording_link,
      notes: ai?.ai_summary ?? null,
      hasTranscript: withTranscript.has(row.id),
      audit: toAudit(audits.get(row.id), viewer.fullAudit(row.agent_user_id)), // ← ADDED
    }
  })
  return { ok: true, calls }
}

// ← ADDED: short audit for the list. Without full access: no score / red flags.
function toAudit(a: Record<string, unknown> | undefined, full: boolean): PracticeCallAudit | null {
  if (!a) return null
  const text = (v: unknown) => (typeof v === 'string' && v.trim() ? v : null)
  return {
    status: String(a.status ?? ''),
    mode: String(a.mode ?? ''),
    disposition: text(a.disposition),
    summary: text(a.summary),
    auditScore: full && a.audit_score !== null && a.audit_score !== undefined ? Number(a.audit_score) : null,
    redFlagCount: full ? Number(a.red_flag_count ?? 0) || 0 : null,
    email: text(a.email),
    emailStatus: text(a.email_status),
    rulebookVersion: text(a.rulebook_version), // ← ADDED (v2)
    service: text(a.primary_service),
    callType: text(a.call_type),
    qualityBand: full ? text(a.quality_band) : null,
    criticalFail: full ? a.critical_fail === true : null,
  }
}

// ← ADDED: who sees full audits — Super Admin, company roles, and the call's own agent.
function viewerOf(me: NonNullable<Awaited<ReturnType<typeof signedIn>>>): Viewer {
  const role = me.roles?.key ?? ''
  const all = role === 'super_admin' || ['company_admin', 'manager', 'team_lead'].includes(role)
  return { id: me.id, fullAudit: (agentUserId) => all || agentUserId === me.id }
}

export async function getPracticeCalls(practiceCode: string): Promise<{ ok: boolean; message?: string; calls: PracticeCall[] }> {
  const me = await signedIn()
  if (!me) return { ok: false, message: 'Not signed in.', calls: [] }
  const supabase = await createSupabaseServer()
  const practice = await authorizePractice(supabase, me, String(practiceCode ?? ''))
  if (!practice) return { ok: false, message: 'You do not have access to this lead.', calls: [] }

  const admin = adminClient()
  if (!admin) return { ok: false, message: 'The server is missing SUPABASE_SERVICE_ROLE_KEY.', calls: [] }
  const copyIds = await practiceCopyIds(admin, practice.practiceCode)
  if (!copyIds.length) return { ok: true, calls: [] }

  const isSuperAdmin = me.roles?.key === 'super_admin'
  if (!isSuperAdmin && !me.tenant_id) return { ok: true, calls: [] }
  return loadCalls(admin, copyIds, isSuperAdmin ? null : me.tenant_id, viewerOf(me)) // ← CHANGED: + viewer
}

// ← ADDED: Active Call (worksheet reports) uses the SAME scope as that page:
// Agent / Closer → worksheets they saved; company roles → their company's
// worksheets; Super Admin → every company's. Returns the lead's practice code.
async function worksheetPracticeCode(
  me: NonNullable<Awaited<ReturnType<typeof signedIn>>>, admin: Admin, tenantId: string, practiceId: string,
): Promise<string | null> {
  const role = me.roles?.key ?? ''
  const isSuperAdmin = role === 'super_admin'
  if (!isSuperAdmin && tenantId !== me.tenant_id) return null
  let query = admin.from('lead_worksheets').select('practice_id').eq('tenant_id', tenantId).eq('practice_id', practiceId).limit(1)
  if (role === 'agent' || role === 'closer') query = query.eq('updated_by', me.id)
  else if (!isSuperAdmin && !['company_admin', 'manager', 'team_lead'].includes(role)) return null
  const { data: ws } = await query
  if (!ws || ws.length === 0) return null
  const { data: practice } = await admin.from('master_practices').select('practice_code').eq('id', practiceId).maybeSingle()
  return (practice as { practice_code: string } | null)?.practice_code ?? null
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

// ← ADDED: for one page of Active Call rows, which have AI notes / a transcript.
// Only yes/no flags — no text. Rows of other companies are ignored unless
// the user is Super Admin.
// ← ADDED: one call's start time and length, for the Call Duration column.
export type WorksheetCallLength = { startTime: string | null; durationSec: number | null }
export type WorksheetCallFlags = { notes: boolean; transcript: boolean; calls: WorksheetCallLength[] } // ← ADDED: calls

export async function getWorksheetCallFlags(
  items: Array<{ tenantId: string; practiceId: string }>,
): Promise<Record<string, WorksheetCallFlags>> { // ← CHANGED: + each call's length
  const result: Record<string, WorksheetCallFlags> = {}
  const me = await signedIn()
  if (!me) return result
  const admin = adminClient()
  if (!admin) return result
  const isSuperAdmin = me.roles?.key === 'super_admin'
  const wanted = (Array.isArray(items) ? items : []).slice(0, 100)
    .filter((it) => it && UUID.test(String(it.tenantId)) && UUID.test(String(it.practiceId)))
    .filter((it) => isSuperAdmin || it.tenantId === me.tenant_id)
  if (!wanted.length) return result

  // practice → code → every copy of that practice
  const { data: practices } = await admin.from('master_practices').select('id, practice_code')
    .in('id', [...new Set(wanted.map((it) => it.practiceId))])
  const codeOf = new Map(((practices ?? []) as Array<{ id: string; practice_code: string }>).map((p) => [p.id, p.practice_code]))
  const codes = [...new Set([...codeOf.values()])]
  if (!codes.length) return result
  const { data: copies } = await admin.from('master_practices').select('id, practice_code').in('practice_code', codes)
  const copyCode = new Map(((copies ?? []) as Array<{ id: string; practice_code: string }>).map((p) => [p.id, p.practice_code]))

  const { data: calls } = await admin.from('rc_calls').select('id, tenant_id, practice_id, start_time, duration_sec') // ← CHANGED: + start_time, duration_sec
    .in('practice_id', [...copyCode.keys()])
    .in('tenant_id', [...new Set(wanted.map((it) => it.tenantId))])
    .order('start_time', { ascending: false, nullsFirst: false }) // ← ADDED: newest call first
  const callRows = (calls ?? []) as Array<{ id: string; tenant_id: string; practice_id: string; start_time: string | null; duration_sec: number | null }>
  if (!callRows.length) {
    for (const it of wanted) result[`${it.tenantId}:${it.practiceId}`] = { notes: false, transcript: false, calls: [] } // ← ADDED: "no calls" (shows —)
    return result
  }

  const ids = callRows.map((c) => c.id)
  const [{ data: withNotes }, { data: withText }] = await Promise.all([
    admin.from('call_transcripts').select('call_id').in('call_id', ids).eq('source', 'app_connect').not('ai_summary', 'is', null),
    admin.from('call_transcripts').select('call_id').in('call_id', ids).eq('source', 'app_connect').not('transcript', 'is', null),
  ])
  const notesSet = new Set(((withNotes ?? []) as Array<{ call_id: string }>).map((t) => t.call_id))
  const textSet = new Set(((withText ?? []) as Array<{ call_id: string }>).map((t) => t.call_id))

  for (const it of wanted) {
    const code = codeOf.get(it.practiceId)
    const mine = callRows.filter((c) => c.tenant_id === it.tenantId && copyCode.get(c.practice_id) === code)
    result[`${it.tenantId}:${it.practiceId}`] = {
      notes: mine.some((c) => notesSet.has(c.id)),
      transcript: mine.some((c) => textSet.has(c.id)),
      calls: mine.map((c) => ({ startTime: c.start_time, durationSec: c.duration_sec })), // ← ADDED
    }
  }
  return result
}

// ← ADDED: total talk time of the leads selected on Active Call (any number,
// across pages). Counts every RingCentral call of each lead for that company —
// the same calls the Call Duration column shows. Same access rule as above.
export type WorksheetTalkTime = { ok: boolean; totalSec: number; calls: number; leadsWithCalls: number; unknownLength: number }

function chunks<T>(list: T[], size = 200): T[][] {
  const out: T[][] = []
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size))
  return out
}

export async function getWorksheetTalkTime(items: Array<{ tenantId: string; practiceId: string }>): Promise<WorksheetTalkTime> {
  const result: WorksheetTalkTime = { ok: false, totalSec: 0, calls: 0, leadsWithCalls: 0, unknownLength: 0 }
  const me = await signedIn()
  if (!me) return result
  const admin = adminClient()
  if (!admin) return result
  const isSuperAdmin = me.roles?.key === 'super_admin'
  const seen = new Set<string>()
  const wanted = (Array.isArray(items) ? items : []).slice(0, 5000)
    .filter((it) => it && UUID.test(String(it.tenantId)) && UUID.test(String(it.practiceId)))
    .filter((it) => isSuperAdmin || it.tenantId === me.tenant_id)
    .filter((it) => { const k = `${it.tenantId}:${it.practiceId}`; if (seen.has(k)) return false; seen.add(k); return true })
  if (!wanted.length) return { ...result, ok: true }

  // Supabase returns at most 1000 rows per request: read every page.
  async function allRows<T>(make: (from: number, to: number) => PromiseLike<{ data: unknown }>): Promise<T[]> {
    const rows: T[] = []
    for (let from = 0; ; from += 1000) {
      const { data } = await make(from, from + 999)
      const page = (data ?? []) as T[]
      rows.push(...page)
      if (page.length < 1000) return rows
    }
  }

  // selected rows → practice codes
  const practiceIds = [...new Set(wanted.map((it) => it.practiceId))]
  const practiceRows = (await Promise.all(chunks(practiceIds).map((ids) => allRows<{ id: string; practice_code: string }>(
    (from, to) => admin.from('master_practices').select('id, practice_code').in('id', ids).range(from, to))))).flat()
  const codeOf = new Map(practiceRows.map((p) => [p.id, p.practice_code]))
  // one lead per company + practice code (two copies of the same lead count once)
  const leads = new Set<string>()
  for (const it of wanted) { const code = codeOf.get(it.practiceId); if (code) leads.add(`${it.tenantId}:${code}`) }
  if (!leads.size) return { ...result, ok: true }

  // every copy of those practices
  const codes = [...new Set(practiceRows.map((p) => p.practice_code))]
  const copyRows = (await Promise.all(chunks(codes).map((list) => allRows<{ id: string; practice_code: string }>(
    (from, to) => admin.from('master_practices').select('id, practice_code').in('practice_code', list).range(from, to))))).flat()
  const copyCode = new Map(copyRows.map((p) => [p.id, p.practice_code]))

  // their calls, for the selected companies only
  const tenants = [...new Set(wanted.map((it) => it.tenantId))]
  const callRows = (await Promise.all(chunks([...copyCode.keys()]).map((ids) => allRows<{ tenant_id: string; practice_id: string; duration_sec: number | null }>(
    (from, to) => admin.from('rc_calls').select('tenant_id, practice_id, duration_sec')
      .in('practice_id', ids).in('tenant_id', tenants).order('id').range(from, to))))).flat()

  const leadsWithCalls = new Set<string>()
  for (const c of callRows) {
    const lead = `${c.tenant_id}:${copyCode.get(c.practice_id)}`
    if (!leads.has(lead)) continue
    result.calls++
    leadsWithCalls.add(lead)
    if (typeof c.duration_sec === 'number' && Number.isFinite(c.duration_sec)) result.totalSec += Math.max(0, c.duration_sec)
    else result.unknownLength++
  }
  return { ...result, ok: true, leadsWithCalls: leadsWithCalls.size }
}

// ← ADDED: every RingCentral call of one Active Call row's lead (that company only).
export async function getWorksheetCalls(tenantId: string, practiceId: string): Promise<{ ok: boolean; message?: string; calls: PracticeCall[] }> {
  if (!UUID.test(String(tenantId)) || !UUID.test(String(practiceId))) return { ok: false, message: 'Unknown lead.', calls: [] }
  const me = await signedIn()
  if (!me) return { ok: false, message: 'Not signed in.', calls: [] }
  const admin = adminClient()
  if (!admin) return { ok: false, message: 'The server is missing SUPABASE_SERVICE_ROLE_KEY.', calls: [] }
  const code = await worksheetPracticeCode(me, admin, tenantId, practiceId)
  if (!code) return { ok: false, message: 'You do not have access to this worksheet.', calls: [] }
  const copyIds = await practiceCopyIds(admin, code)
  if (!copyIds.length) return { ok: true, calls: [] }
  return loadCalls(admin, copyIds, tenantId, viewerOf(me)) // ← CHANGED: + viewer
}

// Full transcript of one call. Allowed when the user may open the lead
// (practice page rule) or, with `worksheet`, when they can see that Active
// Call row and the call belongs to the same company and lead.
export async function getCallTranscript(
  callId: string, worksheet?: { tenantId: string; practiceId: string },
): Promise<{ ok: boolean; message?: string; transcript: string }> {
  if (typeof callId !== 'string' || !UUID.test(callId)) return { ok: false, message: 'Unknown call.', transcript: '' }
  const me = await signedIn()
  if (!me) return { ok: false, message: 'Not signed in.', transcript: '' }
  const admin = adminClient()
  if (!admin) return { ok: false, message: 'The server is missing SUPABASE_SERVICE_ROLE_KEY.', transcript: '' }

  const { data: call } = await admin.from('rc_calls')
    .select('tenant_id, practice_id, master_practices(practice_code)')
    .eq('id', callId).maybeSingle()
  const row = call as unknown as { tenant_id: string | null; practice_id: string | null; master_practices: { practice_code: string } | null } | null
  const code = row?.master_practices?.practice_code
  if (!row || !code) return { ok: false, message: 'Call not found.', transcript: '' }
  if (me.roles?.key !== 'super_admin' && row.tenant_id !== me.tenant_id) return { ok: false, message: 'Call not found.', transcript: '' }

  let allowed = false
  if (worksheet && UUID.test(String(worksheet.tenantId)) && UUID.test(String(worksheet.practiceId))) {
    const wsCode = await worksheetPracticeCode(me, admin, worksheet.tenantId, worksheet.practiceId)
    allowed = wsCode === code && worksheet.tenantId === row.tenant_id
  }
  if (!allowed) {
    const supabase = await createSupabaseServer()
    allowed = Boolean(await authorizePractice(supabase, me, code))
  }
  if (!allowed) return { ok: false, message: 'You do not have access to this lead.', transcript: '' }

  const { data: t } = await admin.from('call_transcripts')
    .select('transcript').eq('call_id', callId).eq('source', 'app_connect').maybeSingle()
  return { ok: true, transcript: (t as { transcript: string | null } | null)?.transcript ?? '' }
}
