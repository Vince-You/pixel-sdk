/**
 * 事件去重（L1）。
 * - 非 purchase 事件：按 sessionId 去重
 * - purchase 事件：按 checkoutId 去重
 * storage key 与 Checkout-v2 保持完全一致，确保新旧代码同域共存时不重复上报。
 */
import type { PixelDedupeEvent } from '../types.js'
import { storageGet, storageSet } from './env.js'
import { ensureSessionId } from './ids.js'

export const PIXEL_DEDUPE_EVENTS: readonly PixelDedupeEvent[] = [
  'pageView',
  'initiateCheckout',
  'viewContent',
  'addPaymentInfo',
  'placeAnOrder',
  'purchase',
] as const

const STORAGE_PREFIX = 'pixel_dedupe:'
const memory = new Set<string>()

/** 当前访客会话 id（`ses_…`），绝不使用 checkoutId。 */
export function pixelDedupeScopeId(): string {
  try {
    return String(ensureSessionId() ?? '').trim()
  } catch {
    return ''
  }
}

function scopeForEvent(event: PixelDedupeEvent, checkoutId?: string): string {
  if (event === 'purchase') return String(checkoutId ?? '').trim()
  return pixelDedupeScopeId()
}

function pairKey(event: string, scopeId: string): string {
  return `${event}:${scopeId}`
}

/**
 * 主题店 `dispatch('begin_checkout')` 写的是 `begin_checkout:{sessionId}`，
 * 结账页用 `initiateCheckout`。同域下两把锁都要认，避免重复上报。
 */
function lockPairs(event: PixelDedupeEvent, scopeId: string): string[] {
  const primary = pairKey(event, scopeId)
  if (event === 'initiateCheckout') return [primary, `begin_checkout:${scopeId}`]
  return [primary]
}

function storageKeyForPair(pair: string): string {
  return `${STORAGE_PREFIX}${pair}`
}

export function hasPixelFired(event: PixelDedupeEvent, checkoutId?: string): boolean {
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

/** 抢占上报权。返回 true 表示首次触发（调用方应当上报）。 */
export function claimPixelFire(event: PixelDedupeEvent, checkoutId?: string): boolean {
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

/** 清空内存锁（用于测试或强制重报；localStorage 锁需调用方自行清理）。 */
export function resetPixelDedupeMemory(): void {
  memory.clear()
}
