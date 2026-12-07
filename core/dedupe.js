/**
 * 事件去重（L1）。
 * 非 purchase → 只用 sessionId；purchase → 只用 checkoutId。
 * storage key 与项目内 pixelDedupe.ts 保持一致，新旧代码同域共存时共用同一把锁。
 */
import { ensureSessionId } from './ids.js'
import { storageGet, storageSet } from './env.js'

export const PIXEL_DEDUPE_EVENTS = [
  'pageView',
  'initiateCheckout',
  'viewContent',
  'addPaymentInfo',
  'placeAnOrder',
  'purchase',
]

const STORAGE_PREFIX = 'pixel_dedupe:'
const memory = new Set()

/** 访客会话 id（`ses_…`），绝不用 checkoutId。 */
export function pixelDedupeScopeId() {
  try {
    return String(ensureSessionId() ?? '').trim()
  } catch {
    return ''
  }
}

function scopeForEvent(event, checkoutId) {
  if (event === 'purchase') return String(checkoutId ?? '').trim()
  return pixelDedupeScopeId()
}

function pairKey(event, scopeId) {
  return `${event}:${scopeId}`
}

/**
 * 主题店 `dispatch('begin_checkout')` 写的是 `begin_checkout:{sessionId}`，
 * 结账页用 `initiateCheckout`。同域下两把锁都要认，否则各报一次。
 */
function lockPairs(event, scopeId) {
  const primary = pairKey(event, scopeId)
  if (event === 'initiateCheckout') return [primary, `begin_checkout:${scopeId}`]
  return [primary]
}

function storageKeyForPair(pair) {
  return `${STORAGE_PREFIX}${pair}`
}

export function hasPixelFired(event, checkoutId) {
  const id = scopeForEvent(event, checkoutId)
  if (!id) return false
  const pairs = lockPairs(event, id)
  if (pairs.some((key) => memory.has(key))) return true
  try {
    if (typeof localStorage !== 'undefined') {
      if (pairs.some((key) => storageGet(localStorage, storageKeyForPair(key)) === '1')) {
        pairs.forEach((key) => memory.add(key))
        return true
      }
      if (event === 'purchase' && storageGet(localStorage, 'pixel_tracking_id') === id) {
        memory.add(pairKey(event, id))
        return true
      }
    }
  } catch {
    /* ignore */
  }
  return false
}

/** 抢占上报权。返回 true 表示首次（调用方应当上报）。 */
export function claimPixelFire(event, checkoutId) {
  const id = scopeForEvent(event, checkoutId)
  if (!id) return false
  if (hasPixelFired(event, id)) return false
  const pairs = lockPairs(event, id)
  pairs.forEach((key) => memory.add(key))
  try {
    if (typeof localStorage !== 'undefined') {
      pairs.forEach((key) => storageSet(localStorage, storageKeyForPair(key), '1'))
    }
  } catch {
    /* ignore */
  }
  return true
}

/** 测试 / 强制重报时清空内存锁（localStorage 锁需调用方自行清理）。 */
export function resetPixelDedupeMemory() {
  memory.clear()
}
