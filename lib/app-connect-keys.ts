// ← ADDED (new file): personal keys agents use to connect RingCentral
// App Connect to this CRM. Server-only (uses node:crypto).
//
// The key is shown to the agent ONCE. The database stores only its SHA-256
// hash (hex), which the Supabase Edge Function recomputes from the key
// App Connect sends, so the plain key is never saved anywhere.
import { createHash, randomBytes } from 'node:crypto'

export const APP_CONNECT_KEY_START = 'hbs_ac_'

export function hashAppConnectKey(key: string): string {
  return createHash('sha256').update(key, 'utf8').digest('hex')
}

export function newAppConnectKey(): { key: string; hash: string; prefix: string } {
  // 32 random bytes → 43 URL-safe characters after the fixed start.
  const key = APP_CONNECT_KEY_START + randomBytes(32).toString('base64url')
  return {
    key,
    hash: hashAppConnectKey(key),
    // Enough to tell keys apart on screen, far too short to guess the key.
    prefix: key.slice(0, APP_CONNECT_KEY_START.length + 4),
  }
}
