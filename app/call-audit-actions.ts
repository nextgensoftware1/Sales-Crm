'use server'

// ← ADDED (new file): AI call audit in the CRM (Phase 1, Step 2).
//
//   getAiSuggestion(practiceCode)  → "Use AI suggestions" on the Worksheet
//   getCallAuditDetail(callId)     → full audit of one call (scorecard,
//                                    coaching, red flags, email, callback)
//   getCallAudits(filters)         → the Call Audit page list
//   getAuditOptions()              → services + red flags of the active
//                                    HBS rulebook (filter lists)  ← ADDED (v2)
//
// call_ai_audits / rc_calls are readable only with the service role, so
// every action checks the signed-in user first:
//   * Agent / Closer          → only calls they made
//   * Company Admin / Manager / Team Lead → their company's calls
//   * Super Admin             → every company's calls
// Nothing here writes to the database. Saving still happens only through
// the Worksheet's Save button (save_company_worksheet is unchanged).
import { createSupabaseServer, getCurrentUser, getCurrentProfile } from '../lib/supabase-server'
import { createSupabaseAdmin } from '../lib/supabase-admin'
import { authorizePractice } from '../lib/lead-access'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const COMPANY_ROLES = ['company_admin', 'manager', 'team_lead']

async function signedIn() {
  const { data: { user } } = await getCurrentUser()
  if (!user) return null
  const { data: me } = await getCurrentProfile(user.id)
  if (!me || me.status !== 'active') return null
  return me
}
type Me = NonNullable<Awaited<ReturnType<typeof signedIn>>>

function adminClient() {
  try { return createSupabaseAdmin() } catch { return null }
}

/** May this user see the FULL audit (scores, coaching) of a call? */
function canSeeFull(me: Me, call: { tenant_id: string | null; agent_user_id: string | null }): boolean {
  const role = me.roles?.key ?? ''
  if (role === 'super_admin') return true
  if (call.tenant_id !== me.tenant_id) return false
  return COMPANY_ROLES.includes(role) || call.agent_user_id === me.id
}

// ---------------------------------------------------------------------
// Full audit of one call
// ---------------------------------------------------------------------
export type ScoreItem = { result: 'pass' | 'fail' | 'n/a'; note: string }
export type CallAuditDetail = {
  status: string
  mode: string
  disposition: string | null
  summary: string | null
  /** false = the viewer may see only the disposition and summary (another agent's call). */
  full: boolean
  auditScore: number | null
  interestScore: number | null
  decisionMakerReached: boolean | null
  voicemailMessageLeft: boolean | null
  concernedPerson: string | null
  callbackWall: string | null
  callbackZone: string | null
  directLine: string | null
  objections: string[]
  scorecard: Array<{ key: string; label: string } & ScoreItem>
  coachingTips: string[]
  redFlags: Array<{ type: string; note: string }>
  email: string | null
  emailStatus: string | null
  emailConfidence: number | null
  emailOwner: string | null
  emailClientWords: string | null
  emailReadback: string | null
  lastError: string | null
  // ← ADDED (v2, HBS rulebook). rulebookVersion null = audited with the old rules.
  rulebookVersion: string | null
  callType: string | null            // live / voicemail / voicemail_no_message / no_conversation
  inCrm: boolean | null
  primaryService: string | null
  otherServices: string[]
  qualityScore: number | null
  qualityBand: string | null
  criticalFail: boolean
  stages: Array<{ id: string; name: string; points: number; result: string; earned: number; reason: string; evidence: string }>
  violations: Array<{ id: string; text: string; level: string; evidence: string; explanation: string }>
  wrongInfo: Array<{ statement: string; status: string; reason: string }>
  missedOpportunities: string[]
  recommendations: string[]
  contacts: Array<{ name: string; role: string; phone: string }>
  nextAction: string | null
  callbackPromised: boolean | null
}

const SCORE_LABELS: Array<[string, string]> = [
  ['intro', 'Introduced self and HBS'],
  ['recording_notice', 'Gave the recording notice'],
  ['asked_decision_maker', 'Asked for the decision maker'],
  ['explained_mips', 'Explained the MIPS penalty and deadline'],
  ['discovery_questions', 'Asked discovery questions'],
  ['objection_handling', 'Handled objections'],
  ['next_step', 'Secured a next step'],
  ['email_readback', 'Read the email back correctly'],
  ['professional_tone', 'Professional tone'],
]

const asStrings = (v: unknown) => (Array.isArray(v) ? v.map(String).filter((s) => s.trim()) : [])
const num = (v: unknown) => (v === null || v === undefined || v === '' || Number.isNaN(Number(v)) ? null : Number(v))
const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v : null)
const objects = (v: unknown) => (Array.isArray(v) ? v.filter((x) => x && typeof x === 'object') as Array<Record<string, unknown>> : []) // ← ADDED

function toDetail(a: Record<string, unknown>, full: boolean): CallAuditDetail {
  const card = (a.scorecard && typeof a.scorecard === 'object' ? a.scorecard : {}) as Record<string, { result?: string; note?: string }>
  const person = [str(a.concerned_person_name), str(a.concerned_person_role)].filter(Boolean).join(', ')
  const owner = [str(a.email_owner_name), str(a.email_owner_role)].filter(Boolean).join(', ')
  const detail: CallAuditDetail = {
    status: String(a.status ?? ''),
    mode: String(a.mode ?? ''),
    disposition: str(a.disposition),
    summary: str(a.summary),
    full,
    auditScore: num(a.audit_score),
    interestScore: num(a.interest_score),
    decisionMakerReached: typeof a.decision_maker_reached === 'boolean' ? a.decision_maker_reached : null,
    voicemailMessageLeft: typeof a.voicemail_message_left === 'boolean' ? a.voicemail_message_left : null,
    concernedPerson: person || null,
    callbackWall: str(a.callback_wall),
    callbackZone: str(a.callback_zone),
    directLine: str(a.direct_line),
    objections: asStrings(a.objections),
    scorecard: SCORE_LABELS.map(([key, label]) => {
      const r = String(card[key]?.result ?? 'n/a').toLowerCase()
      return { key, label, result: (r === 'pass' || r === 'fail' ? r : 'n/a') as ScoreItem['result'], note: String(card[key]?.note ?? '') }
    }),
    coachingTips: asStrings(a.coaching_tips),
    redFlags: (Array.isArray(a.red_flags) ? a.red_flags as Array<Record<string, unknown>> : [])
      .map((f) => ({ type: String(f.type ?? ''), note: String(f.note ?? '') })),
    email: str(a.email),
    emailStatus: str(a.email_status),
    emailConfidence: num(a.email_confidence),
    emailOwner: owner || null,
    emailClientWords: str(a.email_client_words),
    emailReadback: str(a.email_readback),
    lastError: str(a.last_error),
    // ← ADDED (v2)
    rulebookVersion: str(a.rulebook_version),
    callType: str(a.call_type),
    inCrm: typeof a.in_crm === 'boolean' ? a.in_crm : null,
    primaryService: str(a.primary_service),
    otherServices: asStrings(a.other_services),
    qualityScore: num(a.quality_score),
    qualityBand: str(a.quality_band),
    criticalFail: a.critical_fail === true,
    stages: objects(a.stage_results).map((s) => ({
      id: String(s.id ?? ''), name: String(s.name ?? ''), points: Number(s.points ?? 0) || 0, result: String(s.result ?? ''),
      earned: Number(s.earned ?? 0) || 0, reason: String(s.reason ?? ''), evidence: String(s.evidence ?? ''),
    })),
    violations: objects(a.violations).map((v) => ({
      id: String(v.id ?? ''), text: String(v.text ?? ''), level: String(v.level ?? ''), evidence: String(v.evidence ?? ''), explanation: String(v.explanation ?? ''),
    })),
    wrongInfo: objects(a.wrong_info).map((w) => ({ statement: String(w.statement ?? ''), status: String(w.status ?? ''), reason: String(w.reason ?? '') })),
    missedOpportunities: asStrings(a.missed_opportunities),
    recommendations: asStrings(a.recommendations),
    contacts: objects(a.contacts).map((c) => ({ name: String(c.name ?? ''), role: String(c.role ?? ''), phone: String(c.phone ?? '') })),
    nextAction: str(a.next_action),
    callbackPromised: typeof a.callback_promised === 'boolean' ? a.callback_promised : null,
  }
  if (!full) {
    // Another agent's call: only what the Worksheet itself would show.
    return { ...detail, auditScore: null, interestScore: null, scorecard: [], coachingTips: [], redFlags: [], objections: [],
      qualityScore: null, qualityBand: null, criticalFail: false, stages: [], violations: [], wrongInfo: [], // ← ADDED (v2)
      missedOpportunities: [], recommendations: [] }
  }
  return detail
}

export async function getCallAuditDetail(callId: string): Promise<{ ok: boolean; message?: string; audit: CallAuditDetail | null }> {
  if (!UUID.test(String(callId))) return { ok: false, message: 'Unknown call.', audit: null }
  const me = await signedIn()
  if (!me) return { ok: false, message: 'Not signed in.', audit: null }
  const admin = adminClient()
  if (!admin) return { ok: false, message: 'The server is missing SUPABASE_SERVICE_ROLE_KEY.', audit: null }

  const { data: call } = await admin.from('rc_calls').select('id, tenant_id, agent_user_id').eq('id', callId).maybeSingle()
  const c = call as { id: string; tenant_id: string | null; agent_user_id: string | null } | null
  if (!c) return { ok: false, message: 'Call not found.', audit: null }
  const isSuperAdmin = me.roles?.key === 'super_admin'
  if (!isSuperAdmin && c.tenant_id !== me.tenant_id) return { ok: false, message: 'You do not have access to this call.', audit: null }

  const { data: audit } = await admin.from('call_ai_audits').select('*').eq('call_id', callId).maybeSingle()
  if (!audit) return { ok: true, audit: null }
  return { ok: true, audit: toDetail(audit as Record<string, unknown>, canSeeFull(me, c)) }
}

// ---------------------------------------------------------------------
// "Use AI suggestions" — the newest call of this lead (this company)
// ---------------------------------------------------------------------
export type AiSuggestion = {
  disposition: string | null
  summary: string | null
  concernedName: string | null
  concernedRole: string | null
  callbackWall: string | null
  callbackZone: string | null
  directLine: string | null
  email: string | null
  emailStatus: string | null
  emailConfidence: number | null
}
export type AiSuggestionResult = {
  ok: boolean
  /** ready = fill the form; anything else = show the message only. */
  state: 'ready' | 'email_only' | 'pending' | 'skipped' | 'failed' | 'none'
  message: string
  callTime: string | null
  durationSec: number | null
  suggestion: AiSuggestion | null
}

export async function getAiSuggestion(practiceCode: string): Promise<AiSuggestionResult> {
  const fail = (message: string, state: AiSuggestionResult['state'] = 'none'): AiSuggestionResult =>
    ({ ok: false, state, message, callTime: null, durationSec: null, suggestion: null })
  const me = await signedIn()
  if (!me) return fail('Not signed in.')
  const supabase = await createSupabaseServer()
  const practice = await authorizePractice(supabase, me, String(practiceCode ?? ''))
  if (!practice) return fail('You do not have access to this lead.')
  const admin = adminClient()
  if (!admin) return fail('The server is missing SUPABASE_SERVICE_ROLE_KEY.')

  const { data: copies } = await admin.from('master_practices').select('id').eq('practice_code', practice.practiceCode)
  const copyIds = ((copies ?? []) as Array<{ id: string }>).map((p) => p.id)
  if (!copyIds.length) return fail('No RingCentral call found for this lead yet.')

  let query = admin.from('rc_calls').select('id, start_time, duration_sec')
    .in('practice_id', copyIds).order('start_time', { ascending: false, nullsFirst: false }).limit(1)
  if (me.roles?.key !== 'super_admin') query = query.eq('tenant_id', me.tenant_id)
  const { data: calls } = await query
  const call = ((calls ?? []) as Array<{ id: string; start_time: string | null; duration_sec: number | null }>)[0]
  if (!call) return fail('No RingCentral call found for this lead yet. Calls made through App Connect are audited automatically.')

  const base = { callTime: call.start_time, durationSec: call.duration_sec }
  const { data: row } = await admin.from('call_ai_audits').select('*').eq('call_id', call.id).maybeSingle()
  const a = row as Record<string, unknown> | null
  const waitMsg = 'The AI is still analysing the latest call. Results are usually ready 5–10 minutes after the call ends — try again then.'
  if (!a || a.status === 'pending' || a.status === 'processing') return { ok: true, state: 'pending', message: waitMsg, ...base, suggestion: null }
  if (a.status === 'skipped') return { ok: true, state: 'skipped', message: 'The latest call was shorter than 20 seconds, so it was not audited.', ...base, suggestion: null }
  if (a.status === 'failed') return { ok: true, state: 'failed', message: 'The AI could not analyse the latest call. Fill the worksheet by hand.', ...base, suggestion: null }

  const suggestion: AiSuggestion = {
    disposition: str(a.disposition),
    summary: str(a.summary),
    concernedName: str(a.concerned_person_name),
    concernedRole: str(a.concerned_person_role),
    callbackWall: str(a.callback_wall),
    callbackZone: str(a.callback_zone),
    directLine: str(a.direct_line),
    email: str(a.email),
    emailStatus: str(a.email_status),
    emailConfidence: num(a.email_confidence),
  }
  if (a.mode === 'email_only') {
    if (!suggestion.email) return { ok: true, state: 'email_only', message: 'The latest call was short (under 1 minute) and no email address was given.', ...base, suggestion: null }
    return { ok: true, state: 'email_only', message: '', ...base, suggestion }
  }
  return { ok: true, state: 'ready', message: '', ...base, suggestion }
}

// ---------------------------------------------------------------------
// ← ADDED (v2): services and red flags of the active HBS rulebook
// ---------------------------------------------------------------------
export type AuditOptions = {
  version: string | null
  services: string[]
  flags: Array<{ id: string; text: string; level: string }>
  callbackWindowHours: number
}

async function activeRulebook(admin: NonNullable<ReturnType<typeof adminClient>>): Promise<AuditOptions> {
  const { data } = await admin.from('call_audit_rulebook').select('version, rules').eq('active', true).maybeSingle()
  const row = data as { version: string; rules: Record<string, unknown> } | null
  const rules = (row?.rules ?? {}) as Record<string, unknown>
  const settings = (rules.settings ?? {}) as Record<string, unknown>
  const flags = [...objects(rules.red_flags), ...objects(rules.derived_flags)]
    .map((f) => ({ id: String(f.id ?? ''), text: String(f.text ?? ''), level: String(f.level ?? '') }))
    .filter((f) => f.id)
  return {
    version: row?.version ?? null,
    services: [...objects(rules.services).map((sv) => String(sv.name ?? '')).filter(Boolean), 'Not identified'],
    flags,
    callbackWindowHours: Number(settings.callback_window_hours ?? 2) || 2,
  }
}

export async function getAuditOptions(): Promise<AuditOptions> {
  const empty: AuditOptions = { version: null, services: [], flags: [], callbackWindowHours: 2 }
  const me = await signedIn()
  if (!me) return empty
  const admin = adminClient()
  if (!admin) return empty
  try { return await activeRulebook(admin) } catch { return empty }
}

// ---------------------------------------------------------------------
// Call Audit page
// ---------------------------------------------------------------------
// ← CHANGED (v2): filters follow the HBS rulebook.
export type CallAuditFilters = {
  fromIso?: string | null   // start of the first day (the viewer's clock), ISO
  toIso?: string | null     // end of the last day, ISO (exclusive)
  agentId?: string | null
  service?: string | null
  callType?: '' | 'live' | 'voicemail' | 'not_scored'
  band?: string | null      // Excellent / Good / Acceptable / Needs improvement / Poor
  redFlag?: string | null   // '' | 'any' | 'none' | 'critical' | a flag id
  review?: '' | 'any'       // wrong info, requires review, worksheet differs, callback not saved
  disposition?: string | null
}
export type CallAuditRow = {
  callId: string
  startTime: string | null
  durationSec: number | null
  agentId: string | null
  agentName: string | null
  companyName: string | null
  practiceName: string | null
  practiceCode: string | null
  aiDisposition: string | null
  agentDisposition: string | null
  /** The agent's worksheet was saved after this call started. */
  savedAfterCall: boolean | null
  auditScore: number | null
  interestScore: number | null
  redFlagCount: number
  redFlagTypes: string[]
  email: string | null
  emailStatus: string | null
  summary: string | null
  // ← ADDED (v2)
  rulebookVersion: string | null
  service: string | null
  callType: string | null
  inCrm: boolean | null
  qualityScore: number | null
  qualityBand: string | null
  criticalFail: boolean
  violations: Array<{ id: string; level: string }>
  wrongCount: number
  reviewCount: number
  /** HBS rule: the agent promised a callback but none is saved on the worksheet after the window. */
  callbackNotRecorded: boolean
  /** The agent's saved disposition differs from the audit → Requires Review (possible fabrication). */
  worksheetDiffers: boolean
}
export type CallAuditPage = {
  ok: boolean
  message?: string
  rows: CallAuditRow[]
  truncated: boolean
  /** Agents the viewer may filter by (empty for Agent / Closer). */
  agents: Array<{ id: string; name: string }>
  personal: boolean
}

const MAX_ROWS = 500

export async function getCallAudits(filters: CallAuditFilters = {}): Promise<CallAuditPage> {
  const empty = (message: string): CallAuditPage => ({ ok: false, message, rows: [], truncated: false, agents: [], personal: true })
  const me = await signedIn()
  if (!me) return empty('Not signed in.')
  const admin = adminClient()
  if (!admin) return empty('The server is missing SUPABASE_SERVICE_ROLE_KEY.')
  const role = me.roles?.key ?? ''
  const isSuperAdmin = role === 'super_admin'
  const personal = !isSuperAdmin && !COMPANY_ROLES.includes(role)
  if (!isSuperAdmin && !me.tenant_id) return empty('Your account has no company.')

  // Calls with a finished full audit, newest first, within the scope.
  let query = admin.from('rc_calls')
    .select('id, start_time, duration_sec, tenant_id, practice_id, agent_user_id, call_ai_audits!inner(status, mode, disposition, summary, audit_score, interest_score, red_flag_count, red_flags, email, email_status, rulebook_version, call_type, in_crm, primary_service, quality_score, quality_band, critical_fail, violations, wrong_count, review_count, callback_promised)') // ← CHANGED: + v2 fields
    .eq('call_ai_audits.status', 'done')
    .eq('call_ai_audits.mode', 'audit')
    .order('start_time', { ascending: false, nullsFirst: false })
    .limit(MAX_ROWS + 1)
  if (!isSuperAdmin) query = query.eq('tenant_id', me.tenant_id)
  if (personal) query = query.eq('agent_user_id', me.id)
  else if (filters.agentId && UUID.test(filters.agentId)) query = query.eq('agent_user_id', filters.agentId)
  const from = filters.fromIso ? new Date(filters.fromIso) : null
  const to = filters.toIso ? new Date(filters.toIso) : null
  if (from && !Number.isNaN(from.getTime())) query = query.gte('start_time', from.toISOString())
  if (to && !Number.isNaN(to.getTime())) query = query.lt('start_time', to.toISOString())
  // ← CHANGED (v2): HBS-rulebook filters
  if (filters.service) query = query.eq('call_ai_audits.primary_service', filters.service)
  if (filters.callType === 'live') query = query.eq('call_ai_audits.call_type', 'live')
  if (filters.callType === 'voicemail') query = query.eq('call_ai_audits.call_type', 'voicemail')
  if (filters.callType === 'not_scored') query = query.in('call_ai_audits.call_type', ['voicemail_no_message', 'no_conversation'])
  if (filters.band) query = query.eq('call_ai_audits.quality_band', filters.band)
  if (filters.redFlag === 'any') query = query.gt('call_ai_audits.red_flag_count', 0)
  else if (filters.redFlag === 'none') query = query.eq('call_ai_audits.red_flag_count', 0)
  else if (filters.redFlag === 'critical') query = query.eq('call_ai_audits.critical_fail', true)
  else if (filters.redFlag && /^[a-z_]{2,60}$/.test(filters.redFlag)) {
    query = query.contains('call_ai_audits.violations', JSON.stringify([{ id: filters.redFlag }]))
  }
  if (filters.disposition) query = query.eq('call_ai_audits.disposition', filters.disposition)

  const { data, error } = await query
  if (error) return empty('Could not load call audits.')
  type Row = {
    id: string; start_time: string | null; duration_sec: number | null; tenant_id: string; practice_id: string | null; agent_user_id: string | null
    call_ai_audits: Record<string, unknown> | Array<Record<string, unknown>> | null
  }
  const all = (data ?? []) as unknown as Row[]
  const truncated = all.length > MAX_ROWS
  const rows = all.slice(0, MAX_ROWS)

  // Names: practices, agents, companies; and the agent's saved disposition.
  const practiceIds = [...new Set(rows.map((r) => r.practice_id).filter((id): id is string => Boolean(id)))]
  const agentIds = [...new Set(rows.map((r) => r.agent_user_id).filter((id): id is string => Boolean(id)))]
  const tenantIds = [...new Set(rows.map((r) => r.tenant_id))]
  const chunks = <T,>(list: T[], size = 200) => Array.from({ length: Math.ceil(list.length / size) }, (_, i) => list.slice(i * size, i * size + size))
  const [practiceRows, worksheetRows, tenantRows, book] = await Promise.all([ // ← CHANGED: + rulebook
    Promise.all(chunks(practiceIds).map((ids) => admin.from('master_practices').select('id, name, practice_code').in('id', ids)))
      .then((r) => r.flatMap((x) => (x.data ?? []) as Array<{ id: string; name: string | null; practice_code: string }>)),
    Promise.all(chunks(practiceIds).map((ids) => admin.from('lead_worksheets').select('practice_id, tenant_id, disposition, updated_at, callback_at').in('practice_id', ids).in('tenant_id', tenantIds))) // ← CHANGED: + callback_at
      .then((r) => r.flatMap((x) => (x.data ?? []) as Array<{ practice_id: string; tenant_id: string; disposition: string | null; updated_at: string | null; callback_at: string | null }>)),
    isSuperAdmin && tenantIds.length
      ? admin.from('tenants').select('id, name').in('id', tenantIds).then((r) => (r.data ?? []) as Array<{ id: string; name: string }>)
      : Promise.resolve([] as Array<{ id: string; name: string }>),
    activeRulebook(admin).catch(() => null), // ← ADDED: callback window
  ])
  const windowMs = (book?.callbackWindowHours ?? 2) * 3600_000

  // Agents for the filter: everyone in scope who made an audited call, plus the company's agents.
  let agents: Array<{ id: string; name: string }> = []
  const names = new Map<string, string>()
  if (!personal) {
    let usersQuery = admin.from('users').select('id, full_name, email, tenant_id').eq('status', 'active').limit(1000)
    if (!isSuperAdmin) usersQuery = usersQuery.eq('tenant_id', me.tenant_id)
    else if (agentIds.length) usersQuery = usersQuery.in('id', agentIds)
    const { data: users } = await usersQuery
    for (const u of (users ?? []) as Array<{ id: string; full_name: string | null; email: string | null }>) {
      names.set(u.id, u.full_name?.trim() || u.email || 'Unknown')
    }
  }
  const missing = agentIds.filter((id) => !names.has(id))
  if (missing.length) {
    const { data: more } = await admin.from('users').select('id, full_name, email').in('id', missing)
    for (const u of (more ?? []) as Array<{ id: string; full_name: string | null; email: string | null }>) names.set(u.id, u.full_name?.trim() || u.email || 'Unknown')
  }
  if (!personal) agents = [...names.entries()].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name))

  const practice = new Map(practiceRows.map((p) => [p.id, p]))
  const sheet = new Map(worksheetRows.map((w) => [`${w.tenant_id}:${w.practice_id}`, w]))
  const company = new Map(tenantRows.map((t) => [t.id, t.name]))

  const allRows: CallAuditRow[] = rows.map((r) => {
      const a = (Array.isArray(r.call_ai_audits) ? r.call_ai_audits[0] : r.call_ai_audits) ?? {}
      const w = r.practice_id ? sheet.get(`${r.tenant_id}:${r.practice_id}`) : undefined
      const p = r.practice_id ? practice.get(r.practice_id) : undefined
      const flags = Array.isArray(a.red_flags) ? (a.red_flags as Array<Record<string, unknown>>).map((f) => String(f.type ?? '')) : []
      return {
        callId: r.id,
        startTime: r.start_time,
        durationSec: r.duration_sec,
        agentId: r.agent_user_id,
        agentName: r.agent_user_id ? names.get(r.agent_user_id) ?? null : null,
        companyName: isSuperAdmin ? company.get(r.tenant_id) ?? null : null,
        practiceName: p?.name ?? null,
        practiceCode: p?.practice_code ?? null,
        aiDisposition: str(a.disposition),
        agentDisposition: w?.disposition ?? null,
        savedAfterCall: w?.updated_at && r.start_time ? new Date(w.updated_at).getTime() >= new Date(r.start_time).getTime() : null,
        auditScore: num(a.audit_score),
        interestScore: num(a.interest_score),
        redFlagCount: Number(a.red_flag_count ?? 0) || 0,
        redFlagTypes: [...new Set(flags.filter(Boolean))],
        email: str(a.email),
        emailStatus: str(a.email_status),
        summary: str(a.summary),
        ...v2Fields(a, r.start_time, w, windowMs), // ← ADDED (v2)
      }
    })
  // ← ADDED (v2): "needs review" is worked out here (it combines several checks).
  const shown = filters.review === 'any'
    ? allRows.filter((r) => r.criticalFail || r.wrongCount > 0 || r.reviewCount > 0 || r.worksheetDiffers || r.callbackNotRecorded)
    : allRows
  return { ok: true, truncated, agents, personal, rows: shown }
}

// ← ADDED (v2): the HBS-rulebook part of a list row, plus the two CRM checks.
function v2Fields(
  a: Record<string, unknown>,
  startTime: string | null,
  w: { disposition: string | null; updated_at: string | null; callback_at: string | null } | undefined,
  windowMs: number,
) {
  const start = startTime ? new Date(startTime).getTime() : NaN
  const savedAfter = Boolean(w?.updated_at && Number.isFinite(start) && new Date(w.updated_at).getTime() >= start)
  const aiDisposition = str(a.disposition)
  const callbackSaved = Boolean(savedAfter && w?.callback_at)
  return {
    rulebookVersion: str(a.rulebook_version),
    service: str(a.primary_service),
    callType: str(a.call_type),
    inCrm: typeof a.in_crm === 'boolean' ? a.in_crm : null,
    qualityScore: num(a.quality_score),
    qualityBand: str(a.quality_band),
    criticalFail: a.critical_fail === true,
    violations: objects(a.violations).map((v) => ({ id: String(v.id ?? ''), level: String(v.level ?? '') })),
    wrongCount: Number(a.wrong_count ?? 0) || 0,
    reviewCount: Number(a.review_count ?? 0) || 0,
    callbackNotRecorded: a.callback_promised === true && !callbackSaved && Number.isFinite(start) && Date.now() > start + windowMs,
    worksheetDiffers: Boolean(savedAfter && w?.disposition && aiDisposition && w.disposition.toLowerCase() !== aiDisposition.toLowerCase()),
  }
}
