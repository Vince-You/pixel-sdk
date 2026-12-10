/**
 * Pinterest Tag (pintrk) Provider。
 * @see https://developers.pinterest.com/docs/track-conversions/pinterest-tag/
 */
import type { PintrkFunction, PixelProvider, ProviderTrackResult } from '../types.js'
import { debugLog } from '../core/config.js'
import { hasPixelFired } from '../core/dedupe.js'
import { isBrowser, joinPixelIds, loadScript } from '../core/env.js'
import {
  buildPinterestLineItems,
  resolveSearchQuery,
  roundMoney,
  sumOrderQuantity,
} from '../core/normalize.js'

const PINTEREST_SCRIPT_SRC = 'https://s.pinimg.com/ct/core.js'

export interface PinterestProviderOptions {
  /** Pinterest Tag / Account ID */
  accountId: string
  /** 可选 Enhanced Match 初始用户数据 */
  email?: string
  externalId?: string
}

function bootstrapPintrk(): PintrkFunction {
  if (window.pintrk) return window.pintrk

  const pintrk = function (...args: unknown[]) {
    pintrk.queue.push(args)
  } as PintrkFunction
  pintrk.queue = []
  pintrk.version = '3.0'
  window.pintrk = pintrk

  loadScript(PINTEREST_SCRIPT_SRC)
  return pintrk
}

function buildLoadOptions(options?: {
  email?: string
  externalId?: string
}): Record<string, string> | undefined {
  const out: Record<string, string> = {}
  if (options?.email?.trim()) out.em = options.email.trim()
  if (options?.externalId?.trim()) out.external_id = options.externalId.trim()
  return Object.keys(out).length > 0 ? out : undefined
}

/** 更新 Pinterest Enhanced Match 用户数据（email / external_id）。 */
export function updatePinterestUserData(options?: { email?: string; externalId?: string }): void {
  if (!isBrowser()) return
  const tagId = window._pinterestTagId
  const pintrk = window.pintrk
  if (!tagId || typeof pintrk !== 'function') return
  const loadOptions = buildLoadOptions(options)
  if (!loadOptions) return
  pintrk('load', tagId, loadOptions)
}

/** 创建 Pinterest Tag Provider。 */
export function pinterest(options: PinterestProviderOptions): PixelProvider | null {
  const tagId = String(options?.accountId ?? '').trim()
  if (!tagId) return null

  return {
    name: 'pinterest',
    pixelIdForLog: joinPixelIds([tagId]),

    init() {
      if (!isBrowser()) return
      const pintrk = bootstrapPintrk()
      const loadOptions = buildLoadOptions(options)

      if (!window._pinterestPixelLoaded) {
        if (loadOptions) pintrk('load', tagId, loadOptions)
        else pintrk('load', tagId)
        pintrk('page')
        window._pinterestPixelLoaded = true
        window._pinterestTagId = tagId
      } else if (loadOptions) {
        pintrk('load', window._pinterestTagId || tagId, loadOptions)
      }
    },

    pageview(event): ProviderTrackResult {
      const pintrk = window.pintrk
      if (typeof pintrk !== 'function') {
        return { status: 'sdk_missing', platformEvent: 'pagevisit', reason: 'handle_not_ready' }
      }
      pintrk('track', 'pagevisit', { event_id: event.eventId })
      return { status: 'success', platformEvent: 'pagevisit' }
    },

    track(event): ProviderTrackResult {
      const pintrk = window.pintrk
      if (typeof pintrk !== 'function') {
        return { status: 'sdk_missing', platformEvent: event.name, reason: 'handle_not_ready' }
      }

      const p = event.params
      const value = roundMoney(p.value)
      const currency = p.currency || 'USD'
      const items = p.items ?? []

      switch (event.name) {
        case 'begin_checkout': {
          const lineItems = items.length > 0 ? buildPinterestLineItems(items) : undefined
          pintrk('track', 'initiatecheckout', {
            value,
            order_quantity: sumOrderQuantity(items),
            currency,
            event_id: event.eventId,
            ...(lineItems ? { line_items: lineItems } : {}),
          })
          return { status: 'success', platformEvent: 'initiatecheckout' }
        }

        case 'product_view': {
          const lineItems =
            items.length > 0
              ? buildPinterestLineItems(items)
              : buildPinterestLineItems([
                  { productId: p.productId, name: p.productName ?? p.name, price: value, quantity: 1 },
                ])
          pintrk('track', 'viewcontent', {
            value,
            currency,
            order_quantity: sumOrderQuantity(items, 1),
            line_items: lineItems,
            event_id: event.eventId,
          })
          return { status: 'success', platformEvent: 'viewcontent' }
        }

        case 'add_to_cart': {
          const lineItems =
            items.length > 0
              ? buildPinterestLineItems(items)
              : p.productId
                ? buildPinterestLineItems([
                    { productId: p.productId, name: p.productName ?? p.name, price: value, quantity: 1 },
                  ])
                : undefined
          pintrk('track', 'AddToCart', {
            value,
            currency,
            order_quantity: sumOrderQuantity(items),
            event_id: event.eventId,
            ...(lineItems ? { line_items: lineItems } : {}),
          })
          return { status: 'success', platformEvent: 'AddToCart' }
        }

        case 'search': {
          pintrk('track', 'search', {
            search_query: resolveSearchQuery(p),
            event_id: event.eventId,
          })
          return { status: 'success', platformEvent: 'search' }
        }

        case 'add_payment_info': {
          if (p.email) updatePinterestUserData({ email: p.email })
          const lineItems = items.length > 0 ? buildPinterestLineItems(items) : undefined
          pintrk('track', 'addpaymentinfo', {
            value,
            currency,
            order_quantity: sumOrderQuantity(items),
            event_id: event.eventId,
            ...(lineItems ? { line_items: lineItems } : {}),
          })
          return { status: 'success', platformEvent: 'addpaymentinfo' }
        }

        case 'place_an_order': {
          if (hasPixelFired('initiateCheckout')) return false
          const lineItems = items.length > 0 ? buildPinterestLineItems(items) : undefined
          pintrk('track', 'initiatecheckout', {
            value,
            order_quantity: sumOrderQuantity(items),
            currency,
            event_id: event.eventId,
            ...(lineItems ? { line_items: lineItems } : {}),
          })
          return { status: 'success', platformEvent: 'place order' }
        }

        case 'purchase': {
          if (p.email || p.externalId) {
            updatePinterestUserData({ email: p.email, externalId: p.externalId })
          }
          const lineItems = items.length > 0 ? buildPinterestLineItems(items) : undefined
          pintrk('track', 'checkout', {
            value,
            order_quantity: sumOrderQuantity(items),
            currency,
            event_id: event.checkoutId || event.eventId,
            order_id: event.orderId || event.checkoutId,
            ...(lineItems ? { line_items: lineItems } : {}),
          })
          debugLog('Pinterest checkout tracked:', event.checkoutId)
          return { status: 'success', platformEvent: 'checkout' }
        }

        default:
          return false
      }
    },
  }
}
