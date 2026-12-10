/**
 * Snapchat Pixel (snaptr) Provider。
 * @see https://businesshelp.snapchat.com/s/article/pixel-direct-implementation
 * 用户参数按官方规范在 init 中传递（Advanced Matching）。
 */
import type { PixelProvider, ProviderTrackResult, SnaptrFunction } from '../types.js'
import { debugLog } from '../core/config.js'
import { isBrowser, joinPixelIds, loadScript } from '../core/env.js'
import {
  buildItemIds,
  normalizePhone,
  resolveLineItems,
  resolveSearchQuery,
  roundMoney,
  stripGid,
  sumOrderQuantity,
} from '../core/normalize.js'

const SNAPCHAT_SCRIPT_SRC = 'https://sc-static.net/scevent.min.js'

export interface SnapchatProviderOptions {
  /** Snapchat Pixel ID */
  pixelId: string
  /** 可选初始用户数据 */
  userData?: { user_email?: string; user_phone_number?: string }
}

function bootstrapSnaptr(): SnaptrFunction {
  if (typeof window.snaptr === 'function') return window.snaptr

  const snaptr = function (...args: unknown[]) {
    if (snaptr.handleRequest) {
      snaptr.handleRequest.apply(snaptr, args)
    } else {
      snaptr.queue.push(args)
    }
  } as SnaptrFunction
  snaptr.queue = []
  window.snaptr = snaptr

  loadScript(SNAPCHAT_SCRIPT_SRC)
  return snaptr
}

function buildUserParams(userData?: {
  user_email?: string
  user_phone_number?: string
}): Record<string, string> | undefined {
  const params: Record<string, string> = {}
  const email = userData?.user_email?.trim()
  const phone = userData?.user_phone_number?.replace(/\D/g, '')
  if (email) params.user_email = email
  if (phone) params.user_phone_number = phone
  return Object.keys(params).length > 0 ? params : undefined
}

/** 用户邮箱/手机号就绪后再次 init，用于 Snapchat Advanced Matching。 */
export function updateSnapchatUserData(userData?: {
  user_email?: string
  user_phone_number?: string
}): void {
  if (!isBrowser()) return
  const snaptr = window.snaptr
  const pixelId = window.__snapchatPixelId
  if (typeof snaptr !== 'function' || !pixelId) return
  const userParams = buildUserParams(userData)
  if (!userParams) return
  snaptr('init', pixelId, userParams)
}

/** 创建 Snapchat Pixel Provider。 */
export function snapchat(options: SnapchatProviderOptions): PixelProvider | null {
  const pixelId = String(options?.pixelId ?? '').trim()
  if (!pixelId) return null

  return {
    name: 'snapchat',
    pixelIdForLog: joinPixelIds([pixelId]),

    init() {
      if (!isBrowser()) return
      const snaptr = bootstrapSnaptr()
      const loaded =
        window.__snapchatLoadedPixelIds ?? (window.__snapchatLoadedPixelIds = new Set())
      const userParams = buildUserParams(options.userData)
      window.__snapchatPixelId = pixelId

      if (!loaded.has(pixelId) || userParams) {
        if (userParams) snaptr('init', pixelId, userParams)
        else snaptr('init', pixelId)
        loaded.add(pixelId)
      }
    },

    pageview(event): ProviderTrackResult {
      const snaptr = window.snaptr
      if (typeof snaptr !== 'function') {
        return { status: 'sdk_missing', platformEvent: 'PAGE_VIEW', reason: 'handle_not_ready' }
      }
      snaptr('track', 'PAGE_VIEW', { client_dedup_id: event.eventId })
      return { status: 'success', platformEvent: 'PAGE_VIEW' }
    },

    track(event): ProviderTrackResult {
      const snaptr = window.snaptr
      if (typeof snaptr !== 'function') {
        return { status: 'sdk_missing', platformEvent: event.name, reason: 'handle_not_ready' }
      }

      const p = event.params
      const value = roundMoney(p.value)
      const currency = p.currency || 'USD'

      switch (event.name) {
        case 'begin_checkout': {
          const itemIds = buildItemIds(p.items)
          snaptr('track', 'START_CHECKOUT', {
            currency,
            price: value,
            client_dedup_id: event.eventId,
            ...(itemIds.length > 0 ? { item_ids: itemIds } : {}),
            number_items: sumOrderQuantity(p.items),
          })
          return { status: 'success', platformEvent: 'START_CHECKOUT' }
        }

        case 'product_view': {
          const normalizedProductId = stripGid(p.productId) || p.productId
          const itemIds =
            p.items && p.items.length > 0
              ? buildItemIds(p.items)
              : normalizedProductId
                ? [normalizedProductId]
                : []
          snaptr('track', 'VIEW_CONTENT', {
            currency,
            price: value,
            client_dedup_id: event.eventId,
            ...(itemIds.length > 0 ? { item_ids: itemIds } : {}),
          })
          return { status: 'success', platformEvent: 'VIEW_CONTENT' }
        }

        case 'add_to_cart': {
          const normalizedProductId = stripGid(p.productId) || p.productId
          const itemIds =
            p.items && p.items.length > 0
              ? buildItemIds(p.items)
              : normalizedProductId
                ? [normalizedProductId]
                : []
          snaptr('track', 'ADD_CART', {
            currency,
            price: value,
            client_dedup_id: event.eventId,
            ...(itemIds.length > 0 ? { item_ids: itemIds } : {}),
            number_items: sumOrderQuantity(p.items),
          })
          return { status: 'success', platformEvent: 'ADD_CART' }
        }

        case 'search': {
          snaptr('track', 'SEARCH', {
            currency,
            price: value,
            search_string: resolveSearchQuery(p),
            client_dedup_id: event.eventId,
          })
          return { status: 'success', platformEvent: 'SEARCH' }
        }

        case 'add_payment_info': {
          if (p.email || p.phone) {
            updateSnapchatUserData({
              user_email: p.email,
              user_phone_number: p.phone ? normalizePhone(p.phone) : undefined,
            })
          }
          const itemIds = buildItemIds(p.items)
          snaptr('track', 'ADD_BILLING', {
            currency,
            price: value,
            payment_info_available: 1,
            client_dedup_id: event.eventId,
            ...(itemIds.length > 0 ? { item_ids: itemIds } : {}),
          })
          return { status: 'success', platformEvent: 'ADD_BILLING' }
        }

        case 'purchase': {
          if (p.email || p.phone) {
            updateSnapchatUserData({
              user_email: p.email,
              user_phone_number: p.phone ? normalizePhone(p.phone, p.countryCode) : undefined,
            })
          }
          const sourceItems = resolveLineItems(p.items)
          const itemIds = buildItemIds(sourceItems)
          snaptr('track', 'PURCHASE', {
            currency,
            price: value,
            transaction_id: String(event.orderId || event.checkoutId),
            client_dedup_id: event.checkoutId || event.eventId,
            ...(itemIds.length > 0 ? { item_ids: itemIds } : {}),
            number_items: sumOrderQuantity(sourceItems),
          })
          debugLog('Snapchat PURCHASE tracked:', event.orderId)
          return { status: 'success', platformEvent: 'PURCHASE' }
        }

        default:
          return false
      }
    },
  }
}
