/**
 * 访客 / 会话 ID 管理。
 * 与 Checkout-v2 的 lib/tracking/ids.ts 使用同一套 storage key，
 * 保证新旧代码同域共存时共用同一个 visitorId / sessionId。
 */
import { isBrowser, storageGet, storageSet } from './env.js'

export const VISITOR_KEY = 'yx_visitor_id'
export const SESSION_KEY = 'yx_session_id'
export const SESSION_STARTED_KEY = 'yx_session_started_at'
export const SESSION_LAST_KEY = 'yx_session_last_activity_at'
export const SESSION_TIMEOUT_MS = 30 * 60 * 1000

export function uuid(): string {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return crypto.randomUUID()
    }
  } catch {
    /* ignore */
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0
    const v = c === 'x' ? r : (r & 0x3) | 0x8
    return v.toString(16)
  })
}

function sameLocalDay(aMs: number, bMs: number): boolean {
  const a = new Date(aMs)
  const b = new Date(bMs)
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  )
}

export function ensureVisitorId(): string {
  if (!isBrowser()) return `vis_${uuid()}`
  let id = storageGet(localStorage, VISITOR_KEY)
  if (!id || !id.startsWith('vis_')) {
    id = `vis_${uuid()}`
    storageSet(localStorage, VISITOR_KEY, id)
  }
  return id
}

export function touchSession(now = Date.now()): void {
  if (!isBrowser()) return
  storageSet(sessionStorage, SESSION_LAST_KEY, String(now))
  storageSet(localStorage, SESSION_LAST_KEY, String(now))
}

export function ensureSessionId(now = Date.now()): string {
  if (!isBrowser()) return `ses_${uuid()}`
  const lastRaw =
    storageGet(sessionStorage, SESSION_LAST_KEY) || storageGet(localStorage, SESSION_LAST_KEY)
  const startedRaw =
    storageGet(sessionStorage, SESSION_STARTED_KEY) ||
    storageGet(localStorage, SESSION_STARTED_KEY)
  let sessionId =
    storageGet(sessionStorage, SESSION_KEY) || storageGet(localStorage, SESSION_KEY) || ''
  const last = lastRaw ? Number(lastRaw) : 0
  const started = startedRaw ? Number(startedRaw) : 0
  const expired =
    !sessionId || !sessionId.startsWith('ses_') || !last || now - last >= SESSION_TIMEOUT_MS
  const dayChanged = started > 0 && !sameLocalDay(started, now)

  if (expired || dayChanged) {
    sessionId = `ses_${uuid()}`
    storageSet(sessionStorage, SESSION_KEY, sessionId)
    storageSet(localStorage, SESSION_KEY, sessionId)
    storageSet(sessionStorage, SESSION_STARTED_KEY, String(now))
    storageSet(localStorage, SESSION_STARTED_KEY, String(now))
  }
  touchSession(now)
  return sessionId
}

export function newIngestionId(prefix = 'pix'): string {
  return `${prefix}_${uuid()}`
}

export function shopDomainFromLocation(): string {
  if (!isBrowser()) return ''
  return String(window.location.hostname || '').trim().toLowerCase()
}
